// Tasks API — backed by the `timetable` D1 database.
// Tables: tasks, trash_tasks, repeat_tasks (+ events variants).
// Columns are detected via PRAGMA so schema drift doesn't break writes.

import { logWarn, errMsg } from "../../log.js";

const TABLES = {
  tasks: "tasks",
  trash: "trash_tasks",
  repeat: "repeat_tasks",
  events: "events",
  trash_events: "trash_events",
  repeat_events: "repeat_events",
};

// Where a deleted row goes, and where a restored row comes back to.
const TRASH_TARGET = {
  tasks: "trash_tasks",
  repeat_tasks: "trash_tasks",
  events: "trash_events",
  repeat_events: "trash_events",
};
const RESTORE_TARGET = {
  trash_tasks: "tasks",
  trash_events: "events",
};

// Lookup tables managed from /settings → Workspace.
const LOOKUPS = {
  labels: { table: "labels", idCol: "label_id" },
  flags: { table: "flags", idCol: "flag_id" },
  types: { table: "task_types", idCol: "type_id" },
  methods: { table: "methods", idCol: "method_id" },
  priorities: { table: "priorities", idCol: "priority_id" },
  attention: { table: "attention_levels", idCol: "attention_level_id" },
  folders: { table: "folders", idCol: "folder_id" },
};

// Defaults for NOT NULL columns when the client omits them.
const CREATE_DEFAULTS = {
  path: "/",
  is_done: 0,
  remind: 0,
  is_homework: 0,
  allow_luma_to_do_it: 0,
  push_tasks: 0,
  frequency: "custom",
  validated: 1,
};

const columnCache = new Map();

// Extra columns added lazily — ALTER TABLE is cheap and idempotent.
const TASK_EXTRA_COLUMNS = [
  ["linked_action", "TEXT"],
  // Optional learning-session method key (REVIEW_CATEGORIES) — lets a task
  // launch a guided session directly and get auto-checked on session save.
  ["learn_method", "TEXT"],
  ["attachements_id", "TEXT"],
  ["scope", "TEXT"],
  ["after_class", "INTEGER"],
  // Repeat-only columns must exist on trash tables too, otherwise moveRow
  // drops them and a restored recurring task loses its schedule forever.
  ["frequency", "TEXT"],
  ["periods", "TEXT"],
  ["excludes_periods", "TEXT"],
  // Repeat-only: nearest not-done occurrence + completed occurrence days.
  ["next_date", "TEXT"],
  ["done_dates", "TEXT"],
  // Time-of-day slot: "morning" | "afternoon" | "allday" (NULL = unspecified).
  ["daypart", "TEXT"],
  // Planned time window for the timetable view: "HH:MM-HH:MM" (range),
  // "HH:MM" (start only) or a daypart keyword ("morning" | "afternoon" |
  // "evening" | "allday"). NULL = unscheduled. On repeat rows it applies to
  // every occurrence day.
  ["slot", "TEXT"],
  // 0 = auto-created by the ED sync (AI-enriched) and pending user review —
  // hidden from normal lists until validated in the « Devoirs » queue.
  // NULL/1 = normal task. See ed-client-worker sync.ts.
  ["validated", "INTEGER"],
];
const LUMA_PERMISSION_TABLES = new Set(["tasks", "repeat_tasks", "trash_tasks"]);
// Trash-only column — when the row entered the bin. Drives the 30-day
// auto-purge in crons-client-worker. Never present on live tables.
const TRASH_TABLES = new Set(["trash_tasks", "trash_events"]);
let taskColumnsReady = false;

async function ensureTaskColumns(db) {
  if (taskColumnsReady) return;
  for (const table of Object.values(TABLES)) {
    try {
      const { results } = await db.prepare(`PRAGMA table_info(${table})`).all();
      const existing = new Set((results || []).map((r) => r.name));
      const extraColumns = LUMA_PERMISSION_TABLES.has(table)
        ? [...TASK_EXTRA_COLUMNS, ["allow_luma_to_do_it", "INTEGER NOT NULL DEFAULT 0"]]
        : TASK_EXTRA_COLUMNS;
      for (const [name, decl] of extraColumns) {
        if (!existing.has(name)) {
          await db.prepare(`ALTER TABLE ${table} ADD COLUMN ${name} ${decl}`).run();
        }
      }
      if (TRASH_TABLES.has(table)) {
        if (!existing.has("trashed_at")) {
          await db.prepare(`ALTER TABLE ${table} ADD COLUMN trashed_at TEXT`).run();
        }
        // Legacy rows have no trash date — stamp them once so the 30-day
        // purge has a reference (new deletes always set it in moveRow).
        await db.prepare(`UPDATE ${table} SET trashed_at = ? WHERE trashed_at IS NULL`)
          .bind(new Date().toISOString()).run();
      }
      columnCache.delete(table);
    } catch { /* table may not exist yet */ }
  }
  taskColumnsReady = true;
}

async function tableColumns(db, table) {
  if (!columnCache.has(table)) {
    try {
      const { results } = await db.prepare(`PRAGMA table_info(${table})`).all();
      columnCache.set(table, new Set((results || []).map((r) => r.name)));
    } catch {
      columnCache.set(table, new Set());
    }
  }
  return columnCache.get(table);
}

function resolveTable(name) {
  const key = String(name || "tasks");
  const table = TABLES[key] || (Object.values(TABLES).includes(key) ? key : null);
  if (!table) throw new Error(`Unknown tasks table: ${name}`);
  return table;
}

function normalizeLumaPermission(fields) {
  if (!Object.hasOwn(fields, "allow_luma_to_do_it")) return;
  const value = fields.allow_luma_to_do_it;
  if ([true, 1, "1", "true"].includes(value)) fields.allow_luma_to_do_it = 1;
  else if ([false, 0, "0", "false", null, ""].includes(value)) fields.allow_luma_to_do_it = 0;
  else throw new Error("Invalid Luma task permission");
}

function pickFields(row, columns): any {
  const out: any = {};
  for (const [k, v] of Object.entries(row || {})) {
    if (columns.has(k) && v !== undefined) {
      if (k === "duration") {
        // Estimated work time, stored as whole minutes (may exceed 60).
        const n = v === null || v === "" ? null : Math.round(Number(v));
        out[k] = n !== null && Number.isFinite(n) && n >= 0 ? n : null;
        continue;
      }
      out[k] = (v !== null && typeof v === "object") ? JSON.stringify(v) : v;
    }
  }
  return out;
}

// ================= Recurrence engine (UTC "YYYY-MM-DD" days) =================
// Repeat rows no longer carry is_done: each occurrence day is tracked
// individually in done_dates, and next_date always points at the nearest
// occurrence that is not done yet (>= today, UTC).

const REPEAT_LIKE = /repeat/;

function parseRec(row) {
  try {
    const ad = JSON.parse(row?.additional_data || "{}");
    return ad?.recurrence && typeof ad.recurrence === "object" && !Array.isArray(ad.recurrence) ? ad.recurrence : null;
  } catch { return null; }
}

function recRule(row) {
  const rec = parseRec(row);
  const freq = rec?.freq || row?.frequency || "custom";
  const anchor = row?.remind_date ? new Date(row.remind_date) : null;
  return {
    rec,
    freq,
    anchor: anchor && !isNaN(anchor.getTime()) ? anchor : null,
    includeRanges: parsePeriodRanges(row?.periods),
    excludeRanges: parsePeriodRanges(row?.excludes_periods),
  };
}

function parsePeriodRanges(value) {
  let entries = value;
  if (typeof entries === "string") {
    try { entries = JSON.parse(entries); } catch { return []; }
  }
  if (!Array.isArray(entries)) return [];
  const ranges = [];
  for (const entry of entries) {
    let start = "", end = "";
    if (Array.isArray(entry)) [start, end] = entry.map(String);
    else if (entry && typeof entry === "object") {
      start = String(entry.start ?? entry.from ?? entry.start_date ?? "");
      end = String(entry.end ?? entry.to ?? entry.end_date ?? "");
    } else {
      const match = String(entry ?? "").match(/^(\d{4}-\d{2}-\d{2})\s*(?:→|->|–|—|\.\.)\s*(\d{4}-\d{2}-\d{2})$/);
      if (match) [, start, end] = match;
    }
    const valid = (day) => /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(`${day}T00:00:00Z`)) && new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) === day;
    if (!valid(start) || !valid(end)) continue;
    ranges.push(start <= end ? { start, end } : { start: end, end: start });
  }
  return ranges;
}

function dateInRanges(day, ranges) {
  return ranges.some(({ start, end }) => day >= start && day <= end);
}

function ymdUTC(d: Date) { return d.toISOString().slice(0, 10); }

// "Today" for recurrence purposes comes from the client (local day) when
// provided. The stored pointer is a UTC default for older clients.
function clientToday(body): string {
  const t = typeof body?.today === "string" ? body.today.slice(0, 10) : "";
  return /^\d{4}-\d{2}-\d{2}$/.test(t) && Number.isFinite(Date.parse(t)) && ymdUTC(new Date(t)) === t ? t : ymdUTC(new Date());
}

// ---------- Jours fériés français (calculés — miroir web/iOS) ----------
function easterSunday(y: number) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100;
  const d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return { month, day };
}
const FR_HOLIDAY_FIXED = new Set(["1-1", "5-1", "5-8", "7-14", "8-15", "11-1", "11-11", "12-25"]);
function isFrenchHoliday(y: number, m: number, d: number) {
  if (FR_HOLIDAY_FIXED.has(`${m}-${d}`)) return true;
  const e = easterSunday(y);
  const easter = Date.UTC(y, e.month - 1, e.day);
  for (const off of [0, 1, 39, 50]) { // Pâques, Lundi de Pâques, Ascension, Lundi de Pentecôte
    const t = new Date(easter + off * 86400000);
    if (t.getUTCMonth() + 1 === m && t.getUTCDate() === d) return true;
  }
  return false;
}

// Exclusions additional_data.recurrence.skip — mêmes règles que le web :
// weekend / jours fériés français / course_days (weekdays getUTCDay).
function skipExcluded(rec, ds) {
  const skip = rec?.skip;
  if (!skip || typeof skip !== "object") return false;
  if (Array.isArray(skip.ed_break_dates) && skip.ed_break_dates.map(String).includes(ds)) return true;
  const wd = new Date(`${ds}T00:00:00Z`).getUTCDay();
  if (skip.weekend && (wd === 0 || wd === 6)) return true;
  if (skip.holidays) {
    const [y, m, d] = ds.split("-").map(Number);
    if (isFrenchHoliday(y, m, d)) return true;
  }
  const cd = Array.isArray(skip.course_days) ? skip.course_days.map(Number) : [];
  return cd.length > 0 && cd.includes(wd);
}

function isOccDay(rule, ds) {
  const { rec, freq, anchor } = rule;
  let match = false;
  if (freq === "custom" || !freq) {
    match = !!anchor && ymdUTC(anchor) === ds;
  } else if (!anchor) {
    match = freq === "daily";
  } else {
    const d = new Date(`${ds}T00:00:00Z`);
    const a = Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth(), anchor.getUTCDate());
    if (d.getTime() >= a) {
      if (freq === "daily") match = true;
      else if (freq === "weekly") {
        const days = Array.isArray(rec?.days) && rec.days.length ? rec.days.map(Number) : [anchor.getUTCDay()];
        match = days.includes(d.getUTCDay());
      } else if (freq === "monthly") {
        const doms = Array.isArray(rec?.doms) && rec.doms.length ? rec.doms.map(Number)
          : [rec?.dom || anchor.getUTCDate()];
        const dim = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
        match = doms.some((dom) => d.getUTCDate() === Math.min(dom, dim));
      } else if (freq === "yearly") {
        const mo = rec?.month || anchor.getUTCMonth() + 1;
        const dy = rec?.day || anchor.getUTCDate();
        const dim = new Date(Date.UTC(d.getUTCFullYear(), mo, 0)).getUTCDate();
        match = d.getUTCMonth() + 1 === mo && d.getUTCDate() === Math.min(dy, dim);
      }
    }
  }
  if (!match) return false;
  const { includeRanges = [], excludeRanges = [] } = rule;
  if (includeRanges.length && !dateInRanges(ds, includeRanges)) return false;
  if (dateInRanges(ds, excludeRanges)) return false;
  return !skipExcluded(rec, ds);
}

function parseDoneDates(v): Set<string> {
  try {
    const arr = JSON.parse(v || "[]");
    return new Set(Array.isArray(arr) ? arr.map(String) : []);
  } catch { return new Set(); }
}

// Earliest occurrence day >= `from` ("YYYY-MM-DD", UTC) not in doneSet.
// null when the schedule has no future occurrence (e.g. custom past anchor).
export function nextPendingDate(row, doneSet: Set<string>, from: string): string | null {
  const rule = recRule(row);
  if (rule.freq === "custom" || !rule.freq) {
    if (!rule.anchor) return null;
    const ad = ymdUTC(rule.anchor);
    return ad >= from && !doneSet.has(ad) && isOccDay(rule, ad) ? ad : null;
  }
  const start = new Date(`${from}T00:00:00Z`);
  const limit = new Date(start.getTime() + 366 * 5 * 86400000);
  for (let d = new Date(start); d <= limit; d.setUTCDate(d.getUTCDate() + 1)) {
    const ds = ymdUTC(d);
    if (!doneSet.has(ds) && isOccDay(rule, ds)) return ds;
  }
  return null;
}

function parseJSON(value, fallback = {}) {
  try { const parsed = typeof value === "string" ? JSON.parse(value) : value; return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : fallback; }
  catch { return fallback; }
}

// ED break dates are projected into task responses from the account setting
// and timetable mirror. They are response-only state and must never leak back
// into a saved task when a client edits its additional_data.
export function stripEDBreakDates(value) {
  const wasString = typeof value === "string";
  let additional;
  try { additional = wasString ? JSON.parse(value) : value; } catch { return value; }
  if (!additional || typeof additional !== "object" || Array.isArray(additional)) return value;
  const recurrence = additional.recurrence;
  if (!recurrence || typeof recurrence !== "object" || Array.isArray(recurrence)) return value;
  const skip = recurrence.skip;
  if (!skip || typeof skip !== "object" || Array.isArray(skip) || !Object.hasOwn(skip, "ed_break_dates")) return value;
  const cleanSkip = { ...skip };
  delete cleanSkip.ed_break_dates;
  const cleanRecurrence = { ...recurrence };
  if (Object.keys(cleanSkip).length) cleanRecurrence.skip = cleanSkip;
  else delete cleanRecurrence.skip;
  const clean = { ...additional, recurrence: cleanRecurrence };
  return wasString ? JSON.stringify(clean) : clean;
}

async function recurrenceBreakContext(env, session) {
  const context = { enabled: false, taskIds: new Set<string>(), folderPaths: new Set<string>(), excludedIds: new Set<string>(), breakDates: [] as string[] };
  const userId = session?.sub ?? session?.email;
  if (!userId || !env.settings || !env.school_data) return context;
  try {
    const pref = await env.settings.prepare(
      "SELECT value FROM workspace_prefs WHERE user_id = ? AND setting = 'ed.breaks.recurrence' AND active != '0'"
    ).bind(userId).first();
    const value = parseJSON(pref?.value);
    context.enabled = value.enabled === true;
    context.taskIds = new Set((Array.isArray(value.taskIds) ? value.taskIds : []).map(String).filter((id) => /^[1-9]\d{0,14}$/.test(id)));
    context.folderPaths = new Set((Array.isArray(value.folderPaths) ? value.folderPaths : []).map((path) => String(path).trim()).filter((path) => path.startsWith("/") && !path.includes("..")));
    context.excludedIds = new Set((Array.isArray(value.excludedTaskIds) ? value.excludedTaskIds : []).map(String).filter((id) => /^[1-9]\d{0,14}$/.test(id)));
    if (!context.enabled || (!context.taskIds.size && !context.folderPaths.size)) return context;
    const snapshot = await env.school_data.prepare("SELECT payload FROM ed_timetable WHERE id = 1").first();
    const data = parseJSON(snapshot?.payload);
    const dates = new Set<string>();
    const today = clientToday({});
    const horizon = new Date(`${today}T00:00:00Z`);
    horizon.setUTCDate(horizon.getUTCDate() + 120);
    const maxDay = ymdUTC(horizon);
    for (const range of Array.isArray(data.schoolBreaks) ? data.schoolBreaks.slice(0, 100) : []) {
      const start = String(range?.start || "").slice(0, 10);
      const end = String(range?.end || start).slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end) || end < today || start > maxDay || end < start) continue;
      const cursor = new Date(`${start < today ? today : start}T00:00:00Z`);
      const limit = end > maxDay ? maxDay : end;
      for (let count = 0; count < 121 && ymdUTC(cursor) <= limit; count++, cursor.setUTCDate(cursor.getUTCDate() + 1)) dates.add(ymdUTC(cursor));
    }
    context.breakDates = [...dates].sort();
  } catch { /* missing optional schema or stale timetable keeps recurrence unchanged */ }
  return context;
}

export function withEDBreakExclusions(row, table, context) {
  if (table !== "repeat_tasks") return row;
  const cleanAdditionalData = stripEDBreakDates(row?.additional_data);
  const cleanRow = cleanAdditionalData === row?.additional_data
    ? row
    : { ...row, additional_data: cleanAdditionalData };
  if (!context?.enabled || !context.breakDates?.length) return cleanRow;
  const id = String(row?.task_id ?? "");
  if (!id || context.excludedIds.has(id)) return cleanRow;
  const path = String(row?.path || "/");
  const inSelectedFolder = [...context.folderPaths].some((folder) => path === folder || path.startsWith(folder.replace(/\/$/, "") + "/"));
  if (!context.taskIds.has(id) && !inSelectedFolder) return cleanRow;
  const ad = parseJSON(cleanRow?.additional_data);
  const recurrence = parseJSON(ad.recurrence);
  const skip = parseJSON(recurrence.skip);
  const dates = new Set(Array.isArray(skip.ed_break_dates) ? skip.ed_break_dates.map(String) : []);
  for (const date of context.breakDates) dates.add(date);
  recurrence.skip = { ...skip, ed_break_dates: [...dates].sort() };
  ad.recurrence = recurrence;
  return { ...cleanRow, additional_data: JSON.stringify(ad) };
}

async function refreshRepeatState(db, table, taskId, context) {
  const row = await getRow(db, table, taskId);
  if (!row) return null;
  const done = parseDoneDates(row.done_dates);
  const next = nextPendingDate(withEDBreakExclusions(row, table, context), done, ymdUTC(new Date()));
  await db.prepare(`UPDATE ${table} SET next_date = ? WHERE task_id = ?`).bind(next, Number(taskId)).run();
  return next;
}

async function nextId(db, table, idCol = "task_id") {
  const row = await db.prepare(`SELECT COALESCE(MAX(${idCol}), 0) + 1 AS id FROM ${table}`).first();
  return Number(row?.id) || 1;
}

// task_id has no UNIQUE constraint and trash/restore moves rows between
// tables. nextId must span ALL task tables, otherwise a trashed id can be
// re-issued to a new row and a later restore lands a duplicate task_id in
// the same table (updates then hit an arbitrary row).
async function nextTaskId(db) {
  let max = 0;
  for (const table of Object.values(TABLES)) {
    try {
      const row = await db.prepare(`SELECT COALESCE(MAX(task_id), 0) AS m FROM ${table}`).first();
      const m = Number(row?.m) || 0;
      if (m > max) max = m;
    } catch { /* table may not exist yet */ }
  }
  return max + 1;
}

async function insertRow(db, table, fields) {
  const cols = await tableColumns(db, table);
  const clean = pickFields(fields, cols);
  const keys = Object.keys(clean);
  if (!keys.length) throw new Error("No writable fields provided");
  const placeholders = keys.map(() => "?").join(", ");
  const sql = `INSERT INTO ${table} (${keys.join(", ")}) VALUES (${placeholders})`;
  await db.prepare(sql).bind(...keys.map((k) => clean[k])).run();
  return clean.task_id ?? fields.task_id;
}

async function getRow(db, table, taskId) {
  const cols = await tableColumns(db, table);
  if (!cols.has("task_id")) throw new Error(`${table} has no task_id column`);
  return db.prepare(`SELECT * FROM ${table} WHERE task_id = ?`).bind(Number(taskId)).first();
}

async function moveRow(db, fromTable, toTable, taskId, extraFields = {}) {
  const row = await getRow(db, fromTable, taskId);
  if (!row) throw new Error(`Task ${taskId} not found in ${fromTable}`);
  const cols = await tableColumns(db, toTable);
  const fields = pickFields({ ...row, ...extraFields }, cols);
  const keys = Object.keys(fields);
  const placeholders = keys.map(() => "?").join(", ");
  await db.prepare(`INSERT INTO ${toTable} (${keys.join(", ")}) VALUES (${placeholders})`)
    .bind(...keys.map((k) => fields[k])).run();
  await db.prepare(`DELETE FROM ${fromTable} WHERE task_id = ?`).bind(Number(taskId)).run();
  return fields;
}

export async function TasksFunction(env, subpath, method, body, session) {
  const db = env.timetable;
  if (!db) throw new Error("timetable D1 binding is not configured");
  const action = String(subpath || "").replace(/^\/+|\/+$/g, "") || "list";
  await ensureTaskColumns(db);
  const recurrenceContext = ["list", "create", "update", "toggle", "restore"].includes(action)
    ? await recurrenceBreakContext(env, session)
    : null;

  switch (action) {
    case "list": {
      const wanted = Array.isArray(body?.tables) && body.tables.length
        ? body.tables.map(resolveTable)
        : ["tasks", "trash_tasks", "repeat_tasks"];
      const result = {};
      for (const table of wanted) {
        let sql = `SELECT * FROM ${table}`;
        const clauses = [];
        const binds = [];
        const cols = await tableColumns(db, table);
        const hasDone = cols.has("is_done");
        if (body?.done !== undefined && body?.done !== null && hasDone) {
          clauses.push("is_done = ?");
          binds.push([true, 1, "1", "true"].includes(body.done) ? 1 : 0);
        }
        if (body?.q) {
          clauses.push("(title LIKE ? OR text_body LIKE ?)");
          binds.push(`%${body.q}%`, `%${body.q}%`);
        }
        // validated=0 rows are AI-enriched ED devoirs awaiting review — they
        // only surface through the « Devoirs » queue (body.unvalidated), never
        // in the global task lists.
        if (cols.has("validated")) {
          if (body?.unvalidated) clauses.push("validated = 0");
          else clauses.push("(validated IS NULL OR validated <> 0)");
        }
        if (clauses.length) sql += ` WHERE ${clauses.join(" AND ")}`;
        sql += hasDone ? " ORDER BY is_done ASC, task_id DESC" : " ORDER BY task_id DESC";
        const { results } = await db.prepare(sql).bind(...binds).all();
        const rows = results || [];
        const projectedRows = table === "repeat_tasks"
          ? rows.map((row) => withEDBreakExclusions(row, table, recurrenceContext))
          : rows;
        if (REPEAT_LIKE.test(table)) {
          const today = clientToday(body);
          for (const row of projectedRows) row.next_date = nextPendingDate(row, parseDoneDates(row.done_dates), today);
        }
        result[table] = projectedRows;
      }
      return { tables: result };
    }

    case "create": {
      const table = resolveTable(body?.table || "tasks");
      if (!["tasks", "repeat_tasks", "events", "repeat_events"].includes(table)) {
        throw new Error("Cannot create directly into a trash table");
      }
      const id = await nextTaskId(db);
      const fields = { ...(body?.fields || body || {}) };
      delete fields.table;
      fields.task_id = id;
      if (LUMA_PERMISSION_TABLES.has(table)) normalizeLumaPermission(fields);
      if (Object.hasOwn(fields, "additional_data")) fields.additional_data = stripEDBreakDates(fields.additional_data);
      const cols = await tableColumns(db, table);
      for (const [k, v] of Object.entries(CREATE_DEFAULTS)) {
        if (cols.has(k) && fields[k] === undefined) fields[k] = v;
      }
      if (REPEAT_LIKE.test(table)) {
        fields.done_dates = "[]";
        fields.next_date = nextPendingDate(withEDBreakExclusions(fields, table, recurrenceContext), new Set(), clientToday(body));
      }
      await insertRow(db, table, fields);
      const row = await getRow(db, table, id);
      return { created: true, table, task: withEDBreakExclusions(row, table, recurrenceContext) };
    }

    case "update": {
      const table = resolveTable(body?.table || "tasks");
      const current = await getRow(db, table, body?.task_id);
      if (!current) throw new Error("Task not found");
      const cols = await tableColumns(db, table);
      const submittedFields = { ...(body?.fields || {}) };
      if (LUMA_PERMISSION_TABLES.has(table)) normalizeLumaPermission(submittedFields);
      if (Object.hasOwn(submittedFields, "additional_data")) {
        submittedFields.additional_data = stripEDBreakDates(submittedFields.additional_data);
      }
      const clean = pickFields(submittedFields, cols);
      delete clean.task_id;
      const keys = Object.keys(clean);
      if (!keys.length) throw new Error("No writable fields provided");
      const sql = `UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE task_id = ?`;
      await db.prepare(sql).bind(...keys.map((k) => clean[k]), Number(body?.task_id)).run();
      if (REPEAT_LIKE.test(table) && (clean.frequency !== undefined || clean.additional_data !== undefined || clean.remind_date !== undefined)) {
        await refreshRepeatState(db, table, body?.task_id, recurrenceContext);
      }
      const row = await getRow(db, table, body?.task_id);
      const requestedDone = Object.hasOwn(clean, "is_done")
        ? [true, 1, "1", "true"].includes(clean.is_done)
        : null;
      const wasDone = [true, 1, "1", "true"].includes(current.is_done);
      const edHomeworkSync = requestedDone !== null && requestedDone !== wasDone
        ? await queueEdHomeworkSync(env, row, requestedDone)
        : null;
      return { updated: true, table, task: withEDBreakExclusions(row, table, recurrenceContext),
        ed_homework_sync: edHomeworkSync };
    }

    case "toggle": {
      const table = resolveTable(body?.table || "tasks");
      const row = await getRow(db, table, body?.task_id);
      if (!row) throw new Error("Task not found");
      // Repeat rows track done state per occurrence day (done_dates), not a
      // single is_done flag. Only the nearest not-done occurrence can be
      // checked — occurrences must be validated in order, even ahead of time.
      if (REPEAT_LIKE.test(table)) {
        const recurrenceRow = withEDBreakExclusions(row, table, recurrenceContext);
        const done = parseDoneDates(row.done_dates);
        const today = clientToday(body);
        let target = typeof body?.date === "string" && /^\d{4}-\d{2}-\d{2}/.test(body.date)
          ? body.date.slice(0, 10) : null;
        // A missed day must not prevent checking today's occurrence.
        // Accept yesterday only when explicitly selected by a legacy client.
        const yesterday = ymdUTC(new Date(Date.parse(today) - 86400000));
        const pending = nextPendingDate(recurrenceRow, done, target === yesterday ? yesterday : today);
        if (!target) {
          if (!pending) throw new Error("Aucune occurrence à venir");
          target = pending;
        }
        if (done.has(target)) {
          // Unchecking is always allowed on a completed occurrence.
          done.delete(target);
        } else {
          if (!pending || target !== pending) {
            throw new Error("Seule la prochaine occurrence peut être cochée");
          }
          done.add(target);
        }
        const sorted = [...done].sort();
        const next = nextPendingDate(recurrenceRow, done, today);
        await db.prepare(`UPDATE ${table} SET done_dates = ?, next_date = ? WHERE task_id = ?`)
          .bind(JSON.stringify(sorted), next, Number(body.task_id)).run();
        const edHomeworkSync = await queueEdHomeworkSync(env, row, done.has(target));
        return { task_id: Number(body.task_id), table, date: target, done: done.has(target), done_dates: sorted, next_date: next,
          ed_homework_sync: edHomeworkSync };
      }
      const next = [true, 1, "1", "true"].includes(row.is_done) ? 0 : 1;
      await db.prepare(`UPDATE ${table} SET is_done = ? WHERE task_id = ?`)
        .bind(next, Number(body.task_id)).run();
      const edHomeworkSync = await queueEdHomeworkSync(env, row, next === 1);
      return { task_id: Number(body.task_id), table, is_done: next, ed_homework_sync: edHomeworkSync };
    }

    case "delete": {
      const table = resolveTable(body?.table || "tasks");
      const trash = TRASH_TARGET[table];
      if (!trash) throw new Error(`Cannot trash ${table}`);
      const moved = await moveRow(db, table, trash, body?.task_id, {
        trashed_at: new Date().toISOString(),
      });
      return { deleted: true, from: table, to: trash, task: moved };
    }

    case "restore": {
      const table = resolveTable(body?.table || "trash_tasks");
      if (!RESTORE_TARGET[table]) throw new Error(`Cannot restore from ${table}`);
      // A row carrying a real recurrence comes back as a repeat task/event.
      // "custom" is the no-schedule default — it must NOT count as recurring.
      // Rows trashed before frequency/excludes_periods existed on trash tables
      // still carry the schedule inside additional_data.recurrence — check it too.
      const source = await getRow(db, table, body?.task_id);
      let adRec = null;
      try {
        const ad = typeof source?.additional_data === "string" ? JSON.parse(source.additional_data) : source?.additional_data;
        if (ad?.recurrence && typeof ad.recurrence === "object" && !Array.isArray(ad.recurrence)) adRec = ad.recurrence;
      } catch {}
      const freq = source?.frequency || adRec?.freq;
      const hasFreq = !!(freq && freq !== "custom")
        || !!(typeof source?.periods === "string" && source.periods.trim())
        || !!(typeof source?.excludes_periods === "string" && source.excludes_periods.trim())
        || !!adRec;
      const target = hasFreq
        ? (table === "trash_events" ? "repeat_events" : "repeat_tasks")
        : RESTORE_TARGET[table];
      const restoreFields = source?.additional_data == null
        ? {}
        : { additional_data: stripEDBreakDates(source.additional_data) };
      const moved = await moveRow(db, table, target, body?.task_id, restoreFields);
      if (REPEAT_LIKE.test(target)) await refreshRepeatState(db, target, body?.task_id, recurrenceContext);
      return { restored: true, from: table, to: target, task: withEDBreakExclusions(moved, target, recurrenceContext) };
    }

    case "purge": {
      const table = resolveTable(body?.table || "trash_tasks");
      if (!table.startsWith("trash_")) throw new Error("Purge is only allowed on trash tables");
      await db.prepare(`DELETE FROM ${table} WHERE task_id = ?`).bind(Number(body?.task_id)).run();
      return { purged: true, table, task_id: Number(body?.task_id) };
    }

    case "ed-homeworks": {
      // ED devoirs mirrored into school_data.ed_homeworks by the ED sync cycle —
      // readable without a live ÉcoleDirecte session (cold-session safe).
      const sdb = env.school_data;
      if (!sdb) return { homeworks: [] };
      try {
        const { results } = await sdb.prepare(
          `SELECT id_devoir, date, title, subject, done, deleted
           FROM ed_homeworks WHERE deleted = 0 ORDER BY date LIMIT 500`
        ).all();
        return { homeworks: results || [] };
      } catch {
        return { homeworks: [] };
      }
    }

    case "meta": {
      const meta: any = {};
      for (const [key, def] of Object.entries(LOOKUPS)) {
        try {
          const { results } = await db.prepare(`SELECT * FROM ${def.table} ORDER BY ${def.idCol}`).all();
          meta[key] = results || [];
        } catch {
          meta[key] = [];
        }
      }
      // Seed default learning methods once so tasks can be linked to them.
      if (!meta.methods?.length) {
        const defaults = [
          ["Apprentissage", "Course learning / lesson intake"],
          ["Révision", "Review sessions and spaced repetition"],
          ["Ajout de leçon", "Importing lesson content (PDF, voice, OCR…)"],
          ["Flashcards", "Flashcard generation and review"],
          ["Tests & activités", "Exercise and test generation"],
          ["Questions IA", "Asking the AI about the course"],
          ["Évaluation", "Awaiting / taking an evaluation"],
        ];
        try {
          for (const [name, description] of defaults) {
            const id = await nextId(db, "methods", "method_id");
            await db.prepare("INSERT INTO methods (method_id, name, description) VALUES (?, ?, ?)")
              .bind(id, name, description).run();
          }
          const { results } = await db.prepare("SELECT * FROM methods ORDER BY method_id").all();
          meta.methods = results || [];
        } catch { /* methods table may not exist — leave empty */ }
      }
      return { meta };
    }

    case "lookup": {
      const entity = String(body?.entity || "");
      const def = LOOKUPS[entity];
      if (!def) throw new Error(`Unknown lookup entity: ${entity}`);
      const op = String(body?.op || "");
      const cols = await tableColumns(db, def.table);

      if (op === "create") {
        const id = await nextId(db, def.table, def.idCol);
        const fields = pickFields({ ...(body?.fields || {}), [def.idCol]: id }, cols);
        const keys = Object.keys(fields);
        if (!keys.length) throw new Error("No writable fields provided");
        await db.prepare(`INSERT INTO ${def.table} (${keys.join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`)
          .bind(...keys.map((k) => fields[k])).run();
        return { created: true, entity, id };
      }

      if (op === "update") {
        const clean = pickFields(body?.fields || {}, cols);
        delete clean[def.idCol];
        const keys = Object.keys(clean);
        if (!keys.length) throw new Error("No writable fields provided");
        await db.prepare(`UPDATE ${def.table} SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE ${def.idCol} = ?`)
          .bind(...keys.map((k) => clean[k]), Number(body?.id)).run();
        return { updated: true, entity, id: Number(body?.id) };
      }

      if (op === "delete") {
        await db.prepare(`DELETE FROM ${def.table} WHERE ${def.idCol} = ?`).bind(Number(body?.id)).run();
        return { deleted: true, entity, id: Number(body?.id) };
      }

      throw new Error(`Unknown lookup op: ${op}`);
    }

    case "templates": {
      await ensureTemplatesTable(db);
      const kind = String(body?.kind || "");
      const sql = kind
        ? "SELECT * FROM templates WHERE kind = ? ORDER BY template_id DESC"
        : "SELECT * FROM templates ORDER BY template_id DESC";
      const stmt = kind ? db.prepare(sql).bind(kind) : db.prepare(sql);
      const { results } = await stmt.all();
      return { templates: (results || []).map((r) => ({ ...r, payload: safeParse(r.payload) })) };
    }

    case "template-save": {
      await ensureTemplatesTable(db);
      const kind = String(body?.kind || "");
      const name = String(body?.name || "").trim();
      const payload = body?.payload;
      if (!kind || !name || payload === undefined) throw new Error("kind, name and payload are required");
      let id = Number(body?.template_id) || 0;
      if (id) {
        await db.prepare("UPDATE templates SET kind = ?, name = ?, payload = ? WHERE template_id = ?")
          .bind(kind, name, JSON.stringify(payload), id).run();
      } else {
        id = await nextId(db, "templates", "template_id");
        await db.prepare("INSERT INTO templates (template_id, kind, name, payload, created_at) VALUES (?, ?, ?, ?, datetime('now'))")
          .bind(id, kind, name, JSON.stringify(payload)).run();
      }
      return { saved: true, template_id: id };
    }

    case "template-delete": {
      await ensureTemplatesTable(db);
      const id = Number(body?.template_id);
      // Rows created from this template carry template_id inside additional_data —
      // move them to the matching trash table before deleting the template.
      const needle = `"template_id":"${id}"`;
      for (const t of ["tasks", "events", "repeat_tasks", "repeat_events"]) {
        try {
          const { results } = await db.prepare(
            `SELECT task_id FROM ${t} WHERE additional_data LIKE ?`
          ).bind(`%${needle}%`).all();
          const trash = t.includes("events") ? "trash_events" : "trash_tasks";
          for (const r of results || []) {
            try { await moveRow(db, t, trash, r.task_id); } catch { /* row may have vanished */ }
          }
        } catch { /* table/column may not exist */ }
      }
      await db.prepare("DELETE FROM templates WHERE template_id = ?").bind(id).run();
      return { deleted: true, template_id: id };
    }

    default:
      throw new Error(`Unknown tasks action: ${action}`);
  }
}

// A task created from an ÉcoleDirecte homework suggestion carries
// homeworks_id = the ED idDevoir. When the user opted in at link time, store
// the desired completion in the durable ED queue. Only a client device can
// contact ÉcoleDirecte; its next local attempt can acknowledge and clear it.
export async function queueEdHomeworkSync(env, row, done) {
  const raw = row?.homeworks_id;
  if (!raw) return null;
  let ad = null;
  try { ad = JSON.parse(row?.additional_data || "{}"); } catch { ad = null; }
  if (!ad || ad.ed_sync !== true) return null;
  const id = String(raw).trim();
  if (!/^[1-9]\d{0,14}$/.test(id)) return null;
  let queued = false;
  try {
    if (!env?.ED_CLIENT) throw new Error("ED_CLIENT service binding is not configured");
    const response = await env.ED_CLIENT.fetch(new Request("https://ed.internal/homeworks/queue-done", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id, done: !!done }),
    }));
    const result = await response.json().catch(() => ({}));
    queued = response.ok && result?.queued === true;
    if (!queued) throw new Error(result?.error || `ED queue rejected (${response.status})`);
  } catch (e) {
    logWarn("tasks.ed_sync.queue_failed", { devoir: id, error: errMsg(e) });
  }
  return { id, done: !!done, queued };
}

function safeParse(v) {
  if (typeof v !== "string") return v;
  try { return JSON.parse(v); } catch { return v; }
}

let templatesReady = false;
async function ensureTemplatesTable(db) {
  if (templatesReady) return;
  await db.prepare(`CREATE TABLE IF NOT EXISTS templates (
    template_id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL,
    name TEXT NOT NULL,
    payload TEXT NOT NULL,
    created_at TEXT DEFAULT (datetime('now'))
  )`).run();
  templatesReady = true;
}
