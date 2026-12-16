// LumaQuiz — création et cache des quiz côté compte.
//
//   POST /api/quiz/create   {scope, subject_id|chapter_id, count, difficulty,
//                           formats, time_per_question, grader_provider}
//     → questions générées par IA, stockées en Cache API sous quiz:<code>,
//       code 6 chiffres + fetch_key (secret par quiz) enregistrés dans
//       l'annuaire main-website (code → compte) pour que les joueurs
//       rejoignent le bon worker.
//   POST /api/quiz/fetch    {code, fetch_key}   (interne uniquement)
//     → quiz complet (réponses incluses — notation côté room).
//   POST /api/quiz/grade    {code, fetch_key, question, answer}  (interne)
//     → correction IA des réponses rédigées, via le provider choisi
//       à la création (plan override envoyé à ai-client-worker).
//
// Le quiz n'est persisté nulle part : Cache API uniquement, TTL 6 h.

import { aiRun } from "../ai_client.js";

const QUIZ_TTL = 6 * 3600; // secondes — même durée côté Cache API et annuaire
const CACHE_PREFIX = "https://lumaquiz-cache.internal/quiz/";
const GRADER_MODELS: Record<string, string> = {
  gemini: "gemini-2.5-flash",
  groq: "llama-3.3-70b-versatile",
  workers: "@cf/meta/llama-3.3-70b-instruct-fp8-fastest",
};
const FORMAT_LABELS: Record<string, string> = {
  choice: "choice (QCM : une seule bonne réponse, options A/B/C/D)",
  multi: "multi (QCM multiple : plusieurs bonnes réponses)",
  truefalse: "truefalse (vrai ou faux)",
  written: "written (réponse rédigée, corrigée par IA)",
};

const json = (body: any, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const cacheKey = (code: string) => new Request(`${CACHE_PREFIX}${code}`);

async function readQuiz(env, code: string): Promise<any> {
  const hit = await caches.default.match(cacheKey(code));
  if (!hit) return null;
  try { return await hit.json(); } catch { return null; }
}

async function writeQuiz(env, record: any) {
  await caches.default.put(cacheKey(record.code), new Response(JSON.stringify(record), {
    headers: { "Content-Type": "application/json", "Cache-Control": `max-age=${QUIZ_TTL}` },
  }));
}

function newCode(): string {
  return String(Math.floor(100000 + Math.random() * 900000));
}

// ---------- Source : texte des cours ----------

function courseTextOf(chapter: any): string {
  const parts: string[] = [];
  const name = String(chapter?.lesson_name || "").trim();
  if (name) parts.push(`# ${name}`);
  const raw = String(chapter?.raw_lessons || "").trim();
  if (raw) parts.push(raw);
  // body = JSON {"AAAA-MM-JJ": "...", "generated": "..."} ou texte brut.
  const bodyRaw = String(chapter?.body || "").trim();
  if (bodyRaw) {
    try {
      const parsed = JSON.parse(bodyRaw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const [day, text] of Object.entries(parsed)) {
          if (typeof text === "string" && text.trim()) {
            parts.push(day === "generated" ? `## Cours généré\n${text}` : `## ${day}\n${text}`);
          }
        }
      } else if (typeof parsed === "string") {
        parts.push(parsed);
      }
    } catch {
      parts.push(bodyRaw);
    }
  }
  const recorded = String(chapter?.raw_recorded_lessons || "").trim();
  if (recorded) parts.push(recorded);
  return parts.join("\n\n");
}

async function gatherSource(env, body: any): Promise<{ text: string; title: string } | { error: string }> {
  const db = env.subjects_data;
  if (!db) return { error: "subjects_data D1 binding is not configured" };
  const scope = String(body?.scope || "subject");
  const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}\n[…truncated…]` : s);

  if (scope === "chapter") {
    const lessonId = Number(body?.chapter_id);
    if (!lessonId) return { error: "chapter_id requis" };
    const ch = await db.prepare("SELECT * FROM chapters WHERE lesson_id = ?").bind(lessonId).first();
    if (!ch) return { error: "Chapitre introuvable" };
    const text = courseTextOf(ch);
    if (!text.trim()) return { error: "Ce chapitre n'a pas encore de contenu de cours." };
    return { text: clip(text, 30000), title: String(ch.lesson_name || "Chapitre") };
  }

  const subjectId = Number(body?.subject_id);
  if (!subjectId) return { error: "subject_id requis" };
  const subject = await db.prepare("SELECT * FROM subjects WHERE subject_id = ?").bind(subjectId).first();
  if (!subject) return { error: "Matière introuvable" };
  const { results } = await db.prepare(
    "SELECT * FROM chapters WHERE subject_id = ? AND COALESCE(is_book, 0) != 1 ORDER BY lesson_id"
  ).bind(subjectId).all();
  const chapters = (results || []).map(courseTextOf).filter((t) => t.trim().length > 40);
  if (!chapters.length) return { error: "Cette matière n'a pas encore de cours exploitable." };
  const header = `Matière : ${subject.subject_name || ""}`;
  return { text: clip(`${header}\n\n${chapters.join("\n\n---\n\n")}`, 30000), title: String(subject.subject_name || "Matière") };
}

// ---------- Génération IA ----------

function buildQuizPrompt(source: string, opts: any): string {
  const count = Math.max(3, Math.min(30, Number(opts.count) || 10));
  const difficulty = Math.max(1, Math.min(5, Number(opts.difficulty) || 3));
  const diffLabel = ["", "très facile", "facile", "moyen", "difficile", "très difficile"][difficulty] || "moyen";
  const formats = Array.isArray(opts.formats) && opts.formats.length
    ? opts.formats.filter((f) => FORMAT_LABELS[f])
    : Object.keys(FORMAT_LABELS);
  const formatSpec = formats.map((f) => `- ${FORMAT_LABELS[f]}`).join("\n");
  const time = Math.max(5, Math.min(120, Number(opts.time_per_question) || 20));

  return `Tu es un concepteur de quiz estilo Kahoot pour réviser un cours. À partir du contenu ci-dessous, crée EXACTEMENT ${count} questions de révision, de difficulté ${diffLabel}.

TYPES DE QUESTIONS AUTORISÉS (n'utilise QUE ceux-ci, répartis équitablement) :
${formatSpec}

RÈGLES :
- Chaque question porte sur une notion réellement présente dans le cours — jamais d'invention.
- "choice" : 3 à 4 options plausibles, une seule correcte. "correct" = index de la bonne option (0-based).
- "multi" : 3 à 5 options, 2 correctes minimum. "correct" = tableau d'index corrects.
- "truefalse" : une affirmation sur le cours. "correct" = true ou false.
- "written" : question ouverte avec une réponse attendue en une phrase — "expected" = réponse modèle, "hint" = indice court.
- "prompt" = énoncé clair et concis en français. "time" = ${time} secondes pour tous.
- Mélange les types ; ne dépasse jamais 50 % d'un même type.

Réponds UNIQUEMENT en JSON compact, sans markdown :
{"questions":[{"type":"choice|multi|truefalse|written","prompt":"...","options":["..."],"correct":0,"expected":"...","hint":"...","time":${time}}]}
(champs "options"/"correct"/"expected"/"hint" omis selon le type)

=== CONTENU DU COURS ===
${source}`;
}

function parseQuizQuestions(raw: string, count: number, timeDefault: number): any[] {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("Réponse IA inexploitable");
  const parsed = JSON.parse(raw.slice(start, end + 1));
  const list = Array.isArray(parsed?.questions) ? parsed.questions : [];
  const out: any[] = [];
  for (const q of list) {
    const type = String(q?.type || "").toLowerCase();
    const prompt = String(q?.prompt || "").trim();
    if (!prompt) continue;
    const item: any = {
      id: out.length,
      type: ["choice", "multi", "truefalse", "written"].includes(type) ? type : "written",
      prompt: prompt.slice(0, 1000),
      time: Math.max(5, Math.min(120, Number(q?.time) || timeDefault)),
    };
    if (item.type === "choice" || item.type === "multi") {
      const opts = (Array.isArray(q?.options) ? q.options : []).map((o) => String(o).trim()).filter(Boolean).slice(0, 6);
      if (opts.length < 2) continue;
      item.options = opts;
      const corr = q?.correct;
      const idx = Array.isArray(corr) ? corr : [corr];
      item.correct = idx.map((i) => Number(i)).filter((i) => Number.isInteger(i) && i >= 0 && i < opts.length);
      if (!item.correct.length) continue;
      if (item.type === "choice") item.correct = item.correct[0];
    } else if (item.type === "truefalse") {
      item.correct = q?.correct === true || q?.correct === "true" || q?.correct === "vrai";
    } else {
      item.expected = String(q?.expected || "").slice(0, 600);
      if (q?.hint) item.hint = String(q.hint).slice(0, 300);
    }
    out.push(item);
    if (out.length >= count) break;
  }
  if (!out.length) throw new Error("L'IA n'a produit aucune question exploitable.");
  return out;
}

// ---------- Annuaire code → compte (main-website) ----------

async function registerCode(env, code: string, username: string) {
  const site = String(env.LUMAQUIZ_SITE || "https://lumaris.fr.eu.org").replace(/\/+$/, "");
  const key = String(env.LUMAQUIZ_DIRECTORY_KEY || "");
  try {
    await fetch(`${site}/api/lumaquiz/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key, code, username, ttl: QUIZ_TTL }),
    });
  } catch (e) {
    console.warn("LumaQuiz directory register failed:", e?.message || e);
  }
}

// ---------- Handlers ----------

async function quizCreate(env, body: any, username: string) {
  const source = await gatherSource(env, body);
  if ("error" in source) return json({ error: source.error }, 400);

  const count = Math.max(3, Math.min(30, Number(body?.count) || 10));
  const timeDefault = Math.max(5, Math.min(120, Number(body?.time_per_question) || 20));
  const opts = {
    count,
    difficulty: body?.difficulty,
    formats: body?.formats,
    time_per_question: timeDefault,
  };

  const raw = await aiRun(env, {
    model: "@cf/openai/gpt-oss-120b",
    prompt: buildQuizPrompt(source.text, opts),
    maxTokens: 12000,
    context: "exercise",
    userId: username,
    webSearch: false,
    webSearchQuery: "",
    image: null,
    conversationId: null,
    conversationName: null,
    titleGenerationModel: null,
    plan: null,
  });
  if (!raw?.ok || !raw.response) {
    return json({ error: raw?.error || "La génération IA a échoué." }, 502);
  }
  let questions: any[];
  try {
    questions = parseQuizQuestions(String(raw.response), count, timeDefault);
  } catch (e: any) {
    return json({ error: e?.message || "Questions inexploitables." }, 502);
  }

  // Provider de correction des réponses rédigées, choisi à la création.
  const graderProvider = String(body?.grader_provider || "").toLowerCase();
  const graderPlan = GRADER_MODELS[graderProvider]
    ? { providers: [{ provider: graderProvider, model: GRADER_MODELS[graderProvider], use_search: false, halt_on_error: false, enabled: true }] }
    : null;

  const fetchKey = `${crypto.randomUUID()}${crypto.randomUUID()}`;
  let code = newCode();
  for (let i = 0; i < 10; i++) {
    if (!(await readQuiz(env, code))) break;
    code = newCode();
  }

  const quiz = {
    code,
    fetch_key: fetchKey,
    title: String(body?.title || "").trim().slice(0, 120) || source.title,
    subject_id: Number(body?.subject_id) || null,
    chapter_id: Number(body?.chapter_id) || null,
    host: username,
    created_at: Date.now(),
    questions,
    grader_plan: graderPlan,
  };
  await writeQuiz(env, quiz);
  await registerCode(env, code, username);

  return json({
    code,
    fetch_key: fetchKey,
    title: quiz.title,
    questions_count: questions.length,
    formats: [...new Set(questions.map((q) => q.type))],
    ttl_seconds: QUIZ_TTL,
  });
}

// Endpoints internes : hostname "main-client-worker" = service binding only.
async function quizFetch(env, body: any) {
  const code = String(body?.code || "").replace(/\D/g, "");
  const key = String(body?.fetch_key || "");
  const quiz = await readQuiz(env, code);
  if (!quiz || quiz.fetch_key !== key) return json({ error: "quiz_not_found" }, 404);
  return json({ quiz });
}

async function quizGrade(env, body: any) {
  const code = String(body?.code || "").replace(/\D/g, "");
  const key = String(body?.fetch_key || "");
  const quiz = await readQuiz(env, code);
  if (!quiz || quiz.fetch_key !== key) return json({ error: "quiz_not_found" }, 404);

  const question = body?.question && typeof body.question === "object" ? body.question : null;
  const answer = String(body?.answer || "").slice(0, 4000);
  if (!question || !answer.trim()) return json({ error: "question et answer requis" }, 400);
  const expected = String(question.expected || "").slice(0, 600);
  const hint = String(question.hint || "").slice(0, 300);

  const prompt = `Tu corriges une réponse d'élève à une question de quiz.

QUESTION : ${question.prompt}
${expected ? `RÉPONSE ATTENDUE : ${expected}` : ""}
${hint ? `INDICE : ${hint}` : ""}

RÉPONSE DE L'ÉLÈVE : ${answer}

Note la réponse de 0 à 100 (100 = exacte et complète, 70+ = acceptable, <40 = fausse ou hors sujet). Sois tolérant sur la formulation et les approximations correctes, strict sur les faits.
Réponds UNIQUEMENT en JSON : {"score": <0-100>, "correct": <true si score >= 70>, "feedback": "<1-2 phrases en français, correction bienveillante>"}`;

  const res = await aiRun(env, {
    model: "@cf/openai/gpt-oss-120b",
    prompt,
    maxTokens: 1200,
    context: "exercise",
    userId: String(quiz.host || "lumaquiz"),
    webSearch: false,
    webSearchQuery: "",
    image: null,
    conversationId: null,
    conversationName: null,
    titleGenerationModel: null,
    plan: quiz.grader_plan || undefined,
  });
  if (!res?.ok || !res.response) return json({ error: res?.error || "Correction impossible." }, 502);

  const raw = String(res.response);
  const s = raw.indexOf("{"), e = raw.lastIndexOf("}");
  try {
    const parsed = JSON.parse(raw.slice(s, e + 1));
    const score = Math.max(0, Math.min(100, Math.round(Number(parsed.score) || 0)));
    return json({
      score,
      correct: parsed.correct === true || score >= 70,
      feedback: String(parsed.feedback || "").slice(0, 600),
    });
  } catch {
    return json({ error: "Correction inexploitable." }, 502);
  }
}

export async function QuizFunction(env, subpath, method, body, username) {
  const action = String(subpath || "").replace(/^\/+|\/+$/g, "") || "create";
  if (method !== "POST") return json({ error: "method_not_allowed" }, 405);

  // fetch/grade sont réservés aux appels service-binding (le hostname est
  // réécrit par le binding) — index.ts les exempte du JWT uniquement pour
  // ce hostname, et fetch_key authentifie chaque quiz.
  if (action === "fetch") return await quizFetch(env, body);
  if (action === "grade") return await quizGrade(env, body);
  if (action === "create") {
    if (!username) return json({ error: "unauthorized" }, 401);
    return await quizCreate(env, body, username);
  }
  return json({ error: `Unknown quiz action: ${action}` }, 404);
}
