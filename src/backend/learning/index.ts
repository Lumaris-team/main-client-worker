// Learning AI — course generation, flashcards, activities & feedback.
// Backed by `subjects_data` (chapters + generation_jobs) and Workers AI.

import { AsyncLocalStorage } from "node:async_hooks";
import { aiRun, aiTranscribe } from "../ai_client.js";
import {
  ensureChapterColumns, normalizeFlashcards, parseCourseDays, serializeCourseDays,
} from "../database/subjects.js";
import { queueEdHomeworkSync } from "../database/tasks.js";
import { aiRequestCtx, workspaceContext, searchInstances } from "./context.js";
import { logWarn, errMsg } from "../../log.js";

// Per-request set of AI providers that actually served a call — surfaced to
// the frontend as `ai_providers` so the UI can show which engine answered.
const aiProviders = new AsyncLocalStorage<Set<string>>();

// Provider label for a /run result: prefer the explicit provider field,
// otherwise infer from the model id (works with older ai-client deploys).
function providerLabel(res) {
  if (res?.provider) return ({
    openrouter:"OpenRouter", openai:"OpenAI", anthropic:"Claude", groq:"Groq", gemini:"Gemini", workers:"Workers AI",
  })[res.provider] || res.provider;
  const m = String(res?.model || "").toLowerCase();
  if (m.startsWith("@cf/")) return "Workers AI";
  if (m.includes("gemini")) return "Gemini";
  if (m) return "Groq";
  return null;
}

function noteProvider(res) {
  const name = providerLabel(res);
  if (name) aiProviders.getStore()?.add(name);
}

const MODEL = "@cf/openai/gpt-oss-120b";
const FALLBACK_MODEL = "@cf/openai/gpt-oss-20b";
// Fast model for remarks, corrections and Q&A — OSS 120B is reserved for
// initial lesson / training / test generation.
const FAST_MODEL = "@cf/meta/llama-3.2-3b-instruct";

const COMPONENTS = [
  "ShortTextInput", "LongTextInput", "NumberInput", "MathInput", "CodeInput",
  "SingleChoice", "MultipleChoice", "TrueFalse", "FillBlanks", "MatchingPairs",
  "DragSort", "CategorySort", "ImageLabeling", "HotspotSelection", "GraphPlotter",
  "DiagramBuilder", "TimelineBuilder", "AudioRecorder", "AudioPlayer",
  "DrawingBoard", "Flashcard", "ProofBuilder", "TableCompletion", "OrderingExercise",
  "ErrorCorrection",
];

// Display formats the frontends can render for AI-generated questions.
// Interactive formats reuse the activity component renderers; the display-only
// formats are presentation variants that still take a free-text answer.
const DISPLAY_FORMATS = ["RichText", "BigText", "DataTable", "Image"];

const COURSE_MATH_FORMAT = `MATHEMATICS FORMAT (standard LaTeX supported by KaTeX):
- Put every mathematical expression, formula, calculation and equation inside inline \\(...\\) or display \\[...\\] delimiters. Put display math on its own lines. Match every delimiter; never leave a raw or half-open math marker.
- Use proper grouped scripts: x_{n+1}, a^{n+1}, f_{k+1}; use \\frac{a}{b}, \\sqrt{x}, and parentheses/brackets that make the order unambiguous. Never approximate fractions, powers or indices with plain text or Unicode superscripts.
- Write number sets with blackboard bold when they denote sets: \\mathbb{N}, \\mathbb{Z}, \\mathbb{D}, \\mathbb{Q}, \\mathbb{R}, \\mathbb{C}; use \\in, \\notin, \\subseteq, \\cup, \\cap, \\forall and \\exists where needed. State the domain and conditions alongside the result.
- Use standard commands for functions, limits, derivatives, integrals, vectors and geometry: \\sin, \\cos, \\ln, \\lim_{x\\to a}, f'(x), \\frac{\\mathrm{d}f}{\\mathrm{d}x}, \\int_a^b f(x)\\,\\mathrm{d}x, \\vec{u}, \\overrightarrow{AB}. Put units in \\mathrm{...} and explanatory words in \\text{...}.
- Use braces for multi-character scripts, correct relation and operation symbols, and French decimal commas as 3{,}14. Keep one transformation per displayed equation when explaining a calculation, then state the result and its conditions.
- Preserve the source's mathematical meaning and assumptions exactly. Repair only clear OCR/typing damage; never invent missing values, hypotheses, equalities or proof steps.`;
const INTERACTIVE_FORMATS = new Set(COMPONENTS);
const QUESTION_FORMATS = [...DISPLAY_FORMATS, ...COMPONENTS];

const QUESTION_FORMAT_SPEC = `Each question MUST declare "format" — the display format the frontend renders — plus "question" (the prompt, markdown allowed) and "details" (format-specific data, {} when unused):
- RichText: rich markdown prompt (headings, lists, :::note/:::important/:::piege/:::exemple/:::formule/:::synthetise boxes, pipe tables, LaTeX \\(...\\)/\\[...\\]) — answer: plain string
- BigText: very large prompt (formula, definition, quote to memorize); optional details {"kicker":"..."} — answer: plain string
- DataTable: prompt built around a pipe table of data — answer: plain string
- Image: question about a figure; details {"image":"url or description","caption":"..."} — answer: plain string
- SingleChoice/MultipleChoice: details {"options":["..."]} — answer {"index":n} / {"indexes":[n,...]}
- TrueFalse: details {"statement":"...","justification":true|false} — "justification":true ONLY when a written justification is genuinely useful (conceptual trap, common mistake); answer {"value":true|false,"justification":"<text, only when asked>"}
- ShortTextInput/LongTextInput: details {"placeholder":"..."} — answer {"text":"..."}
- NumberInput: answer {"number":n} · MathInput: {"expression":"..."} · CodeInput: {"code":"..."}
- FillBlanks: prompt contains ___ blanks — answer {"blanks":["..."]}
- MatchingPairs (relier): details {"left":["..."],"right":["..."]} — answer {"pairs":[[leftIdx,rightIdx],...]}
- OrderingExercise/DragSort: details {"items":["..."]} — answer {"order":[indices in correct order]}
- CategorySort: details {"items":["..."],"categories":["..."]} — answer {"assignment":[categoryIndex per item]}
- TableCompletion (tableau): details {"headers":["..."],"rows":[["...",null,...]]} — answer {"cells":[[row,col,value],...]}
- TimelineBuilder: details {"events":[{"label":"...","date":"..."}]} — answer {"order":[eventIndexes]}
- ErrorCorrection: details {"text":"..."} — answer {"text":"corrected text"}
- ProofBuilder: details {"steps":["..."],"premises":["..."]} — answer {"order":[stepIndexes]}
- ImageLabeling: details {"image":"...","labels":["..."]} — answer {"regions":["..."]}
- HotspotSelection: details {"image":"...","points":[{"x":0-1,"y":0-1,"label":"..."}]} — answer {"selected":[pointIndexes]}
- GraphPlotter: details {"xLabel":"...","yLabel":"..."} — answer {"points":[[x,y]]}
- DiagramBuilder: details {"nodes":["..."]} — answer {"edges":[[from,to]]}
- AudioRecorder: details {"prompt":"...","maxSeconds":60} — answer {"recorded":true}
- AudioPlayer: details {"audio":"url","question":"..."} — answer {"text":"..."}
- DrawingBoard: details {"prompt":"..."} — answer {"drawing":"..."}
- Flashcard: details {"front":"...","back":"..."} — answer {"grade":"known|review"}
For interactive formats "answer" is the expected answer OBJECT shown above; for display formats it is the expected answer as a plain string.`;

// Formats whose expected answer is fully structured → graded locally with
// zero latency (exact comparison, no AI call). Everything else — free-text
// inputs, numeric/code input, audio, drawing, self-graded flashcards, error
// correction, and the display formats whose answer is a plain string — still
// needs the AI tutor and therefore keeps its correction latency.
const INSTANT_FORMATS = new Set([
  "SingleChoice", "MultipleChoice", "TrueFalse", "FillBlanks", "MatchingPairs",
  "DragSort", "OrderingExercise", "CategorySort", "TableCompletion",
  "TimelineBuilder", "ProofBuilder", "ImageLabeling", "HotspotSelection",
  "GraphPlotter", "DiagramBuilder",
]);

// Restricted format spec used when the user disables keyboard-input questions:
// every generated question must be instantly correctable, with the expected
// answer, hint and explanation fully determined at creation time.
const INSTANT_FORMAT_SPEC = `Each question MUST declare "format" — ONLY one of these instantly-gradable formats — plus "question" (the prompt, markdown allowed) and "details" (format-specific data, {} when unused):
- SingleChoice/MultipleChoice: details {"options":["..."]} — answer {"index":n} / {"indexes":[n,...]}
- TrueFalse: details {"statement":"...","justification":false} — answer {"value":true|false} — NEVER ask a written justification
- FillBlanks: prompt contains ___ blanks — answer {"blanks":["..."]}
- MatchingPairs (relier): details {"left":["..."],"right":["..."]} — answer {"pairs":[[leftIdx,rightIdx],...]}
- OrderingExercise/DragSort: details {"items":["..."]} — answer {"order":[indices in correct order]}
- CategorySort: details {"items":["..."],"categories":["..."]} — answer {"assignment":[categoryIndex per item]}
- TableCompletion (tableau): details {"headers":["..."],"rows":[["...",null,...]]} — answer {"cells":[[row,col,value],...]}
- TimelineBuilder: details {"events":[{"label":"...","date":"..."}]} — answer {"order":[eventIndexes]}
- ProofBuilder: details {"steps":["..."],"premises":["..."]} — answer {"order":[stepIndexes]}
- ImageLabeling: details {"image":"...","labels":["..."]} — answer {"regions":["..."]}
- HotspotSelection: details {"image":"...","points":[{"x":0-1,"y":0-1,"label":"..."}]} — answer {"selected":[pointIndexes]}
- GraphPlotter: details {"xLabel":"...","yLabel":"..."} — answer {"points":[[x,y]]}
- DiagramBuilder: details {"nodes":["..."]} — answer {"edges":[[from,to]]}
For these formats "answer" is the expected answer OBJECT shown above — it MUST be complete and unambiguous: the correction is computed instantly by exact comparison when the student answers, with no AI re-read.`;

// ---------- helpers ----------

// Chapter Q&A is persisted as one conversation per chapter
// ("chapter-<lesson_id>") so every question stays retrievable.
function chapterConversation(ch) {
  return {
    conversationId: `chapter-${ch.lesson_id}`,
    conversationName: ch.lesson_name || "Chapitre",
  };
}

// Prepend the workspace context block (AI Search chunks, or D1 descriptors
// when search is unavailable) resolved once per request via the ALS store.
async function withWorkspaceContext(env, prompt) {
  const store = aiRequestCtx.getStore();
  if (!store) return prompt;
  const block = await workspaceContext(env, prompt, store).catch(() => "");
  return block ? `${block}\n\n${prompt}` : prompt;
}

// AI preference contexts (settings → workspace → IA). Each learning action
// maps to one of the four configurable contexts; unknown actions fall back
// to "assistant".
const AI_CONTEXTS = {
  lesson: new Set(["course-plan", "course-section", "edit-course", "clean-lesson", "import-image", "ai-fill", "chapter-visuals", "chapter-definitions"]),
  revision: new Set(["flashcards", "sync-flashcards", "review-status", "review-log", "learn", "learn-debrief", "synthesis", "sessions"]),
  exercise: new Set(["activities", "feedback", "test-report", "ai-comment", "session-start", "session-resume", "session-answer", "session-checkpoint", "session-finish", "session-save", "session-discard"]),
  assistant: new Set(["ask", "assistant", "transcribe"]),
};

function aiContextFor(action) {
  for (const [ctx, set] of Object.entries(AI_CONTEXTS)) if (set.has(action)) return ctx;
  return "assistant";
}

function aiPlanOptions() {
  const store: any = aiRequestCtx.getStore();
  if (!store) return {};
  return { context: aiContextFor(store.action), userId: store.userId || null };
}

async function ai(env, prompt, maxTokens = 4000, conv = null) {
  prompt = await withWorkspaceContext(env, prompt);
  const plan = aiPlanOptions();
  let res = await aiRun(env, { model: MODEL, prompt, maxTokens, ...(conv || {}), ...plan });
  if (!res?.ok) res = await aiRun(env, { model: FALLBACK_MODEL, prompt, maxTokens, ...(conv || {}), ...plan });
  if (!res?.ok) throw new Error(res?.error || "AI request failed");
  noteProvider(res);
  return res.response || "";
}

async function fastAI(env, prompt, maxTokens = 1500, conv = null) {
  prompt = await withWorkspaceContext(env, prompt);
  const plan = aiPlanOptions();
  const res = await aiRun(env, { model: FAST_MODEL, prompt, maxTokens, ...(conv || {}), ...plan });
  if (!res?.ok) {
    // Fall back to the small OSS model if the fast one is unavailable
    const alt = await aiRun(env, { model: FALLBACK_MODEL, prompt, maxTokens, ...(conv || {}), ...plan });
    if (!alt?.ok) throw new Error(alt?.error || res?.error || "AI request failed");
    noteProvider(alt);
    return alt.response || "";
  }
  noteProvider(res);
  return res.response || "";
}

// Appel IA + parsing JSON tolérant : si la 1re réponse est inexploitable
// (tronquée ou malformée), une 2e passe demande un JSON compact.
async function aiJSON(env, prompt, maxTokens = 8000) {
  let raw = await ai(env, prompt, maxTokens);
  let parsed = extractJSON(raw);
  if (parsed == null) {
    raw = await ai(env,
      `${prompt}\n\nRAPPEL FINAL : réponds UNIQUEMENT avec le JSON demandé — compact, sans markdown, sans texte avant/après. Si la réponse risque d'être longue, raccourcis le résumé.`
    , Math.min(maxTokens + 2000, 12000));
    parsed = extractJSON(raw);
  }
  if (parsed == null) {
    logWarn("learning.ai_parse.empty", { context: "course_fields" });
  }
  return parsed;
}

// Referme un JSON tronqué : ajoute le guillemet manquant puis les
// accolades/crochets ouverts, de la plus interne à la plus externe.
function closeJSON(s) {
  const stack = [];
  const pairs = { "{": "}", "[": "]" };
  const opens = { "}": "{", "]": "[" };
  let inStr = false, esc = false;
  for (const c of s) {
    if (esc) { esc = false; continue; }
    if (c === "\\") { esc = true; continue; }
    if (c === '"') { inStr = !inStr; continue; }
    if (inStr) continue;
    if (c === "{" || c === "[") stack.push(c);
    else if (c === "}" || c === "]") {
      if (stack[stack.length - 1] === opens[c]) stack.pop();
    }
  }
  let out = s;
  if (inStr) out += '"';
  for (let i = stack.length - 1; i >= 0; i--) out += pairs[stack[i]];
  return out;
}

function extractJSON(text): any {
  if (!text) return null;
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fence ? fence[1] : text;
  const start = candidate.search(/[[{]/);
  if (start === -1) return null;
  // Scan avec pile : trouve la fin exacte du 1er objet/array équilibré.
  const stack = [];
  const opens = { "}": "{", "]": "[" };
  let inStr = false, esc = false, end = -1;
  for (let i = start; i < candidate.length; i++) {
    const c = candidate[i];
    if (esc) { esc = false; continue; }
    if (c === "\\") { esc = true; continue; }
    if (c === '"') { inStr = !inStr; continue; }
    if (inStr) continue;
    if (c === "{" || c === "[") stack.push(c);
    else if (c === "}" || c === "]") {
      if (stack[stack.length - 1] === opens[c]) stack.pop();
      if (!stack.length) { end = i; break; }
    }
  }
  if (end !== -1) {
    try { return JSON.parse(candidate.slice(start, end + 1)); } catch { return null; }
  }
  // JSON tronqué (maxTokens atteint) : on tente de le réparer en refermant
  // les structures ; si le dernier élément est incomplet on le coupe et on
  // re-essaie — un résumé partiel vaut mieux qu'une erreur.
  let repaired = closeJSON(candidate.slice(start));
  for (let attempt = 0; attempt < 12; attempt++) {
    try { return JSON.parse(repaired); } catch { /* on coupe plus court */ }
    const cut = repaired.lastIndexOf(",");
    if (cut <= start + 1) break;
    repaired = closeJSON(repaired.slice(0, cut));
  }
  return null;
}

// days.generated = cours généré par l'IA ; les autres clés (dates + legacy)
// = contenu importé / rédigé à la main. Les consommateurs IA utilisent le
// cours généré quand il existe, sinon tout le contenu disponible.
function generatedCourseText(days) {
  return String(days?.generated || "").trim();
}

function importedCourseText(days) {
  return Object.entries(days || {})
    .filter(([day]) => day !== "generated")
    .map(([day, content]) => content)
    .join("\n\n");
}

function aiCourseText(days) {
  return generatedCourseText(days) || importedCourseText(days);
}

function chapterSource(ch, opts: { includeCourse?: boolean; importedOnly?: boolean } = {}) {
  const includeCourse = opts.includeCourse !== false;
  const days = parseCourseDays(ch.body, ch.session_date);
  const generated = generatedCourseText(days);
  const imported = Object.entries(days)
    .filter(([day]) => day !== "generated")
    .map(([day, content]) => `=== COURSE ${day === "legacy" ? "(date inconnue)" : day} ===\n${content}`)
    .join("\n\n");
  // importedOnly (régénération) : les jours datés = contenu importé, le cours
  // généré est exclu. Sinon : le cours généré s'il existe, à défaut tout le
  // contenu rédigé.
  const course = !includeCourse ? ""
    : opts.importedOnly ? imported
    : generated ? `=== GENERATED COURSE ===\n${generated}` : imported;
  return [
    ch.teacher_notes && `=== TEACHER NOTES (how the teacher tests & her expectations) ===\n${ch.teacher_notes}`,
    ch.raw_lessons && `=== RAW LESSONS ===\n${ch.raw_lessons}`,
    ch.raw_recorded_lessons && `=== RECORDED LESSONS ===\n${ch.raw_recorded_lessons}`,
    course && `=== EXISTING COURSE ===\n${course}`,
  ].filter(Boolean).join("\n\n") || "";
}

function courseDayFor(ch) {
  const days = Object.keys(parseCourseDays(ch?.body, ch?.session_date))
    .filter((day) => /^\d{4}-\d{2}-\d{2}$/.test(day))
    .sort();
  const sessionDay = String(ch?.session_date || "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(sessionDay) ? sessionDay : days.at(-1) || todayStr();
}

function normalizedCards(cards, lessonId, sourceDate = "") {
  return normalizeFlashcards({
    cards: cards.map((card, index) => ({
      ...card,
      card_id: card?.card_id || crypto.randomUUID(),
      learn: card?.learn || card?.tags?.[0] || "",
      front: card?.front || card?.question || "",
      back: card?.back || card?.answer || "",
      hint: card?.hint || "",
      ai_commentary: card?.ai_commentary || card?.commentary || "",
      source_date: card?.source_date || sourceDate,
    })),
  }, lessonId)?.cards || [];
}

function truncate(text, max) {
  if (!text || text.length <= max) return text || "";
  return text.slice(0, max) + "\n[…truncated…]";
}

async function getChapter(env, lessonId) {
  return env.subjects_data.prepare("SELECT * FROM chapters WHERE lesson_id = ?").bind(Number(lessonId)).first();
}

async function getSubject(env, subjectId) {
  if (subjectId === undefined || subjectId === null || subjectId === "") return null;
  return env.subjects_data.prepare("SELECT * FROM subjects WHERE subject_id = ?").bind(Number(subjectId)).first();
}

// One-line factual descriptor of the subject injected into generation prompts
// so the model knows WHICH subject it is working on and its configured
// features (foreign language, tools…). Returns "" when unknown.
async function subjectContextLine(env, subjectId) {
  const s = await getSubject(env, subjectId);
  if (!s) return "";
  const name = String(s.subject_name || "").trim();
  if (!name) return "";
  const isFL = !!(Number(s.is_foreign_language) || s.is_foreign_language === true);
  const fl = String(s.foreign_language || "").trim();
  const feats = [];
  if (Number(s.chapters_diagram)) feats.push("chapter diagrams enabled");
  if (Number(s.has_calculator)) feats.push("calculator tool");
  if (Number(s.has_converter)) feats.push("unit converter tool");
  if (Number(s.has_readings)) feats.push("book readings feature");
  return `SUBJECT CONTEXT: this chapter belongs to the school subject "${name}"` +
    (isFL ? ` — it is a FOREIGN LANGUAGE subject${fl ? ` (target language: ${fl})` : ""}; keep target-language content in that language and provide translations where relevant` : "") +
    (feats.length ? ` — enabled features: ${feats.join(", ")}` : "") + ".";
}

async function updateChapter(env, lessonId, fields) {
  const keys = Object.keys(fields);
  if (!keys.length) return;
  await env.subjects_data.prepare(
    `UPDATE chapters SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE lesson_id = ?`
  ).bind(...keys.map((k) => fields[k]), Number(lessonId)).run();
}

async function getJob(env, jobId) {
  return env.subjects_data.prepare("SELECT * FROM generation_jobs WHERE job_id = ?").bind(Number(jobId)).first();
}

async function saveJob(env, jobId, fields) {
  const keys = Object.keys(fields);
  await env.subjects_data.prepare(
    `UPDATE generation_jobs SET ${keys.map((k) => `${k} = ?`).join(", ")}, updated_at = ? WHERE job_id = ?`
  ).bind(...keys.map((k) => fields[k]), new Date().toISOString(), Number(jobId)).run();
}

async function latestCourseJob(env, lessonId) {
  return env.subjects_data.prepare(
    "SELECT * FROM generation_jobs WHERE lesson_id = ? AND kind = 'course' ORDER BY job_id DESC LIMIT 1"
  ).bind(Number(lessonId)).first();
}

export async function insertGenerationJob(env, lessonId, payload) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const row = await env.subjects_data.prepare(
      "SELECT COALESCE(MAX(job_id), 0) + 1 AS id FROM generation_jobs"
    ).first();
    const jobId = Number(row?.id) || 1;
    const now = new Date().toISOString();
    try {
      await env.subjects_data.prepare(
        "INSERT INTO generation_jobs (job_id, lesson_id, kind, status, payload, created_at, updated_at) VALUES (?, ?, 'course', 'planned', ?, ?, ?)"
      ).bind(jobId, Number(lessonId), payload, now, now).run();
      return jobId;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const idConflict = /unique constraint failed/i.test(message) &&
        (message.includes("generation_jobs.job_id") || message.includes('generation_jobs."job_id"'));
      if (!idConflict || attempt === 4) throw error;
    }
  }
  throw new Error("Could not allocate a unique generation job id");
}

function sliceForSection(source, index, total) {
  if (!source) return "";
  const size = Math.ceil(source.length / Math.max(total, 1));
  const start = index * size;
  const end = index === total - 1 ? source.length : start + size;
  return source.slice(start, end);
}

// ---------- actions ----------

async function coursePlan(env, body) {
  const ch = await getChapter(env, body?.lesson_id);
  if (!ch) throw new Error("Chapter not found");
  const subjCtx = await subjectContextLine(env, ch.subject_id).catch(() => "");
  // Full regeneration: the old generated course is NOT source material WHEN
  // real imports exist (raw lessons / recordings) — otherwise the model just
  // rewrites its own previous additions. BUT the course body itself often IS
  // the imported content (imports can target « Cours — jour de la date »),
  // so it stays in the source whenever no raw lesson fields are filled.
  // En régénération, la source = UNIQUEMENT le contenu importé : leçons
  // brutes/enregistrées + jours datés du body (qui contiennent le texte
  // importé « mis en forme »). Le cours généré (clé "generated") est exclu —
  // l'ancien cours n'entre jamais dans la nouvelle génération.
  const regenerate = body?.regenerate === true;
  const hasRawLessons = !!(String(ch.raw_lessons || "").trim() || String(ch.raw_recorded_lessons || "").trim());
  const source = truncate(chapterSource(ch, {
    includeCourse: !regenerate || !hasRawLessons,
    importedOnly: regenerate,
  }), 45000);
  if (!source.trim()) throw new Error("No raw content to generate from — import a lesson first");

  // Optional "notions importantes" flagged by the user at build time.
  const keyConcepts = (Array.isArray(body?.key_concepts) ? body.key_concepts : String(body?.key_concepts || "").split(/[\n;,]+/))
    .map((s) => String(s || "").trim()).filter(Boolean).slice(0, 40);
  // Free-form remark for a full regeneration ("refais le cours en…", "ajoute…").
  const instructions = String(body?.instructions || "").trim().slice(0, 2000);

  const prompt = `You are an expert curriculum designer. ${subjCtx ? subjCtx + "\n" : ""}Below is the RAW source material for a school chapter (it may be messy OCR/notes — extract ALL information, miss nothing important).
${keyConcepts.length ? `\nThe teacher flagged these KEY CONCEPTS as especially important — every one MUST be explicitly covered by dedicated sections or key points:\n${keyConcepts.map((c) => `- ${c}`).join("\n")}\n` : ""}
${instructions ? `\nThe student requests this change for the regenerated course — shape the outline around it (dedicate sections or key points to it when relevant):\n« ${instructions} »\n` : ""}
Produce a detailed course outline as STRICT JSON only (no markdown, no commentary):
{"title": "<chapter title>", "sections": [{"title": "...", "goal": "what this section teaches", "key_points": ["...", "..."]}]}

Rules:
- 6 to 14 sections, ordered pedagogically (foundations → core → applications → synthesis).
- Each section must cover a distinct part of the source; together they must cover EVERYTHING present in it.
- LIMIT TO THE SOURCE: invent NO section, example, anecdote or concept that is not in the source material. Every section must map to content ACTUALLY present in the source — never plan a section for a topic the source does not cover. Structure and titles are yours; the content is not.
- If a title, goal or key point contains mathematics, use the same LaTeX notation and escape each backslash so the JSON remains valid.
- Respond with the JSON object only.`;

  const raw = await ai(env, `${prompt}\n\n=== SOURCE ===\n${source}`, 3000);
  const parsed = extractJSON(raw);
  const sections = Array.isArray(parsed?.sections) ? parsed.sections : null;
  if (!sections?.length) throw new Error("AI did not return a valid outline");

  // Reuse an unfinished course job if present, else create one.
  const existing = await latestCourseJob(env, body.lesson_id);
  const payload = JSON.stringify({
    outline: sections,
    done: sections.map(() => false),
    source_len: source.length,
    // Snapshot of the source at plan time — every section generates from the
    // SAME excerpt even after a regeneration has cleared the chapter body.
    source,
    regenerate,
    cleared: false,
    previous_body: regenerate ? String(ch.body || "") : "",
    key_concepts: keyConcepts,
    instructions: instructions || "",
    // User checkbox: may the AI build animated diagrams? The mind map is
    // ALWAYS built — only the schema is opt-in/out.
    with_diagram: body?.with_diagram !== false,
  });
  let jobId;
  if (existing && existing.status !== "done") {
    jobId = existing.job_id;
    await saveJob(env, jobId, { status: "planned", payload });
  } else {
    jobId = await insertGenerationJob(env, body.lesson_id, payload);
  }

  // Persist the user-flagged key concepts on the chapter (merged, deduped) so
  // they survive job resumes and feed the lexicon panel.
  if (keyConcepts.length) {
    try {
      let parsed = { notions: [], vocabulary: [] };
      try {
        const p = JSON.parse(ch.key_concepts || "{}");
        if (p && typeof p === "object") {
          parsed = {
            notions: Array.isArray(p.notions) ? p.notions : [],
            vocabulary: Array.isArray(p.vocabulary) ? p.vocabulary : [],
          };
        }
      } catch { /* keep default */ }
      const have = new Set(parsed.notions.map((n) => String(n?.term || "").toLowerCase()).filter(Boolean));
      for (const c of keyConcepts) {
        if (!have.has(c.toLowerCase())) {
          parsed.notions.push({ term: c, note: "Notion importante signalée par l'utilisateur" });
          have.add(c.toLowerCase());
        }
      }
      await updateChapter(env, body.lesson_id, { key_concepts: JSON.stringify(parsed) });
    } catch { /* key concepts are best-effort */ }
  }
  return { job_id: jobId, outline: sections };
}

async function courseSection(env, body) {
  const job = await getJob(env, body?.job_id);
  if (!job || job.kind !== "course") throw new Error("Course job not found");
  const payload = JSON.parse(job.payload || "{}");
  const sections = payload.outline || [];
  const i = Number(body?.index);
  if (!Number.isInteger(i) || i < 0 || i >= sections.length) throw new Error("Invalid section index");
  if (payload.done?.[i]) return { section: i, done: true, progress: progressOf(payload) };

  const ch = await getChapter(env, job.lesson_id);
  const subjCtx = await subjectContextLine(env, ch?.subject_id).catch(() => "");
  // Prefer the plan-time source snapshot: during a regeneration the chapter
  // body is cleared section by section, so re-reading it would shrink the
  // source for later sections. The snapshot already contains exactly the
  // material coursePlan decided is source (raw imports, plus the existing
  // course when it IS the imported content).
  const source = payload.source || chapterSource(ch);
  const excerpt = truncate(sliceForSection(source, i, sections.length), 30000);
  const prev = i > 0 ? sections[i - 1].title : "";
  const keyConcepts = Array.isArray(payload.key_concepts) ? payload.key_concepts : [];
  const instructions = String(payload.instructions || "").trim();

  const prompt = `You are writing a complete, exhaustive school course in markdown. ${subjCtx ? subjCtx + "\n" : ""}This is section ${i + 1}/${sections.length}: "${sections[i].title}".
Goal: ${sections[i].goal || "cover the topic thoroughly"}.
Key points to cover: ${(sections[i].key_points || []).join("; ") || "all relevant content"}.
${keyConcepts.length ? `Priority concepts the teacher flagged — each must be explicitly taught in this course: ${keyConcepts.join("; ")}.` : ""}
${instructions ? `The student's remark for this regeneration — apply it in this section where relevant: « ${instructions} »` : ""}
${prev ? `Previous section was: "${prev}" — continue coherently without repeating it.` : "This is the opening section."}

ABSOLUTE RULES — STRICT FIDELITY TO THE SOURCE:
- Write in the same language as the source material.
- OUTPUT = faithful restructuring of the excerpt ONLY. Every fact, definition, formula, date, name, example and remark MUST come from the excerpt. If a piece of information is not literally in the excerpt, it must NOT appear — not even implied, generalized or added "for context".
- FORBIDDEN additions: introductions, openings, conclusions, recaps ("en résumé", "pour conclure"), transitions ("passons à", "voyons maintenant"), learning objectives, motivational or contextual commentary, rhetorical questions, analogies, anecdotes, exercises, questions and corrigés — unless the excerpt itself contains them.
- PREFER THE SOURCE'S OWN WORDS: reuse its terms, phrases and sentences verbatim wherever possible. You MAY fix spelling mistakes, typos and garbled OCR/ASR words — correction is allowed ONLY to repair the text, NEVER to add, expand or complete information that is not already there.
- NO REPETITION: never restate the same idea twice in this section, and never re-teach content that belongs to another section — if the excerpt overlaps a neighbouring section, cover only your part.
- LENGTH IS BOUNDED BY THE EXCERPT: cover everything it contains, nothing more. Do not pad.
- Be pedagogically structured ONLY through formatting (##/### headings, lists, tables, ::: encadrés, LaTeX) — never through added prose.
- Output ONLY the section content in markdown (start with a ## heading). No preamble.

FORMAT CONTRACT (the frontend renders exactly this — follow it strictly):
- Headings ## / ###, paragraphs, **bold**, *italic*, \`inline code\`, - bullet lists (nest with 2-space indentation), 1. ordered lists, > blockquotes for remarks, --- alone on a line for a thematic break, - [ ] / - [x] for checklists.
- Pipe tables (| col | col | header + |---|---| separator) for comparisons, data tables, formula summaries — never fake tables with spaces.
${COURSE_MATH_FORMAT}
- Show calculation steps as numbered lists and put the final result in a :::formule encadré.
- Encadrés: wrap key content in :::type blocks on their own lines:
  :::note ... ::: (key fact to retain) · :::important / :::attention (crucial warning) · :::piege (common mistake) · :::exemple (worked example) · :::methode (step-by-step method) · :::formule (key formula) · :::synthetise (section synthesis)
  Use encadrés only where the source supports them — never :::question, never exercises, never corrigés: this is a course, not an assessment.
- Keep paragraphs short; prefer lists and encadrés over dense walls of text.`;

  const content = await ai(env, `${prompt}\n\n=== SOURCE EXCERPT ===\n${excerpt || source}`, 6000);
  if (!content.trim()) throw new Error("AI returned an empty section");

  // The model is asked to start with a ## heading AND we prepend one — strip
  // the leading heading from the content to avoid a duplicated title.
  const text = content.trim().replace(/^#{1,4}\s+[^\n]*\n+/, "");
  const header = `\n\n## ${sections[i].title}\n\n`;
  // Le cours généré vit dans la clé réservée "generated" — séparée des jours
  // datés qui contiennent le contenu importé / mis en forme. Une
  // régénération réinitialise UNIQUEMENT cette clé : le contenu importé est
  // préservé, l'ancien cours généré est écrasé.
  const prevDays = parseCourseDays(ch.body, ch.session_date);
  const days = payload.regenerate && !payload.cleared
    ? Object.fromEntries(Object.entries(prevDays).filter(([day]) => day !== "generated"))
    : prevDays;
  days.generated = `${days.generated || ""}${header}${text}\n`;
  const courseDay = courseDayFor(ch);
  await updateChapter(env, job.lesson_id, { body: serializeCourseDays(days, courseDay) });
  if (payload.regenerate && !payload.cleared) payload.cleared = true;

  payload.done[i] = true;
  const allDone = payload.done.every(Boolean);
  await saveJob(env, job.job_id, {
    status: allDone ? "done" : "running",
    payload: JSON.stringify(payload),
  });
  if (allDone) {
    // Course complete → mind map always; diagram when the user asked for
    // schemas at generation time OR when the chapter already has one (a
    // regeneration must REBUILD existing visuals, never silently drop them);
    // definitions always.
    const chRow = await getChapter(env, job.lesson_id).catch(() => null);
    const hasDiagram = !!(chRow?.diagram && String(chRow.diagram).trim() && String(chRow.diagram).trim() !== "null");
    try { await chapterVisuals(env, job.lesson_id, { diagram: payload.with_diagram !== false || hasDiagram }); } catch (e) { logWarn("learning.enrich.failed", { op: "visuals", lesson: job.lesson_id, error: errMsg(e) }); }
    try { await chapterLexicon(env, job.lesson_id); } catch (e) { logWarn("learning.enrich.failed", { op: "lexicon", lesson: job.lesson_id, error: errMsg(e) }); }
  }
  return { section: i, done: true, progress: progressOf(payload), status: allDone ? "done" : "running" };
}

// ---------- chapter visuals: mind_card (JSON mind map) + diagram (animated schema) ----------
// Both are stored as JSON TEXT on chapters.mind_card / chapters.diagram — never images.
// Inner text uses the exact course markup contract (markdown + ::: encadrés + LaTeX).

const MIND_CARD_SPEC = `MIND-MAP OUTPUT CONTRACT — produce ONE JSON object {"mind_card": <root node>}:

Node shape:
{"type":"root|frame|node|leaf|group","title":"short label","color":"#rrggbb or palette key (cyan|violet|blue|green|orange|pink|gray|red|yellow|teal)","fill":"solid|soft|none","border":"solid|dashed|dotted|none","text":"<course markup: markdown, lists, :::note/:::important/:::exemple/:::formule encadrés, LaTeX>","children":[<same node shape — nest as deep as the content needs>],"links":[{"from":<child index>,"to":<child index>,"label":"optional","arrow":"forward|back|both|none","curve":true|false}]}
- Exactly ONE node has type "root" (the chapter title). "frame" = big rounded container, "node" = idea box, "leaf" = small detail pill, "group" = thematic cluster.
- MIRROR THE COURSE STRUCTURE: root = chapter, first-level children = the course's ## sections IN ORDER, deeper levels = that section's ### subsections and key ideas. Do not invent branches that are not in the course.
- "links" connect CHILDREN of the same node by their index in "children" (0-based). Use them sparingly for real cross-relations.
- "text" uses the SAME markup as the course body — the frontend renders it with the course renderer. Keep each node's text SHORT: a definition, a formula, a step — never a paragraph.
- EVERY node MUST have a short, meaningful "title" — never empty, never a generic label like "Suite" or "Divers".

SEMANTIC COLOR LEGEND — color encodes MEANING, never decoration. A student must guess a node's role from its color alone:
- "blue"   = définition / notion
- "green"  = exemple / application
- "violet" = formule / méthode / procédure
- "orange" = étape / chronologie / processus
- "red"    = attention / piège / erreur fréquente
- "teal"   = notion clé / idée centrale
- "pink"   = fait / date / donnée
- "yellow" = à retenir / synthèse
- "gray"   = structure / regroupement (groups & frames)
- "cyan"   = root ONLY
The SAME meaning always gets the SAME color across the whole map — never rainbow the map for looks. Nodes without a semantic role use their section's dominant color or gray. "fill":"soft" everywhere ("solid" at most ONCE, on the single most important node); "border":"solid" for node/leaf ("none" allowed for leaf pills); group/frame keep their structural style.
Encadrés inside "text": :::important / :::piege ONLY when the course flags a real warning or common mistake; :::exemple for genuine examples; :::formule for formulas; :::note at most once per branch — never decorative.`;

const DIAGRAM_SPEC = `DIAGRAM OUTPUT CONTRACT — produce ONE JSON object {"diagram": <figure>|null}:

Figure shape:
{"width":1000,"height":640,"nodes":[{"id":"a1","kind":"box|circle|diamond|pill|icon|atom|tube|beaker|flask","x":0.08,"y":0.15,"w":0.2,"h":0.13,"title":"...","text":"<course markup>","color":"#rrggbb or palette key","fill":"solid|soft|none","border":"solid|dashed|dotted|none","tag":"A","icon":"book|bolt|target|clock|users|warning|check|star|brain|link|flask|microscope|dna|magnet|none"}],"edges":[{"from":"a1","to":"a2","label":"...","arrow":"forward|back|both|none","style":"straight|curve|orthogonal","animated":true,"duration":1.4,"color":"#rrggbb or palette key"}],"labels":[{"id":"l1","x":0.5,"y":0.08,"text":"...","tag":"B","style":"chip|banner"}]}
- x/y/w/h are NORMALIZED 0..1 fractions of the canvas — the renderer scales responsively. Nodes must not overlap; leave margins.
- "tag" assigns a short letter/id (A, B, C…) to nodes or floating labels so exercises/quizzes can reference them. Tag the elements a student would be asked about.
- "edges" animate on render (draw-on + flowing dash). Use "animated":true on the main flow arrows — EXCEPT for molecular bonds (see below).

SCIENTIFIC FIGURES — for science chapters, build a REAL scientific figure, not a generic flowchart:
- MOLÉCULE / schéma de Lewis / réaction : atoms = nodes kind "atom" (or "circle") titled with the element symbol (H, C, O, N, Cl…) and colored per element convention (H white/gray, O red, N blue, C dark, Cl green); bonds = edges with "arrow":"none","style":"straight","animated":false — one edge per bond, put the bond order in the edge "label" ("simple", "double", "triple") or draw parallel edges for double/triple bonds.
- CELLULE / anatomie / organe : organelles and parts = nodes ("circle" for rounded parts like nucleus/membrane, "box" otherwise) with "tag" letters; names go in node "title" or the "labels" list — exactly like a labeled textbook diagram.
- MONTAGE EXPÉRIMENTAL / TP / protocole : apparatus = kind "tube" (tube à essai), "beaker" (bécher), "flask" (erlenmeyer/ballon), "box" (support, étuve, balance); reagents, steps and measurements = labeled nodes/edges along the procedure.
- SCHÉMA DE PHYSIQUE / CHIMIE / SVT générique : components and flows as nodes/edges, tags on the parts students must identify.
- Pick the figure TYPE that fits the content BEST among: molecule, cell/anatomy, lab setup, process flow, cycle, hierarchy, comparison, timeline, cause→effect. A labeling/anatomy figure MUST use tags on the parts and matching tags on the labels list.
- The figure must teach ONE concrete thing from THIS chapter (its molecule, cell, experiment or mechanism) — never a generic decoration. If nothing in the course genuinely benefits from a visual, return "diagram": null.`;

async function chapterVisuals(env, lessonId, opts: { diagram?: boolean; update?: boolean } = {}) {
  const wantDiagram = opts.diagram !== false;
  const ch = await getChapter(env, lessonId);
  if (!ch) throw new Error("Chapter not found");
  const days = parseCourseDays(ch.body, ch.session_date);
  const course = (aiCourseText(days) || "").slice(0, 32000);
  const source = truncate(chapterSource(ch), 16000);
  if (!course.trim() && !source.trim()) throw new Error("No course content to visualize");

  // Mode actualisation (post-import) : les visuels existants sont fournis au
  // modèle pour être mis à jour — branches conservées si toujours valides,
  // ajustées si le contenu a changé, nouvelles branches pour les notions
  // ajoutées — au lieu d'une régénération complète à chaque import.
  const incremental = opts.update === true;
  const clipJson = (v, n = 12000) => {
    try {
      const s = typeof v === "string" ? v : JSON.stringify(v);
      return s && s !== "null" ? (s.length > n ? s.slice(0, n) + "…" : s) : "";
    } catch { return ""; }
  };
  const existingMind = incremental ? clipJson(ch.mind_card) : "";
  const existingDiag = incremental ? clipJson(ch.diagram) : "";

  const subjCtx = await subjectContextLine(env, ch.subject_id).catch(() => "");
  const context = `=== COURSE ===\n${course || "(not generated yet)"}\n\n=== RAW SOURCE ===\n${source || "(none)"}`;
  const fields: any = {};
  const updated: string[] = [];
  const subjLine = subjCtx ? `${subjCtx}\n` : "";
  const updateRule = (what) => `- UPDATE MODE: an existing ${what} is provided below — return the COMPLETE updated version: keep every element still valid and correctly placed, adjust what the new content changed, ADD elements for genuinely new content, REMOVE only what was deleted. Do not rebuild from scratch when updating is enough.`;

  // 1) Mind map — ALWAYS generated, dedicated call so the JSON is not truncated.
  try {
    const prompt = `You are a visual-learning designer. ${subjLine}Below is a school chapter's generated course (and its raw source). Build a mind map that helps the student MEMORIZE the content.

${MIND_CARD_SPEC}

Rules:
- Everything in French (or the course's language).
- Colors, fills, borders, encadrés and titles follow the SEMANTIC COLOR LEGEND — meaning first, aesthetics never.
- Respond with STRICT JSON only: {"mind_card":{...}}
${existingMind ? `\n${updateRule("mind map")}\n\n=== EXISTING MIND MAP ===\n${existingMind}` : ""}

${context}`;
    const parsed = extractJSON(await ai(env, prompt, 14000));
    const spec = parsed?.mind_card;
    if (spec && typeof spec === "object") {
      fields.mind_card = JSON.stringify(spec);
      updated.push("mind_card");
    }
  } catch { /* mind map failure must not block the diagram */ }

  // 2) Animated diagram — only when the user asked for schemas.
  if (wantDiagram) {
    try {
      const prompt = `You are a visual-learning designer. ${subjLine}Below is a school chapter's generated course (and its raw source). Build ONE scientific/educational figure that helps the student MEMORIZE the content.

${DIAGRAM_SPEC}

Rules:
- Everything in French (or the course's language).
- Respond with STRICT JSON only: {"diagram":{...}|null}
${existingDiag ? `\n${updateRule("diagram")}\n\n=== EXISTING DIAGRAM ===\n${existingDiag}` : ""}

${context}`;
      const parsed = extractJSON(await ai(env, prompt, 8000));
      // Écrasant : un "diagram":null explicite de l'IA EFFACE l'ancien schéma
      // (plus de visual obsolète qui survit à une régénération).
      if (parsed && "diagram" in parsed) {
        fields.diagram = parsed.diagram && typeof parsed.diagram === "object"
          ? JSON.stringify(parsed.diagram) : null;
        updated.push("diagram");
      }
    } catch { /* diagram is optional */ }
  } else if (ch.diagram) {
    // Schemas disabled → drop any previously generated diagram.
    fields.diagram = null;
    updated.push("diagram");
  }

  if (!updated.length) throw new Error("AI did not return visuals");
  await updateChapter(env, lessonId, fields);
  return { updated };
}

function progressOf(payload) {
  const done = (payload.done || []).filter(Boolean).length;
  const total = (payload.done || []).length;
  return { done, total };
}

// Extract the chapter lexicon from the built course — definitions, key
// concepts/vocabulary and translations — stored as JSON on
// chapters.definitions / chapters.key_concepts / chapters.translations.
// Empty results leave the column untouched (frontend hides empty sections).
async function chapterLexicon(env, lessonId) {
  const ch = await getChapter(env, lessonId);
  if (!ch?.body?.trim()) return { skipped: true };
  const days = parseCourseDays(ch.body, ch.session_date);
  const courseText = aiCourseText(days).slice(0, 30000);
  if (!courseText.trim()) return { skipped: true };

  // Existing key concepts (user-flagged entries must be preserved).
  let existingKC = { notions: [], vocabulary: [] };
  try {
    const p = JSON.parse(ch.key_concepts || "{}");
    if (p && typeof p === "object") {
      existingKC = {
        notions: Array.isArray(p.notions) ? p.notions : [],
        vocabulary: Array.isArray(p.vocabulary) ? p.vocabulary : [],
      };
    }
  } catch { /* keep default */ }

  // Foreign-language subject → translations are mandatory, not optional.
  let isForeignLanguage = false;
  try {
    const subj = await getSubject(env, ch.subject_id);
    isForeignLanguage = !!(subj && (Number(subj.is_foreign_language) || subj.is_foreign_language === true));
  } catch { /* best-effort */ }
  const trRule = isForeignLanguage
    ? `- translations : cette matière est une LANGUE ÉTRANGÈRE — extrais OBLIGATOIREMENT le vocabulaire du cours avec ses traductions (max 120 termes, langue = langue du cours). Ne renvoie JAMAIS {"items":[]} si le cours contient du vocabulaire.`
    : `- translations : UNIQUEMENT si le cours porte sur une langue étrangère ou contient du vocabulaire à traduire — sinon renvoie {"items":[]} VIDE. Ne mets JAMAIS de traduction ni de contenu inutile : une section sans objet doit rester vide.`;

  const subjCtx = await subjectContextLine(env, ch.subject_id).catch(() => "");
  const prompt = `Tu es un annotateur pédagogique.${subjCtx ? ` ${subjCtx}` : ""} À partir du cours ci-dessous, extrais le lexique à mémoriser.

Réponds UNIQUEMENT avec ce JSON strict :
{"definitions":[{"term":"le terme","definition":"définition concise","example":"exemple court optionnel","kind":"definition|vocabulaire|notion|formule"}],
 "key_concepts":{"notions":[{"term":"notion importante","note":"pourquoi elle compte, court"}],"vocabulary":[{"term":"mot ou expression","definition":"sens dans ce cours"}]},
 "translations":{"language":"langue concernée ou null","items":[{"term":"terme","translation":"traduction"}]}}

Règles :
- definitions : chaque terme à mémoriser, formulation exacte du cours, max 40, triées par importance. "definition" en markup léger (markdown, \`code\`, LaTeX pour les formules).
- key_concepts : les NOTIONS IMPORTANTES et le VOCABULAIRE du cours. Conserve les entrées existantes ci-dessous (ajoute sans dupliquer, juge par le sens) : ${JSON.stringify(existingKC).slice(0, 6000)}
${trRule}
- JSON uniquement, rien d'autre.`;

  const parsed: any = extractJSON(await fastAI(env, `${prompt}\n\n=== COURS ===\n${courseText}`, 9000));
  if (!parsed || typeof parsed !== "object") return { error: "AI returned no lexicon" };
  const fields: Record<string, string> = {};
  const now = new Date().toISOString();

  const defs = (Array.isArray(parsed?.definitions) ? parsed.definitions : [])
    .filter((d) => d && String(d.term || "").trim())
    .slice(0, 60)
    .map((d) => ({
      term: String(d.term).slice(0, 200),
      definition: String(d.definition || "").slice(0, 1200),
      example: String(d.example || "").slice(0, 500) || undefined,
      kind: ["definition", "vocabulaire", "notion", "formule"].includes(d.kind) ? d.kind : "definition",
    }));
  if (defs.length) fields.definitions = JSON.stringify({ definitions: defs, generated_at: now });

  // key_concepts : merge AI output with preserved user entries, dedupe by term.
  const kc = parsed?.key_concepts && typeof parsed.key_concepts === "object" ? parsed.key_concepts : {};
  const mergeList = (aiList, existingList) => {
    const seen = new Set();
    const out = [];
    for (const item of [...(Array.isArray(existingList) ? existingList : []), ...(Array.isArray(aiList) ? aiList : [])]) {
      const term = String(item?.term || "").trim().slice(0, 200);
      if (!term) continue;
      const key = term.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ term, ...(item?.note ? { note: String(item.note).slice(0, 300) } : {}), ...(item?.definition ? { definition: String(item.definition).slice(0, 800) } : {}) });
    }
    return out.slice(0, 80);
  };
  const notions = mergeList(kc.notions, existingKC.notions);
  const vocabulary = mergeList(kc.vocabulary, existingKC.vocabulary);
  if (notions.length || vocabulary.length) {
    fields.key_concepts = JSON.stringify({ notions, vocabulary, generated_at: now });
  }

  // translations : only when the course actually needs them — else clear stale data.
  const tr = parsed?.translations && typeof parsed.translations === "object" ? parsed.translations : {};
  const trItems = (Array.isArray(tr.items) ? tr.items : [])
    .map((t) => ({ term: String(t?.term || "").trim().slice(0, 200), translation: String(t?.translation || "").trim().slice(0, 300) }))
    .filter((t) => t.term && t.translation)
    .slice(0, 120);
  fields.translations = trItems.length
    ? JSON.stringify({ language: tr.language ? String(tr.language).slice(0, 60) : null, items: trItems, generated_at: now })
    : "";

  await updateChapter(env, lessonId, fields);
  return { definitions: defs.length, notions: notions.length, vocabulary: vocabulary.length, translations: trItems.length };
}

async function courseStatus(env, body) {
  const jobId = body?.job_id;
  const lessonId = body?.lesson_id;
  let job = jobId ? await getJob(env, jobId) : await latestCourseJob(env, lessonId);
  if (!job) return { job: null };
  const payload = JSON.parse(job.payload || "{}");
  // source/previous_body can be tens of KB — keep them server-side only.
  const { source: _src, previous_body: _prev, ...publicPayload } = payload;
  return {
    job: { ...job, payload: publicPayload },
    progress: progressOf(payload),
    can_restore: typeof payload.previous_body === "string" && payload.previous_body.trim().length > 0,
  };
}

// Restore the course body archived by a regeneration job.
async function courseRestore(env, body) {
  const job = body?.job_id ? await getJob(env, body.job_id) : await latestCourseJob(env, body?.lesson_id);
  const payload = JSON.parse(job?.payload || "{}");
  const previous = typeof payload.previous_body === "string" ? payload.previous_body : "";
  if (!job || !previous.trim()) throw new Error("Aucune version précédente du cours à restaurer");
  await updateChapter(env, job.lesson_id, { body: previous });
  return { restored: true };
}

async function flashcards(env, body) {
  const ch = await getChapter(env, body?.lesson_id);
  if (!ch) throw new Error("Chapter not found");
  const source = truncate(chapterSource(ch), 40000);
  if (!source.trim()) throw new Error("No content to make flashcards from");

  // Optional focus: generate cards ONLY around weak notions (lacunes).
  const focus = String(body?.focus || "").trim().slice(0, 2000);
  const focusBlock = focus ? `\nPRIORITY TARGET — the student is weak on these notions, EVERY card must cover them: ${focus}\n` : "";
  const subjCtx = await subjectContextLine(env, ch.subject_id).catch(() => "");
  // Nombre de cartes proportionné à la quantité de matière — plus de minimum
  // fixe : une courte leçon n'a pas besoin de 15 cartes.
  const perCard = 350;
  const targetCards = Math.max(4, Math.min(45, Math.round(source.length / perCard)));
  const prompt = `You are an expert flashcard designer.${subjCtx ? ` ${subjCtx}` : ""} From the course material below, create EVERY flashcard needed to memorize it — miss nothing: definitions, formulas, dates, names, mechanisms, comparisons, exceptions.${focusBlock}

Respond with STRICT JSON only:
{"flashcards": [{"learn": "notion or skill this card teaches", "front": "question or cloze (use ___ for hidden parts)", "back": "complete answer", "hint": "short optional clue", "ai_commentary": "brief pedagogical note about the key idea or common trap", "tags": ["topic"], "difficulty": "easy|medium|hard", "kind": "qa|cloze|reverse|formula|concept"}]}

Rules:
- Cover ALL sections and ALL key facts of the source.
- Vary kinds: question/answer, cloze deletion, reversed (definition → term), formulas, comprehension ("why is X true?").
- Every card must include learn, front, back, hint and ai_commentary. Use an empty hint only when no useful clue exists.
- CARD COUNT MUST FIT THE MATERIAL: aim for about ${targetCards} cards — roughly one per ${perCard} characters of source. A short lesson gets few cards, a rich course gets many. Never pad with trivial cards and never skip key facts to hit a number. No duplicates.
- JSON only, no markdown.`;

  const raw = await ai(env, `${prompt}\n\n=== COURSE ===\n${source}`, 8000);
  const parsed = extractJSON(raw);
  const generated = Array.isArray(parsed?.flashcards) ? parsed.flashcards : (Array.isArray(parsed) ? parsed : null);
  if (!generated?.length) throw new Error("AI did not return valid flashcards");
  const cards = normalizedCards(generated, ch.lesson_id, courseDayFor(ch));

  // append=true → merge into existing cards (dedup by front) instead of replacing.
  if (body?.append) {
    const previous = normalizeFlashcards(ch.flashcards, ch.lesson_id);
    const existing = previous?.cards || [];
    const seen = new Set(existing.map((c) => String(c?.front || "").trim().toLowerCase()).filter(Boolean));
    const fresh = cards.filter((c) => {
      const k = String(c?.front || "").trim().toLowerCase();
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    const merged = [...existing, ...fresh];
    await updateChapter(env, body.lesson_id, { flashcards: JSON.stringify({ ...(previous || {}), cards: merged, generated_at: new Date().toISOString() }) });
    try { await chapterVisuals(env, body.lesson_id); } catch (e) { logWarn("learning.enrich.failed", { op: "visuals", lesson: body.lesson_id, error: errMsg(e) }); }
    return { count: merged.length, added: fresh.length };
  }

  await updateChapter(env, body.lesson_id, { flashcards: JSON.stringify({ cards, generated_at: new Date().toISOString() }) });
  try { await chapterVisuals(env, body.lesson_id); } catch (e) { logWarn("learning.enrich.failed", { op: "visuals", lesson: body.lesson_id, error: errMsg(e) }); }
  return { count: cards.length };
}

// Incremental flashcard sync: after a course edit, the AI returns ONLY the
// cards to add / update / remove. Existing cards keep their SM-2 schedule
// (ease, interval, due, reps, lapses) — the deck is never rebuilt.
async function syncFlashcards(env, body) {
  const ch = await getChapter(env, body?.lesson_id);
  if (!ch) throw new Error("Chapter not found");
  const previous = normalizeFlashcards(ch.flashcards, ch.lesson_id);
  const existing = previous?.cards || [];
  if (!existing.length) {
    // Empty deck → nothing to preserve, build it from scratch.
    return flashcards(env, { lesson_id: body.lesson_id });
  }

  const change = String(body?.change || "").trim() || "(course content updated)";
  const source = truncate(chapterSource(ch), 30000);
  const frontKey = (c) => String(c?.front || "").trim().toLowerCase();
  const snapshot = existing.map((c) => ({
    card_id: c.card_id, learn: c.learn, front: c.front, back: c.back,
    hint: c.hint, kind: c.kind, difficulty: c.difficulty,
  }));

  const prompt = `You are maintaining a flashcard deck after its course was edited. Below is what changed in the course, the UPDATED course content, and the CURRENT flashcards (each has a card_id).

CHANGE MADE TO THE COURSE:
${change}

STRICT RULES — surgical update, never rebuild the deck:
- Return ONLY what must change: new cards in "add", corrected cards in "update", obsolete cards in "remove". Cards that stay valid must NOT appear anywhere in your answer.
- "update" entries MUST reference an existing card_id and contain the FULL corrected content fields (front, back, hint, learn, ai_commentary, tags, difficulty, kind) — the system merges them and keeps the card's review schedule untouched.
- "remove" entries are card_ids of cards whose fact was deleted or contradicted by the change.
- "add" entries are brand-new cards for genuinely new facts worth memorizing — never duplicate an existing front.
- If the change does not affect memorization at all, return empty arrays and explain why in "reason".
- Cards are unordered: covering newly added course content simply means adding the new cards — there is no position to preserve.
- JSON only, no markdown.

Respond with STRICT JSON only:
{"reason":"<one line>","add":[{"learn":"...","front":"...","back":"...","hint":"...","ai_commentary":"...","tags":["..."],"difficulty":"easy|medium|hard","kind":"qa|cloze|reverse|formula|concept"}],"update":[{"card_id":"...","front":"...","back":"...","hint":"...","learn":"...","ai_commentary":"...","tags":["..."],"difficulty":"easy|medium|hard","kind":"qa|cloze|reverse|formula|concept"}],"remove":["<card_id>"]}

=== CURRENT FLASHCARDS (${existing.length}) ===
${JSON.stringify(snapshot)}

=== UPDATED COURSE ===
${source}`;

  const raw = await ai(env, prompt, 12000);
  const parsed = extractJSON(raw);
  const addList = Array.isArray(parsed?.add) ? parsed.add : [];
  const updateList = Array.isArray(parsed?.update) ? parsed.update : [];
  const removeIds = new Set((Array.isArray(parsed?.remove) ? parsed.remove : []).map(String));

  let cards = existing.filter((c) =>
    !removeIds.has(String(c.card_id)) && !removeIds.has(frontKey(c)));
  const keptAfterRemove = cards.length;

  const UPDATABLE = ["front", "back", "hint", "learn", "ai_commentary", "tags", "difficulty", "kind"];
  let updated = 0;
  for (const u of updateList) {
    if (!u || typeof u !== "object") continue;
    const idx = cards.findIndex((c) =>
      String(c.card_id) === String(u.card_id || "") ||
      (u.front && frontKey(c) === String(u.front).trim().toLowerCase()));
    if (idx === -1) continue;
    const merged = { ...cards[idx] };
    for (const k of UPDATABLE) {
      const v = u[k];
      if (v === undefined || v === null) continue;
      if (typeof v === "string" && !v.trim()) continue;
      if (Array.isArray(v) && !v.length) continue;
      merged[k] = v;
    }
    const fk = frontKey(merged);
    if (fk && cards.some((c, j) => j !== idx && frontKey(c) === fk)) continue;
    cards[idx] = merged;
    updated++;
  }

  const seen = new Set(cards.map(frontKey).filter(Boolean));
  const fresh = normalizedCards(addList, ch.lesson_id, courseDayFor(ch))
    .filter((c) => {
      const k = frontKey(c);
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  cards = [...cards, ...fresh];

  const removed = existing.length - keptAfterRemove;
  await updateChapter(env, body.lesson_id, {
    flashcards: JSON.stringify({ ...(previous || {}), cards, synced_at: new Date().toISOString() }),
  });
  return { total: cards.length, added: fresh.length, updated, removed, reason: parsed?.reason || null };
}

// ---------- spaced repetition: SM-2 scheduling per card ----------
// Each card carries ease/interval/due/reps/lapses (like Anki). Cards without
// schedule fields are treated as due today — the first smart session reviews
// the whole deck, then only what is actually due comes back.

const DAY_MS = 86400000;
function todayStr(offsetDays = 0) {
  return new Date(Date.now() + offsetDays * DAY_MS).toISOString().slice(0, 10);
}

function parseFlashcards(ch) {
  return normalizeFlashcards(ch?.flashcards, ch?.lesson_id)?.cards || [];
}

function cardSchedule(c) {
  return {
    ease: Number(c.ease) > 0 ? Number(c.ease) : 2.5,
    interval: Math.max(0, Number(c.interval) || 0),
    due: /^\d{4}-\d{2}-\d{2}$/.test(c.due || "") ? c.due : todayStr(0),
    reps: Math.max(0, Number(c.reps) || 0),
    lapses: Math.max(0, Number(c.lapses) || 0),
    last_q: Math.max(0, Number(c.last_q) || 0),
  };
}

// SM-2 quality 1-5 (Encore=1, Dur=3, Bien=4, Facile=5) → writes schedule fields.
function applyGrade(c, q) {
  const s = cardSchedule(c);
  q = Math.max(1, Math.min(5, Math.round(q)));
  if (q < 3) {
    s.reps = 0;
    s.interval = 1;
    s.lapses += 1;
  } else {
    s.reps += 1;
    s.interval = s.reps === 1 ? 1 : s.reps === 2 ? 6 : Math.max(1, Math.round(s.interval * s.ease));
    s.ease = Math.max(1.3, s.ease + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)));
  }
  s.last_q = q;
  s.due = todayStr(s.interval);
  Object.assign(c, {
    ease: +s.ease.toFixed(2), interval: s.interval, due: s.due,
    reps: s.reps, lapses: s.lapses, last_q: q,
  });
}

function cardStats(cards) {
  const t = todayStr(0);
  let due = 0, mature = 0, fresh = 0;
  for (const c of cards) {
    const s = cardSchedule(c);
    if (s.due <= t) due++;
    if (s.interval >= 21) mature++;
    if (!s.reps && !s.lapses && !s.last_q) fresh++;
  }
  return { total: cards.length, due, mature, fresh };
}

async function reviewStatus(env, body) {
  const ch = await getChapter(env, body?.lesson_id);
  if (!ch) throw new Error("Chapter not found");
  return cardStats(parseFlashcards(ch));
}

async function reviewLog(env, body) {
  const ch = await getChapter(env, body?.lesson_id);
  if (!ch) throw new Error("Chapter not found");
  const cards = parseFlashcards(ch);
  if (!cards.length) throw new Error("No flashcards on this chapter");

  const byFront = new Map();
  const byId = new Map();
  for (const c of cards) {
    const k = String(c?.front || "").trim().toLowerCase();
    if (k && !byFront.has(k)) byFront.set(k, c);
    if (c?.card_id) byId.set(String(c.card_id), c);
  }

  // Grades may identify a card by stable ID; legacy clients can still use front.
  let updated = 0;
  for (const g of Array.isArray(body?.grades) ? body.grades : []) {
    const card = (g?.card_id && byId.get(String(g.card_id))) ||
      byFront.get(String(g?.front || "").trim().toLowerCase());
    const q = Number(g?.q);
    if (!card || !Number.isFinite(q)) continue;
    applyGrade(card, q);
    updated++;
  }

  if (updated) {
    const prev = typeof ch.flashcards === "string" ? JSON.parse(ch.flashcards) : (ch.flashcards || {});
    await updateChapter(env, ch.lesson_id, {
      flashcards: JSON.stringify({ ...prev, cards, reviewed_at: new Date().toISOString() }),
    });
  }
  return { ...cardStats(cards), updated };
}

// ---------- resumable learning sessions ----------
function learningDB(env) {
  if (!env.learning) throw new Error("learning D1 binding is not configured");
  return env.learning;
}

function decodeSession(row) {
  if (!row) return null;
  const parse = (value, fallback) => {
    try { return value ? JSON.parse(value) : fallback; } catch { return fallback; }
  };
  return {
    ...row,
    content: parse(row.content_json, {}),
    progress: parse(row.progress_json, {}),
    answers: parse(row.answers_json, []),
    metrics: parse(row.metrics_json, {}),
  };
}

async function getLearningSession(env, sessionId) {
  const id = String(sessionId || "").trim();
  if (!id) throw new Error("session_id is required");
  const row = await learningDB(env).prepare(
    "SELECT * FROM learning_sessions WHERE id = ?"
  ).bind(id).first();
  if (!row) throw new Error("Learning session not found");
  return decodeSession(row);
}

function currentSessionQuestion(session) {
  const id = session?.progress?.queue?.[0];
  if (!id) return null;
  return (session.content?.questions || []).find((q) => q.id === id) || null;
}

function sessionResponse(session) {
  return { ...session, current_question: currentSessionQuestion(session) };
}

async function chapterSessionHistory(env, body) {
  const lessonId = Number(body?.lesson_id);
  if (!Number.isInteger(lessonId) || lessonId <= 0) throw new Error("lesson_id is required");
  const db = learningDB(env);
  const [activeResult, historyResult, summary] = await Promise.all([
    db.prepare(
      "SELECT * FROM learning_sessions WHERE chapter_id = ? AND status IN ('active', 'awaiting_save') ORDER BY updated_at DESC"
    ).bind(lessonId).all(),
    db.prepare(
      `SELECT id, subject_id, subject_name, chapter_id, chapter_name, activity_type, method,
        status, duration_seconds, correct_count, question_count, score, points, summary,
        created_at, updated_at, completed_at, saved_at
       FROM learning_sessions WHERE chapter_id = ? AND status = 'saved' ORDER BY saved_at DESC LIMIT 50`
    ).bind(lessonId).all(),
    db.prepare(
      "SELECT COALESCE(SUM(points), 0) AS points_total, COUNT(*) AS session_count FROM learning_sessions WHERE chapter_id = ? AND status = 'saved'"
    ).bind(lessonId).first(),
  ]);
  const active = (activeResult.results || []).map(decodeSession);
  const history = (historyResult.results || []).map(decodeSession);
  return {
    sessions: active,
    history,
    points_total: Number(summary?.points_total) || 0,
    session_count: Number(summary?.session_count) || 0,
  };
}

function courseOnlySource(chapter) {
  const days = parseCourseDays(chapter.body, chapter.session_date);
  const generated = generatedCourseText(days);
  if (generated) return generated;
  return Object.entries(days)
    .filter(([day]) => day !== "generated")
    .map(([day, content]) => `=== ${day === "legacy" ? "COURS" : `COURS DU ${day}`} ===\n${content}`)
    .join("\n\n")
    .trim();
}

// Pedagogy context injected into question generators (exercises, tests,
// activities): what the teacher usually asks, the student's weak notions
// (lacunes), recurring errors, and questions already asked recently so new
// sets don't repeat them.
async function pedagogyContext(env, chapter) {
  const blocks = [];
  try {
    const subject = await getSubject(env, chapter?.subject_id);
    const teacherBits = [
      chapter?.teacher_notes && `Chapitre — notes du professeur : ${chapter.teacher_notes}`,
      subject?.teacher_notes && `Matière — notes du professeur : ${subject.teacher_notes}`,
    ].filter(Boolean);
    if (teacherBits.length) {
      blocks.push(`=== CE QUE LE PROF DEMANDE GÉNÉRALEMENT ===\n${teacherBits.join("\n")}\n→ Adapte le format des questions, la précision attendue des réponses et le vocabulaire à ces attentes (façons de tester, termes employés, niveau d'exigence).`);
    }
  } catch { /* non-blocking */ }

  try {
    let weak = [];
    const gaps = typeof chapter?.gaps === "string" ? JSON.parse(chapter.gaps || "[]") : (chapter?.gaps || []);
    if (Array.isArray(gaps) && gaps.length) {
      weak = gaps.slice(0, 12).map((g) => `- ${typeof g === "string" ? g : g?.notion || g?.name || ""}`).filter(Boolean);
    } else {
      const m = typeof chapter?.mastery === "string" ? JSON.parse(chapter.mastery || "{}") : (chapter?.mastery || {});
      weak = Object.entries(m?.notion_scores || {})
        .filter(([, v]: any) => (v?.score ?? 100) < 60)
        .sort((a: any, b: any) => (a[1].score ?? 0) - (b[1].score ?? 0))
        .slice(0, 10)
        .map(([n]) => `- ${n}`);
    }
    if (weak.length) {
      blocks.push(`=== LACUNES (notions faibles — à cibler en priorité) ===\n${weak.join("\n")}`);
    }
  } catch { /* non-blocking */ }

  try {
    const log = typeof chapter?.error_log === "string" ? JSON.parse(chapter.error_log || "{}") : (chapter?.error_log || {});
    const errs = Array.isArray(log?.errors) ? log.errors : [];
    const top = errs.slice()
      .sort((a: any, b: any) => (b?.count || 0) - (a?.count || 0))
      .slice(0, 8);
    if (top.length) {
      blocks.push(`=== ERREURS RÉCURRENTES DE L'ÉLÈVE (les exploiter en questions piégées ou reformulations) ===\n${top.map((e: any) => `- ${e?.notion || "?"} : ${String(e?.expected || e?.question || "").slice(0, 140)}${e?.count > 1 ? ` (×${e.count})` : ""}`).join("\n")}`);
    }
  } catch { /* non-blocking */ }

  try {
    const { results } = await learningDB(env).prepare(
      `SELECT content_json FROM learning_sessions WHERE chapter_id = ? AND status = 'saved' ORDER BY saved_at DESC LIMIT 4`
    ).bind(Number(chapter?.lesson_id)).all();
    const seen: string[] = [];
    for (const row of results || []) {
      try {
        const qs = JSON.parse(row.content_json || "{}")?.questions;
        for (const q of Array.isArray(qs) ? qs : []) {
          const t = String(q?.question || "").split("\n")[0].trim().slice(0, 110);
          if (t) seen.push(`- ${t}`);
          if (seen.length >= 15) break;
        }
      } catch { /* skip malformed session */ }
      if (seen.length >= 15) break;
    }
    if (seen.length) {
      blocks.push(`=== QUESTIONS DÉJÀ POSÉES RÉCEMMENT (ne pas les répéter ni les paraphraser) ===\n${seen.join("\n")}`);
    }
  } catch { /* non-blocking */ }

  return blocks.length ? `\n\n${blocks.join("\n\n")}` : "";
}

// Normalize one AI-generated question/exercise carrying a display "format".
// Interactive formats get an "activity" payload so frontends render the real
// component and the feedback endpoint knows which component to judge.
function normalizeFormattedQuestion(q, index, fallbackDifficulty = 3) {
  // Clés tolérées : les modèles dévient parfois vers le français ou des
  // synonymes — on normalise avant de valider.
  const question = String(q?.question ?? q?.consigne ?? q?.enonce ?? q?.énoncé ?? q?.intitule ?? q?.intitulé ?? "").trim();
  if (!question) return null;
  const rawFormat = String(q?.format ?? q?.type ?? q?.kind ?? q?.component ?? "").trim();
  const format = QUESTION_FORMATS.includes(rawFormat) ? rawFormat : "RichText";
  const interactive = INTERACTIVE_FORMATS.has(format);
  const rawAnswer = q?.answer ?? q?.reponse ?? q?.réponse ?? q?.corrige ?? q?.corrigé;
  const answer = interactive
    ? rawAnswer
    : (rawAnswer && typeof rawAnswer === "object" ? JSON.stringify(rawAnswer) : String(rawAnswer ?? "").trim());
  const answerIsEmpty = answer == null ||
    (typeof answer === "string" && !answer.trim()) ||
    (typeof answer === "object" && !Array.isArray(answer) && !Object.keys(answer).length);
  if (answerIsEmpty) return null;
  const details = (q?.details ?? q?.payload ?? q?.data) && typeof (q?.details ?? q?.payload ?? q?.data) === "object" && !Array.isArray(q?.details ?? q?.payload ?? q?.data) ? (q?.details ?? q?.payload ?? q?.data) : null;
  const item: Record<string, any> = {
    id: `q${index + 1}`,
    format,
    question,
    answer,
    explanation: String(q?.explanation ?? q?.correction ?? q?.explication ?? "").trim(),
    hint: String(q?.hint ?? q?.indice ?? "").trim(),
    difficulty: Math.max(1, Math.min(5, Math.round(Number(q?.difficulty ?? q?.difficulte) || fallbackDifficulty))),
    ...(details ? { details } : {}),
  };
  if (interactive) {
    item.activity = {
      id: item.id,
      component: format,
      title: question.split("\n")[0].slice(0, 90),
      instruction: question,
      payload: details || {},
      answer,
      explanation: item.explanation,
    };
  }
  return item;
}

// ---------- instant (AI-free) correction ----------
// Deterministic grading for INSTANT_FORMATS: compares the student's structured
// answer to the expected one computed at generation time. Returns null when the
// shape is unusable so the caller can fall back to the AI feedback path.

function normAnswerText(v) {
  return String(v ?? "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/\s+/g, " ").trim();
}

function objOf(v) {
  return v && typeof v === "object" && !Array.isArray(v) ? v : {};
}

function arrOf(v) {
  return Array.isArray(v) ? v : [];
}

function idxSet(v) {
  return new Set(arrOf(v).map((x) => Number(x)).filter((n) => Number.isInteger(n)));
}

function setEq(a, b) {
  return a.size === b.size && [...a].every((x) => b.has(x));
}

// Fraction of positions where two index arrays agree (0..1).
function positionScore(expected, got) {
  if (!expected.length || expected.length !== got.length) return 0;
  let ok = 0;
  for (let i = 0; i < expected.length; i++) {
    if (expected[i] === got[i] || Number(expected[i]) === Number(got[i])) ok++;
  }
  return ok / expected.length;
}

// Fraction of expected pair keys ("a>b") present in the student's set.
function keyedOverlap(expectedPairs, gotPairs, keyOf) {
  const got = new Set(arrOf(gotPairs).map(keyOf));
  let ok = 0;
  for (const p of arrOf(expectedPairs)) if (got.has(keyOf(p))) ok++;
  return arrOf(expectedPairs).length ? ok / arrOf(expectedPairs).length : 0;
}

function instantResult(correct, score, comment) {
  return { correct, score, comment, hint: null };
}

function autoCorrect(component, expected, answer) {
  const exp = objOf(expected);
  const got = objOf(answer);
  // Composite formats score partial credit; `correct` requires >= 70 %.
  const composite = (frac, total, unit) => {
    const score = Math.round(frac * 100);
    const ok = Math.round(frac * total);
    if (score >= 100) return instantResult(true, 100, "Correct !");
    if (score >= 70) return instantResult(true, score, `Correct à ${score} % — ${ok}/${total} ${unit} exact(s).`);
    return instantResult(false, score, `Incorrect — ${ok}/${total} ${unit} exact(s).`);
  };
  switch (component) {
    case "SingleChoice": {
      const e = Number(exp.index), g = Number(got.index ?? got.selected ?? got.value);
      if (!Number.isInteger(e) || !Number.isInteger(g)) return null;
      return instantResult(g === e, g === e ? 100 : 0, g === e ? "Correct !" : "Incorrect.");
    }
    case "MultipleChoice": {
      const e = idxSet(exp.indexes ?? exp.index), g = idxSet(got.indexes ?? got.index ?? got.selected);
      if (!e.size || !g.size) return null;
      const ok = setEq(e, g);
      return instantResult(ok, ok ? 100 : 0, ok ? "Correct !" : "Incorrect — vérifie ta sélection.");
    }
    case "TrueFalse": {
      const gRaw = got.value ?? got.answer;
      if (gRaw == null) return null;
      const e = exp.value === true || exp.value === "true";
      const g = gRaw === true || gRaw === "true";
      if (g !== e) return instantResult(false, 0, "Incorrect.");
      const needsJustif = typeof exp.justification === "string" && !!exp.justification.trim();
      const hasJustif = typeof got.justification === "string" && !!got.justification.trim();
      if (needsJustif && !hasJustif) return instantResult(true, 60, "Valeur correcte, mais la justification était demandée.");
      return instantResult(true, 100, "Correct !");
    }
    case "FillBlanks": {
      const eb = arrOf(exp.blanks), gb = arrOf(got.blanks);
      if (!eb.length || eb.length !== gb.length) return null;
      const norm = (v) => normAnswerText(objOf(v).answer ?? objOf(v).text ?? v);
      const frac = eb.filter((b, i) => norm(b) === norm(gb[i])).length / eb.length;
      return composite(frac, eb.length, "vide(s) juste(s)");
    }
    case "MatchingPairs": {
      const key = (p) => `${objOf(p).left ?? objOf(p).l ?? arrOf(p)[0]}>${objOf(p).right ?? objOf(p).r ?? arrOf(p)[1]}`;
      const frac = keyedOverlap(exp.pairs, got.pairs, key);
      const total = arrOf(exp.pairs).length;
      if (!total) return null;
      return composite(frac, total, "paire(s) juste(s)");
    }
    case "DragSort":
    case "OrderingExercise":
    case "TimelineBuilder":
    case "ProofBuilder": {
      const e = arrOf(exp.order), g = arrOf(got.order);
      if (!e.length || e.length !== g.length) return null;
      return composite(positionScore(e, g), e.length, "élément(s) bien placé(s)");
    }
    case "CategorySort": {
      const e = arrOf(exp.assignment), g = arrOf(got.assignment);
      if (!e.length || e.length !== g.length) return null;
      return composite(positionScore(e, g), e.length, "élément(s) bien classé(s)");
    }
    case "TableCompletion": {
      const ec = arrOf(exp.cells);
      if (!ec.length) return null;
      const cellKey = (c) => `${objOf(c).row ?? objOf(c).r ?? arrOf(c)[0]}:${objOf(c).col ?? objOf(c).c ?? arrOf(c)[1]}`;
      const cellVal = (c) => normAnswerText(objOf(c).value ?? objOf(c).v ?? arrOf(c)[2]);
      const gotMap = new Map(arrOf(got.cells).map((c) => [cellKey(c), cellVal(c)]));
      const frac = ec.filter((c) => gotMap.get(cellKey(c)) === cellVal(c)).length / ec.length;
      return composite(frac, ec.length, "case(s) juste(s)");
    }
    case "ImageLabeling": {
      const e = arrOf(exp.regions), g = arrOf(got.regions);
      if (!e.length || e.length !== g.length) return null;
      const frac = e.filter((r, i) => normAnswerText(r) === normAnswerText(g[i])).length / e.length;
      return composite(frac, e.length, "étiquette(s) juste(s)");
    }
    case "HotspotSelection": {
      const e = idxSet(exp.selected), g = idxSet(got.selected);
      if (!e.size || !g.size) return null;
      const ok = setEq(e, g);
      return instantResult(ok, ok ? 100 : 0, ok ? "Correct !" : "Incorrect — vérifie ta sélection.");
    }
    case "GraphPlotter": {
      const ep = arrOf(exp.points ?? exp.expected).map((p) => arrOf(p).map(Number));
      const gp = arrOf(got.points).map((p) => arrOf(p).map(Number));
      if (!ep.length || !gp.length) return null;
      const near = (a, b) => Math.abs(a[0] - b[0]) <= 0.05 && Math.abs(a[1] - b[1]) <= 0.05;
      const unused = [...gp];
      let ok = 0;
      for (const p of ep) {
        const i = unused.findIndex((q) => near(p, q));
        if (i >= 0) { unused.splice(i, 1); ok++; }
      }
      const frac = ok / ep.length;
      return composite(frac, ep.length, "point(s) exact(s)");
    }
    case "DiagramBuilder": {
      const key = (p) => `${p?.from ?? arrOf(p)[0]}>${p?.to ?? arrOf(p)[1]}`;
      const frac = keyedOverlap(exp.edges, got.edges, key);
      const total = arrOf(exp.edges).length;
      if (!total) return null;
      return composite(frac, total, "liaison(s) juste(s)");
    }
    default:
      return null;
  }
}

async function generateExerciseQuestions(env, chapter, count, difficulty, focus = null, method = "", instantOnly = false) {
  const source = truncate(courseOnlySource(chapter), 30000);
  if (!source) throw new Error("Ajoute le contenu du cours avant de lancer des exercices");
  // Optional linked chapter: exercises apply the lesson/method (e.g. a global
  // "développement construit" lesson) to a specific chapter's content, with
  // paragraph-writing tasks.
  const focusBlock = focus?.course
    ? `\n\n=== CHAPITRE CIBLÉ (appliquer la leçon/le cadre méthodologique sur ce chapitre) ===\nChapitre ciblé : ${focus.name || ""}\n${truncate(focus.course, 20000)}`
    : "";
  const focusRules = focus?.course
    ? instantOnly
      ? `\n- Au moins 2 exercices DOIVENT appliquer la méthode/le cadre au chapitre ciblé via des formats de manipulation (TableCompletion, CategorySort, OrderingExercise, MatchingPairs, FillBlanks…) — JAMAIS de rédaction libre.`
      : `\n- Au moins 2 exercices DOIVENT être des tâches de rédaction (format LongTextInput) demandant à l'élève de rédiger un paragraphe complet (ou une réponse structurée) appliquant la méthode/le cadre au chapitre ciblé — pas une simple définition. Le "answer" attendu décrit les éléments qu'un bon paragraphe doit contenir.`
    : "";
  // Occasional plausible-document block: invent ONE realistic French document
  // tied to the chapter, then ask 2-3 comprehension questions on it. Each
  // question embeds the document so it stays self-contained.
  const wantDocument = count >= 5 && Math.random() < 0.4;
  const docRules = wantDocument
    ? `\n- DOCUMENT PLAUSIBLE (obligatoire) : invente UN document réaliste et crédible en français, en rapport avec le chapitre (affiche, annonce, menu, horaire, article de presse, encart publicitaire, formulaire, message, programme, tableau de résultats, recette, texte administratif…). Le document doit contenir des informations précises et exploitables (dates, prix, horaires, noms, chiffres, conditions, exceptions). Rédige-le en markdown (~1200-2000 caractères) et INTÈGRE-LE en entier dans le champ "question" de chacune des 2-3 questions de compréhension qui s'y rapportent — chaque question doit être auto-suffisante (l'élève ne voit qu'une question à la fois). Varie les angles : repérage d'information, inférence, calcul à partir des données, vocabulaire, intention de l'auteur, comparaison d'options. Le "answer" de ces questions doit citer l'information exacte du document.${instantOnly ? " Utilise UNIQUEMENT des formats instantanés pour ces questions (SingleChoice, MultipleChoice, TrueFalse, FillBlanks, TableCompletion…)." : ""}`
    : "";
  const instantBan = instantOnly
    ? `\n- INTERDICTION ABSOLUE : aucune question à saisie libre — pas de ShortTextInput, LongTextInput, NumberInput, MathInput, CodeInput, ErrorCorrection, AudioRecorder, AudioPlayer, DrawingBoard, Flashcard, ni RichText/BigText/DataTable/Image. Chaque "answer" doit être un objet structuré corrigible instantanément.`
    : "";
  const pedagogy = await pedagogyContext(env, chapter);
  // Cadre pédagogique de la méthode demandée (sessions « guided ») : les
  // questions générées servent l'approche choisie (vrai/faux, texte à trous,
  // rappel, socratique…) au lieu d'un chat libre.
  const methodSpec = method && Object.prototype.hasOwnProperty.call(LEARN_METHODS, method)
    ? LEARN_METHODS[method]
    : "";
  const methodBlock = methodSpec && !String(methodSpec).startsWith("GENERATOR|")
    ? `\n=== CADRE PÉDAGOGIQUE (méthode « ${method} » — chaque question doit servir cette approche) ===\n${methodSpec}\n- Adapte le "format" de chaque question à cette approche (ex. vrai/faux → TrueFalse, texte à trous → FillBlanks, rappel → questions courtes, rédaction → LongText).`
    : "";
  const prompt = `Tu es un professeur expert. À partir exclusivement du cours ci-dessous, crée ${count} exercices courts en français, progressifs et adaptés à une difficulté ${difficulty}/5.
Choisis pour chaque exercice le "format" d'affichage le plus adapté à la notion testée — varie les formats (ne fais pas que du texte libre). Chaque question doit être corrigible sans ambiguïté et couvrir une notion importante différente si possible.${focusRules}

${instantOnly ? INSTANT_FORMAT_SPEC : QUESTION_FORMAT_SPEC}${instantBan}

Réponds uniquement en JSON strict :
{"questions":[{"format":"<format>","question":"...","details":{...données du format, {} si inutile...},"answer":<réponse attendue>,"explanation":"correction expliquée brièvement","hint":"indice sans révéler la réponse","difficulty":1}]}
Utilise une difficulté entière de 1 à 5. N'invente aucune information absente du cours.${docRules}

${DIVERSITY_RULES}${pedagogy}${methodBlock}

${source}${focusBlock}`;
  const parseQuestions = (raw) => {
    const parsed = extractJSON(raw);
    if (!Array.isArray(parsed?.questions) || !parsed.questions.length) return null;
    const questions = parsed.questions.slice(0, count)
      .map((q, index) => normalizeFormattedQuestion(q, index, difficulty))
      .filter((q) => q && (!instantOnly || INSTANT_FORMATS.has(q.format)));
    return questions.length ? questions : null;
  };
  let questions = parseQuestions(await ai(env, prompt, wantDocument ? 11000 : 8000));
  if (!questions) throw new Error("L’IA n’a pas généré d’exercices valides");

  // Homogeneous output → one corrective retry, keep the more varied result.
  if (tooHomogeneous(questions, (q) => q?.format)) {
    const retry = parseQuestions(await ai(env, `${prompt}\n\nREMINDER: ta première version utilisait trop peu de formats différents. Tu DOIS utiliser au moins 4 formats différents et aucun format ne doit dépasser ~30 % des questions.`, wantDocument ? 11000 : 8000));
    if (retry && moreVaried(retry, questions, (q) => q?.format)) questions = retry;
  }
  return questions;
}

// Pick a sensible first difficulty for guided practice when the learner has
// not chosen one. Explicit exercise setup always wins; otherwise use the
// latest scored practice sessions and chapter mastery, with sparse evidence
// falling back to the neutral middle level.
export async function recommendedLearningDifficulty(env, chapter, requested) {
  if (requested !== undefined && requested !== null && String(requested).trim() !== "") {
    const explicit = Number(requested);
    if (Number.isFinite(explicit)) return Math.max(1, Math.min(5, Math.round(explicit)));
  }

  let masteryScore = Number.NaN;
  try {
    const mastery = typeof chapter?.mastery === "string"
      ? JSON.parse(chapter.mastery || "{}")
      : (chapter?.mastery || {});
    const raw = mastery?.avg;
    const value = raw === undefined || raw === null || raw === "" ? Number.NaN : Number(raw);
    if (Number.isFinite(value)) masteryScore = Math.max(0, Math.min(100, value));
  } catch { /* malformed mastery data must not block a session */ }

  let recentScores = [];
  try {
    const { results } = await learningDB(env).prepare(
      `SELECT score FROM learning_sessions
       WHERE chapter_id = ? AND status = 'saved' AND score IS NOT NULL
         AND activity_type IN ('exercise', 'guided', 'test')
       ORDER BY saved_at DESC LIMIT 3`
    ).bind(Number(chapter?.lesson_id)).all();
    recentScores = (results || []).map((row) => Number(row.score))
      .filter((score) => Number.isFinite(score) && score >= 0 && score <= 100);
  } catch { /* new or temporarily unavailable learning storage */ }

  let score = masteryScore;
  if (recentScores.length >= 2) {
    const weights = [0.6, 0.28, 0.12].slice(0, recentScores.length);
    const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
    const recent = recentScores.reduce((sum, value, index) => sum + value * weights[index], 0) / totalWeight;
    score = Number.isFinite(masteryScore) ? recent * 0.75 + masteryScore * 0.25 : recent;
  }
  if (!Number.isFinite(score)) return 3;
  if (recentScores.length >= 3 && score >= 92) return 5;
  if (score >= (recentScores.length >= 2 ? 80 : 85)) return 4;
  if (score < 42) return 2;
  return 3;
}

async function startLearningSession(env, body) {
  const db = learningDB(env);
  const lessonId = Number(body?.lesson_id);
  if (!Number.isInteger(lessonId) || lessonId <= 0) throw new Error("lesson_id is required");
  const chapter = await getChapter(env, lessonId);
  if (!chapter) throw new Error("Chapter not found");
  const activityType = String(body?.activity_type || "");
  if (!["exercise", "review", "test", "guided"].includes(activityType)) {
    throw new Error("Unknown learning activity");
  }
  const method = String(body?.method || activityType);
  // keyboard_input === false → only instantly-gradable formats, corrected
  // locally with zero AI latency (answers/hints/explanations precomputed).
  const instantOnly = body?.keyboard_input === false;

  // Optional linked chapter (focus_lesson_id): exercises apply this lesson —
  // typically a global method lesson — to that chapter's content. The session
  // is STORED under the focus chapter so it appears in the chapter it actually
  // tests (and mastery/debrief land on the right chapter).
  let focusChapter = null;
  const focusId = Number(body?.focus_lesson_id) || 0;
  if (activityType === "exercise" && focusId > 0 && focusId !== lessonId) {
    const fc = await getChapter(env, focusId);
    if (fc) focusChapter = { id: fc.lesson_id, name: fc.lesson_name, course: courseOnlySource(fc), row: fc };
  }
  const storageChapter = focusChapter?.row || chapter;
  const storageLessonId = Number(storageChapter.lesson_id) || lessonId;

  const activeRow = await db.prepare(
    `SELECT * FROM learning_sessions
     WHERE chapter_id = ? AND activity_type = ? AND method = ?
       AND status IN ('active', 'awaiting_save')
     ORDER BY updated_at DESC LIMIT 1`
  ).bind(storageLessonId, activityType, method).first();
  if (activeRow) {
    const taskId = Number(body?.task_id) || null;
    if (taskId && !activeRow.linked_tasks_id) {
      await db.prepare("UPDATE learning_sessions SET linked_tasks_id = ?, updated_at = ? WHERE id = ?")
        .bind(taskId, new Date().toISOString(), activeRow.id).run();
      activeRow.linked_tasks_id = taskId;
    }
    return { requires_choice: true, session: sessionResponse(decodeSession(activeRow)) };
  }

  let questions = [];
  const explicitDifficulty = body?.difficulty !== undefined && body?.difficulty !== null && String(body.difficulty).trim() !== "" && Number.isFinite(Number(body.difficulty));
  const difficulty = ["exercise", "guided"].includes(activityType)
    ? await recommendedLearningDifficulty(env, chapter, body?.difficulty)
    : 3;
  let exerciseCount = 0;
  if (activityType === "exercise") {
    exerciseCount = Math.max(4, Math.min(12, Math.round(Number(body?.count) || 6)));
    questions = await generateExerciseQuestions(env, chapter, exerciseCount, difficulty, focusChapter, "", instantOnly);
  } else if (activityType === "test") {
    let tests: Record<string, any> = {};
    try {
      tests = typeof chapter.tests === "string" ? JSON.parse(chapter.tests || "{}") : (chapter.tests || {});
    } catch {
      throw new Error("Les activités de ce chapitre sont illisibles. Régénérez-les avant de lancer un examen blanc.");
    }
    if (!tests || typeof tests !== "object" || Array.isArray(tests)) {
      throw new Error("Les activités de ce chapitre ont un format invalide. Régénérez-les avant de lancer un examen blanc.");
    }
    const activities = Array.isArray(tests?.activities) ? tests.activities : [];
    if (!activities.length) throw new Error("Génère des activités avant de lancer un examen blanc");
    questions = activities.map((activity, index) => ({
      id: `t${index + 1}`,
      question: [activity?.title, activity?.instruction].filter(Boolean).join("\n"),
      answer: activity?.answer,
      explanation: String(activity?.explanation || ""),
      difficulty: Math.max(1, Math.min(5, Number(activity?.difficulty) || difficulty)),
      activity,
    })).filter((q) => q.question && q.answer !== undefined);
    if (instantOnly) {
      questions = questions.filter((q) => INSTANT_FORMATS.has(q.activity?.component));
      if (!questions.length) {
        throw new Error("Les activités de ce chapitre sont toutes à saisie libre — régénère-les sans saisie clavier pour un examen à correction instantanée");
      }
    }
    if (!questions.length) throw new Error("Les activités ne contiennent pas de correction exploitable");
  } else if (activityType === "review") {
    const cards = parseFlashcards(chapter);
    const due = cards.filter((card) => cardSchedule(card).due <= todayStr());
    if (!due.length) throw new Error(cards.length
      ? "Aucune flashcard n’est due pour le moment"
      : "Génère des flashcards avant de lancer une révision");
    questions = due
      .sort((a, b) => cardSchedule(b).lapses - cardSchedule(a).lapses || cardSchedule(a).due.localeCompare(cardSchedule(b).due))
      .slice(0, 20)
      .map((card, index) => ({
        id: `c${index + 1}`,
        card_id: String(card.card_id || ""),
        question: String(card.front || ""),
        answer: String(card.back || ""),
        hint: String(card.hint || ""),
        learn: String(card.learn || ""),
        difficulty: Math.max(1, Math.min(5, Number(card.difficulty) || 3)),
      }))
      .filter((q) => q.question && q.answer);
    if (!questions.length) throw new Error("Les flashcards dues ne contiennent pas de question et réponse");
  } else if (activityType === "guided") {
    // Séances guidées = questions au format de la méthode choisie (fini le
    // chat libre) — même moteur que les exercices, cadrage injecté.
    const guidedCount = Math.max(4, Math.min(10, Math.round(Number(body?.count) || 8)));
    questions = await generateExerciseQuestions(env, chapter, guidedCount, difficulty, null, method, instantOnly);
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const subject = await getSubject(env, storageChapter.subject_id);
  const content = {
    questions,
    ...(activityType === "test" ? {
      options: {
        notation: Math.max(1, Math.min(100, Number(body?.notation) || 20)),
        max_minutes: body?.max_minutes ? Math.max(1, Math.min(600, Number(body.max_minutes) || 60)) : null,
        ...(instantOnly ? { instant_correction: true } : {}),
      },
    } : {}),
    ...(activityType === "exercise" ? {
      options: {
        count: exerciseCount,
        difficulty,
        max_minutes: body?.max_minutes ? Math.max(1, Math.min(600, Number(body.max_minutes) || 60)) : null,
        ...(focusChapter ? { focus_lesson_id: focusChapter.id, focus_lesson_name: focusChapter.name } : {}),
        ...(instantOnly ? { instant_correction: true } : {}),
      },
    } : {}),
    ...(activityType === "guided" ? {
      options: {
        ...(instantOnly ? { instant_correction: true } : {}),
        ...(!explicitDifficulty ? { adaptive_difficulty: true } : {}),
      },
    } : {}),
  };
  const progress = {
    queue: questions.map((q) => q.id),
    attempts_by_id: {},
    mastered_ids: [],
    needs_review_ids: [],
    event_index: 0,
    history: [],
  };
  const metrics = { attempts_total: 0, response_seconds: 0 };
  await db.prepare(
    `INSERT INTO learning_sessions
      (id, subject_id, subject_name, chapter_id, chapter_name, activity_type, method,
       status, difficulty, question_count, content_json, progress_json, answers_json,
       metrics_json, created_at, updated_at, linked_tasks_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, '[]', ?, ?, ?, ?)`
  ).bind(
    id, Number(storageChapter.subject_id) || null, subject?.subject_name || null,
    storageLessonId, storageChapter.lesson_name || "Chapitre", activityType, method, difficulty,
    questions.length, JSON.stringify(content), JSON.stringify(progress),
    JSON.stringify(metrics), now, now,
    Number(body?.task_id) || null,
  ).run();
  const session = await getLearningSession(env, id);
  return { requires_choice: false, session: sessionResponse(session) };
}

async function resumeLearningSession(env, body) {
  return sessionResponse(await getLearningSession(env, body?.session_id));
}

function clampSeconds(value, maximum = 1800) {
  return Math.max(0, Math.min(maximum, Math.round(Number(value) || 0)));
}

async function saveSessionEvent(env, session, event, progress, answers, metrics, status = "active") {
  const db = learningDB(env);
  const nextIndex = (Number(session.progress?.event_index) || 0) + 1;
  progress.event_index = nextIndex;
  const now = new Date().toISOString();
  await db.batch([
    db.prepare(
      `INSERT INTO learning_session_events
        (session_id, step_index, event_type, question_id, answer_json, is_correct,
         quality, difficulty, response_seconds, points, feedback, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      session.id, nextIndex, event.event_type, event.question_id || null,
      event.answer_json || null, event.is_correct == null ? null : Number(event.is_correct),
      event.quality ?? null, event.difficulty ?? null, event.response_seconds || 0,
      event.points || 0, event.feedback || null, now,
    ),
    db.prepare(
      `UPDATE learning_sessions SET progress_json = ?, answers_json = ?, metrics_json = ?,
       duration_seconds = ?, correct_count = ?, status = ?, updated_at = ? WHERE id = ?`
    ).bind(
      JSON.stringify(progress), JSON.stringify(answers), JSON.stringify(metrics),
      Math.max(0, Number(session.duration_seconds) || 0) + (event.response_seconds || 0),
      progress.mastered_ids.length, status, now, session.id,
    ),
  ]);
  return await getLearningSession(env, session.id);
}

async function answerLearningSession(env, body) {
  const session = await getLearningSession(env, body?.session_id);
  if (session.status !== "active") throw new Error("This learning session is not active");
  const question = currentSessionQuestion(session);
  if (!question) throw new Error("There are no questions left in this session");
  if (String(body?.question_id || "") !== question.id) throw new Error("The current question has changed; resume the session");

  const progress = { ...session.progress };
  const queue = [...(progress.queue || [])];
  queue.shift();
  const attempts = { ...(progress.attempts_by_id || {}) };
  const attempt = (Number(attempts[question.id]) || 0) + 1;
  attempts[question.id] = attempt;
  const responseSeconds = clampSeconds(body?.response_seconds);
  let quality = null;
  let result;

  if (session.activity_type === "review") {
    quality = Number(body?.quality);
    if (![2, 3, 4, 5].includes(quality)) throw new Error("quality must be 2, 3, 4, or 5");
    result = {
      correct: quality >= 3,
      score: quality === 2 ? 0 : quality === 3 ? 60 : quality === 4 ? 85 : 100,
      comment: quality === 2 ? "À revoir" : quality === 3 ? "Notion partiellement comprise" : quality === 4 ? "Bien compris" : "Parfaitement maîtrisé",
      hint: quality < 4 ? question.hint || null : null,
    };
  } else {
    const instant = session.content?.options?.instant_correction === true;
    if (!env.AI_CLIENT && !instant) throw new Error("AI_CLIENT service binding is not configured");
    const answer = body?.answer;
    const answerIsEmpty = answer == null ||
      (typeof answer === "string" && !answer.trim()) ||
      (typeof answer === "object" && !Array.isArray(answer) && !Object.keys(answer).length);
    if (answerIsEmpty) throw new Error("answer is required");
    // Sessions created without keyboard-input questions carry fully precomputed
    // answers → grade locally, zero AI latency. Fall back to the AI tutor only
    // if the submitted shape can't be compared deterministically.
    const instantResult = instant
      ? autoCorrect(question.activity?.component || question.format || "", question.answer, answer)
      : null;
    if (instantResult) {
      result = {
        ...instantResult,
        hint: instantResult.correct ? null : (question.hint || null),
      };
    } else {
      result = await feedback(env, {
        component: question.activity?.component || "exercise",
        instruction: question.question,
        expected: question.answer,
        answer,
        context: question.explanation,
      });
    }
  }

  const correct = !!result.correct;
  const mastered = new Set(progress.mastered_ids || []);
  const needsReview = new Set(progress.needs_review_ids || []);
  if (correct) {
    mastered.add(question.id);
    needsReview.delete(question.id);
  } else {
    needsReview.add(question.id);
    if (session.activity_type !== "test" && attempt < 3) queue.splice(Math.min(2, queue.length), 0, question.id);
  }
  progress.queue = queue;
  progress.attempts_by_id = attempts;
  progress.mastered_ids = [...mastered];
  progress.needs_review_ids = [...needsReview];
  const answer = session.activity_type === "review"
    ? { quality }
    : typeof body?.answer === "string"
      ? { text: body.answer.slice(0, 4000) }
      : body?.answer;
  const answerRecord = {
    question_id: question.id,
    card_id: question.card_id || null,
    question: question.question,
    expected: question.answer,
    answer,
    attempt,
    quality,
    correct,
    score: Math.max(0, Math.min(100, Number(result.score) || 0)),
    feedback: String(result.comment || ""),
    hint: result.hint || null,
    difficulty: question.difficulty || session.difficulty,
    response_seconds: responseSeconds,
  };
  const answers = [...(session.answers || []), answerRecord];
  const metrics = {
    ...(session.metrics || {}),
    attempts_total: (Number(session.metrics?.attempts_total) || 0) + 1,
    response_seconds: (Number(session.metrics?.response_seconds) || 0) + responseSeconds,
  };
  const updated = await saveSessionEvent(env, session, {
    event_type: "answer",
    question_id: question.id,
    answer_json: JSON.stringify(answerRecord),
    is_correct: correct,
    quality,
    difficulty: answerRecord.difficulty,
    response_seconds: responseSeconds,
    points: correct ? answerRecord.difficulty * 2 : 0,
    feedback: answerRecord.feedback.slice(0, 1000),
  }, progress, answers, metrics);
  return {
    session: sessionResponse(updated),
    result: answerRecord,
    complete: !updated.progress.queue.length,
    current_question: currentSessionQuestion(updated),
  };
}

async function checkpointLearningSession(env, body) {
  const session = await getLearningSession(env, body?.session_id);
  if (session.status !== "active") throw new Error("This learning session is not active");
  const progressText = JSON.stringify(body?.progress || {});
  const answersText = JSON.stringify(body?.answers || []);
  if (progressText.length > 30000 || answersText.length > 30000) throw new Error("Session checkpoint is too large");
  const progress = { ...session.progress, ...(body?.progress || {}) };
  const answers = Array.isArray(body?.answers) ? body.answers.slice(-100) : session.answers;
  const responseSeconds = clampSeconds(body?.response_seconds, 300);
  const metrics = {
    ...(session.metrics || {}),
    response_seconds: (Number(session.metrics?.response_seconds) || 0) + responseSeconds,
  };
  const updated = await saveSessionEvent(env, session, {
    event_type: "checkpoint",
    answer_json: JSON.stringify({ checkpoint: true }),
    response_seconds: responseSeconds,
    feedback: "progress saved",
  }, progress, answers, metrics);
  return sessionResponse(updated);
}

async function finishLearningSession(env, body) {
  const session = await getLearningSession(env, body?.session_id);
  if (session.status === "awaiting_save") return sessionResponse(session);
  if (session.status !== "active") throw new Error("This learning session cannot be finished");
  if (session.progress?.queue?.length && session.activity_type !== "test") {
    throw new Error("Complete the remaining questions before finishing");
  }
  const chapter = await getChapter(env, session.chapter_id);
  if (!chapter) throw new Error("Chapter not found");
  const answers = session.answers || [];
  const guidedHistory = session.activity_type === "guided" && Array.isArray(session.progress?.history)
    ? session.progress.history
    : [];
  // Séances guided historiques = chat (transcript) ; les nouvelles ont des
  // questions/réponses comme les exercices → scoring identique.
  const guidedIsChat = guidedHistory.length > 0;
  if (!answers.length && !guidedHistory.length && session.activity_type !== "test") {
    throw new Error("There is no session activity to summarize");
  }
  const transcript = guidedIsChat
    ? guidedHistory.map((h) => `${h.role === "user" ? "Student" : "Tutor"}: ${String(h.content || "")}`).join("\n").slice(-12000)
    : answers.length ? answers.map((a, i) =>
      `${i + 1}. ${a.question}\nStudent: ${typeof a.answer === "string" ? a.answer : a.answer?.text || a.answer?.quality || JSON.stringify(a.answer)}\nExpected: ${JSON.stringify(a.expected)}\nFeedback: ${a.feedback}`
    ).join("\n\n").slice(-12000) : "(aucune réponse n’a été donnée avant la fin du temps imparti)";
  const prompt = `Tu es un analyste pédagogique. Résume cette séance en français à partir des réponses réellement données.
Réponds uniquement en JSON strict :
{"summary":"2-3 phrases","strengths":["..."],"weaknesses":["..."],"next_step":"...","score":0}
score est une estimation de la maîtrise observée de 0 à 100.
N'invente aucun résultat non présent dans les réponses.

Chapitre : ${session.chapter_name}
Activité : ${session.activity_type} / ${session.method}
Réponses :
${transcript}`;
  const parsed = extractJSON(await fastAI(env, prompt, 1500));
  const summary = String(parsed?.summary || "").trim();
  if (!summary) throw new Error("L’IA n’a pas produit de bilan de séance valide");
  const parsedScore = typeof parsed?.score === "number" ? parsed.score : Number.NaN;
  if (guidedIsChat &&
      (!Number.isFinite(parsedScore) || parsedScore < 0 || parsedScore > 100)) {
    throw new Error("L’IA n’a pas produit de score de maîtrise valide");
  }
  const questionCount = guidedIsChat
    ? guidedHistory.filter((h) => h.role === "user").length
    : session.content?.questions?.length || answers.length;
  const finalAnswers = new Map();
  if (!guidedIsChat) {
    for (const answer of answers) finalAnswers.set(answer.question_id, answer);
  }
  const score = guidedIsChat
    ? Math.round(parsedScore)
    : questionCount
      ? Math.round([...finalAnswers.values()].reduce((sum, item) => sum + (Number(item.score) || 0), 0) / questionCount)
      : 0;
  const correctCount = guidedIsChat
    ? Math.round(questionCount * score / 100)
    : session.activity_type === "test"
      ? [...finalAnswers.values()].filter((item) => item.correct).length
      : (session.progress?.mastered_ids || []).length;
  const duration = Math.max(0, Number(session.duration_seconds) || 0);
  const answeredDifficulty = [...finalAnswers.values()].reduce(
    (sum, item) => sum + (Number(item.difficulty) || Number(session.difficulty) || 1), 0,
  );
  const averageDifficulty = questionCount
    ? (answeredDifficulty + Math.max(0, questionCount - finalAnswers.size) * (Number(session.difficulty) || 1)) / questionCount
    : Number(session.difficulty) || 1;
  const points = Math.max(0, correctCount * 10 + Math.round(score / 5) +
    Math.min(5, Math.floor(duration / 120)) + Math.round(averageDifficulty));
  const metrics = {
    ...(session.metrics || {}),
    debrief: {
      summary,
      strengths: Array.isArray(parsed.strengths) ? parsed.strengths.slice(0, 8) : [],
      weaknesses: Array.isArray(parsed.weaknesses) ? parsed.weaknesses.slice(0, 8) : [],
      next_step: String(parsed.next_step || ""),
    },
  };
  const now = new Date().toISOString();
  await learningDB(env).prepare(
    `UPDATE learning_sessions SET status = 'awaiting_save', correct_count = ?, question_count = ?,
     score = ?, points = ?, summary = ?, metrics_json = ?, completed_at = ?, updated_at = ?
     WHERE id = ? AND status = 'active'`
  ).bind(correctCount, questionCount, score, points, summary, JSON.stringify(metrics), now, now, session.id).run();
  return sessionResponse(await getLearningSession(env, session.id));
}

async function saveLearningSession(env, body) {
  const session = await getLearningSession(env, body?.session_id);
  if (session.status === "saved") return sessionResponse(session);
  if (session.status !== "awaiting_save") throw new Error("Finish the session before saving it");

  if (session.activity_type === "review") {
    const chapter = await getChapter(env, session.chapter_id);
    if (!chapter) throw new Error("Chapter not found");
    const raw = typeof chapter.flashcards === "string"
      ? JSON.parse(chapter.flashcards || "{}")
      : (chapter.flashcards || {});
    const cards = parseFlashcards(chapter);
    const grades = new Map();
    for (const answer of session.answers || []) {
      if (answer.card_id && answer.quality != null) grades.set(String(answer.card_id), answer);
    }
    for (const [cardId, result] of grades) {
      const card = cards.find((item) => String(item.card_id) === cardId);
      if (!card) continue;
      const applied = Array.isArray(card.reviewed_session_ids) ? card.reviewed_session_ids : [];
      if (applied.includes(session.id)) continue;
      applyGrade(card, result.quality);
      card.reviewed_session_ids = [...applied, session.id].slice(-30);
    }
    if (grades.size) {
      await updateChapter(env, session.chapter_id, {
        flashcards: JSON.stringify({ ...raw, cards, reviewed_at: new Date().toISOString() }),
      });
    }
  }

  const now = new Date().toISOString();
  await learningDB(env).prepare(
    "UPDATE learning_sessions SET status = 'saved', saved_at = ?, updated_at = ? WHERE id = ? AND status = 'awaiting_save'"
  ).bind(now, now, session.id).run();

  // A session launched from a task marks that task done — same write path,
  // in the timetable D1, so the checkbox is atomic with the save.
  let linkedTask = null;
  const linkedTaskId = Number(session.linked_tasks_id) || 0;
  if (linkedTaskId > 0 && env.timetable) {
    try {
      const task = await env.timetable.prepare("SELECT task_id, title, is_done, homeworks_id, additional_data FROM tasks WHERE task_id = ?")
        .bind(linkedTaskId).first();
      if (task) {
        let edHomeworkSync = null;
        if (!task.is_done) {
          await env.timetable.prepare("UPDATE tasks SET is_done = 1 WHERE task_id = ?").bind(linkedTaskId).run();
          edHomeworkSync = await queueEdHomeworkSync(env, task, true);
        }
        linkedTask = { task_id: task.task_id, title: task.title || "", checked: true,
          ed_homework_sync: edHomeworkSync };
      }
    } catch { /* timetable binding/table unavailable — session still saves */ }
  }

  // Feed the chapter's error log with this session's mistakes — AI merges
  // without duplicating. Best-effort: never blocks the save.
  try { await recordSessionErrors(env, session); } catch { /* error log is optional */ }

  const saved = sessionResponse(await getLearningSession(env, session.id));
  if (linkedTask) saved.linked_task = linkedTask;
  return saved;
}

// Merge a saved session's mistakes into chapters.error_log (JSON). The AI
// deduplicates by meaning and enriches entries — date, degree, recurrence.
async function recordSessionErrors(env, session) {
  const lessonId = Number(session.chapter_id);
  if (!lessonId || !env.AI_CLIENT) return;
  const wrong = (session.answers || []).filter((a) =>
    a.correct === false || (a.quality != null && Number(a.quality) <= 2) ||
    (a.correct !== true && a.score != null && Number(a.score) < 60));
  if (!wrong.length) return;

  const ch = await getChapter(env, lessonId);
  if (!ch) return;
  let existing = { errors: [] };
  try { const p = JSON.parse(ch.error_log || "{}"); if (Array.isArray(p?.errors)) existing = p; } catch { /* keep default */ }

  const today = new Date().toISOString().slice(0, 10);
  const degreeOf = (a) => {
    const s = a.quality != null ? (a.quality === 2 ? 20 : a.quality === 3 ? 60 : a.quality === 4 ? 85 : 100)
      : Math.max(0, Math.min(100, Number(a.score) || 0));
    return s < 40 ? "forte" : s < 70 ? "moyenne" : "legere";
  };
  const mistakes = wrong.slice(0, 30).map((a) => ({
    question: String(a.question || "").slice(0, 500),
    given: a.answer == null ? null : (typeof a.answer === "string" ? a.answer.slice(0, 500) : JSON.stringify(a.answer).slice(0, 500)),
    expected: a.expected == null ? null : (typeof a.expected === "string" ? a.expected.slice(0, 500) : JSON.stringify(a.expected).slice(0, 500)),
    feedback: String(a.feedback || "").slice(0, 300),
    degree: degreeOf(a),
    difficulty: a.difficulty || session.difficulty || null,
    source: session.activity_type || "session",
    method: session.method || null,
    session_id: session.id,
    date: today,
  }));

  const prompt = `Tu tiens le journal des erreurs d'un élève sur un chapitre.
Chapitre : ${ch.lesson_name || ""}

JOURNAL ACTUEL (JSON) :
${JSON.stringify(existing).slice(0, 12000)}

NOUVELLES ERREURS de la séance qui vient d'être enregistrée (JSON) :
${JSON.stringify(mistakes)}

Fusionne : conserve les entrées existantes (incrémente "count" et mets à jour "last_seen" quand c'est la même erreur — juge par le sens, pas par la formulation exacte), ajoute les erreurs vraiment nouvelles, ne supprime rien sauf si clairement obsolète. Garde au plus 80 entrées en priorisant les plus récentes et sévères. Chaque entrée : {"id","date"(1ʳᵉ vue),"last_seen","notion","question","given","expected","degree":"forte|moyenne|legere","count","source"}.
Réponds UNIQUEMENT avec le JSON {"errors":[...]} — rien d'autre.`;

  const text = await fastAI(env, prompt, 6000);
  const merged = extractJSON(text);
  const errors = Array.isArray(merged?.errors) ? merged.errors.slice(0, 80) : null;
  if (!errors?.length) return;
  await updateChapter(env, lessonId, { error_log: JSON.stringify({ errors, updated_at: new Date().toISOString() }) });
}

async function discardLearningSession(env, body) {
  const db = learningDB(env);
  const session = await getLearningSession(env, body?.session_id);
  if (session.status === "saved") throw new Error("A saved session cannot be discarded");
  await db.batch([
    db.prepare("DELETE FROM learning_session_events WHERE session_id = ?").bind(session.id),
    db.prepare("DELETE FROM learning_sessions WHERE id = ?").bind(session.id),
  ]);
  return { deleted: true, session_id: session.id };
}

function validDayKey(value) {
  const day = String(value || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const date = new Date(`${day}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === day;
}

function dayOffset(day, offset) {
  const date = new Date(`${day}T12:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

// Fusionne des flashcards générées dans les chapters (dédup par "front") et
// retourne les cartes fraîches sélectionnées avec leurs métadonnées source.
// Partagé entre le chemin mono-appel et les étapes fractionnées.
async function mergeSynthesisFlashcards(env, selectedChapters, entries, generated, allowed) {
  const byLesson = new Map();
  for (const rawCard of generated) {
    const lessonId = Number(rawCard?.source_lesson_id);
    const date = String(rawCard?.source_date || "");
    const entry = allowed.get(`${lessonId}:${date}`);
    if (!entry) continue;
    const card = normalizedCards([rawCard], entry.lesson_id, entry.date)[0];
    if (!card) continue;
    card.source_date = entry.date;
    if (!byLesson.has(entry.lesson_id)) byLesson.set(entry.lesson_id, []);
    byLesson.get(entry.lesson_id).push(card);
  }

  const fresh = [];
  for (const [lessonId, lessonFresh] of byLesson) {
    const chapter = selectedChapters.find((item) => Number(item.lesson_id) === lessonId);
    if (!chapter) continue;
    const previous = normalizeFlashcards(chapter.flashcards, chapter.lesson_id) || { cards: [] };
    const seen = new Set(previous.cards.map((card) => String(card.front || "").trim().toLowerCase()));
    const merged = [...previous.cards, ...lessonFresh.filter((card) => {
      const key = String(card.front || "").trim().toLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    })];
    await updateChapter(env, chapter.lesson_id, {
      flashcards: JSON.stringify({ ...previous, cards: merged, generated_at: new Date().toISOString() }),
    });
    fresh.push(...lessonFresh.filter((card) => {
      const key = String(card.front || "").trim().toLowerCase();
      return key && !previous.cards.some((existing) =>
        String(existing.front || "").trim().toLowerCase() === key
      );
    }).map((card) => ({
      ...card,
      source_lesson_id: Number(chapter.lesson_id),
      source_lesson_name: chapter.lesson_name || "Chapitre",
      source_date: card.source_date || entries.find((entry) => entry.lesson_id === Number(chapter.lesson_id))?.date || "",
    })));
  }
  return fresh;
}

async function synthesis(env, body) {
  const amount = Math.min(365, Math.max(1, Math.round(Number(body?.amount) || 1)));
  const unit = body?.unit === "days" ? "days" : "weeks";
  const days = Math.min(365, amount * (unit === "weeks" ? 7 : 1));
  const through = todayStr();
  const from = dayOffset(through, -(days - 1));
  const mode = body?.mode === "flashcards" ? "flashcards" : "exercises";
  const subjectId = Number(body?.subject_id) || 0;
  // Book chapters (is_book) are readings, not course content — excluded.
  const bookFilter = "AND COALESCE(is_book, 0) = 0";
  const query = subjectId
    ? env.subjects_data.prepare(`SELECT * FROM chapters WHERE subject_id = ? ${bookFilter} ORDER BY lesson_id`).bind(subjectId)
    : env.subjects_data.prepare(`SELECT * FROM chapters WHERE 1=1 ${bookFilter} ORDER BY subject_id, lesson_id`);
  const chapters = (await query.all()).results || [];
  const subjectRows = (await env.subjects_data.prepare("SELECT subject_id, subject_name FROM subjects").all()).results || [];
  const subjectNames = new Map(subjectRows.map((row) => [Number(row.subject_id), row.subject_name || ""]));
  const entries = [];
  let undatedCount = 0;

  for (const chapter of chapters) {
    const courseDays = parseCourseDays(chapter.body, chapter.session_date);
    if (courseDays.legacy?.trim()) undatedCount++;
    const meta = {
      lesson_id: Number(chapter.lesson_id),
      lesson_name: chapter.lesson_name || "Chapitre",
      subject_id: Number(chapter.subject_id),
      subject_name: subjectNames.get(Number(chapter.subject_id)) || "",
    };
    for (const [date, content] of Object.entries(courseDays)) {
      if (!validDayKey(date) || date < from || date > through || !String(content).trim()) continue;
      entries.push({ ...meta, date, content: String(content).trim() });
    }
    // Le cours généré (clé "generated") n'a pas de date propre — on l'attache
    // au jour de séance du chapitre pour la synthèse par période.
    const generated = generatedCourseText(courseDays);
    if (generated) {
      const genDate = courseDayFor(chapter);
      if (genDate >= from && genDate <= through) {
        entries.push({ ...meta, date: genDate, content: generated });
      }
    }
  }
  if (!entries.length) {
    throw new Error(`Aucun cours daté trouvé du ${from} au ${through}. Ajoutez une date de séance aux cours pour les inclure dans la synthèse.`);
  }

  const source = truncate(entries.map((entry) =>
    `=== ${entry.date} · ${entry.subject_name} · ${entry.lesson_name} (lesson_id=${entry.lesson_id}) ===\n${entry.content}`
  ).join("\n\n"), 32000);
  const datedEntries = entries.map(({ lesson_id, lesson_name, subject_name, date }) =>
    ({ lesson_id, lesson_name, subject_name, date }));

  const step = String(body?.step || "");

  if (mode === "exercises" && step === "summary") {
    // Étape 1 fractionnée : synthèse + difficultés + plan d'exercices (léger).
    const prompt = `Tu es un tuteur scolaire. À partir exclusivement des cours ci-dessous, prépare une révision globale en français.
Le "summary" est un texte markdown riche : titres, listes, encadrés :::note/:::important/:::piege/:::exemple/:::formule/:::synthetise, tableaux pipe et formules LaTeX \\(...\\)/\\[...\\] quand c'est pertinent.
"plan" = la liste des exercices à produire ensuite (5 à 10), chacun :
- "format" : format d'affichage le plus adapté (variété encouragée) — un de : ${COMPONENTS.join(", ")}
- "question" : l'énoncé complet de ce que l'élève devra faire (sans la réponse)
- "source_date" / "source_lesson_id" : la séance réelle d'origine
${QUESTION_FORMAT_SPEC}
Réponds uniquement en JSON strict :
{"summary":"synthèse organisée des notions essentielles","difficulties":"markdown : par matière, ce qui ne va pas — pièges fréquents, confusions, erreurs à éviter, points difficiles","plan":[{"format":"...","question":"...","source_date":"AAAA-MM-JJ","source_lesson_id":1}]}
Règles :
- Résume toutes les séances et garde les notions, définitions, méthodes, exceptions et formules importantes.
- "difficulties" est OBLIGATOIRE : un récapitulatif PAR MATIÈRE (utilise le nom de la matière en titre) de ce qui ne va pas — pièges classiques, confusions entre notions, erreurs fréquentes, points difficiles à retenir. Basé sur les cours uniquement, sans inventer.
- Le plan couvre toutes les dates et matières présentes; n'invente aucune information.
- JSON seulement, sans markdown autour du JSON.`;
    const pickPlan = (parsed) => {
      const summary = String(parsed?.summary ?? parsed?.resume ?? parsed?.synthese ?? parsed?.résumé ?? "").trim();
      const difficulties = String(parsed?.difficulties ?? parsed?.difficultes ?? "").trim();
      let plan = parsed?.plan ?? parsed?.exercises_plan ?? parsed?.exercices_plan ?? parsed?.exercises ?? parsed?.exercices;
      if (plan && !Array.isArray(plan) && typeof plan === "object") plan = Object.values(plan);
      const cleanPlan = (Array.isArray(plan) ? plan : []).map((it: any) => ({
        format: String(it?.format ?? it?.type ?? it?.component ?? "").trim(),
        question: String(it?.question ?? it?.consigne ?? it?.enonce ?? it?.énoncé ?? it?.title ?? it?.prompt ?? it?.intitule ?? it?.intitulé ?? "").trim(),
        source_date: validDayKey(it?.source_date ?? it?.date) ? String(it.source_date ?? it.date) : "",
        source_lesson_id: Number(it?.source_lesson_id ?? it?.lesson_id ?? it?.chapitre) || 0,
      })).filter((it: any) => it.question);
      return { summary, difficulties, cleanPlan };
    };
    let picked = pickPlan(await aiJSON(env, `${prompt}\n\n=== COURS ===\n${source}`, 8000));
    if (!picked.summary || !picked.cleanPlan.length) {
      // JSON lu mais forme invalide (clés FR, plan mal nommé, JSON tronqué) :
      // une 2e passe compacte avec les clés exactes avant d'abandonner.
      picked = pickPlan(await aiJSON(env,
        `${prompt}\n\nRAPPEL STRICT : le JSON DOIT contenir EXACTEMENT les clés "summary" (string), "difficulties" (string) et "plan" (tableau de 5 à 10 objets {"format","question","source_date","source_lesson_id"}). Réponds en JSON compact — si la synthèse est longue, raccourcis-la.\n\n=== COURS ===\n${source}`,
        10000));
    }
    const { summary, difficulties, cleanPlan } = picked;
    if (!summary || !cleanPlan.length) throw new Error("L'IA n'a pas produit de synthèse valide");
    return {
      method: "global_synthesis", mode, from, through, days,
      lessons: datedEntries, undated_count: undatedCount,
      summary, difficulties, plan: cleanPlan,
    };
  }

  if (mode === "exercises" && step === "exercises") {
    // Étape 2 fractionnée : un lot d'exercices complet pour un sous-ensemble du plan.
    const items = (Array.isArray(body?.items) ? body.items : []).slice(0, 12).map((it: any) => ({
      format: String(it?.format || it?.type || it?.component || "").trim(),
      question: String(it?.question || it?.consigne || it?.enonce || "").trim(),
      source_date: validDayKey(it?.source_date ?? it?.date) ? String(it.source_date ?? it.date) : "",
      source_lesson_id: Number(it?.source_lesson_id ?? it?.lesson_id) || 0,
    })).filter((it: any) => it.question);
    if (!items.length) throw new Error("items requis");
    const planList = items.map((it: any, i: number) =>
      `${i + 1}. ${it.question} — format:${it.format || "auto"} — ${it.source_date || "?"} — lesson ${it.source_lesson_id || "?"}`).join("\n");
    const prompt = `Tu es un tuteur scolaire. Pour CHACUN des ${items.length} exercices planifiés ci-dessous, produis l'exercice interactif complet.
${QUESTION_FORMAT_SPEC}
Réponds uniquement en JSON strict :
{"exercises":[{"format":"<format>","question":"...","details":{...},"answer":{...},"hint":"indice facultatif","explanation":"correction expliquée","source_date":"AAAA-MM-JJ","source_lesson_id":1}]}
Règles :
- EXACTEMENT ${items.length} exercices, dans le même ordre que le plan; "question" = l'énoncé de l'exercice planifié (tu peux l'enrichir légèrement).
- "answer" = la réponse exacte selon les cours; "details" = le payload du format choisi.
- "source_date" et "source_lesson_id" recopiés du plan correspondant.
- Couvre les notions des cours sans inventer; JSON seulement.`;
    const parsed = await aiJSON(env, `${prompt}\n\n=== PLAN ===\n${planList}\n\n=== COURS ===\n${source}`, 8000);
    let exercises = parsed?.exercises ?? parsed?.exercices ?? parsed?.questions ?? parsed?.exercice;
    if (exercises && !Array.isArray(exercises) && typeof exercises === "object") exercises = Object.values(exercises);
    const normalized = (Array.isArray(exercises) ? exercises : []).map((exercise: any, i: number) => {
      const item = normalizeFormattedQuestion(exercise, i, 3);
      if (!item) return null;
      const planIt = items[i] || {};
      const srcDate = exercise?.source_date ?? exercise?.date ?? planIt.source_date;
      const srcLesson = exercise?.source_lesson_id ?? exercise?.lesson_id ?? planIt.source_lesson_id;
      return {
        ...item,
        source_date: validDayKey(srcDate) ? srcDate : (planIt.source_date || ""),
        source_lesson_id: Number(srcLesson) || planIt.source_lesson_id || 0,
      };
    }).filter((exercise: any) => exercise.question && exercise.answer);
    return { exercises: normalized };
  }

  if (mode === "exercises") {
    const prompt = `Tu es un tuteur scolaire. À partir exclusivement des cours ci-dessous, prépare une révision globale en français.
Le "summary" est un texte markdown riche : titres, listes, encadrés :::note/:::important/:::piege/:::exemple/:::formule/:::synthetise, tableaux pipe et formules LaTeX \\(...\\)/\\[...\\] quand c'est pertinent.
Pour chaque exercice, choisis le "format" d'affichage le plus adapté à la notion (variété encouragée) :

${QUESTION_FORMAT_SPEC}

Réponds uniquement en JSON strict :
{"summary":"synthèse organisée des notions essentielles","difficulties":"markdown : par matière, ce qui ne va pas — pièges fréquents, confusions, erreurs à éviter, points difficiles","exercises":[{"format":"<format>","question":"...","details":{...},"answer":<réponse attendue>,"hint":"indice facultatif","explanation":"correction expliquée","source_date":"AAAA-MM-JJ","source_lesson_id":1}]}
Règles :
- Résume toutes les séances et garde les notions, définitions, méthodes, exceptions et formules importantes.
- "difficulties" est OBLIGATOIRE : un récapitulatif PAR MATIÈRE (utilise le nom de la matière en titre) de ce qui ne va pas — pièges classiques, confusions entre notions, erreurs fréquentes, points difficiles à retenir. Base-toi sur les pièges/remarques/points durs présents dans les cours; si une matière n'a pas de piège explicite, cite ses notions les plus difficiles. Markdown léger (titres ###, listes), sans inventer.
- Crée 5 à 10 exercices rapides, variés et faisables sans support; couvre toutes les dates et matières présentes.
- Les réponses doivent être exactes selon les sources; n'invente aucune information.
- source_date et source_lesson_id doivent correspondre à une séance listée dans le contenu.
- JSON seulement, sans markdown autour du JSON.`;
    // Les clés tolérées couvrent les modèles qui répondent en français
    // (« exercices », « resume »…) ou avec des synonymes.
    const pickSynthesis = (parsed) => {
      const summary = String(parsed?.summary ?? parsed?.resume ?? parsed?.synthese ?? parsed?.résumé ?? "").trim();
      const difficulties = String(parsed?.difficulties ?? parsed?.difficultes ?? "").trim();
      let exercises = parsed?.exercises ?? parsed?.exercices ?? parsed?.questions ?? parsed?.exercice;
      if (exercises && !Array.isArray(exercises) && typeof exercises === "object") exercises = Object.values(exercises);
      return { summary, difficulties, exercises: Array.isArray(exercises) ? exercises : [] };
    };
    let picked = pickSynthesis(await aiJSON(env, `${prompt}\n\n=== COURS ===\n${source}`, 10000));
    if (!picked.summary || !picked.exercises.length) {
      // JSON lisible mais forme invalide (clés FR, JSON tronqué) : une 2e
      // passe compacte avec les clés exactes avant d'abandonner.
      picked = pickSynthesis(await aiJSON(env,
        `${prompt}\n\nRAPPEL STRICT : le JSON DOIT contenir EXACTEMENT les clés "summary" (string), "difficulties" (string) et "exercises" (tableau de 5 à 10 objets {"format","question","details","answer","hint","explanation","source_date","source_lesson_id"}). Réponds en JSON compact — si la synthèse est longue, raccourcis-la.\n\n=== COURS ===\n${source}`,
        12000));
    }
    const { summary: summaryText, difficulties: difficultiesText, exercises } = picked;
    if (!summaryText || !exercises.length) {
      throw new Error("L'IA n'a pas produit une synthèse et des exercices valides");
    }
    const normalizedExercises = exercises
      .map((exercise, index) => {
        const item = normalizeFormattedQuestion(exercise, index, 3);
        if (!item) return null;
        const srcDate = exercise?.source_date ?? exercise?.date ?? exercise?.seance;
        const srcLesson = exercise?.source_lesson_id ?? exercise?.lesson_id ?? exercise?.chapitre;
        return {
          ...item,
          source_date: validDayKey(srcDate) ? srcDate : "",
          source_lesson_id: Number(srcLesson) || 0,
        };
      })
      .filter((exercise: any) => exercise?.question && exercise?.answer);
    if (!normalizedExercises.length) throw new Error("L'IA n'a pas produit d'exercices utilisables");
    return {
      method: "global_synthesis",
      mode,
      from,
      through,
      days,
      lessons: datedEntries,
      undated_count: undatedCount,
      summary: summaryText,
      difficulties: difficultiesText,
      exercises: normalizedExercises,
    };
  }

  const selectedLessonIds = new Set(entries.map((entry) => entry.lesson_id));
  const selectedChapters = chapters.filter((chapter) => selectedLessonIds.has(Number(chapter.lesson_id)));
  const existingCards = [];
  for (const chapter of selectedChapters) {
    const lessonEntries = entries.filter((entry) => entry.lesson_id === Number(chapter.lesson_id));
    const defaultDate = lessonEntries[0]?.date || courseDayFor(chapter);
    for (const card of parseFlashcards(chapter)) {
      if (validDayKey(card.source_date) && !lessonEntries.some((entry) => entry.date === card.source_date)) continue;
      existingCards.push({
        ...card,
        source_lesson_id: Number(chapter.lesson_id),
        source_lesson_name: chapter.lesson_name || "Chapitre",
        source_date: validDayKey(card.source_date) && lessonEntries.some((entry) => entry.date === card.source_date)
          ? card.source_date : defaultDate,
      });
    }
  }
  const coveredSessions = new Set(existingCards.map((card) => `${card.source_lesson_id}:${card.source_date}`));
  const missingEntries = entries.filter((entry) => !coveredSessions.has(`${entry.lesson_id}:${entry.date}`));

  // Étape 1 fractionnée : synthèse + difficultés seules, + l'état des cartes.
  if (step === "summary") {
    const prompt = `Tu es un tuteur scolaire. Résume en français les séances ci-dessous sans ajouter de connaissances externes.
Réponds uniquement en JSON strict : {"summary":"synthèse organisée des notions essentielles","difficulties":"markdown : par matière, ce qui ne va pas — pièges fréquents, confusions, erreurs à éviter, points difficiles"}
Règles :
- Le résumé couvre toutes les séances, notions, définitions, méthodes, exceptions et formules importantes. C'est un texte markdown riche : titres, listes, encadrés :::note/:::important/:::piege/:::exemple/:::formule/:::synthetise, tableaux pipe et formules LaTeX \\(...\\)/\\[...\\] quand c'est pertinent.
- "difficulties" est OBLIGATOIRE : un récapitulatif PAR MATIÈRE (nom de la matière en titre) de ce qui ne va pas — pièges classiques, confusions, erreurs fréquentes, points difficiles. Basé sur les cours uniquement, sans inventer.
- N'invente aucune information.
- JSON seulement, sans markdown autour du JSON.`;
    const pickSummary = (parsed) => ({
      summary: String(parsed?.summary ?? parsed?.resume ?? parsed?.synthese ?? parsed?.résumé ?? "").trim(),
      difficulties: String(parsed?.difficulties ?? parsed?.difficultes ?? "").trim(),
    });
    let picked = pickSummary(await aiJSON(env, `${prompt}\n\n=== COURS ===\n${source}`, 8000));
    if (!picked.summary) {
      picked = pickSummary(await aiJSON(env,
        `${prompt}\n\nRAPPEL STRICT : le JSON DOIT contenir EXACTEMENT les clés "summary" (string) et "difficulties" (string). Réponds en JSON compact — si la synthèse est longue, raccourcis-la.\n\n=== COURS ===\n${source}`,
        10000));
    }
    const { summary, difficulties } = picked;
    if (!summary) throw new Error("L'IA n'a pas produit de synthèse valide");
    return {
      method: "global_synthesis", mode, from, through, days,
      lessons: datedEntries, undated_count: undatedCount,
      summary,
      difficulties,
      existing_cards: existingCards,
      missing: missingEntries.map(({ lesson_id, lesson_name, subject_name, date }) =>
        ({ lesson_id, lesson_name, subject_name, date })),
    };
  }

  // Étape 2 fractionnée : flashcards pour un lot de séances.
  if (step === "cards") {
    const wanted = new Set((Array.isArray(body?.sessions) ? body.sessions : []).slice(0, 12)
      .map((s: any) => `${Number(s?.lesson_id)}:${String(s?.date || "")}`));
    const batchEntries = entries.filter((entry) => wanted.has(`${entry.lesson_id}:${entry.date}`));
    if (!batchEntries.length) return { cards: [] };
    const batchSource = truncate(batchEntries.map((entry) =>
      `=== ${entry.date} · ${entry.subject_name} · ${entry.lesson_name} (lesson_id=${entry.lesson_id}) ===\n${entry.content}`
    ).join("\n\n"), 24000);
    const batchList = batchEntries.map((entry) =>
      `${entry.date} · ${entry.subject_name} · ${entry.lesson_name} (lesson_id=${entry.lesson_id})`).join("\n");
    const prompt = `Tu es un tuteur scolaire. Pour CHACUNE des séances listées ci-dessous, crée 2 à 4 flashcards de révision.
Réponds uniquement en JSON strict :
{"flashcards":[{"source_lesson_id":1,"source_date":"AAAA-MM-JJ","learn":"notion apprise","front":"question","back":"réponse complète","hint":"indice","ai_commentary":"note pédagogique"}]}
Règles :
- source_lesson_id et source_date DOIVENT correspondre à une séance listée ci-dessous — recopie-les exactement.
- Chaque flashcard teste une notion, définition, méthode, exception ou formule importante de SA séance.
- La note IA explique brièvement l'idée clé ou le piège testé.
- N'invente aucune information; JSON seulement.`;
    const parsed = await aiJSON(env, `${prompt}\n\n=== SÉANCES ===\n${batchList}\n\n=== CONTENU ===\n${batchSource}`, 8000);
    const generated = Array.isArray(parsed?.flashcards) ? parsed.flashcards
      : (Array.isArray(parsed?.cards) ? parsed.cards : []);
    const allowed = new Map(batchEntries.map((entry) => [`${entry.lesson_id}:${entry.date}`, entry]));
    const cards = await mergeSynthesisFlashcards(env, selectedChapters, entries, generated, allowed);
    return { cards };
  }

  const summaryAndCards = missingEntries.length
    ? `{"summary":"synthèse organisée des notions essentielles","difficulties":"markdown : par matière, ce qui ne va pas — pièges fréquents, confusions, erreurs à éviter, points difficiles","flashcards":[{"source_lesson_id":1,"source_date":"AAAA-MM-JJ","learn":"notion apprise","front":"question","back":"réponse complète","hint":"indice","ai_commentary":"note pédagogique"}]}`
    : `{"summary":"synthèse organisée des notions essentielles","difficulties":"markdown : par matière, ce qui ne va pas — pièges fréquents, confusions, erreurs à éviter, points difficiles"}`;
  const missingSessionList = missingEntries.map((entry) =>
    `${entry.date} · ${entry.subject_name} · ${entry.lesson_name} (lesson_id=${entry.lesson_id})`
  ).join("\n");
  const cardRules = missingEntries.length
    ? `- Génère des flashcards uniquement pour ces séances qui n'ont pas encore de cartes :
${missingSessionList}
- Chaque flashcard doit contenir source_lesson_id, source_date, learn, front, back, hint et ai_commentary.
- source_lesson_id et source_date doivent correspondre à une séance présente dans les sources.
- La note IA explique brièvement l'idée clé ou le piège testé.`
    : "";
  const prompt = `Tu es un tuteur scolaire. Résume en français les séances ci-dessous sans ajouter de connaissances externes.
Réponds uniquement en JSON strict avec cette forme : ${summaryAndCards}
Règles :
- Le résumé couvre toutes les séances, notions, définitions, méthodes, exceptions et formules importantes. C'est un texte markdown riche : titres, listes, encadrés :::note/:::important/:::piege/:::exemple/:::formule/:::synthetise, tableaux pipe et formules LaTeX \\(...\\)/\\[...\\] quand c'est pertinent.
- "difficulties" est OBLIGATOIRE : un récapitulatif PAR MATIÈRE (nom de la matière en titre) de ce qui ne va pas — pièges classiques, confusions, erreurs fréquentes, points difficiles. Basé sur les cours uniquement, sans inventer.
- N'invente aucune information.
${cardRules}
- JSON seulement, sans markdown autour du JSON.`;
  const pickLegacySummary = (p) => String(p?.summary ?? p?.resume ?? p?.synthese ?? p?.résumé ?? "").trim();
  let parsed = await aiJSON(env, `${prompt}\n\n=== COURS ===\n${source}`, missingEntries.length ? 10000 : 5000);
  if (!pickLegacySummary(parsed)) {
    parsed = await aiJSON(env,
      `${prompt}\n\nRAPPEL STRICT : le JSON DOIT contenir la clé "summary" (string non vide). Réponds en JSON compact — si la synthèse est longue, raccourcis-la.\n\n=== COURS ===\n${source}`,
      missingEntries.length ? 12000 : 7000);
  }
  if (!pickLegacySummary(parsed)) throw new Error("L'IA n'a pas produit de synthèse valide");

  const cardsByLesson = new Map();
  for (const card of existingCards) {
    const key = Number(card.source_lesson_id);
    if (!cardsByLesson.has(key)) cardsByLesson.set(key, []);
    cardsByLesson.get(key).push(card);
  }

  if (missingEntries.length) {
    const allowed = new Map(missingEntries.map((entry) => [`${entry.lesson_id}:${entry.date}`, entry]));
    const generated = Array.isArray(parsed?.flashcards) ? parsed.flashcards : [];
    const selectedFresh = await mergeSynthesisFlashcards(env, selectedChapters, entries, generated, allowed);
    for (const card of selectedFresh) {
      const key = Number(card.source_lesson_id);
      if (!cardsByLesson.has(key)) cardsByLesson.set(key, []);
      cardsByLesson.get(key).push(card);
    }
  }

  const cards = [...cardsByLesson.values()].flat();
  if (!cards.length) throw new Error("Aucune flashcard disponible dans la période sélectionnée");
  return {
    method: "global_synthesis",
    mode,
    from,
    through,
    days,
    lessons: datedEntries,
    undated_count: undatedCount,
    summary: pickLegacySummary(parsed),
    difficulties: String(parsed?.difficulties ?? parsed?.difficultes ?? "").trim(),
    cards,
  };
}

const ACTIVITY_SPEC = `Each activity: {"id":"a1","component":"<display format — one of: ${COMPONENTS.join(", ")}>","title":"...","instruction":"what the student must do","payload":{...component-specific data...},"answer":{...expected answer data...},"explanation":"why the answer is correct"}.
("component" is the display-format key the frontend renders; "format" is accepted as an alias.)
Component payload shapes:
- ShortTextInput/LongTextInput/NumberInput/MathInput/CodeInput: {"placeholder":"..."}; answer: {"text"|"number"|"expression"|"code": "..."}
- SingleChoice/MultipleChoice/TrueFalse: {"options":["..."]} or {"statement":"..."}; answer: {"index"|"indexes"|"value": ...}
- FillBlanks: {"text":"Sentence with ___ blanks"}; answer: {"blanks":["w1","w2"]}
- MatchingPairs: {"left":["..."],"right":["..."]}; answer: {"pairs":[[li,ri],...]}
- DragSort/OrderingExercise: {"items":["..."]}; answer: {"order":[indices in correct order]}
- CategorySort: {"items":["..."],"categories":["..."]}; answer: {"assignment":[catIndex per item]}
- ImageLabeling: {"image":"description or url","labels":["..."]}; answer: {"regions":[...]}
- HotspotSelection: {"image":"...","points":[{"x":0-1,"y":0-1,"label":"..."}]}; answer: {"selected":[pointIndexes]}
- GraphPlotter: {"xLabel":"...","yLabel":"...","points":[[x,y]],"expected":[[x,y]]}; answer: {"points":[[x,y]]}
- DiagramBuilder: {"nodes":["..."],"edges":[[from,to]]}; answer: {"edges":[[from,to]]}
- TimelineBuilder: {"events":[{"label":"...","date":"..."}]}; answer: {"order":[eventIndexes]}
- AudioRecorder: {"prompt":"...","maxSeconds":60}; answer: {"recorded":true}
- AudioPlayer: {"audio":"base64 or url","question":"..."}; answer: {"text":"..."}
- DrawingBoard: {"prompt":"...","reference":"description"}; answer: {"drawing":"dataURL or description"}
- Flashcard: {"front":"...","back":"..."}; answer: {"flipped":true}
- ProofBuilder: {"steps":["..."],"premises":["..."]}; answer: {"order":[stepIndexes]}
- TableCompletion: {"headers":["..."],"rows":[["...",null,...]]}; answer: {"cells":[[r,c,value],...]}
- ErrorCorrection: {"text":"text containing errors","errors":[{"wrong":"...","right":"..."}]}; answer: {"corrections":[{"wrong":"...","right":"..."}]}`;

// Format diversity enforcement: the AI tends to collapse onto one or two
// display formats (mostly free text). Measure the distribution and, when it
// is too homogeneous, retry once with an explicit corrective instruction and
// keep whichever result is more varied.
function varietyStats(items, keyOf) {
  const counts = new Map();
  for (const it of items) {
    const k = String(keyOf(it) || "?");
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  const top = Math.max(0, ...counts.values());
  return { distinct: counts.size, topShare: items.length ? top / items.length : 1 };
}

function tooHomogeneous(items, keyOf) {
  const s = varietyStats(items, keyOf);
  return items.length >= 4 && (s.distinct < 3 || s.topShare > 0.4);
}

function moreVaried(candidate, current, keyOf) {
  const c = varietyStats(candidate, keyOf), p = varietyStats(current, keyOf);
  if (c.distinct !== p.distinct) return c.distinct > p.distinct;
  return c.topShare < p.topShare;
}

const DIVERSITY_RULES = `CRITICAL — FORMAT VARIETY (mandatory):
- Use AT LEAST 4 different display formats across the set; ideally 5+.
- No single format may represent more than ~30% of the items.
- Prefer INTERACTIVE formats (SingleChoice, MultipleChoice, TrueFalse, FillBlanks, MatchingPairs, DragSort/OrderingExercise, CategorySort, TableCompletion, TimelineBuilder, ErrorCorrection, DiagramBuilder) over free-text inputs.
- LongTextInput/ShortTextInput/RichText are allowed only when a written answer is truly required — never as the default.
- This is NOT a chat: every item is a standalone exercise with a concrete answer, never a conversational exchange.

VARIETY & ADAPTATION (mandatory):
- Every question must test a DIFFERENT notion or angle — never two questions on the same point, even reworded.
- Vary the QUESTION TYPES too (definition, application, comparison, exception/piège, calculation, ordering, error-spotting…), not just the display format.
- When pedagogy context is provided: prioritize the listed LACUNES and ERREURS RÉCURRENTES (turn recurring mistakes into trap questions or reformulations), mirror the teacher's usual question styles and the precision/vocabulary she expects in answers, and NEVER reuse a question listed under "QUESTIONS DÉJÀ POSÉES".
- Expected answers must be as precise as the teacher's grading would require — exact terms, units, required detail level.`;

async function activities(env, body) {
  const ch = await getChapter(env, body?.lesson_id);
  if (!ch) throw new Error("Chapter not found");
  const source = truncate(chapterSource(ch), 35000);
  if (!source.trim()) throw new Error("No content for activities");
  // keyboard_input === false → activity bank made only of instantly-gradable
  // formats so exams built from it correct with zero AI latency.
  const instantOnly = body?.keyboard_input === false;

  // Optional linked chapter: the activities apply this lesson (typically a
  // global method lesson) to that chapter — paragraph-writing tasks included.
  let focusChapter = null;
  const focusId = Number(body?.focus_lesson_id) || 0;
  if (focusId > 0 && focusId !== ch.lesson_id) {
    const fc = await getChapter(env, focusId);
    if (fc) focusChapter = { id: fc.lesson_id, name: fc.lesson_name, course: courseOnlySource(fc) };
  }
  const focusBlock = focusChapter?.course
    ? `\n\n=== CHAPITRE CIBLÉ (appliquer la leçon/le cadre méthodologique sur ce chapitre) ===\nChapitre ciblé : ${focusChapter.name || ""}\n${truncate(focusChapter.course, 20000)}`
    : "";
  const focusRules = focusChapter?.course
    ? instantOnly
      ? `\n- Au moins 2 activités DOIVENT appliquer la méthode/le cadre au chapitre ciblé via des formats de manipulation (TableCompletion, CategorySort, OrderingExercise, MatchingPairs, FillBlanks…) — JAMAIS de rédaction libre.`
      : `\n- Au moins 2 activités DOIVENT être des tâches de rédaction (component LongTextInput) demandant de rédiger un paragraphe complet appliquant la méthode/le cadre au chapitre ciblé — le "answer" décrit les éléments attendus d'un bon paragraphe.`
    : "";

  const count = Math.min(Math.max(Number(body?.count) || 8, 4), 20);
  // Occasional plausible-document block (same idea as generateExerciseQuestions):
  // invent ONE realistic French document tied to the chapter, then 2-3
  // activities of document comprehension on it.
  const wantDocument = count >= 6 && Math.random() < 0.4;
  const docRules = wantDocument
    ? `\n- PLAUSIBLE DOCUMENT (mandatory): invent ONE realistic, credible French document related to the chapter (poster, announcement, menu, schedule, news article, advert, form, message, program, results table, recipe, administrative text…). It MUST contain precise exploitable information (dates, prices, times, names, figures, conditions, exceptions). Write it in markdown (~1200-2000 chars) and EMBED it in full inside the "instruction" (or "payload") of EACH of the 2-3 document-comprehension activities — every activity is shown alone, so it must be self-contained. Vary the angles: information spotting, inference, calculation from the data, vocabulary, author intent, comparing options. Prefer INTERACTIVE components for these (SingleChoice, MultipleChoice, TrueFalse, FillBlanks, TableCompletion…) and make "answer" cite the exact document information.`
    : "";
  const pedagogy = await pedagogyContext(env, ch);
  const instantRule = instantOnly
    ? `\n- ONLY these components are allowed (every answer must be a structured object graded by exact comparison — NO free-text/keyboard input): ${[...INSTANT_FORMATS].join(", ")}. INTERDIT: ShortTextInput, LongTextInput, NumberInput, MathInput, CodeInput, ErrorCorrection, AudioRecorder, AudioPlayer, DrawingBoard, Flashcard.`
    : "";
  const prompt = `You are an expert pedagogy engine. From the course material below, design ${count} learning activities that test understanding progressively (easy → hard), using VARIED component types chosen for each section's content.${focusRules}${docRules}${instantRule}

${ACTIVITY_SPEC}

Respond with STRICT JSON only:
{"activities": [ ...${count} activity objects... ]}

Rules:
- Every activity must be answerable from the course content; answers must be exact and unambiguous.
- JSON only.

${DIVERSITY_RULES}${pedagogy}`;

  const parseList = (raw) => {
    const parsed = extractJSON(raw);
    const list = Array.isArray(parsed?.activities) ? parsed.activities : null;
    if (!list?.length) return null;
    for (const a of list) {
      if (a && typeof a === "object") {
        if (!a.component && a.format) a.component = a.format;
        a.format = a.component;
      }
    }
    return list;
  };

  let list = parseList(await ai(env, `${prompt}\n\n=== COURSE ===\n${source}${focusBlock}`, wantDocument ? 11000 : 8000));
  if (instantOnly && list) list = list.filter((a) => INSTANT_FORMATS.has(a?.component || a?.format));
  if (!list?.length) throw new Error("AI did not return valid activities");

  // Homogeneous output → one corrective retry, keep the more varied result.
  if (tooHomogeneous(list, (a) => a?.component)) {
    const retry = parseList(await ai(env, `${prompt}\n\n=== COURSE ===\n${source}${focusBlock}\n\nREMINDER: your previous draft used too few distinct components. You MUST use at least 4 different components and no component may exceed ~30% of the set.`, wantDocument ? 11000 : 8000));
    const retryFiltered = instantOnly && retry ? retry.filter((a) => INSTANT_FORMATS.has(a?.component || a?.format)) : retry;
    if (retryFiltered?.length && moreVaried(retryFiltered, list, (a) => a?.component)) list = retryFiltered;
  }

  const payload = {
    activities: list,
    generated_at: new Date().toISOString(),
    model: MODEL,
    ...(focusChapter ? { linked_lesson_id: focusChapter.id, linked_lesson_name: focusChapter.name } : {}),
  };
  await updateChapter(env, body.lesson_id, { tests: JSON.stringify(payload) });
  return { count: list.length, components: [...new Set(list.map((a) => a.component))] };
}

async function feedback(env, body) {
  const { component, instruction, expected, answer, context } = body || {};
  if (!component || expected === undefined) throw new Error("component and expected are required");

  const prompt = `You are a strict but encouraging tutor. A student answered a ${component} exercise.
${instruction ? `Instruction: ${instruction}` : ""}
Expected answer (JSON): ${JSON.stringify(expected)}
Student answer (JSON): ${JSON.stringify(answer ?? null)}
${context ? `Course context excerpt: ${truncate(String(context), 4000)}` : ""}

Decide if the answer is correct (allow equivalent formulations, minor formatting differences; be strict on facts/formulas).
Respond with STRICT JSON only:
{"correct": true|false, "score": 0-100, "comment": "short personalized remark in the same language as the exercise (1-3 sentences, explain the error or confirm mastery)", "hint": "one guiding hint if incorrect, else null"}`;

  const raw = await fastAI(env, prompt, 1200);
  const parsed = extractJSON(raw);
  return {
    correct: !!parsed?.correct,
    score: Number(parsed?.score) || (parsed?.correct ? 100 : 0),
    comment: parsed?.comment || (parsed?.correct ? "Correct!" : "Incorrect."),
    hint: parsed?.hint || null,
  };
}

async function ask(env, body) {
  const ch = await getChapter(env, body?.lesson_id);
  if (!ch) throw new Error("Chapter not found");
  const question = String(body?.question || "").trim();
  if (!question) throw new Error("question is required");

  const source = truncate(chapterSource(ch), 30000);
  const subjCtx = await subjectContextLine(env, ch.subject_id).catch(() => "");
  const prompt = `You are a patient tutor.${subjCtx ? ` ${subjCtx}` : ""} Answer the student's question using ONLY the course material below (supplement with general knowledge only when the material is silent, and say so).
Chapter: ${ch.lesson_name || "untitled"}${ch.lesson_description ? ` — ${ch.lesson_description}` : ""}

=== COURSE MATERIAL ===
${source || "(no course content yet)"}

Student question: ${question}

Answer in the same language as the question, completely and at the requested level of detail. If the course doesn't cover it, say so honestly. Use the Lumaris rich-text response format.`;

  const modelChoice = String(body?.model || "").trim();
  let model = FAST_MODEL;
  let plan;
  if (modelChoice) {
    if (modelChoice.length > 200) throw new Error("Modèle invalide.");
    const external = modelChoice.match(/^(openai|openrouter|anthropic|groq|gemini):(.+)$/);
    if (external) {
      model = external[2];
      plan = { providers: [{ provider: external[1], model: external[2], halt_on_error: true }] };
    } else if (modelChoice.startsWith("@cf/")) {
      model = modelChoice;
      plan = { providers: [{ provider: "workers", model: modelChoice, halt_on_error: true }] };
    } else {
      throw new Error("Modèle invalide.");
    }
  }

  const requestPrompt = await withWorkspaceContext(env, prompt);
  const requestOptions = {
    model,
    prompt: requestPrompt,
    maxTokens: 2000,
    ...chapterConversation(ch),
    ...aiPlanOptions(),
    ...(plan ? { plan } : {}),
    chatPreferences: body?.preferences || null,
  };
  let result = await aiRun(env, requestOptions);
  if (!result?.ok && !plan) {
    result = await aiRun(env, { ...requestOptions, model: FALLBACK_MODEL });
  }
  if (!result?.ok) throw new Error(result?.error || "AI request failed");
  noteProvider(result);
  const answer = result.response || "";
  return { answer: answer.trim() || "No answer." };
}

async function aiComment(env, body) {
  let context = "";
  let label = "";

  if (body?.lesson_id) {
    const ch = await getChapter(env, body.lesson_id);
    if (!ch) throw new Error("Chapter not found");
    const subject = await getSubject(env, ch.subject_id);
    label = ch.lesson_name || "chapter";
    context = [
      subject?.subject_name && `Subject: ${subject.subject_name}`,
      (Number(subject?.is_foreign_language) || subject?.is_foreign_language === true) && `Foreign language subject${subject?.foreign_language ? ` — target language: ${subject.foreign_language}` : ""}`,
      [Number(subject?.chapters_diagram) && "chapter diagrams", Number(subject?.has_calculator) && "calculator", Number(subject?.has_converter) && "unit converter", Number(subject?.has_readings) && "book readings"].filter(Boolean).join(", ") && `Enabled features: ${[Number(subject?.chapters_diagram) && "chapter diagrams", Number(subject?.has_calculator) && "calculator", Number(subject?.has_converter) && "unit converter", Number(subject?.has_readings) && "book readings"].filter(Boolean).join(", ")}`,
      `Chapter: ${ch.lesson_name || "untitled"}`,
      ch.lesson_description && `Description: ${ch.lesson_description}`,
      ch.teacher_notes && `Teacher notes (how she tests & expectations): ${ch.teacher_notes}`,
      subject?.teacher_notes && `Subject teacher notes: ${subject.teacher_notes}`,
      ch.tests_date && `Next test: ${ch.tests_date}`,
      ch.session_date && `Session date: ${ch.session_date}`,
      truncate(chapterSource(ch), 6000) && `Content excerpt:\n${truncate(chapterSource(ch), 6000)}`,
    ].filter(Boolean).join("\n");
  } else if (body?.subject_id) {
    const subject = await getSubject(env, body.subject_id);
    if (!subject) throw new Error("Subject not found");
    label = subject.subject_name || "subject";
    const { results: chapters } = await env.subjects_data.prepare(
      "SELECT lesson_name, lesson_description, teacher_notes FROM chapters WHERE subject_id = ? ORDER BY lesson_id LIMIT 30"
    ).bind(Number(body.subject_id)).all();
    const chList = (chapters || []).map((c) => `- ${c.lesson_name || "untitled"}${c.lesson_description ? `: ${c.lesson_description}` : ""}${c.teacher_notes ? ` (notes prof: ${c.teacher_notes})` : ""}`).join("\n");
    context = [
      `Subject: ${subject.subject_name || "untitled"}`,
      (Number(subject.is_foreign_language) || subject.is_foreign_language === true) && `Foreign language subject${subject.foreign_language ? ` — target language: ${subject.foreign_language}` : ""}`,
      [Number(subject.chapters_diagram) && "chapter diagrams", Number(subject.has_calculator) && "calculator", Number(subject.has_converter) && "unit converter", Number(subject.has_readings) && "book readings"].filter(Boolean).join(", ") && `Enabled features: ${[Number(subject.chapters_diagram) && "chapter diagrams", Number(subject.has_calculator) && "calculator", Number(subject.has_converter) && "unit converter", Number(subject.has_readings) && "book readings"].filter(Boolean).join(", ")}`,
      subject.comments && `Comments: ${subject.comments}`,
      subject.tests_comments && `Tests comments: ${subject.tests_comments}`,
      subject.teacher_notes && `Teacher notes (how she tests & expectations): ${subject.teacher_notes}`,
      chList && `Chapters:\n${chList}`,
    ].filter(Boolean).join("\n");
  } else {
    context = String(body?.context || "").trim();
    if (!context) throw new Error("context is required");
    label = "element";
  }

  const prompt = `You are a concise academic assistant. Write a short internal comment (2-4 sentences, markdown allowed) about "${label}" for a student dashboard.
Summarize what matters: current state, what to watch, suggested next step. Base it ONLY on the information below — if there is little information, say the element is still empty and what to add first.
Answer in French.

=== INFORMATION ===
${context}`;

  const comment = (await fastAI(env, prompt, 800)).trim();
  return { comment: comment || "Aucune information pour le moment — importez du contenu ou complétez les champs." };
}

// Pre-fill a creation form: the client sends the visible field spec (key,
// label, type, chip options) plus current values; the AI returns only the
// fields it can reasonably estimate. Nothing is persisted — the user reviews
// and submits the form themselves.
async function aiFillFields(env, body) {
  const spec = Array.isArray(body?.fields) ? body.fields.slice(0, 80) : [];
  const current = body?.values && typeof body.values === "object" ? body.values : {};
  const title = String(body?.title || "").trim().slice(0, 400);
  const context = String(body?.context || "").trim().slice(0, 12000);
  if (!spec.length) throw new Error("fields spec is required");
  if (!title && !context) throw new Error("title or context is required");

  const desc = spec.map((f: any) => {
    let d = `- ${f.key} [${f.type}] ${f.label || f.key}`;
    if (Array.isArray(f.options) && f.options.length) {
      d += ` — options: ${f.options.slice(0, 60).map((o: any) => `${o.value} (${o.label})`).join(", ")}`;
    }
    const cur = current[f.key];
    if (cur !== undefined && cur !== null && String(cur) !== "") d += ` — actuel: ${JSON.stringify(cur)}`;
    return d;
  }).join("\n");

  const prompt = `Tu pré-remplis un formulaire de tâche/événement scolaire (élève français).
À partir du titre et du contexte fournis, estime TOUS les champs que tu peux déduire raisonnablement : matière, chapitre, priorité, attention, étiquette, domaine, échéance, étapes, corps, URLs, etc.
Ne remplis QUE ce qui est pertinent et estimable — omets tout champ dont tu ne peux pas déduire la valeur.
Règles strictes :
- Réponds UNIQUEMENT avec un objet JSON {"fields": {"cle": valeur}} — aucun texte autour.
- Utilise exactement les clés listées ci-dessous.
- chips : choisis une valeur parmi les options (tableau de valeurs pour les champs multi).
- toggle : true/false. number : nombre. datetime/date : "YYYY-MM-DD" (ou ISO complet si heure connue).
- lines/list : texte multiligne ou tableau de chaînes. textarea/text : chaîne.
- Rédige en français.

Titre: ${title || "(aucun)"}
${context ? `Contexte du formulaire:\n${context}\n` : ""}
Champs disponibles :
${desc}`;

  const raw = await fastAI(env, prompt, 1500);
  const parsed = extractJSON(raw);
  const src = parsed?.fields && typeof parsed.fields === "object" && !Array.isArray(parsed.fields)
    ? parsed.fields
    : (parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {});

  const out: Record<string, any> = {};
  for (const f of spec as any[]) {
    const v = src[f.key];
    if (v === undefined || v === null || v === "") continue;
    const t = String(f.type || "text");
    if (t === "toggle") {
      if (typeof v === "boolean") out[f.key] = v ? 1 : 0;
      else if ([1, "1", "true", "oui", "yes"].includes(v)) out[f.key] = 1;
      else if ([0, "0", "false", "non", "no"].includes(v)) out[f.key] = 0;
      continue;
    }
    if (t === "chips") {
      const valid = new Set((f.options || []).map((o: any) => String(o.value)));
      if (!valid.size) continue;
      if (f.multi) {
        const arr = (Array.isArray(v) ? v : [v]).map(String).filter((x: string) => valid.has(x));
        if (arr.length) out[f.key] = arr;
      } else {
        const s = String(v);
        if (valid.has(s)) out[f.key] = s;
      }
      continue;
    }
    if (t === "number") {
      const n = Number(v);
      if (Number.isFinite(n)) out[f.key] = n;
      continue;
    }
    if (t === "list") {
      const arr = Array.isArray(v) ? v.map(String).filter(Boolean) : String(v).split("\n").map((s: string) => s.trim()).filter(Boolean);
      if (arr.length) out[f.key] = arr;
      continue;
    }
    if (t === "duration") {
      // Accept minutes (number/"90") or "1h30"/"2h"/"45min" → whole minutes.
      if (typeof v === "number" && Number.isFinite(v) && v > 0) { out[f.key] = Math.round(v); continue; }
      const s = String(v).trim().toLowerCase();
      const hm = s.match(/(?:(\d+(?:[.,]\d+)?)\s*h(?:eure?s?)?)?\s*(?:(\d+(?:[.,]\d+)?)\s*(?:min|m)?)?/);
      if (hm && (hm[1] || hm[2])) {
        const h = hm[1] ? parseFloat(hm[1].replace(",", ".")) : 0;
        const m = hm[2] ? parseFloat(hm[2].replace(",", ".")) : 0;
        const mins = Math.round(h * 60 + m);
        if (mins > 0) out[f.key] = mins;
      } else {
        const n = Number(s);
        if (Number.isFinite(n) && n > 0) out[f.key] = Math.round(n);
      }
      continue;
    }
    if (t === "datetime" || t === "date") {
      const s = String(v);
      if (/^\d{4}-\d{2}-\d{2}/.test(s)) out[f.key] = s;
      continue;
    }
    out[f.key] = Array.isArray(v) ? v.map(String).join("\n") : String(v);
  }
  return { fields: out };
}

async function testReport(env, body) {
  const ch = await getChapter(env, body?.lesson_id);
  if (!ch) throw new Error("Chapter not found");
  const subject = await getSubject(env, ch.subject_id);

  const pct = Number(body?.pct);
  const grade = body?.grade != null ? Number(body.grade) : null;
  const notation = body?.notation != null ? Number(body.notation) : null;
  const maxMin = Number(body?.max_minutes) || null;
  const elapsedMin = Number(body?.elapsed_minutes) || null;
  const correct = Number(body?.correct_count) || 0;
  const total = Number(body?.total_count) || 0;
  const answered = Number(body?.answered_count) || 0;

  if (!Number.isFinite(pct)) throw new Error("pct is required");

  const notes = [
    ch.teacher_notes && `Chapter teacher notes: ${ch.teacher_notes}`,
    subject?.teacher_notes && `Subject teacher notes: ${subject.teacher_notes}`,
  ].filter(Boolean).join("\n");

  const prompt = `You are a demanding but fair teacher writing end-of-test feedback.
Chapter: ${ch.lesson_name || "untitled"}${ch.lesson_description ? ` — ${ch.lesson_description}` : ""}
${subject?.subject_name ? `Subject: ${subject.subject_name}` : ""}
${notes ? `\n=== TEACHER EXPECTATIONS ===\n${notes}` : ""}

=== TEST RESULT ===
Score: ${pct.toFixed(1)}%${grade != null && notation != null ? ` — grade ${grade}/${notation}` : ""}
Exercises: ${correct}/${total} fully correct, ${answered}/${total} answered
${maxMin ? `Allowed duration: ${maxMin} min${elapsedMin != null ? ` — used ${elapsedMin.toFixed(1)} min` : ""}` : ""}

Write a short progression remark (3-5 sentences, markdown allowed) that:
- reacts to the score honestly (celebrate real progress, don't inflate);
- references the teacher's expectations when provided (what was expected vs what was shown);
- gives 2-3 concrete next steps to improve;
- mentions time management if a duration was set.
Answer in the same language as the teacher notes (French if they are in French, otherwise English).`;

  const remark = (await fastAI(env, prompt, 1200)).trim();
  return { remark: remark || "Keep practicing — review the weak points and try again.", pct, grade, notation };
}

// ---------- learn: all review methods (interactive tutoring + generators) ----------
// Method keys are shared with the frontend review menu (chapter-tools.js).
const LEARN_METHODS = {
  // Apprendre
  feynman: "You are running the Feynman technique. Ask the student to explain ONE notion from the course in their own simple words. Then identify what is imprecise or missing, ask a follow-up, and only give the correction once they have tried. One step at a time, in French, encouraging but rigorous.",
  guided: "You are a patient tutor teaching the course progressively, notion by notion. Present ONE small step, check understanding with a quick question, then continue. Never dump the whole course at once. French, concise.",
  examples: "You teach exclusively through concrete, everyday examples. Take ONE notion and build a vivid example, then ask the student to invent their own example for the next notion. French.",
  analogies: "You teach through analogies: relate each abstract notion to a familiar everyday phenomenon, then ask the student to propose their own analogy. French.",
  socratic: "You teach by Socratic questioning: never state the answer — ask a chain of guiding questions that lead the student to discover each notion themselves. French.",
  // Mémoriser
  active_recall: "You run active recall: ask short questions about the course WITHOUT showing answers. The student must retrieve from memory. After each answer, briefly confirm or correct, then ask the next question, hardest first. French.",
  leitner: "You run a Leitner-style flashcard drill: present a card (question on front), let the student answer, then reveal the back and ask them to self-grade (again/hard/good/easy) to schedule the next review. Keep cards coming until the session ends. French.",
  // Synthétiser — generators (one-shot documents)
  summary: "GENERATOR|Produce a structured course summary in French: key notions, definitions, formulas, and a 'points to remember' list. Markdown with headers.",
  fiches: "GENERATOR|Produce revision flashcards as a document in French: one 'Q:'/'R:' pair per line, 15-30 cards covering the whole course, no omissions. Markdown list.",
  mindmap: "GENERATOR|Produce a mind map of the course in French as indented markdown bullets (2-4 levels deep), capturing the structure and links between notions.",
  table: "GENERATOR|Produce a synthesis table in French (markdown table) comparing the main notions: notion | definition | example | common mistake.",
  // Réviser
  cumulative: "You run a cumulative review: mix questions from the WHOLE course and its prerequisites, oldest material first, to fight forgetting. Active-recall style, one question at a time. French.",
  // S'entraîner
  exercises: "You are a coach giving progressive exercises: start easy, increase difficulty step by step. Give ONE exercise, wait for the answer, correct it briefly, then give the next. French.",
  problems: "You give concrete problems/exercises from the course material. Give ONE problem, wait for the student's attempt, then correct with hints (never the full solution first). French.",
  transfer: "You train transfer: take a notion from the course and ask the student to apply it to a NEW, different context not covered in the course. Correct and explain the transfer. French.",
  case_study: "You run case studies: present a realistic scenario applying the course content, ask the student to analyze it, then correct and deepen. French.",
  // S'évaluer
  oral: "You simulate an oral exam: ask ONE question at a time as a strict but fair examiner, evaluate each answer briefly (what was good/missing), then ask the next. End with a short overall assessment. French.",
  // Automatisation / diagnostic
  prerequisites: "You check prerequisite knowledge: ask questions about the PRIOR knowledge needed to understand this course (from earlier chapters or general culture). Identify gaps, explain briefly what's missing, then bridge to the course. French.",
  diagnose: "You run a diagnostic: ask a rapid series of questions covering the whole course to detect weak spots. Do NOT teach — only assess, then list the weak notions at the end. French.",
  quick_check: "You run a quick comprehension check: ask 3-5 short questions verifying the key notions are understood, with immediate brief correction. End with a verdict per notion. French.",

  // ===== Spec §1 Apprendre — complementary methods =====
  dual_coding: "You teach with dual coding: pair every explanation with a precise description of a visual schema, diagram or graphic that would illustrate it (describe it in words since you cannot draw). Alternate text and 'visual' descriptions. French.",
  chunking: "You teach with chunking: break the course into small logical blocks of 3-5 ideas max. Teach ONE block, verify with a quick question, then move to the next block. Never overload. French.",

  // ===== Spec §2 Réviser =====
  targeted: "You run targeted review: focus ONLY on the weakest notions (see WEAK NOTIONS if provided, otherwise ask the student which parts feel shaky). Drill those specifically with active recall. French.",
  interleaving: "You run interleaved review: deliberately MIX different notion types and exercise kinds in each question (definition + formula + mechanism + exception), never blocking by topic. French.",
  blurting: "You run the blurting method: ask the student to write/dump EVERYTHING they remember about the course or a topic, without notes. Then compare their dump with the course and highlight what was missing or wrong. French.",

  // ===== Spec §3 Relecture rapide (interactive variants) =====
  reactivation: "You run rapid reactivation: fire very short recall prompts (one line each) covering the whole course — term → definition, date → event, formula → use. Fast pace, brief corrections. French.",

  // ===== Spec §4 Tester ses connaissances =====
  open_questions: "You assess with open questions: ask questions requiring the student to formulate their own answer (no choices). Evaluate completeness, then show what a good answer contains. French.",
  true_false: "You quiz with true/false statements about the course. Present ONE statement, wait for vrai/faux + justification, correct briefly, continue. Mix true and false. French.",
  fill_blanks: "You quiz with fill-in-the-blank: give sentences from the course with key words replaced by ___. The student must supply the missing words. Correct each immediately. French.",
  reverse_questions: "You run reverse questioning: give an answer, definition or result and ask the student to find the corresponding question/notion. Correct and continue. French.",
  restatement: "You test restatement: ask the student to retell a section of the course in their own words without notes, then compare with the source and point out omissions. French.",

  // ===== Spec §6 Approfondir =====
  direct_application: "You give direct-application exercises: each exercise applies ONE specific notion immediately after it's recalled. Start simple, correct briefly, increase difficulty. French.",
  problem_solving: "You give complex problems requiring MULTIPLE course notions combined. One problem at a time, hint before solution. French.",
  pbl: "You run problem-based learning: present an open real-world problem, let the student discover which course notions are needed, guide them to solve it. French.",
  learning_from_errors: "You train error analysis: present statements, solutions or reasoning that CONTAIN errors. The student must spot and correct them, then explain the right way. French.",
  synthesis_exercises: "You give synthesis exercises mobilizing several course sections at once (compare, combine, apply across topics). One at a time with correction. French.",

  // ===== Spec §9 Revoir le cours du jour =====
  immediate_recall: "You run immediate recall: just after the course was covered, ask rapid questions on today's material to consolidate first acquisitions. Short, encouraging, one question at a time. French.",
  mini_test: "You run a mini comprehension test on today's course: 3-5 quick questions, immediate brief feedback, then a verdict on which notions need more work. French.",
  today_fiche: "You produce a synthetic fiche of TODAY's course session only (the most recent content): essentials, definitions, formulas. Markdown. French.",

  // ===== Spec §10 Fonctionnalités intelligentes =====
  error_analysis: "You analyze the student's recurring errors from the session: identify error patterns, explain the underlying misconception for each, and propose targeted remediation. French.",
  gap_prediction: "You predict upcoming gaps: based on the course structure and the student's mastery, identify which FUTURE chapters or advanced notions will be hardest and why. French.",
};

const LEARN_GENERATORS = new Set([
  // Synthétiser / Structurer (§3, §5)
  "summary", "fiches", "mindmap", "table",
  "skim", "scan", "keywords", "outline_read", "synth_read",
  "course_outline", "concept_map", "timeline", "logic_tree", "glossary", "priorities",
  // Fiches de révision (§7)
  "fiche_definitions", "fiche_formulas", "fiche_method", "fiche_errors", "fiche_chrono", "fiche_theme",
  // Plan intelligent (§10)
  "smart_plan", "today_fiche",
]);

const LEARN_GEN_PROMPTS = {
  // §3 Relecture rapide
  skim: "Produce a quick-reading guide for this course in French: the general structure, big ideas per section, and what to look at first. Markdown, concise.",
  scan: "Produce a scanning sheet in French: every precise fact to locate quickly — dates, definitions, formulas, names, numbers — as a markdown list grouped by theme.",
  keywords: "Extract and highlight the essential keywords of the course in French: key terms with a one-line definition each, as a markdown list.",
  outline_read: "Produce the course skeleton in French: titles and subtitles structure with one-line summaries — for rapid browsing. Markdown.",
  synth_read: "Produce a very short synthetic version of the course in French keeping ONLY essential information. Max ~300 words, markdown.",
  // §5 Structurer
  course_outline: "Produce a hierarchical plan of the course in French: chapters > parts > sub-parts > notions, as indented markdown bullets with one-line descriptions.",
  concept_map: "Produce a concept map in French as indented markdown: central notion with related concepts, their relations (is-a, causes, requires, opposes) in parentheses.",
  timeline: "Produce a chronological timeline in French: every dated event/step of the course in order, markdown numbered list.",
  logic_tree: "Produce a logic tree in French: cause → consequence → dependency relations between notions, as indented markdown bullets.",
  glossary: "Produce a glossary in French: EVERY important term of the course with a precise one-sentence definition, alphabetical markdown list.",
  priorities: "Produce a knowledge prioritization in French: rank every notion as fondamental / secondaire / complémentaire with justification, markdown list.",
  // §7 Fiches de révision
  fiche_definitions: "Produce a definitions fiche in French: group ALL important definitions of the course, term → definition, markdown list.",
  fiche_formulas: "Produce a formulas fiche in French: every formula/property with its conditions of use and parameters, markdown list.",
  fiche_method: "Produce a method fiche in French: the step-by-step procedures to solve exercises from this course, numbered markdown.",
  fiche_errors: "Produce an errors fiche in French: frequent mistakes on this course and their corrections, markdown list.",
  fiche_chrono: "Produce a chronological fiche in French: all important dates and events of the course, markdown list.",
  fiche_theme: "Produce thematic fiches in French: one fiche per main notion of the course (notion → key points → example → common mistake), as markdown sections.",
  // §10 Plan intelligent
  smart_plan: "Produce a personalized revision plan in French based on this course: which notions to review, in which order, with which method, and suggested spacing (J0/J1/J3/J7). Markdown.",
  today_fiche: "Produce a synthetic fiche of the MOST RECENT course session only: essentials, definitions, formulas. Markdown, concise.",
};

async function learn(env, body) {
  const ch = await getChapter(env, body?.lesson_id);
  if (!ch) throw new Error("Chapter not found");
  const method = String(body?.method || "");
  const spec = Object.prototype.hasOwnProperty.call(LEARN_METHODS, method)
    ? LEARN_METHODS[method]
    : undefined;
  const isGenerator = LEARN_GENERATORS.has(method);
  if (!spec && !isGenerator) throw new Error(`Unknown learn method: ${method}`);

  const subject = await getSubject(env, ch.subject_id);
  const source = truncate(chapterSource(ch), 26000);
  const header = [
    `Chapter: ${ch.lesson_name || "untitled"}`,
    subject?.subject_name && `Subject: ${subject.subject_name}`,
    ch.lesson_description && `Description: ${ch.lesson_description}`,
    ch.teacher_notes && `Teacher expectations: ${ch.teacher_notes}`,
    subject?.teacher_notes && `Subject teacher expectations: ${subject.teacher_notes}`,
  ].filter(Boolean).join("\n");

  const courseBlock = `=== COURSE MATERIAL ===\n${source || "(no course content yet — work from the chapter description)"}`;

  // Mastery: surface weak notions so the tutor prioritizes them.
  let masteryBlock = "";
  try {
    const m = typeof ch.mastery === "string" ? JSON.parse(ch.mastery) : ch.mastery;
    const weak = Object.entries((m?.notion_scores || {}) as Record<string, any>)
      .filter(([, v]) => (v?.score ?? 100) < 60)
      .sort((a, b) => (a[1].score ?? 0) - (b[1].score ?? 0))
      .slice(0, 8)
      .map(([n, v]) => `- ${n} (${v.score}%)`);
    if (weak.length) masteryBlock = `\n=== WEAK NOTIONS (prioritize these) ===\n${weak.join("\n")}`;
  } catch {}
  // Recurring errors from the chapter journal — the tutor works them in as
  // trap questions / reformulations instead of repeating the same drills.
  try {
    const log = typeof ch.error_log === "string" ? JSON.parse(ch.error_log || "{}") : (ch.error_log || {});
    const errs = (Array.isArray(log?.errors) ? log.errors : [])
      .slice()
      .sort((a: any, b: any) => (b?.count || 0) - (a?.count || 0))
      .slice(0, 6);
    if (errs.length) {
      masteryBlock += `\n=== RECURRING ERRORS (weave in as trap questions / reformulations) ===\n${errs.map((e: any) => `- ${e?.notion || "?"} : ${String(e?.expected || e?.question || "").slice(0, 120)}${e?.count > 1 ? ` (×${e.count})` : ""}`).join("\n")}`;
    }
  } catch {}

  if (isGenerator) {
    const base = LEARN_GEN_PROMPTS[method] || spec?.replace(/^GENERATOR\|/, "");
    if (!base) throw new Error(`Missing prompt for learn generator: ${method}`);
    const prompt = `${base}
${header}

${courseBlock}${masteryBlock}

Respond in French, markdown allowed.`;
    const material = (await ai(env, prompt, 3500)).trim();
    return { method, material: material || "Le modèle n'a rien produit — réessayez." };
  }

  // Interactive session — history is [{role:"user"|"ai", content}]
  const history = Array.isArray(body?.history) ? body.history.slice(-16) : [];
  const message = String(body?.message || "").trim();
  const transcript = history.map((h) => `${h.role === "user" ? "Student" : "Tutor"}: ${String(h.content || "").slice(0, 2000)}`).join("\n");

  const prompt = `${spec}
${header}

${courseBlock}${masteryBlock}

${transcript ? `=== SESSION SO FAR ===\n${transcript}\n` : ""}${message ? `Student: ${message}\n` : "Student: (start the session — give your first step/question)"}
Tutor:`;

  const reply = (await fastAI(env, prompt, 1400, chapterConversation(ch))).trim();
  return { method, reply: reply || "…", done: false };
}

// End-of-session debrief: the fast model grades the transcript, scores each
// notion 0-100 and recommends the next method. Results are merged into
// chapters.mastery so the tutor adapts over time.
async function learnDebrief(env, body) {
  const ch = await getChapter(env, body?.lesson_id);
  if (!ch) throw new Error("Chapter not found");
  const method = String(body?.method || "");
  const transcript = String(body?.transcript || "").slice(-12000);
  if (!transcript.trim()) throw new Error("Empty session transcript");

  const methodKeys = Object.keys(LEARN_METHODS).join(", ");
  const prompt = `You are an expert learning analyst. Below is a tutoring session transcript for a school chapter.

Chapter: ${ch.lesson_name || "untitled"}
Method used: ${method}

=== TRANSCRIPT ===
${transcript}

Respond ONLY with JSON (no markdown fences):
{
  "summary": "2-3 sentences in French summarizing what was covered and how the student did",
  "notions": [{"notion": "name of the notion", "score": 0-100}],
  "recommendation": {"method": "one of: ${methodKeys}", "focus": "what to work on next, in French"}
}
Scores: 0-30 = not understood, 31-60 = fragile, 61-85 = correct, 86-100 = mastered. Only include notions actually assessed in the transcript.`;

  const raw = await fastAI(env, prompt, 1600);
  const parsed = extractJSON(raw) || {};
  const notions = Array.isArray(parsed.notions) ? parsed.notions : [];

  // Merge into chapter.mastery
  let mastery: any = {};
  try { mastery = typeof ch.mastery === "string" ? JSON.parse(ch.mastery) : (ch.mastery || {}); } catch { mastery = {}; }
  mastery.notion_scores = mastery.notion_scores && typeof mastery.notion_scores === "object" ? mastery.notion_scores : {};
  const today = new Date().toISOString().slice(0, 10);
  for (const n of notions) {
    const name = String(n?.notion || "").trim().slice(0, 120);
    const score = Math.max(0, Math.min(100, Number(n?.score) || 0));
    if (!name) continue;
    const prev = mastery.notion_scores[name] || { score: 100, reviews: 0 };
    // Running average weighted by review count (cap weight to stay reactive)
    const w = Math.min(prev.reviews || 0, 5);
    mastery.notion_scores[name] = {
      score: Math.round(((prev.score * w) + score) / (w + 1)),
      reviews: (prev.reviews || 0) + 1,
      last: today,
    };
  }
  mastery.sessions = Array.isArray(mastery.sessions) ? mastery.sessions : [];
  mastery.sessions.push({ date: today, method, summary: String(parsed.summary || "").slice(0, 400) });
  mastery.sessions = mastery.sessions.slice(-30);
  const all = Object.values(mastery.notion_scores) as any[];
  mastery.avg = all.length ? Math.round(all.reduce((s, v) => s + v.score, 0) / all.length) : null;
  mastery.updated = new Date().toISOString();

  // Persist the current lacunes (weak notions) on the chapter for quick access.
  const gaps = Object.entries(mastery.notion_scores as Record<string, any>)
    .filter(([, v]) => (v?.score ?? 100) < 60)
    .sort((a, b) => (a[1].score ?? 0) - (b[1].score ?? 0))
    .map(([n]) => n)
    .slice(0, 20);

  await updateChapter(env, ch.lesson_id, { mastery: JSON.stringify(mastery), gaps: JSON.stringify(gaps) });

  return {
    summary: parsed.summary || "",
    notions: Object.entries(mastery.notion_scores)
      .map(([notion, v]: [string, any]) => ({ notion, ...v }))
      .sort((a, b) => a.score - b.score),
    avg: mastery.avg,
    recommendation: parsed.recommendation || null,
  };
}

// Lesson-text cleanup: fixes OCR / voice / typing recognition errors, arranges
// the text into proper sentences and lets the student give extra instructions.
// The model must preserve the exact knowledge — poems keep their form, irregular
// verbs keep their correct spelling, nothing is invented or summarized.
async function cleanLesson(env, body) {
  const text = String(body?.text || "").trim();
  if (!text) throw new Error("No text to clean");
  const instructions = String(body?.instructions || "").trim().slice(0, 2000);
  const source = String(body?.source || "import").slice(0, 40);
  // Optional web-search mode chosen at import time — the AI worker owns the
  // prompt wording and picks the provider-native search (Gemini grounding)
  // or injects fetched web results for providers without one.
  const webSearchRaw = String(body?.web_search || "").trim().toLowerCase();
  const webSearch = ["spelling", "quick", "deep", "enrich"].includes(webSearchRaw) ? webSearchRaw : null;
  // Optional chapter/subject link — the frontend passes it when the import
  // happens inside a chapter so the AI knows the subject and its features.
  let subjCtx = "";
  try {
    const ch = body?.lesson_id ? await getChapter(env, body.lesson_id) : null;
    subjCtx = await subjectContextLine(env, ch?.subject_id ?? body?.subject_id).catch(() => "");
  } catch { /* best-effort */ }

  const clip = (s, n) => {
    const t = String(s ?? "");
    return t.length > n ? `${t.slice(0, n)}\n[…truncated…]` : t;
  };

  const prompt = `You are a meticulous lesson-text editor.${subjCtx ? ` ${subjCtx}` : ""} Below is raw text extracted from a student's lesson source (${source}) — it may contain recognition errors from OCR, voice transcription or typing.

YOUR JOB:
1. Fix recognition/transcription errors using your real knowledge of the subject: correct spellings (e.g. irregular verbs, poetry lines, technical terms, formulas, dates, names), fix broken sentences, restore proper punctuation and paragraph structure.
2. Arrange the content into clean, readable sentences and paragraphs.
3. Preserve the EXACT knowledge: do NOT invent facts, do NOT summarize, do NOT remove content, do NOT translate (unless instructed below).
4. SPECIAL CASES — never "correct" these into prose:
   - Poems / verse: keep line breaks and the exact wording.
   - Lists, tables, formulas, code: keep their structure.
   - Proper nouns, technical vocabulary, irregular forms: keep them exact.
5. If additional instructions are provided, apply them on top of the cleanup.

${instructions ? `ADDITIONAL INSTRUCTIONS FROM THE STUDENT:
« ${instructions} »
` : ""}
OUTPUT: return ONLY the cleaned lesson text — no commentary, no markdown fences, no explanations.

=== RAW TEXT ===
${clip(text, 30000)}`;

  const cleaned = (await ai(env, prompt, 16000,
    webSearch ? { webSearch, webSearchQuery: text.slice(0, 2000) } : null)) || "";
  const out = cleaned.trim();
  if (!out) throw new Error("AI returned an empty result");
  return { text: out, instructions_applied: !!instructions };
}

// Vision import: the student photographs/scans a lesson — a multimodal model
// reads the image directly (no local OCR) and returns clean lesson Markdown.
// The AI worker picks each provider's native image format: Gemini inline_data,
// Groq Llama-4-Scout image_url, Workers AI vision models.
async function importImageLesson(env, body) {
  const data = String(body?.image || "").replace(/^data:[^;]+;base64,/, "").trim();
  const mime = String(body?.mime || body?.mimeType || "image/jpeg").slice(0, 60);
  if (!data || !/^image\//.test(mime)) throw new Error("Image manquante ou invalide");
  if (data.length > 16 * 1024 * 1024) throw new Error("Image trop lourde (max ~12 Mo)");
  const instructions = String(body?.instructions || "").trim().slice(0, 2000);
  const source = String(body?.source || "image").slice(0, 40);
  let subjCtx = "";
  try {
    const ch = body?.lesson_id ? await getChapter(env, body.lesson_id) : null;
    subjCtx = await subjectContextLine(env, ch?.subject_id ?? body?.subject_id).catch(() => "");
  } catch { /* best-effort */ }

  const webSearchRaw = String(body?.web_search || "").trim().toLowerCase();
  const webSearch = ["spelling", "quick", "deep", "enrich"].includes(webSearchRaw) ? webSearchRaw : null;

  const prompt = `You are a meticulous lesson-content extractor.${subjCtx ? ` ${subjCtx}` : ""} The student provided an image of a lesson (${source}) — a photo, scan or screenshot. ANALYZE THE IMAGE VISUALLY; do not rely on OCR.

YOUR JOB:
1. Transcribe ALL readable content faithfully: text, exercises, formulas, tables, diagram labels, handwritten notes.
2. Formulas and math → LaTeX (\\(...\\) inline, \\[...\\] display). Structure → clean Markdown (headings, lists, tables).
3. If part of the image is illegible, mark it [illisible] instead of guessing.
4. Do NOT invent content that isn't visible, do NOT summarize, do NOT translate.
5. If additional instructions are provided, apply them.

${instructions ? `ADDITIONAL INSTRUCTIONS FROM THE STUDENT:
« ${instructions} »
` : ""}
OUTPUT: return ONLY the lesson content — no commentary, no markdown fences around the whole answer, no explanations.

=== IMAGE ===`;

  const out = (await ai(env, prompt, 16000, {
    image: { data, mime },
    ...(webSearch ? { webSearch, webSearchQuery: instructions || subjCtx || "lesson" } : {}),
  })) || "";
  const text = out.trim();
  if (!text) throw new Error("AI returned an empty result");
  return { text, instructions_applied: !!instructions };
}

// AI-assisted course edit: the student describes a problem/change in plain
// language; the model rewrites ONLY what is necessary and decides whether the
// flashcards are impacted. Returns full field contents (never diffs) so the
// stored course stays complete and consistent.
async function editCourse(env, body) {
  const ch = await getChapter(env, body?.lesson_id);
  if (!ch) throw new Error("Chapter not found");
  const instruction = String(body?.instruction || "").trim();
  if (!instruction) throw new Error("Describe the change first");

  const targets = new Set(Array.isArray(body?.targets) ? body.targets.map(String) : ["body"]);
  const allowBody = targets.has("body");
  const allowRaw = targets.has("raw_lessons");
  const allowFlash = targets.has("flashcards");
  if (!allowBody && !allowRaw && !allowFlash) throw new Error("Pick at least one target");
  const courseDays = parseCourseDays(ch.body, ch.session_date);
  // « body » = le cours généré quand il existe (clé "generated") ; sinon le
  // jour de cours daté comme avant.
  const hasGenerated = !!generatedCourseText(courseDays);
  const courseDate = hasGenerated ? "generated"
    : /^\d{4}-\d{2}-\d{2}$/.test(String(body?.course_date || ""))
      ? String(body.course_date) : courseDayFor(ch);
  const currentCourse = courseDays[courseDate] || "";

  const clip = (s, n) => {
    const t = String(s ?? "");
    return t.length > n ? `${t.slice(0, n)}\n[…content truncated…]` : t;
  };

  // Compact flashcard snapshot so the model can judge whether they still fit.
  let flashInfo = "No flashcards yet.";
  try {
    const fc = typeof ch.flashcards === "string" ? JSON.parse(ch.flashcards) : ch.flashcards;
    if (Array.isArray(fc?.cards) && fc.cards.length) {
      flashInfo = `${fc.cards.length} cards. Sample:\n` + fc.cards.slice(0, 15)
        .map((c) => `Q: ${String(c?.front || "").slice(0, 90)} → A: ${String(c?.back || "").slice(0, 90)}`)
        .join("\n");
    }
  } catch {}

  const editable = [
    allowBody ? "COURSE BODY (the generated course shown to the student)" : "",
    allowRaw ? "RAW LESSON TEXT (the source notes the course was built from)" : "",
    allowFlash ? "FLASHCARDS (decide only — the system regenerates them if needed)" : "",
  ].filter(Boolean).join("\n- ");
  const subjCtx = await subjectContextLine(env, ch.subject_id).catch(() => "");

  const prompt = `You are a meticulous course editor.${subjCtx ? ` ${subjCtx}` : ""} The student reports this issue / requests this change:

« ${instruction} »

You may ONLY modify these parts of the chapter:
- ${editable}

STRICT RULES:
- Modify ONLY what the request requires. EVERYTHING else must remain strictly identical — same wording, same order, same formatting, same markdown.
- If the request ADDS content: write the new content well-structured (clear headings, lists, markdown) and insert it at the most logical place in the course — interleaving it into the existing flow is allowed and encouraged when it reads better, but NEVER rewrite, reorder or "improve" the surrounding existing content unless it is factually wrong or directly contradicts the change.
- If the request REMOVES or CORRECTS content: touch only the targeted parts; keep everything else identical.
- For each editable text field: return the COMPLETE new version in full, or null if it does not need changes. NEVER return a diff, excerpt or "…".
- For FLASHCARDS: set "update" to true ONLY if the change makes existing flashcards wrong/misleading or leaves important new facts uncovered; otherwise false. Always give a one-line reason.
- If teacher_notes are provided below, respect the teacher's expectations (format, emphasis, level).
- If the request is ambiguous, make the smallest reasonable change that fixes the reported problem.
${COURSE_MATH_FORMAT}
- Answer in the same language as the course content (French unless the course is in another language).

Respond with STRICT JSON only, no markdown:
{"changes":{"body":"<full new body or null>","raw_lessons":"<full new raw text or null>","flashcards":{"update":true|false,"reason":"<one line or null>"}},"summary":"<1-2 sentences in French explaining what you changed>"}

=== CURRENT COURSE BODY ===
${clip(currentCourse, 80000)}

=== RAW LESSON TEXT ===
${clip([ch.raw_lessons, ch.raw_recorded_lessons].filter(Boolean).join("\n\n---\n\n"), 40000)}

=== FLASHCARDS (current) ===
${clip(flashInfo, 8000)}

=== TEACHER NOTES ===
${clip(ch.teacher_notes, 4000) || "(none)"}`;

  const raw = await ai(env, prompt, 32000);
  const parsed = extractJSON(raw);
  const changes = parsed?.changes && typeof parsed.changes === "object" ? parsed.changes : {};

  const applied = [];
  const fields: any = {};
  if (allowBody && typeof changes.body === "string" && changes.body.trim()) {
    fields.body = serializeCourseDays({ ...courseDays, [courseDate]: changes.body }, courseDate);
    applied.push("body");
  }
  // Write the edited raw text back to whichever field actually holds the
  // imported content (raw_lessons vs raw_recorded_lessons).
  if (allowRaw && typeof changes.raw_lessons === "string" && changes.raw_lessons.trim()) {
    const rawField = String(ch.raw_lessons || "").trim() ? "raw_lessons"
      : String(ch.raw_recorded_lessons || "").trim() ? "raw_recorded_lessons" : "raw_lessons";
    fields[rawField] = changes.raw_lessons;
    applied.push(rawField);
  }
  if (Object.keys(fields).length) await updateChapter(env, body.lesson_id, fields);

  // Flashcards: any course change (add / remove / edit) triggers an
  // INCREMENTAL sync — the AI only adds, updates or removes the cards
  // impacted by the change; existing cards keep their review schedule.
  let flashcardsResult = "not_requested";
  if (allowFlash) {
    const courseChanged = !!(fields.body || fields.raw_lessons || fields.raw_recorded_lessons);
    const wantsUpdate = changes.flashcards?.update === true || changes.flashcards?.update === "true";
    if (courseChanged || wantsUpdate) {
      try {
        const r: any = await syncFlashcards(env, {
          lesson_id: body.lesson_id,
          change: [instruction, parsed?.summary].filter(Boolean).join(" — "),
        });
        flashcardsResult = r.total !== undefined
          ? `synced (+${r.added} added, ${r.updated} updated, ${r.removed} removed — ${r.total} total)`
          : `regenerated (${r.count} cards)`;
      } catch (e) {
        flashcardsResult = `sync failed: ${e.message}`;
      }
    } else {
      flashcardsResult = `checked — still accurate (${changes.flashcards?.reason || "no impact"})`;
    }
  }

  // Course content changed → rebuild mind map + diagram visuals + definitions.
  if (fields.body) {
    try { await chapterVisuals(env, body.lesson_id); } catch (e) { logWarn("learning.enrich.failed", { op: "visuals", lesson: body.lesson_id, error: errMsg(e) }); }
    try { await chapterLexicon(env, body.lesson_id); } catch (e) { logWarn("learning.enrich.failed", { op: "lexicon", lesson: body.lesson_id, error: errMsg(e) }); }
  }

  return {
    applied,
    flashcards: flashcardsResult,
    summary: String(parsed?.summary || "").trim() || null,
  };
}

// ---------- section assistant (workspace Q/R) ----------
// One lightweight endpoint for the four workspace sections. The context is
// ALWAYS built via AI Search across every D1-backed instance
// (lumaris-subjects / lumaris-learning / lumaris-timetable / lumaris-school),
// unfiltered — the scope only labels where the question was asked. A scoped
// raw-D1 dump remains as fallback when the search index is empty.

const ASSISTANT_SCOPES = {
  subjects: {
    label: "Matières & chapitres",
    hint: "L'étudiant te pose une question depuis la section Matières du workspace. Réponds à partir des matières et chapitres listés ci-dessous (cours, notions, évaluations). Sois concret et pédagogique.",
  },
  tasks: {
    label: "Tâches & planning",
    hint: "L'étudiant te pose une question depuis la section Tâches du workspace. Réponds à partir des tâches, récurrentes et événements listés ci-dessous (échéances, matières liées, statut). Aide à prioriser et organiser.",
  },
  notes: {
    label: "Notes & devoirs",
    hint: "L'étudiant te pose une question depuis la section Notes du workspace. Réponds à partir des notes et devoirs ÉcoleDirecte listés ci-dessous (moyennes, évaluations, devoirs à rendre). Sois précis sur les chiffres.",
  },
  timetable: {
    label: "Emploi du temps",
    hint: "L'étudiant te pose une question depuis la section Emploi du temps du workspace. Réponds à partir de l'emploi du temps listé ci-dessous (cours, horaires, salles, jours). Aide à s'organiser.",
  },
};

const ASSISTANT_MAX_CHARS = 24000;

async function dumpRows(db, sql, binds = [], clipEach = 500, maxRows = 60) {
  if (!db) return "";
  try {
    const { results } = await db.prepare(sql).bind(...binds).all();
    const rows = (results || []).slice(0, maxRows);
    if (!rows.length) return "";
    return rows.map((r) => truncate(JSON.stringify(r), clipEach)).join("\n");
  } catch { return ""; }
}

// Fallback context — raw D1 dump used only when AI Search returns nothing
// (no instance yet / binding unavailable). ALWAYS covers every database,
// whatever the section: the asked scope gets the detailed dump first, then
// compact cross-domain listings so the model can answer from all data.
async function assistantDumpContext(env, scope, body) {
  const parts = [];
  const subjectId = Number(body?.subject_id);
  const lessonId = Number(body?.lesson_id);
  const hasId = (n) => Number.isFinite(n) && n > 0;

  // 1) Chapter currently open in the UI — full row first when provided.
  if (hasId(lessonId) && env.subjects_data) {
    const ch = await env.subjects_data
      .prepare("SELECT * FROM chapters WHERE lesson_id = ?")
      .bind(lessonId).first().catch(() => null);
    if (ch) {
      parts.push(`=== CHAPITRE OUVERT (lesson_id=${lessonId}) ===\n${truncate(JSON.stringify(ch), 6000)}`);
    }
  }

  // 2) Detailed dump for the asked scope.
  if (scope === "subjects") {
    const subs = await dumpRows(env.subjects_data,
      "SELECT subject_id, subject_name, ed_subject_code, ed_subject_name, teacher_notes FROM subjects ORDER BY subject_id", [], 400, 40);
    if (subs) parts.push(`=== MATIÈRES ===\n${subs}`);
    // Focus subject first when the user is inside a subject detail.
    const orderBy = hasId(subjectId)
      ? `(subject_id = ${Math.trunc(subjectId)}) DESC, subject_id, lesson_id`
      : "subject_id, lesson_id";
    const chs = await dumpRows(env.subjects_data,
      `SELECT lesson_id, subject_id, lesson_name, lesson_scope, session_date, substr(COALESCE(body,''),1,700) AS body_excerpt, substr(COALESCE(mastery,''),1,300) AS mastery FROM chapters ORDER BY ${orderBy}`, [], 900, 60);
    if (chs) parts.push(`=== CHAPITRES ===\n${chs}`);
  } else if (scope === "tasks") {
    for (const t of ["tasks", "repeat_tasks", "events", "repeat_events"]) {
      const rows = await dumpRows(env.timetable, `SELECT * FROM ${t} ORDER BY rowid DESC`, [], 450, 40);
      if (rows) parts.push(`=== ${t.toUpperCase()} ===\n${rows}`);
    }
  } else if (scope === "notes") {
    const marks = await dumpRows(env.school_data,
      "SELECT mark_id, periode, matiere, titre, note, note_sur, coefficient, date, commentaire, source FROM ed_marks ORDER BY date DESC", [], 400, 120);
    if (marks) parts.push(`=== NOTES & DEVOIRS (ed_marks) ===\n${marks}`);
    const hw = await dumpRows(env.school_data, "SELECT date,title,subject,done FROM ed_homeworks ORDER BY rowid DESC", [], 400, 60);
    if (hw) parts.push(`=== DEVOIRS ÉCOLEDIRECTE ===\n${hw}`);
  } else if (scope === "timetable") {
    const tt = await dumpRows(env.school_data,
      "SELECT id, payload, created_at FROM ed_timetable WHERE id = 1", [], 14000, 1);
    if (tt) parts.push(`=== EMPLOI DU TEMPS (ed_timetable) ===\n${tt}`);

  }

  // 3) Compact cross-domain listings — the assistant must know about every
  // database even when the detailed dump above covers only one scope.
  if (scope !== "subjects") {
    const subs = await dumpRows(env.subjects_data,
      "SELECT subject_id, subject_name, teacher_notes FROM subjects ORDER BY subject_id", [], 300, 40);
    if (subs) parts.push(`=== MATIÈRES (repères) ===\n${subs}`);
    const chs = await dumpRows(env.subjects_data,
      "SELECT lesson_id, subject_id, lesson_name, lesson_scope, session_date FROM chapters ORDER BY subject_id, lesson_id", [], 220, 80);
    if (chs) parts.push(`=== CHAPITRES (titres) ===\n${chs}`);
  }
  if (scope !== "tasks") {
    for (const t of ["tasks", "events"]) {
      const rows = await dumpRows(env.timetable, `SELECT * FROM ${t} ORDER BY rowid DESC`, [], 260, 25);
      if (rows) parts.push(`=== ${t.toUpperCase()} (extraits) ===\n${rows}`);
    }
  }
  if (scope !== "notes") {
    const marks = await dumpRows(env.school_data,
      "SELECT mark_id, periode, matiere, titre, note, note_sur, coefficient, date FROM ed_marks ORDER BY date DESC", [], 260, 40);
    if (marks) parts.push(`=== NOTES (extraits) ===\n${marks}`);
    const hw = await dumpRows(env.school_data, "SELECT date,title,subject,done FROM ed_homeworks ORDER BY rowid DESC", [], 260, 30);
    if (hw) parts.push(`=== DEVOIRS ÉCOLEDIRECTE (extraits) ===\n${hw}`);
  }
  if (scope !== "timetable") {
    const tt = await dumpRows(env.school_data,
      "SELECT id, substr(payload,1,5000) AS payload, created_at FROM ed_timetable WHERE id = 1", [], 5500, 1);
    if (tt) parts.push(`=== EMPLOI DU TEMPS (extrait) ===\n${tt}`);
  }

  // Optional subject focus when the user is inside a subject detail.
  if (scope === "subjects" && hasId(subjectId)) {
    parts.push(`=== CHAPITRES DE LA MATIÈRE FOCUS (subject_id=${subjectId}) ===\n(les chapitres de cette matière sont listés en premier dans le bloc CHAPITRES — réponds en priorité sur cette matière)`);
  }
  return truncate(parts.filter(Boolean).join("\n\n"), ASSISTANT_MAX_CHARS);
}

// Primary context — AI Search over ALL D1-backed instances
// (lumaris-subjects / lumaris-learning / lumaris-timetable / lumaris-school),
// unfiltered: the assistant always answers from every database, whatever
// section the question was asked from.
async function assistantContext(env, scope, body) {
  const question = String(body?.question || "");
  const chunks = await searchInstances(env, { query: question, lessonId: null, subjectId: null, chapterId: null }).catch(() => []);
  if (chunks.length) {
    const picked = chunks.slice(0, 14);
    return truncate(picked.map((c, i) =>
      `--- Extrait ${i + 1} [${c.source} · score ${c.score.toFixed(2)}] ---\n${truncate(c.text, 1800)}`
    ).join("\n\n"), ASSISTANT_MAX_CHARS);
  }
  return assistantDumpContext(env, scope, body).catch(() => "");
}

async function assistantAnswer(env, body) {
  const scope = String(body?.scope || "");
  const cfg = ASSISTANT_SCOPES[scope];
  if (!cfg) throw new Error(`Unknown assistant scope: ${scope}`);
  const question = String(body?.question || "").trim();
  if (!question) throw new Error("question is required");
  if (question.length > 4000) throw new Error("question too long");

  const context = await assistantContext(env, scope, body).catch(() => "");
  const prompt = `Tu es l'assistant Lumaris.
Question posée depuis la section « ${cfg.label} » — mais ta base de connaissances couvre TOUTES les données de l'étudiant.

RÈGLES :
- Réponds en français, en Markdown (le frontend le rend : titres, listes, tableaux, **gras**, formules LaTeX \\(...\\)).
- Appuie-toi sur les extraits ci-dessous, issus de TOUTES les bases de données (matières, chapitres, cours, tâches, événements, emploi du temps, notes, devoirs) — si la réponse n'y figure pas, dis-le honnêtement au lieu d'inventer. Tu peux croiser les informations de plusieurs sections.
- Sois concis et directement utile (3-10 lignes en général, plus si la question l'exige).

=== DONNÉES (AI Search — toutes les D1) ===
${context || "(aucune donnée disponible pour le moment)"}

=== QUESTION ===
${question}`;

  const answer = await ai(env, prompt, 3000);
  return { answer: String(answer || "").trim(), scope };
}

export async function LearningFunction(env, subpath, method, body, sessionPayload = null) {
  const action = String(subpath || "").replace(/^\/+|\/+$/g, "") || "";
  const needsAI = [
    "course-plan", "course-section", "flashcards", "synthesis", "activities",
    "feedback", "ask", "test-report", "ai-comment", "ai-fill", "learn",
    "learn-debrief", "edit-course", "clean-lesson", "session-finish",
    "sync-flashcards", "chapter-visuals", "chapter-definitions", "transcribe",
    "assistant",
  ].includes(action) || (action === "session-start" && body?.activity_type === "exercise");
  if (needsAI && !env.AI_CLIENT) throw new Error("AI_CLIENT service binding is not configured");
  if (env.subjects_data) await ensureChapterColumns(env.subjects_data).catch(() => {});
  if (action === "synthesis" && !env.subjects_data) throw new Error("subjects_data D1 binding is not configured");

  const providers = new Set<string>();
  const result = await aiProviders.run(providers, () => aiRequestCtx.run(
    { action, body: body || {}, ctxPromise: null, userId: sessionPayload?.sub ?? sessionPayload?.email ?? null },
    async () => {
    switch (action) {
      case "course-plan": return await coursePlan(env, body);
      case "course-section": return await courseSection(env, body);
      case "course-status": return await courseStatus(env, body);
      case "course-restore": return await courseRestore(env, body);
      case "flashcards": return await flashcards(env, body);
      case "sync-flashcards": return await syncFlashcards(env, body);
      case "review-status": return await reviewStatus(env, body);
      case "review-log": return await reviewLog(env, body);
      case "sessions": return await chapterSessionHistory(env, body);
      case "session-start": return await startLearningSession(env, body);
      case "session-resume": return await resumeLearningSession(env, body);
      case "session-answer": return await answerLearningSession(env, body);
      case "session-checkpoint": return await checkpointLearningSession(env, body);
      case "session-finish": return await finishLearningSession(env, body);
      case "session-save": return await saveLearningSession(env, body);
      case "session-discard": return await discardLearningSession(env, body);
      case "synthesis": return await synthesis(env, body);
      case "activities": return await activities(env, body);
      case "feedback": return await feedback(env, body);
      case "ask": return await ask(env, body);
      case "test-report": return await testReport(env, body);
      case "ai-comment": return await aiComment(env, body);
      case "ai-fill": return await aiFillFields(env, body);
      case "learn": return await learn(env, body);
      case "learn-debrief": return await learnDebrief(env, body);
      case "edit-course": return await editCourse(env, body);
      case "chapter-visuals": return await chapterVisuals(env, body?.lesson_id, { update: body?.update === true });
      case "chapter-definitions": return await chapterLexicon(env, body?.lesson_id);
      case "clean-lesson": return await cleanLesson(env, body);
      case "import-image": return await importImageLesson(env, body);
      case "assistant": return await assistantAnswer(env, body);
      case "transcribe": {
        const res: any = await aiTranscribe(env, { audio: body?.audio, mime: body?.mime, lang: body?.lang });
        if (!res?.ok) throw new Error(res?.error || "Transcription failed");
        return { text: String(res?.text || "") };
      }
      default: throw new Error(`Unknown learning action: ${action}`);
    }
    }
  ));
  if (result && typeof result === "object" && !Array.isArray(result) && providers.size) {
    (result as any).ai_providers = [...providers];
  }
  return result;
}
