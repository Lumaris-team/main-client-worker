// Manual school marks — backed by the `ed_marks` table in the school_data D1.
// These are grades entered by hand in the workspace Notes tab; they complement
// the live ÉcoleDirecte feed (/api/ed/grades) and feed the local averages.
//
// Columns: mark_id, periode (trimestre1-3|semestre1-2|examen_blanc|annee),
// matiere, titre, note, note_sur, coefficient, non_significatif, date,
// date_saisie, classe_moyenne, classe_min, classe_max, commentaire

const PERIODS = new Set(["trimestre1", "trimestre2", "trimestre3", "semestre1", "semestre2", "examen_blanc", "annee"]);

const MARK_FIELDS = [
  "periode", "matiere", "titre", "note", "note_sur", "coefficient",
  "non_significatif", "date", "date_saisie",
  "classe_moyenne", "classe_min", "classe_max", "commentaire",
];

// source/is_new/signature are managed by the cron sync — they are absent
// from MARK_FIELDS so they can never be written through this API (a manual
// entry must not pose as an ED grade).

let marksTableReady = false;

async function ensureMarksTable(db) {
  if (marksTableReady) return;
  await db.prepare(`CREATE TABLE IF NOT EXISTS ed_marks (
    mark_id INTEGER NOT NULL,
    periode TEXT NOT NULL,
    matiere TEXT NOT NULL,
    titre TEXT,
    note TEXT NOT NULL,
    note_sur TEXT NOT NULL,
    coefficient TEXT,
    non_significatif BOOLEAN NOT NULL DEFAULT 0,
    date TEXT,
    date_saisie TEXT,
    classe_moyenne TEXT,
    classe_min TEXT,
    classe_max TEXT,
    commentaire TEXT,
    source TEXT,
    is_new BOOLEAN,
    signature TEXT
  )`).run();
  for (const col of ["source TEXT", "is_new BOOLEAN", "signature TEXT"]) {
    try { await db.prepare(`ALTER TABLE ed_marks ADD COLUMN ${col}`).run(); } catch { /* exists */ }
  }
  marksTableReady = true;
}

function cleanFields(body) {
  const out: any = {};
  for (const k of MARK_FIELDS) {
    if (body?.[k] !== undefined) out[k] = body[k];
  }
  return out;
}

function validate(fields, { partial = false } = {}) {
  if (!partial || fields.periode !== undefined) {
    if (!PERIODS.has(String(fields.periode))) {
      throw new Error(`periode invalide: ${fields.periode}`);
    }
  }
  if (!partial || fields.matiere !== undefined) {
    if (!String(fields.matiere ?? "").trim()) throw new Error("matiere requis");
  }
  if (!partial || fields.note !== undefined) {
    if (String(fields.note ?? "").trim() === "") throw new Error("note requise");
  }
  if (fields.non_significatif !== undefined) {
    fields.non_significatif = [true, 1, "1", "true"].includes(fields.non_significatif) ? 1 : 0;
  }
  for (const k of ["periode", "matiere", "titre", "note", "note_sur", "coefficient", "date", "date_saisie", "classe_moyenne", "classe_min", "classe_max", "commentaire"]) {
    if (fields[k] !== undefined && fields[k] !== null) fields[k] = String(fields[k]).trim();
  }
  return fields;
}

export async function EdMarksFunction(env, method, body) {
  const db = env.school_data;
  if (!db) throw new Error("school_data D1 binding is not configured");
  await ensureMarksTable(db);

  if (method === "GET") {
    const { results } = await db.prepare("SELECT * FROM ed_marks ORDER BY periode, date, mark_id").all();
    return { marks: results || [] };
  }

  if (method !== "POST") throw new Error(`Unsupported method: ${method}`);

  const action = String(body?.action || "create");
  switch (action) {
    case "create": {
      const fields = validate(cleanFields(body));
      if (fields.note_sur === undefined || fields.note_sur === "") fields.note_sur = "20";
      if (fields.coefficient === undefined || fields.coefficient === "") fields.coefficient = "1";
      if (fields.date_saisie === undefined || fields.date_saisie === "") {
        fields.date_saisie = new Date().toISOString().slice(0, 10);
      }
      fields.source = "manual";
      fields.is_new = 0;
      const row = await db.prepare("SELECT COALESCE(MAX(mark_id), 0) + 1 AS id FROM ed_marks").first();
      const id = Number(row?.id) || 1;
      const keys = Object.keys(fields);
      await db.prepare(`INSERT INTO ed_marks (mark_id, ${keys.join(", ")}) VALUES (?, ${keys.map(() => "?").join(", ")})`)
        .bind(id, ...keys.map((k) => fields[k])).run();
      const mark = await db.prepare("SELECT * FROM ed_marks WHERE mark_id = ?").bind(id).first();
      return { created: true, mark };
    }

    case "update": {
      const markId = Number(body?.mark_id);
      if (!Number.isInteger(markId)) throw new Error("mark_id requis");
      const fields = validate(cleanFields(body), { partial: true });
      const keys = Object.keys(fields);
      if (!keys.length) throw new Error("Aucun champ à mettre à jour");
      await db.prepare(`UPDATE ed_marks SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE mark_id = ?`)
        .bind(...keys.map((k) => fields[k]), markId).run();
      const mark = await db.prepare("SELECT * FROM ed_marks WHERE mark_id = ?").bind(markId).first();
      if (!mark) throw new Error("Note introuvable");
      return { updated: true, mark };
    }

    case "delete": {
      const markId = Number(body?.mark_id);
      if (!Number.isInteger(markId)) throw new Error("mark_id requis");
      await db.prepare("DELETE FROM ed_marks WHERE mark_id = ?").bind(markId).run();
      return { deleted: true, mark_id: markId };
    }

    default:
      throw new Error(`Unknown marks action: ${action}`);
  }
}
