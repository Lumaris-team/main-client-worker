import { aiRun, aiTranscribe } from "../ai_client.js";
import { LUMA_DATABASES, lumaTable } from "./catalog.js";

const MAX_REPLY = 1800;
const SENSITIVE_COLUMN = /^(?:raw|headers?|authorization|auth|access_?token|refresh_?token|push_?token|token|gtk|password|secret|session_?id|auth_?session_?id|login_?session_?id|jwt|cookie|credential|private_?key|api_?key|user_?id)$|(?:^|_)(?:raw|headers?|access_?token|refresh_?token|push_?token|token|gtk|password|secret|jwt|cookie|credential|private_?key|api_?key)(?:_|$)/i;
const WRITE_COLUMNS: Record<string, Set<string>> = {
  "timetable.tasks": new Set(["title", "text_body", "comments", "is_done", "priority_id", "attention_level_id", "remind", "remind_date"]),
  "timetable.repeat_tasks": new Set(["title", "text_body", "comments", "is_done", "priority_id", "attention_level_id", "remind", "remind_date"]),
  "timetable.events": new Set(["title", "text_body", "comments", "is_done", "priority_id", "remind", "remind_date"]),
  "timetable.repeat_events": new Set(["title", "text_body", "comments", "is_done", "priority_id", "remind", "remind_date"]),
  "subjects_data.chapters": new Set(["lesson_name", "lesson_description", "body", "comments", "teacher_notes"]),
  "settings.workspace_prefs": new Set(["value"]),
};
const WRITE_KEYS: Record<string, string[]> = {
  "timetable.tasks": ["task_id"],
  "timetable.repeat_tasks": ["task_id"],
  "timetable.events": ["task_id"],
  "timetable.repeat_events": ["task_id"],
  "subjects_data.chapters": ["lesson_id"],
};

function safeUserId(payload: any) {
  return String(payload?.sub || payload?.username || payload?.email || "").slice(0, 180);
}
function jsonResponse(resp: any, status = 200) { return Response.json({ resp }, { status, headers: { "Cache-Control": "no-store" } }); }
function quote(value: string) { return `"${value.replaceAll('"', '""')}"`; }
function allowedColumns(database: string, table: string) {
  const meta = lumaTable(database, table);
  return meta ? meta.columns.filter(column => !SENSITIVE_COLUMN.test(column.name)) : [];
}
function databaseCatalog() {
  return LUMA_DATABASES.map(db => ({ database: db.name, description: db.description }));
}
function selectedDatabaseCatalog(action: any) {
  const requested = Array.isArray(action?.databases) ? action.databases.slice(0, 2) : [];
  const selected: any[] = [];
  const seen = new Set<string>();
  for (const raw of requested) {
    const name = String(raw || "");
    const db = LUMA_DATABASES.find(item => item.name === name);
    if (!db || seen.has(name)) continue;
    selected.push({
      database: db.name,
      description: db.description,
      tables: db.tables.map(table => ({
        name: table.name,
        description: table.description,
        available: schemaFor(db.name, table.name) !== null,
      })),
    });
    seen.add(name);
  }
  return selected;
}
function schemaFor(database: string, table: string) {
  // The internal state and confirmation queue must never be exposed as tools.
  if (database === "luma_data" && table !== "luma_messages") return null;
  const meta = lumaTable(database, table);
  if (!meta) return null;
  const columns = allowedColumns(database, table).map(column => ({ name: column.name, type: column.type, description: column.description }));
  return { database, table, description: meta.description, primaryKey: WRITE_KEYS[`${database}.${table}`] || meta.primaryKey, columns };
}
function safeScalar(value: unknown) {
  if (value === null || typeof value === "boolean" || typeof value === "number") return value;
  if (typeof value === "string") return value.slice(0, 2400);
  return null;
}
function safeRow(row: Record<string, unknown>, database: string) {
  return Object.fromEntries(Object.entries(row).filter(([key]) => !SENSITIVE_COLUMN.test(key) && !(database === "emails" && key === "raw"))
    .map(([key, value]) => [key, typeof value === "string" ? value.slice(0, 1200) : safeScalar(value)]));
}
async function callLuma(env: any, path: string, method: string, body?: any) {
  if (!env.LUMA_CLIENT) throw new Error("Luma service unavailable");
  const response = await env.LUMA_CLIENT.fetch(new Request(`https://luma.internal${path}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }));
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.error || "Luma indisponible");
  return data;
}

function selectedSchemas(action: any, allowedDatabases: Set<string>) {
  const requested = Array.isArray(action?.tables) ? action.tables.slice(0, 2) : [];
  const selected: any[] = [];
  const seen = new Set<string>();
  for (const item of requested) {
    const database = String(item?.database || "");
    const table = String(item?.table || "");
    const key = [database, table].join(".");
    const descriptor = schemaFor(database, table);
    if (allowedDatabases.has(database) && descriptor && !seen.has(key)) { selected.push(descriptor); seen.add(key); }
  }
  return selected;
}

async function readRows(env: any, action: any, selected: any[]) {
  const database = String(action?.database || "");
  const table = String(action?.table || "");
  const meta = lumaTable(database, table);
  const selectedTable = selected.find(item => item.database === database && item.table === table);
  const db = meta && env[database];
  if (!meta || !selectedTable || !db?.prepare) throw new Error("table_not_selected");
  const columnSet = new Set<string>(allowedColumns(database, table).map(column => column.name));
  const requested = Array.isArray(action.columns) ? action.columns.filter((name: unknown) => typeof name === "string" && columnSet.has(name)).slice(0, 8) : [];
  const columns = requested.length ? requested : [...columnSet].slice(0, 8);
  if (!columns.length) throw new Error("no_readable_columns");
  const where: string[] = [];
  const values: unknown[] = [];
  for (const filter of (Array.isArray(action.where) ? action.where : []).slice(0, 4)) {
    const column = String(filter?.column || "");
    const op = String(filter?.op || "eq");
    if (!columnSet.has(column) || !["eq", "contains", "gte", "lte"].includes(op)) continue;
    const value = safeScalar(filter.value);
    if (value === null) continue;
    if (op === "contains") { where.push(`${quote(column)} LIKE ?`); values.push(`%${String(value).slice(0, 100)}%`); }
    else { where.push(`${quote(column)} ${op === "gte" ? ">=" : op === "lte" ? "<=" : "="} ?`); values.push(value); }
  }
  const orderColumn = String(action?.orderBy?.column || "");
  const order = columnSet.has(orderColumn) ? ` ORDER BY ${quote(orderColumn)} ${action.orderBy.direction === "asc" ? "ASC" : "DESC"}` : "";
  const limit = Math.max(1, Math.min(5, Math.trunc(Number(action?.limit) || 5)));
  const sql = `SELECT ${columns.map(quote).join(", ")} FROM ${quote(table)}${where.length ? ` WHERE ${where.join(" AND ")}` : ""}${order} LIMIT ${limit}`;
  const result = await db.prepare(sql).bind(...values).all();
  return (result.results || []).map((row: any) => safeRow(row, database));
}

function typedChanges(database: string, table: string, changes: any, key?: Record<string, unknown>) {
  const meta = lumaTable(database, table);
  const allowed = WRITE_COLUMNS[`${database}.${table}`];
  if (!meta || !allowed || !changes || typeof changes !== "object" || Array.isArray(changes)) throw new Error("write_not_allowed");
  const result: Record<string, unknown> = {};
  for (const [key, raw] of Object.entries(changes).slice(0, 6)) {
    if (!allowed.has(key) || !meta.columns.some(column => column.name === key)) throw new Error("write_column_not_allowed");
    if (raw !== null && typeof raw !== "string" && typeof raw !== "boolean" && typeof raw !== "number") throw new Error("write_value_not_scalar");
    if (typeof raw === "string" && raw.length > 5000) throw new Error("write_value_too_long");
    if (key === "is_done" || key === "remind") {
      if (raw === true || raw === 1 || raw === "1") result[key] = 1;
      else if (raw === false || raw === 0 || raw === "0") result[key] = 0;
      else throw new Error("write_boolean_invalid");
    } else result[key] = raw;
  }
  if (!Object.keys(result).length) throw new Error("empty_change");
  if (database === "settings" && table === "workspace_prefs") {
    const setting = String(key?.setting || "");
    if (setting.length > 120 || !setting.startsWith("luma.")) throw new Error("preference_out_of_scope");
  }
  return result;
}

function typedKey(database: string, table: string, raw: any, userId: string) {
  const meta = lumaTable(database, table);
  const primaryKey = WRITE_KEYS[`${database}.${table}`] || meta?.primaryKey || [];
  if (!primaryKey.length || !raw || typeof raw !== "object") throw new Error("row_key_required");
  const key: Record<string, unknown> = {};
  for (const column of primaryKey) {
    const supplied = database === "settings" && table === "workspace_prefs" && column === "user_id" ? userId : raw[column];
    if (supplied === undefined && !(column in raw)) throw new Error("primary_key_required");
    key[column] = safeScalar(supplied);
    if (key[column] === null) throw new Error("invalid_row_key");
  }
  if (database === "settings" && table === "workspace_prefs" && key.user_id !== userId) throw new Error("row_out_of_scope");
  return key;
}

async function existingRow(env: any, database: string, table: string, key: Record<string, unknown>) {
  const meta = lumaTable(database, table)!;
  const primaryKey = WRITE_KEYS[`${database}.${table}`] || meta.primaryKey;
  const where = primaryKey.map(column => `${quote(column)} = ?`).join(" AND ");
  const values = primaryKey.map(column => key[column]);
  const count = await env[database].prepare(`SELECT COUNT(*) AS count FROM ${quote(table)} WHERE ${where}`).bind(...values).first() as any;
  if (Number(count?.count || 0) > 1) throw new Error("row_key_not_unique");
  const row = await env[database].prepare(`SELECT rowid AS __luma_rowid, * FROM ${quote(table)} WHERE ${where} LIMIT 1`).bind(...values).first() as any;
  return row ? { values: safeRow(row, database), rowid: Number(row.__luma_rowid) } : null;
}

async function guardUpdate(env: any, userId: string, userRequest: string, action: any, currentModel: string) {
  const database = String(action.database || "");
  const table = String(action.table || "");
  const key = typedKey(database, table, action.key, userId);
  const changes = typedChanges(database, table, action.set, key);
  const currentRow = await existingRow(env, database, table, key);
  if (!currentRow) throw new Error("row_not_found");
  const before = currentRow.values;
  const prompt = `Tu es une IA indépendante de contrôle de sécurité. Réponds uniquement en JSON {"allow":true|false,"reason":"courte raison"}. Refuse toute suppression, écrasement massif, changement d'authentification, secret, token, sécurité, export de données ou action qui ne correspond pas à la demande. N'approuve que la modification précise et réversible ci-dessous.\nDemande explicite de la personne: ${String(userRequest).slice(0,1200)}\nDomaine/table autorisé: ${database}.${table}\nLigne actuelle: ${JSON.stringify(before).slice(0,3500)}\nChamps proposés: ${JSON.stringify(changes).slice(0,2200)}\nRésumé proposé: ${String(action.summary || "").slice(0,500)}`;
  const check = await aiRun(env, { model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast", prompt, maxTokens: 180, gateway: "chat", context: "luma_guard", userId });
  if (!check.ok || !check.response || !check.model || check.model === currentModel) throw new Error("guard_model_unavailable_or_not_independent");
  let decision: any;
  try { decision = JSON.parse(String(check.response).replace(/^```json\s*/i, "").replace(/\s*```$/, "")); } catch { throw new Error("guard_invalid_response"); }
  if (decision?.allow !== true) throw new Error("guard_denied");
  const id = crypto.randomUUID();
  const expires = new Date(Date.now() + 5 * 60 * 1000).toISOString();
  const summary = String(action.summary || "Modification Lumaris").slice(0, 500);
  await env.luma_data.prepare(`INSERT INTO luma_pending_actions
    (id,user_id,database_name,table_name,row_key_json,before_json,changes_json,summary,status,expires_at)
    VALUES (?,?,?,?,?,?,?,?,'pending',?)`).bind(id, userId, database, table, JSON.stringify({ ...key, __luma_rowid: currentRow.rowid }), JSON.stringify(before), JSON.stringify(changes), summary, expires).run();
  return { id, summary, before, changes, expires_at: expires, guard_model: check.model };
}

async function commitPending(env: any, userId: string, body: any) {
  const id = String(body?.id || "");
  if (!/^[\da-f-]{36}$/i.test(id)) throw new Error("invalid_confirmation");
  const row: any = await env.luma_data.prepare("SELECT * FROM luma_pending_actions WHERE id = ? AND user_id = ? AND status = 'pending'").bind(id, userId).first();
  if (!row || row.expires_at <= new Date().toISOString()) throw new Error("confirmation_expired");
  if (body?.confirm !== true) {
    await env.luma_data.prepare("UPDATE luma_pending_actions SET status = 'cancelled' WHERE id = ? AND user_id = ?").bind(id, userId).run();
    return { cancelled: true };
  }
  const database = String(row.database_name);
  const table = String(row.table_name);
  const savedKey = JSON.parse(row.row_key_json);
  const key = typedKey(database, table, savedKey, userId);
  const rowid = Number(savedKey.__luma_rowid);
  if (!Number.isSafeInteger(rowid)) throw new Error("invalid_confirmation");
  const changes = typedChanges(database, table, JSON.parse(row.changes_json), key);
  const before = JSON.parse(row.before_json || "{}");
  const current = await existingRow(env, database, table, key);
  if (!current || current.rowid !== rowid || Object.keys(changes).some(column => JSON.stringify(current.values[column]) !== JSON.stringify(before[column]))) {
    await env.luma_data.prepare("UPDATE luma_pending_actions SET status = 'stale' WHERE id = ? AND user_id = ? AND status = 'pending'").bind(id, userId).run();
    throw new Error("update_conflict");
  }
  const meta = lumaTable(database, table)!;
  const primaryKey = WRITE_KEYS[`${database}.${table}`] || meta.primaryKey;
  const keyWhere = primaryKey.map(column => `${quote(column)} = ?`).join(" AND ");
  const compareWhere = Object.keys(changes).map(column => `${quote(column)} IS ?`).join(" AND ");
  const values = [
    ...Object.entries(changes).map(([, value]) => value),
    rowid,
    ...primaryKey.map(column => key[column]),
    ...Object.keys(changes).map(column => before[column] ?? null),
  ];
  const assignments = Object.keys(changes).map(column => `${quote(column)} = ?`).join(", ");
  const result = await env[database].prepare(`UPDATE ${quote(table)} SET ${assignments} WHERE rowid = ? AND ${keyWhere} AND ${compareWhere}`).bind(...values).run();
  if ((result.meta?.changes || 0) !== 1) throw new Error("update_conflict");
  await env.luma_data.prepare("UPDATE luma_pending_actions SET status = 'confirmed' WHERE id = ? AND user_id = ? AND status = 'pending'").bind(id, userId).run();
  return { confirmed: true, summary: row.summary };
}

async function turn(env: any, body: any, userId: string) {
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  if (!text || text.length > 5000) throw new Error("invalid_turn");
  if (!env.luma_data?.prepare) throw new Error("luma_database_unavailable");
  let action = await callLuma(env, "/turn", "POST", { user_id: userId, text, catalog: databaseCatalog() });
  const events: any[] = [];
  let selected: any[] = [];
  let allowedDatabases = new Set<string>();
  for (let count = 0; count < 5; count++) {
    if (action.type === "inspect_databases") {
      const databases = selectedDatabaseCatalog(action);
      if (!databases.length) return { text: "Je ne trouve pas les espaces de données nécessaires. Peux-tu préciser ce que tu veux consulter ?", show: true, events };
      allowedDatabases = new Set(databases.map(item => item.database));
      if (action.speech) events.push({ phase: "analyse", text: String(action.speech).slice(0, 220) });
      action = await callLuma(env, "/continue", "POST", {
        user_id: userId,
        turn_id: action.turn_id,
        result: { type: "tables", databases },
      });
      continue;
    }
    if (action.type === "inspect") {
      selected = selectedSchemas(action, allowedDatabases);
      if (!selected.length) return { text: "Je ne trouve pas les tables nécessaires. Peux-tu préciser ce que tu veux consulter ?", show: true, events };
      if (action.speech) events.push({ phase: "analyse", text: String(action.speech).slice(0, 220) });
      action = await callLuma(env, "/continue", "POST", { user_id: userId, turn_id: action.turn_id, result: { type: "schemas", tables: selected } });
      continue;
    }
    if (action.type === "read") {
      if (action.speech) events.push({ phase: "lecture", text: String(action.speech).slice(0, 220) });
      const rows = await readRows(env, action, selected);
      action = await callLuma(env, "/continue", "POST", { user_id: userId, turn_id: action.turn_id, result: { type: "rows", database: action.database, table: action.table, rows } });
      continue;
    }
    if (action.type === "propose_update") {
      try {
        const proposal = await guardUpdate(env, userId, text, action, String(action.model || ""));
        const speech = String(action.speech || `Je peux ${proposal.summary.toLowerCase()}. Confirme dans la fenêtre pour l'appliquer.`).slice(0, MAX_REPLY);
        await callLuma(env, "/record", "POST", { role: "assistant", text: speech });
        return { text: speech, show: true, events, pending: proposal };
      } catch (error) {
        const reason = error instanceof Error ? error.message : "guard_denied";
        action = await callLuma(env, "/continue", "POST", { user_id: userId, turn_id: action.turn_id, result: { type: "write_refused", reason: reason === "guard_denied" ? "La vérification de sécurité a refusé cette action." : "La modification ne peut pas être vérifiée de façon indépendante." } });
        continue;
      }
    }
    const answer = String(action.text || "Je n'ai pas pu terminer. Peux-tu reformuler ?").slice(0, MAX_REPLY);
    return { text: answer, show: action.show !== false, events, provider: action.provider, model: action.model };
  }
  return { text: "J'ai atteint la limite de vérifications pour cette demande. Reformule-la avec une seule action.", show: true, events };
}

export async function LumaFunction(env: any, path: string, method: string, body: any, payload: any) {
  const userId = safeUserId(payload);
  if (!userId || payload?.role !== "student") return jsonResponse({ error: "forbidden" }, 403);
  try {
    if (path === "turn" && method === "POST") return jsonResponse(await turn(env, body, userId));
    if (path === "confirm" && method === "POST") {
      const result = await commitPending(env, userId, body);
      return jsonResponse({ ...result, show: false, text: result.confirmed ? "C’est fait, la modification est enregistrée." : "D’accord, je n’ai rien changé." });
    }
    if (path === "history" && method === "GET") return jsonResponse(await callLuma(env, `/history?user_id=${encodeURIComponent(userId)}`, "GET"));
    if (path === "reset" && method === "POST") return jsonResponse(await callLuma(env, "/reset", "POST", { user_id: userId }));
    if (path === "transcribe" && method === "POST") {
      const audio = typeof body?.audio === "string" ? body.audio : "";
      if (!audio || audio.length > 15 * 1024 * 1024) return jsonResponse({ error: "invalid_audio" }, 413);
      return jsonResponse(await aiTranscribe(env, { audio, mime: String(body?.mime || "audio/webm").slice(0, 60), lang: "fr" }));
    }
    return jsonResponse({ error: "not_found" }, 404);
  } catch (error) {
    const message = error instanceof Error ? error.message : "luma_unavailable";
    return jsonResponse({ error: message }, message === "forbidden" ? 403 : 503);
  }
}
