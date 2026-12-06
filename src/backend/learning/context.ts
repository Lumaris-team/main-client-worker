// Workspace AI context — every learning AI call (except course
// plan/section/edit, which already carry the full source) is preceded by a
// context block built in two stages:
//
//   1. AI Search — semantic retrieval over the D1-backed instances
//      (lumaris-subjects / lumaris-learning / lumaris-timetable /
//      lumaris-school), filtered by lesson/subject metadata.
//   2. Fallback descriptors — when AI Search is unavailable or returns
//      nothing, the relevant chapter columns are assembled directly from
//      D1, per action, without duplicating what the prompt already embeds.
//
// The block is injected inside ai()/fastAI() via AsyncLocalStorage so every
// call site is covered without touching each prompt.

import { AsyncLocalStorage } from "node:async_hooks";
import { aiSearch } from "../ai_client.js";

// Set by LearningFunction around the action dispatch.
export const aiRequestCtx = new AsyncLocalStorage();

// Course generation / rewrite already receives the complete source material
// — searching the index there would only add noise and latency.
const SKIP_ACTIONS = new Set(["course-plan", "course-section", "edit-course"]);

// Per-action chapter columns for the descriptor fallback. Raw sources
// (raw_lessons, raw_recorded_lessons) are deliberately excluded everywhere:
// the generated course already distills them — including both would feed the
// model the same knowledge twice.
const ACTION_FIELDS = {
  synthesis: ["body", "diagram", "mind_card", "definitions", "key_concepts", "translations", "error_log", "mastery", "gaps"],
  ask: ["body", "definitions", "key_concepts", "error_log"],
  learn: ["body", "definitions", "key_concepts", "error_log", "mastery", "gaps"],
  "learn-debrief": ["body", "definitions", "key_concepts", "error_log", "mastery", "gaps"],
  "session-finish": ["body", "definitions", "key_concepts", "error_log"],
  "session-start": ["body", "definitions", "key_concepts", "error_log"],
  feedback: ["body", "definitions", "key_concepts", "error_log"],
  "ai-comment": ["body", "definitions", "teacher_notes"],
  "test-report": ["body", "definitions", "key_concepts", "error_log", "tests_results", "teacher_notes"],
  "ai-fill": ["teacher_notes", "definitions", "key_concepts"],
  activities: ["body", "key_concepts", "definitions"],
  flashcards: ["body", "key_concepts", "definitions"],
  "sync-flashcards": ["body", "flashcards", "key_concepts", "definitions"],
  "chapter-visuals": ["body", "mind_card", "diagram"],
  "chapter-definitions": ["body", "definitions", "key_concepts", "translations"],
};
const DEFAULT_FIELDS = ["body", "definitions", "key_concepts", "error_log"];

const FIELD_LABELS = {
  body: "COURS",
  diagram: "SCHÉMA (spec JSON)",
  mind_card: "CARTE MENTALE (spec JSON)",
  definitions: "DÉFINITIONS",
  key_concepts: "NOTIONS & VOCABULAIRE",
  translations: "TRADUCTIONS",
  error_log: "ERREURS DE L'ÉLÈVE",
  mastery: "MAÎTRISE",
  gaps: "LACUNES",
  teacher_notes: "NOTES DU PROF",
  tests: "ACTIVITÉS / TESTS",
  tests_results: "RÉSULTATS DE TESTS",
  flashcards: "FLASHCARDS",
};

// Actions whose prompts already embed the chapter dossier — the descriptor
// fallback then only adds what is missing (sessions, tasks, school marks).
const ACTION_LABELS = {
  synthesis: "synthèse de révision",
  ask: "question/réponse sur le chapitre",
  learn: "session d'apprentissage guidée",
  "learn-debrief": "bilan de session d'apprentissage",
  "session-finish": "fin de session",
  "session-start": "génération d'exercices",
  feedback: "correction de réponse",
  "ai-comment": "commentaire IA",
  "test-report": "rapport de test",
  "ai-fill": "remplissage de champs",
  activities: "génération d'activités",
  flashcards: "génération de flashcards",
  "sync-flashcards": "synchronisation de flashcards",
  "chapter-visuals": "carte mentale et schéma",
  "chapter-definitions": "lexique (définitions, notions, traductions)",
};

const INSTANCES = ["lumaris-subjects", "lumaris-learning", "lumaris-timetable", "lumaris-school"];
const MAX_CHUNKS = 10;
const MAX_CONTEXT_CHARS = 9000;
const FIELD_CLIP = 6000;
const CHAPTER_CLIP = 4000; // per field, per chapter in synthesis fallback
const MAX_DESCRIPTOR_CHARS = 16000;

const clip = (s, n) => {
  const t = String(s ?? "");
  return t.length > n ? `${t.slice(0, n)}\n[…truncated…]` : t;
};
const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

// ---------- AI Search ----------

function filtersFor(instance, { lessonId, subjectId, chapterId }): any {
  if (instance === "lumaris-subjects") {
    const f: any = {};
    if (lessonId) f.lesson = { $eq: String(lessonId) };
    else if (subjectId) f.subject = { $eq: String(subjectId) };
    return Object.keys(f).length ? f : null;
  }
  if (instance === "lumaris-learning") {
    const f: any = {};
    if (chapterId) f.chapter = { $eq: String(chapterId) };
    else if (subjectId) f.subject = { $eq: String(subjectId) };
    return Object.keys(f).length ? f : null;
  }
  if (instance === "lumaris-timetable") {
    const f: any = {};
    if (chapterId) f.chapter = { $eq: String(chapterId) };
    else if (subjectId) f.subject = { $eq: String(subjectId) };
    return Object.keys(f).length ? f : null;
  }
  // lumaris-school — marks/homeworks carry no numeric subject link; only a
  // subject name could filter, which is not stable enough. Search globally.
  return subjectId ? null : null;
}

async function searchInstances(env, { query, lessonId, subjectId, chapterId }) {
  const settled = await Promise.allSettled(INSTANCES.map(async (instance) => {
    const filters = filtersFor(instance, { lessonId, subjectId, chapterId });
    const res = await aiSearch(env, { instance, query, filters, topK: 6, threshold: 0.35 });
    return { instance, res };
  }));
  const chunks = [];
  for (const s of settled) {
    if (s.status !== "fulfilled") continue;
    const { instance, res } = s.value;
    if (!res?.ok || !Array.isArray(res.chunks)) continue;
    for (const c of res.chunks) {
      const text = String(c?.text || "").trim();
      if (!text) continue;
      chunks.push({ score: Number(c?.score) || 0, source: instance, item: c?.item?.key || "", text });
    }
  }
  return chunks.sort((a, b) => b.score - a.score);
}

// ---------- Descriptor fallback ----------

async function loadChapter(env, lessonId) {
  if (!env.subjects_data || !lessonId) return null;
  return await env.subjects_data
    .prepare("SELECT * FROM chapters WHERE lesson_id = ?")
    .bind(lessonId).first().catch(() => null);
}

function chapterBlock(ch, fields, perFieldClip = FIELD_CLIP) {
  const parts = [`### ${ch.lesson_name || `Chapitre ${ch.lesson_id}`} (lesson_id=${ch.lesson_id}, subject_id=${ch.subject_id})`];
  for (const f of fields) {
    const v = ch[f];
    if (v === undefined || v === null || v === "") continue;
    let text = typeof v === "string" ? v : JSON.stringify(v);
    if (!text.trim()) continue;
    parts.push(`--- ${FIELD_LABELS[f] || f} ---\n${clip(text, perFieldClip)}`);
  }
  return parts.join("\n");
}

async function recentSessions(env, { chapterId, subjectId, limit = 5 }) {
  if (!env.learning) return "";
  try {
    let sql = "SELECT chapter_name, activity_type, method, status, score, summary, created_at FROM learning_sessions WHERE status != 'discarded'";
    const binds = [];
    if (chapterId) { sql += " AND chapter_id = ?"; binds.push(chapterId); }
    else if (subjectId) { sql += " AND subject_id = ?"; binds.push(subjectId); }
    sql += " ORDER BY created_at DESC LIMIT ?";
    binds.push(limit);
    const rows = (await env.learning.prepare(sql).bind(...binds).all()).results || [];
    if (!rows.length) return "";
    return "--- SÉANCES RÉCENTES ---\n" + rows.map((r) =>
      `- ${r.created_at} · ${r.chapter_name} · ${r.activity_type}/${r.method} · score ${r.score ?? "?"} · ${clip(r.summary || "", 300)}`
    ).join("\n");
  } catch { return ""; }
}

async function descriptorContext(env, store, { lessonId, subjectId }) {
  const fields = ACTION_FIELDS[store.action] || DEFAULT_FIELDS;
  const blocks = [];

  if (store.action === "synthesis") {
    // Subject-wide (or global) review: one condensed block per chapter —
    // course + visuals + lexicon + errors + mastery, never the raw sources.
    if (!env.subjects_data) return "";
    const q = subjectId
      ? env.subjects_data.prepare("SELECT * FROM chapters WHERE subject_id = ? ORDER BY lesson_id LIMIT 14").bind(subjectId)
      : env.subjects_data.prepare("SELECT * FROM chapters ORDER BY subject_id, lesson_id LIMIT 14");
    const chapters = (await q.all().catch(() => ({ results: [] }))).results || [];
    for (const ch of chapters) blocks.push(chapterBlock(ch, fields, CHAPTER_CLIP));
  } else if (lessonId) {
    const ch = await loadChapter(env, lessonId);
    if (ch) blocks.push(chapterBlock(ch, fields));
  }

  // Sessions are cheap context for debrief/feedback-style actions.
  if (["learn-debrief", "session-finish", "test-report", "synthesis", "feedback"].includes(store.action)) {
    const s = await recentSessions(env, { chapterId: lessonId, subjectId });
    if (s) blocks.push(s);
  }

  const body = blocks.filter(Boolean).join("\n\n");
  return clip(body, MAX_DESCRIPTOR_CHARS);
}

// ---------- Entry point ----------

// Returns the context block to prepend to the prompt, or "".
// Memoized per request so multi-call actions search once.
export async function workspaceContext(env, prompt, store) {
  if (!store?.action || SKIP_ACTIONS.has(store.action)) return "";
  if (!store.ctxPromise) {
    store.ctxPromise = (async () => {
      const body = store.body || {};
      const lessonId = num(body.lesson_id ?? body.chapter_id);
      const subjectId = num(body.subject_id);
      const chapterId = lessonId;
      // Nothing to scope the search → no context (e.g. clean-lesson).
      if (!lessonId && !subjectId) return "";

      const chapter = lessonId ? await loadChapter(env, lessonId).catch(() => null) : null;
      const label = ACTION_LABELS[store.action] || store.action;
      const query = [
        `Contexte pour: ${label}`,
        chapter?.lesson_name ? `chapitre « ${chapter.lesson_name} »` : "",
        clip(String(prompt || ""), 500),
      ].filter(Boolean).join(" — ");

      let chunks = [];
      try {
        chunks = await searchInstances(env, { query, lessonId, subjectId, chapterId });
      } catch { chunks = []; }

      let block = "";
      if (chunks.length) {
        const picked = chunks.slice(0, MAX_CHUNKS);
        block = picked.map((c, i) =>
          `--- Extrait ${i + 1} [${c.source} · score ${c.score.toFixed(2)}] ---\n${clip(c.text, 1800)}`
        ).join("\n\n");
        block = clip(block, MAX_CONTEXT_CHARS);
      } else {
        // AI Search unavailable or empty → D1 descriptors.
        const desc = await descriptorContext(env, store, { lessonId, subjectId }).catch(() => "");
        if (desc) {
          block = `=== DESCRIPTEURS DU CHAPITRE/DOSSIER (recherche sémantique indisponible) ===\n${desc}`;
        }
      }
      if (!block) return "";
      return `=== CONTEXTE WORKSPACE (AI Search / dossier) ===\n${block}\n=== FIN CONTEXTE ===`;
    })();
  }
  return await store.ctxPromise;
}
