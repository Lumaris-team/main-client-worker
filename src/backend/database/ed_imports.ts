// ED full-import trace — when the browser runs the whole ÉcoleDirecte flow
// itself (console script on ecoledirecte.com) and posts the session plus the
// raw API payloads back, we keep a copy in school_data.ed_imports so no
// fetched information is lost even if the worker egress stays blocked.

const TABLE_SQL = `CREATE TABLE IF NOT EXISTS ed_imports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  eleve_id INTEGER,
  payload TEXT NOT NULL,
  created_at TEXT NOT NULL
)`;

const TIMETABLE_SQL = `CREATE TABLE IF NOT EXISTS ed_timetable (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  payload TEXT NOT NULL,
  created_at TEXT NOT NULL
)`;

let tableReady = false;
async function ensureTable(db) {
  if (tableReady) return;
  await db.prepare(TABLE_SQL).run();
  await db.prepare(TIMETABLE_SQL).run();
  tableReady = true;
}

const MAX_PAYLOAD = 900_000; // stay under the D1 row size limit

// Les noms de professeurs ne sont JAMAIS persistés en D1 (vie privée des
// tiers) — champs identifiant l'enseignant retirés avant stockage.
const TEACHER_KEY = /^(enseignant|professeur|teacher|formateur|personnel|auteur|author|created_by|id_auteur|id_author)$/i;
function stripTeacherNames(value: any): any {
  if (Array.isArray(value)) return value.map(stripTeacherNames);
  if (value && typeof value === "object") {
    const out: any = {};
    for (const [k, v] of Object.entries(value)) {
      if (TEACHER_KEY.test(k)) continue;
      out[k] = stripTeacherNames(v);
    }
    return out;
  }
  return value;
}

// body = the /session/full request body. Secrets (cookies, token, gtk) are
// deliberately NOT stored — the trace keeps the informational payloads.
export async function storeEdImport(env, body) {
  const db = env.school_data;
  if (!db) return { skipped: "school_data binding missing" };
  await ensureTable(db);

  const trace: any = {
    received_at: new Date().toISOString(),
    eleveId: body?.eleveId ?? null,
    has_token: Boolean(body?.token),
    informations: stripTeacherNames(body?.informations ?? body?.json ?? null),
    payloads: stripTeacherNames(body?.payloads ?? null),
  };
  let payload = JSON.stringify(trace);
  if (payload.length > MAX_PAYLOAD) {
    payload = JSON.stringify({
      ...trace,
      payloads: "[tronqué — trop volumineux pour la trace D1]",
      informations: null,
    });
  }
  await db.prepare("INSERT INTO ed_imports (kind, eleve_id, payload, created_at) VALUES ('session_full', ?, ?, ?)")
    .bind(trace.eleveId != null ? Number(trace.eleveId) : null, payload, new Date().toISOString())
    .run();
  return { stored: true };
}

// Persists the last successfully-fetched processed timetable ({semaineA,
// semaineB}) so a cold session can still render the planning. Called by the
// /api/ed proxy on every successful timetable response — single-row upsert.
export async function storeEdTimetable(env, data) {
  const db = env.school_data;
  if (!db) return { skipped: true };
  // Accepts either the processed {semaineA, semaineB} grids or a raw ED
  // courses payload ({code, data:[…]}, {data:[…]} or a bare array) — the
  // latter is what /session/full carries inside its debug wrapper.
  let payload = null;
  if (data?.semaineA && data?.semaineB) {
    // Grille vide (sonde ED en échec côté worker) : ne pas écraser le
    // dernier snapshot avec des semaines sans aucun cours.
    const hasCourses = ["semaineA", "semaineB"].some((w) =>
      Object.values<any>(data[w] || {}).some((l) => Array.isArray(l) && l.length > 0));
    if (hasCourses) payload = data;
  } else {
    const raw = Array.isArray(data) ? data
      : Array.isArray(data?.data) ? data.data
      : Array.isArray(data?.json?.data) ? data.json.data
      : null;
    if (raw?.length) payload = { raw };
  }
  if (!payload) return { skipped: true };
  try {
    await ensureTable(db);
    await db.prepare(
      "INSERT INTO ed_timetable (id, payload, created_at) VALUES (1, ?, ?) " +
      "ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, created_at = excluded.created_at"
    ).bind(JSON.stringify(stripTeacherNames(payload)), new Date().toISOString()).run();
    return { stored: true };
  } catch (e) {
    console.error("ed_timetable store failed:", e?.message);
    return { error: e?.message };
  }
}

// Last-known ED data for cold-session responses: the raw payloads captured
// by the last browser-driven import (ed_imports) plus the D1 mirrors the
// cron jobs maintain (homeworks + ed_marks source='ed'). Lets the frontend
// keep rendering stale-but-real data instead of blocking on a reconnect.
export async function getEdSnapshot(env) {
  const db = env.school_data;
  if (!db) return null;
  const out: any = {};

  try {
    const row = await db.prepare("SELECT payload, created_at FROM ed_imports ORDER BY id DESC LIMIT 1").first();
    if (row?.payload) {
      const parsed = JSON.parse(row.payload);
      out.snapshot_at = row.created_at;
      out.payloads = parsed?.payloads ?? null;
      out.informations = parsed?.informations ?? null;
    }
  } catch { /* table may not exist yet */ }

  try {
    const row = await db.prepare("SELECT payload, created_at FROM ed_timetable WHERE id = 1").first();
    if (row?.payload) {
      const parsed = JSON.parse(row.payload);
      if (parsed?.semaineA) {
        out.timetable = parsed;
        out.timetable_at = row.created_at;
      }
    }
  } catch { /* ed_timetable may not exist yet */ }

  try {
    const { results } = await db.prepare(
      "SELECT id_devoir, date, title, subject, done, is_new, deleted, raw, last_changed FROM homeworks ORDER BY date LIMIT 400"
    ).all();
    if (results?.length) out.homeworks = results;
  } catch { /* homeworks table is created by the cron job */ }

  try {
    const { results } = await db.prepare(
      "SELECT mark_id, periode, matiere, titre, note, note_sur, coefficient, non_significatif, date, date_saisie, commentaire, classe_moyenne, classe_min, classe_max FROM ed_marks WHERE source = 'ed' ORDER BY date DESC LIMIT 300"
    ).all();
    if (results?.length) out.marks = results;
  } catch { /* ed_marks may be absent */ }

  return Object.keys(out).length ? out : null;
}
