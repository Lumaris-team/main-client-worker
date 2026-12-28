import { schoolData } from "./privacy.js";

/** Last useful ED data for fallback UI, read only from normalized mirrors. */
export async function getEdSnapshot(env: any) {
  const db = env.school_data;
  if (!db) return null;
  const out: any = {};

  try {
    const row = await db.prepare("SELECT payload, created_at FROM ed_timetable WHERE id = 1").first();
    if (row?.payload) {
      const payload = schoolData(JSON.parse(row.payload));
      if (payload?.semaineA || Array.isArray(payload?.raw)) {
        out.timetable = payload;
        out.timetable_at = row.created_at;
      }
    }
  } catch { /* the mirror may not exist yet */ }

  try {
    const { results = [] } = await db.prepare(
      "SELECT id_devoir, date, title, subject, done, is_new, deleted, raw, last_changed FROM ed_homeworks ORDER BY date LIMIT 400"
    ).all();
    if (results.length) out.homeworks = schoolData(results);
  } catch { /* the mirror may not exist yet */ }

  try {
    const { results = [] } = await db.prepare(
      "SELECT mark_id, periode, matiere, titre, note, note_sur, coefficient, non_significatif, date, date_saisie, commentaire, classe_moyenne, classe_min, classe_max FROM ed_marks WHERE source = 'ed' ORDER BY date DESC LIMIT 300"
    ).all();
    if (results.length) out.marks = schoolData(results);
  } catch { /* the mirror may not exist yet */ }

  return Object.keys(out).length ? out : null;
}
