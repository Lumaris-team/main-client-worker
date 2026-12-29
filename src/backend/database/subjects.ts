import { subjectGraphs } from "./graphs.js";
// Subjects & chapters API — backed by the `subjects_data` D1 database.
// subjects: subject_id, subject_name, ed_subject_id/code/name, comments,
//           tests_comments, ai_comments, methods
// chapters (lessons): lesson_id, lesson_name, lesson_description,
//           parents/childs_lessons_id, subject_id, body, raw_lessons,
//           raw_recorded_lessons, flashcards, tests, tests_results,
//           linked_files/quizlets/websites, is_method, is_yearly,
//           methods, tests_date, comments, ai_comments
// trash_chapters: chapters mirror + trashed_at — deleted chapters are moved
//           here (like tasks → trash_tasks) and auto-purged after 30 days
//           by crons-client-worker.

const SUBJECT_DEFAULTS = { methods: "[]" };
const CHAPTER_DEFAULTS = { is_method: 0, is_yearly: 0, lesson_scope: "chapter" };
const COURSE_DAY = /^\d{4}-\d{2}-\d{2}$/;

function validCourseDay(value) {
  const day = String(value || "").slice(0, 10);
  if (!COURSE_DAY.test(day)) return "";
  const date = new Date(`${day}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== day ? "" : day;
}

function todayCourseDay() {
  return new Date().toISOString().slice(0, 10);
}

export function parseCourseDays(value: unknown, fallbackDate = ""): Record<string, string> {
  let parsed = value;
  if (typeof value === "string") {
    try { parsed = JSON.parse(value); } catch { parsed = null; }
  }

  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    const courseMap = parsed as Record<string, unknown>;
    const entries = Object.entries(courseMap);
    const hasDateKey = entries.some(([key]) => validCourseDay(key));
    // "generated" = réservé au cours généré par l'IA — séparé des jours
    // datés qui contiennent le contenu importé / mis en forme.
    if (hasDateKey || typeof courseMap.legacy === "string" || typeof courseMap.generated === "string") {
      const days: Record<string, string> = {};
      for (const [key, content] of entries) {
        const day = validCourseDay(key);
        if (day && content != null) days[day] = typeof content === "string" ? content : JSON.stringify(content);
      }
      if (typeof courseMap.legacy === "string" && courseMap.legacy.trim()) days.legacy = courseMap.legacy;
      if (typeof courseMap.generated === "string" && courseMap.generated.trim()) days.generated = courseMap.generated;
      return days;
    }
  }

  const text = typeof value === "string" ? value : value == null ? "" : JSON.stringify(value);
  if (!text.trim()) return {};
  return { [validCourseDay(fallbackDate) || "legacy"]: text };
}

export function serializeCourseDays(value, fallbackDate = "") {
  const days = parseCourseDays(value, fallbackDate);
  return Object.keys(days).length ? JSON.stringify(days) : "";
}

export function normalizeFlashcards(value, lessonId) {
  let parsed = value;
  if (typeof value === "string") {
    try { parsed = JSON.parse(value); } catch { return null; }
  }
  const wrapper = Array.isArray(parsed) ? {} : parsed;
  const sourceCards = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.cards) ? parsed.cards : null;
  if (!sourceCards) return null;

  const cards = sourceCards.map((card, index) => {
    const item = card && typeof card === "object" && !Array.isArray(card) ? card : {};
    const front = String(item.front ?? item.question ?? "");
    const tags = Array.isArray(item.tags) ? item.tags : [];
    return {
      ...item,
      card_id: String(item.card_id || item.id || `lesson-${lessonId}-card-${index + 1}`),
      learn: String(item.learn ?? item.topic ?? tags[0] ?? ""),
      front,
      back: String(item.back ?? item.answer ?? ""),
      hint: String(item.hint ?? ""),
      ai_commentary: String(item.ai_commentary ?? item.ai_comment ?? item.commentary ?? ""),
    };
  });
  return { ...(wrapper && !Array.isArray(wrapper) ? wrapper : {}), cards };
}

async function normalizeChapterLearningData(db, rows) {
  const updates = [];
  for (const row of rows) {
    const normalizedBody = serializeCourseDays(row.body, row.session_date);
    if (normalizedBody && normalizedBody !== row.body) {
      row.body = normalizedBody;
      updates.push(db.prepare("UPDATE chapters SET body = ? WHERE lesson_id = ?").bind(normalizedBody, row.lesson_id));
    }

    const normalizedFlashcards = normalizeFlashcards(row.flashcards, row.lesson_id);
    if (normalizedFlashcards) {
      const serialized = JSON.stringify(normalizedFlashcards);
      if (serialized !== row.flashcards) {
        row.flashcards = serialized;
        updates.push(db.prepare("UPDATE chapters SET flashcards = ? WHERE lesson_id = ?").bind(serialized, row.lesson_id));
      }
    }
  }
  if (updates.length) await db.batch(updates);
  return rows;
}

// Subject-level extras (teacher expectations for the whole subject).
const SUBJECT_EXTRA_COLUMNS = [
  ["teacher_notes", "TEXT"],
  ["attachements_id", "TEXT"],
  ["is_foreign_language", "INTEGER DEFAULT 0"],
  ["foreign_language", "TEXT"],
  ["icon_id", "TEXT"],
  ["chapters_diagram", "INTEGER DEFAULT 0"],
  ["graphs", "TEXT NOT NULL DEFAULT '[]'"],
  ["has_calculator", "INTEGER DEFAULT 0"],
  ["has_converter", "INTEGER DEFAULT 0"],
  ["has_readings", "INTEGER DEFAULT 0"],
  ["exam_templates", "TEXT"],
  ["error_log", "TEXT"],
];
let subjectColumnsReady = false;

async function ensureSubjectColumns(db) {
  if (subjectColumnsReady) return;
  try {
    const { results } = await db.prepare("PRAGMA table_info(subjects)").all();
    const existing = new Set((results || []).map((r) => r.name));
    for (const [name, decl] of SUBJECT_EXTRA_COLUMNS) {
      if (!existing.has(name)) {
        await db.prepare(`ALTER TABLE subjects ADD COLUMN ${name} ${decl}`).run();
      }
    }
    columnCache.delete("subjects");
    subjectColumnsReady = true;
  } catch { /* Table creation may still be in progress. Retry on the next request. */ }
}

// Extra chapter columns added lazily — ALTER TABLE is cheap and idempotent.
const CHAPTER_EXTRA_COLUMNS = [
  ["session_date", "TEXT"],
  ["awaiting_evaluation", "INTEGER DEFAULT 0"],
  ["review_plan", "TEXT"],
  ["teacher_notes", "TEXT"],
  ["attachements_id", "TEXT"],
  ["mastery", "TEXT"],
  ["gaps", "TEXT"],
  ["diagram", "TEXT"],
  ["mind_card", "TEXT"],
  ["error_log", "TEXT"],
  ["definitions", "TEXT"],
  ["key_concepts", "TEXT"],
  ["translations", "TEXT"],
  ["lesson_scope", "TEXT DEFAULT 'chapter'"],
  ["evaluations", "TEXT"],
  ["is_book", "INTEGER DEFAULT 0"],
];
let chapterColumnsReady = false;

const columnCache = new Map();

export async function ensureChapterColumns(db) {
  if (chapterColumnsReady) return;
  const { results } = await db.prepare("PRAGMA table_info(chapters)").all();
  const existing = new Set((results || []).map((r) => r.name));
  for (const [name, decl] of CHAPTER_EXTRA_COLUMNS) {
    if (!existing.has(name)) {
      await db.prepare(`ALTER TABLE chapters ADD COLUMN ${name} ${decl}`).run();
    }
  }
  columnCache.delete("chapters");
  chapterColumnsReady = true;
}

async function tableColumns(db, table) {
  const key = `${db === undefined ? "" : ""}${table}`;
  if (!columnCache.has(key)) {
    try {
      const { results } = await db.prepare(`PRAGMA table_info(${table})`).all();
      columnCache.set(key, new Set((results || []).map((r) => r.name)));
    } catch {
      columnCache.set(key, new Set());
    }
  }
  return columnCache.get(key);
}

function pickFields(row, columns): any {
  const out: any = {};
  for (const [k, v] of Object.entries(row || {})) {
    if (columns.has(k) && v !== undefined) {
      out[k] = (v !== null && typeof v === "object") ? JSON.stringify(v) : v;
    }
  }
  return out;
}

async function maxId(db, table, column, optional = false) {
  try {
    const row = await db.prepare(`SELECT COALESCE(MAX(${column}), 0) AS m FROM ${table}`).first();
    return Number(row?.m) || 0;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (optional && /no such table:\s*`?trash_chapters`?/i.test(message)) return 0;
    throw error;
  }
}

async function nextSubjectId(db) {
  // Deleted subjects can still own chapters in trash. Never recycle their ids
  // while a chapter refers to them, or restoring that chapter would attach it
  // to an unrelated newly created subject.
  const ids = await Promise.all([
    maxId(db, "subjects", "subject_id"),
    maxId(db, "chapters", "subject_id"),
    maxId(db, "trash_chapters", "subject_id", true),
  ]);
  return Math.max(...ids) + 1;
}

// lesson_id must stay unique across chapters AND trash_chapters — a trashed
// id re-issued to a new chapter would collide on restore.
async function nextChapterId(db) {
  const ids = await Promise.all([
    maxId(db, "chapters", "lesson_id"),
    maxId(db, "trash_chapters", "lesson_id", true),
  ]);
  return Math.max(...ids) + 1;
}

// ---------- chapters trash ----------

const TRASH_CHAPTER_COLUMNS = `
  lesson_id INTEGER NOT NULL,
  lesson_name TEXT NOT NULL,
  lesson_description TEXT,
  parents_lessons_id TEXT,
  childs_lessons_id TEXT,
  subject_id INTEGER NOT NULL,
  ai_comments TEXT,
  comments TEXT,
  tests_date TEXT,
  body TEXT,
  raw_lessons TEXT,
  raw_recorded_lessons TEXT,
  flashcards TEXT,
  tests TEXT,
  tests_results TEXT,
  linked_files TEXT,
  linked_quizlets TEXT,
  linked_websites TEXT,
  is_method INTEGER,
  is_yearly INTEGER,
  methods TEXT,
  session_date TEXT,
  awaiting_evaluation INTEGER,
  review_plan TEXT,
  teacher_notes TEXT,
  attachements_id TEXT,
  mastery TEXT,
  gaps TEXT,
  diagram TEXT,
  mind_card TEXT,
  error_log TEXT,
  definitions TEXT,
  key_concepts TEXT,
  translations TEXT,
  lesson_scope TEXT,
  evaluations TEXT,
  is_book INTEGER,
  trashed_at TEXT
`;

let trashChapterReady = false;
async function ensureTrashChapterTable(db) {
  if (trashChapterReady) return;
  await db.prepare(`CREATE TABLE IF NOT EXISTS trash_chapters (${TRASH_CHAPTER_COLUMNS})`).run();
  // Mirror the lazy chapter columns so older trash_chapters rows keep every
  // field on restore.
  try {
    const { results } = await db.prepare("PRAGMA table_info(trash_chapters)").all();
    const existing = new Set((results || []).map((r) => r.name));
    for (const [name, decl] of CHAPTER_EXTRA_COLUMNS) {
      if (!existing.has(name)) {
        await db.prepare(`ALTER TABLE trash_chapters ADD COLUMN ${name} ${decl}`).run();
      }
    }
  } catch { /* trash_chapters may not exist yet */ }
  trashChapterReady = true;
}

// Moves a chapter row between chapters ↔ trash_chapters, keeping every
// column the target table has (objects are JSON-stringified like pickFields).
async function moveChapterRow(db, fromTable, toTable, lessonId, extraFields = {}) {
  const row = await db.prepare(`SELECT * FROM ${fromTable} WHERE lesson_id = ?`).bind(Number(lessonId)).first();
  if (!row) throw new Error(`Chapter ${lessonId} not found in ${fromTable}`);
  const { results } = await db.prepare(`PRAGMA table_info(${toTable})`).all();
  const cols = new Set((results || []).map((r) => r.name));
  const fields: any = {};
  for (const [k, v] of Object.entries({ ...row, ...extraFields })) {
    if (cols.has(k) && v !== undefined) {
      fields[k] = (v !== null && typeof v === "object") ? JSON.stringify(v) : v;
    }
  }
  const keys = Object.keys(fields);
  if (!keys.length) throw new Error("No writable fields to move");
  await db.batch([
    db.prepare(`INSERT INTO ${toTable} (${keys.join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`)
      .bind(...keys.map((k) => fields[k])),
    db.prepare(`DELETE FROM ${fromTable} WHERE lesson_id = ?`).bind(Number(lessonId)),
  ]);
  return fields;
}

async function insertRow(db, table, idCol, fields, defaults = {}) {
  const cols = await tableColumns(db, table);
  const clean = pickFields({ ...defaults, ...fields }, cols);
  clean[idCol] = fields[idCol];
  const keys = Object.keys(clean).filter((k) => cols.has(k));
  if (!keys.length) throw new Error("No writable fields provided");
  await db.prepare(`INSERT INTO ${table} (${keys.join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`)
    .bind(...keys.map((k) => clean[k])).run();
  return clean[idCol];
}

async function insertWithGeneratedId(db, table, idCol, fields, defaults, makeId) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const id = await makeId();
    try {
      await insertRow(db, table, idCol, { ...fields, [idCol]: id }, defaults);
      return id;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const idConflict = /unique constraint failed/i.test(message) &&
        (message.includes(`${table}.${idCol}`) || message.includes(`${table}."${idCol}"`));
      if (!idConflict || attempt === 4) throw error;
      // Another request claimed MAX(id)+1 after our read. Re-read and retry;
      // the D1 unique index keeps the losing request from overwriting data.
    }
  }
  throw new Error(`Could not allocate a unique ${idCol} for ${table}`);
}

export async function SubjectsFunction(env, subpath, method, body) {
  const db = env.subjects_data;
  if (!db) throw new Error("subjects_data D1 binding is not configured");
  const action = String(subpath || "").replace(/^\/+|\/+$/g, "") || "list";
  await ensureSubjectColumns(db);
  if (action.startsWith("graphs/")) return subjectGraphs(db, action, method, body);
  // Large collections are read on demand only, never on a dashboard or parent list.
  const publicColumns = async () => [...await tableColumns(db, "subjects")]
    .filter(name => name !== "graphs").map(name => '"' + String(name).replaceAll('"','""') + '"').join(", ");
  if (action.includes("chapter")) await ensureChapterColumns(db);

  switch (action) {
    case "list": {
      const subjects = (await db.prepare(`SELECT ${await publicColumns()} FROM subjects ORDER BY subject_id`).all()).results || [];
      let chapters = [];
      if (body?.subject_id !== undefined && body?.subject_id !== null && body?.subject_id !== "") {
        chapters = (await db.prepare("SELECT * FROM chapters WHERE subject_id = ? ORDER BY lesson_id")
          .bind(Number(body.subject_id)).all()).results || [];
      } else if (body?.all_chapters) {
        chapters = (await db.prepare("SELECT * FROM chapters ORDER BY subject_id, lesson_id").all()).results || [];
      }
      await normalizeChapterLearningData(db, chapters);
      await ensureTrashChapterTable(db);
      const trashChapters = (await db.prepare("SELECT * FROM trash_chapters ORDER BY trashed_at DESC, lesson_id DESC").all()).results || [];
      return { subjects, chapters, trash_chapters: trashChapters };
    }

    case "create-subject": {
      const fields = { ...(body?.fields || body || {}) };
      delete fields.subject_id;
      delete fields.graphs;
      const id = await insertWithGeneratedId(
        db, "subjects", "subject_id", fields, SUBJECT_DEFAULTS,
        () => nextSubjectId(db),
      );
      const row = await db.prepare(`SELECT ${await publicColumns()} FROM subjects WHERE subject_id = ?`).bind(id).first();
      return { created: true, subject: row };
    }

    case "update-subject": {
      const cols = await tableColumns(db, "subjects");
      const clean = pickFields(body?.fields || {}, cols);
      delete clean.subject_id;
      delete clean.graphs;
      const keys = Object.keys(clean);
      if (!keys.length) throw new Error("No writable fields provided");
      await db.prepare(`UPDATE subjects SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE subject_id = ?`)
        .bind(...keys.map((k) => clean[k]), Number(body?.subject_id)).run();
      const row = await db.prepare(`SELECT ${await publicColumns()} FROM subjects WHERE subject_id = ?`).bind(Number(body.subject_id)).first();
      return { updated: true, subject: row };
    }

    case "add-subject-error": {
      if (method !== "POST") throw new Error("Method not allowed");
      const subjectId = Number(body?.subject_id);
      if (!Number.isSafeInteger(subjectId) || subjectId <= 0) throw new Error("subject_id is invalid");
      const subject = await db.prepare("SELECT subject_id, error_log FROM subjects WHERE subject_id = ?")
        .bind(subjectId).first();
      if (!subject) throw new Error("Subject not found");
      const input = body?.error && typeof body.error === "object" && !Array.isArray(body.error) ? body.error : {};
      const text = (value, max) => String(value ?? "").trim().slice(0, max);
      const notion = text(input.notion, 240);
      const question = text(input.question, 2400);
      if (!notion) throw new Error("La notion est requise");
      if (!question) throw new Error("La description de l’erreur est requise");
      const date = validCourseDay(input.date) || todayCourseDay();
      const degree = ["legere", "moyenne", "forte"].includes(String(input.degree)) ? String(input.degree) : "moyenne";
      const lessonId = input.lesson_id === undefined || input.lesson_id === null || input.lesson_id === ""
        ? 0 : Number(input.lesson_id);
      if (!Number.isSafeInteger(lessonId) || lessonId < 0) throw new Error("lesson_id is invalid");
      let lessonName = "";
      if (lessonId > 0) {
        const chapter = await db.prepare("SELECT lesson_id, lesson_name FROM chapters WHERE lesson_id = ? AND subject_id = ?")
          .bind(lessonId, subjectId).first();
        if (!chapter) throw new Error("Le chapitre choisi n’appartient pas à cette matière");
        lessonName = String(chapter.lesson_name || "").slice(0, 240);
      }

      let previous: Record<string, any> = {};
      try {
        const parsed = typeof subject.error_log === "string" ? JSON.parse(subject.error_log || "{}") : subject.error_log;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) previous = parsed;
      } catch { /* start a clean log when the stored JSON is malformed */ }
      const errors = Array.isArray(previous.errors) ? previous.errors : [];
      const entry = {
        id: crypto.randomUUID(),
        notion,
        question,
        given: text(input.given, 2400),
        expected: text(input.expected, 2400),
        feedback: text(input.feedback, 2400),
        degree,
        difficulty: Number(input.difficulty) >= 1 && Number(input.difficulty) <= 5 ? Math.round(Number(input.difficulty)) : null,
        lesson_id: lessonId || null,
        lesson_name: lessonName,
        source: "manual",
        method: text(input.method, 120),
        date,
        last_seen: date,
        count: Math.max(1, Math.min(100, Math.round(Number(input.count) || 1))),
      };
      const next = { errors: [...errors, entry].slice(-150), updated_at: new Date().toISOString() };
      await db.prepare("UPDATE subjects SET error_log = ? WHERE subject_id = ?")
        .bind(JSON.stringify(next), subjectId).run();
      return { added: entry, errors: next.errors };
    }

    case "delete-subject-error": {
      if (method !== "POST") throw new Error("Method not allowed");
      const subjectId = Number(body?.subject_id);
      const errorId = String(body?.error_id || "").slice(0, 128);
      if (!Number.isSafeInteger(subjectId) || subjectId <= 0 || !errorId) throw new Error("Subject or error id is invalid");
      const subject = await db.prepare("SELECT subject_id, error_log FROM subjects WHERE subject_id = ?")
        .bind(subjectId).first();
      if (!subject) throw new Error("Subject not found");
      let previous: Record<string, any> = {};
      try {
        const parsed = typeof subject.error_log === "string" ? JSON.parse(subject.error_log || "{}") : subject.error_log;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) previous = parsed;
      } catch { /* malformed logs can still be cleared by a later valid write */ }
      const errors = Array.isArray(previous.errors) ? previous.errors : [];
      const nextErrors = errors.filter((entry) => String(entry?.id || "") !== errorId);
      if (nextErrors.length === errors.length) throw new Error("Error entry not found");
      await db.prepare("UPDATE subjects SET error_log = ? WHERE subject_id = ?")
        .bind(JSON.stringify({ errors: nextErrors, updated_at: new Date().toISOString() }), subjectId).run();
      return { deleted: true, errors: nextErrors };
    }

    case "delete-subject": {
      // Chapters are moved to the trash (restorable) instead of hard-deleted.
      await ensureTrashChapterTable(db);
      const { results: subjectChapters } = await db.prepare("SELECT lesson_id FROM chapters WHERE subject_id = ?")
        .bind(Number(body?.subject_id)).all();
      for (const c of subjectChapters || []) {
        await moveChapterRow(db, "chapters", "trash_chapters", c.lesson_id, { trashed_at: new Date().toISOString() });
      }
      await db.prepare("DELETE FROM subjects WHERE subject_id = ?").bind(Number(body?.subject_id)).run();
      return { deleted: true, subject_id: Number(body?.subject_id), chapters_trashed: (subjectChapters || []).length };
    }

    case "create-chapter": {
      const fields = { ...(body?.fields || body || {}) };
      delete fields.lesson_id;
      if (fields.subject_id === undefined || fields.subject_id === null || fields.subject_id === "") {
        throw new Error("subject_id is required for a chapter");
      }
      fields.subject_id = Number(fields.subject_id);
      if (fields.body !== undefined) {
        const sessionDate = validCourseDay(fields.session_date) || todayCourseDay();
        fields.body = serializeCourseDays(fields.body, sessionDate);
        if (fields.body && !fields.session_date) fields.session_date = sessionDate;
      }
      const id = await insertWithGeneratedId(
        db, "chapters", "lesson_id", fields, CHAPTER_DEFAULTS,
        () => nextChapterId(db),
      );
      const row = await db.prepare("SELECT * FROM chapters WHERE lesson_id = ?").bind(id).first();
      return { created: true, chapter: row };
    }

    case "update-chapter": {
      const cols = await tableColumns(db, "chapters");
      const clean = pickFields(body?.fields || {}, cols);
      delete clean.lesson_id;
      // Colonnes gérées par l'IA / le système — jamais inscriptibles par un
      // client (update-chapter) : error_log (journal des erreurs de l'élève),
      // mind_card, diagram, flashcards, definitions, key_concepts,
      // translations, mastery, gaps. Le worker les écrit via updateChapter()
      // en interne, pas par cet endpoint. (review_plan reste inscriptible :
      // le plan de révision est généré côté client.)
      for (const k of ["error_log", "mind_card", "diagram", "flashcards", "definitions", "key_concepts", "translations", "mastery", "gaps"]) delete clean[k];
      if (clean.subject_id !== undefined) clean.subject_id = Number(clean.subject_id);
      if (clean.body !== undefined || clean.session_date !== undefined) {
        const existing = await db.prepare("SELECT body, session_date FROM chapters WHERE lesson_id = ?")
          .bind(Number(body?.lesson_id)).first();
        if (!existing) throw new Error("Chapter not found");
        const fallbackDate = validCourseDay(clean.session_date ?? existing.session_date) || todayCourseDay();
        if (clean.body !== undefined) {
          clean.body = serializeCourseDays(clean.body, fallbackDate);
          if (clean.body && typeof (body?.fields || {}).body === "string") {
            const incoming = String((body?.fields || {}).body);
            let incomingParsed = null;
            try { incomingParsed = JSON.parse(incoming); } catch {}
            const isDateMap = incomingParsed && typeof incomingParsed === "object" &&
              !Array.isArray(incomingParsed) &&
              Object.keys(incomingParsed).some((key) => validCourseDay(key));
            if (!isDateMap) {
              const days = parseCourseDays(existing.body, existing.session_date);
              days[fallbackDate] = incoming;
              clean.body = JSON.stringify(days);
            }
          }
        } else if (clean.session_date) {
          const previousDate = validCourseDay(existing.session_date);
          const nextDate = validCourseDay(clean.session_date);
          const days = parseCourseDays(existing.body, previousDate);
          if (previousDate && nextDate && previousDate !== nextDate && days[previousDate] && !days[nextDate]) {
            days[nextDate] = days[previousDate];
            delete days[previousDate];
            clean.body = JSON.stringify(days);
          }
        }
      }
      const keys = Object.keys(clean);
      if (!keys.length) throw new Error("No writable fields provided");
      await db.prepare(`UPDATE chapters SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE lesson_id = ?`)
        .bind(...keys.map((k) => clean[k]), Number(body?.lesson_id)).run();
      const row = await db.prepare("SELECT * FROM chapters WHERE lesson_id = ?").bind(Number(body?.lesson_id)).first();
      return { updated: true, chapter: row };
    }

    case "delete-chapter": {
      // Soft delete — the chapter moves to trash_chapters (restorable for
      // 30 days, then purged by the daily cron).
      await ensureTrashChapterTable(db);
      const moved = await moveChapterRow(db, "chapters", "trash_chapters", body?.lesson_id, {
        trashed_at: new Date().toISOString(),
      });
      return { deleted: true, to: "trash_chapters", lesson_id: Number(body?.lesson_id), chapter: moved };
    }

    case "restore-chapter": {
      await ensureTrashChapterTable(db);
      const moved = await moveChapterRow(db, "trash_chapters", "chapters", body?.lesson_id);
      return { restored: true, from: "trash_chapters", lesson_id: Number(body?.lesson_id), chapter: moved };
    }

    case "purge-chapter": {
      await ensureTrashChapterTable(db);
      await db.prepare("DELETE FROM trash_chapters WHERE lesson_id = ?").bind(Number(body?.lesson_id)).run();
      return { purged: true, lesson_id: Number(body?.lesson_id) };
    }

    default:
      throw new Error(`Unknown subjects action: ${action}`);
  }
}
