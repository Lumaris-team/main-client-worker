// LumaQuiz — création et stockage temporaire des quiz côté compte.
//
//   POST /api/quiz/create   {scope, subject_id|chapter_id, count, difficulty,
//                           formats, time_per_question, grader_provider}
//     → questions générées par IA, stockées dans un objet par code,
//       code à 6 chiffres enregistré dans
//       l'annuaire main-website (code → compte) pour que les joueurs
//       rejoignent le bon worker.
//   POST /api/quiz/fetch    {code, fetch_key}   (interne uniquement)
//     → quiz complet (réponses incluses — notation côté room).
//   POST /api/quiz/grade    {code, fetch_key, question, answer}  (interne)
//     → correction IA des réponses rédigées, via le provider choisi
//       à la création (plan override envoyé à ai-client-worker).
//
// Les questions et la clé restent dans le compte de l’hôte pendant 6 h.

import { aiRun } from "../ai_client.js";

const QUIZ_TTL = 6 * 3600; // secondes — même durée que l’annuaire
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

// Keep questions in the host account. A QuizRoom may run far from the
// host, so the HTTP cache of the creating region cannot be the data store.
export class QuizStore {
  private storage: DurableObjectStorage;
  constructor(ctx: DurableObjectState) { this.storage = ctx.storage; }

  async fetch(request: Request) {
    const next = request.method === "PUT" ? await request.json<any>() : null;
    const current = await this.storage.get<any>("quiz");
    const active = current && current.created_at + QUIZ_TTL * 1000 > Date.now();
    if (next) {
      if (active) return json({ error: "code_taken" }, 409);
      await Promise.all([
        this.storage.put("quiz", next),
        this.storage.setAlarm(next.created_at + QUIZ_TTL * 1000),
      ]);
      return json({ ok: true });
    }
    if (request.method === "DELETE") {
      if (current) await this.storage.delete("quiz");
      return json({ ok: true });
    }
    return active ? json(current) : json(null, 404);
  }

  async alarm() {
    const quiz = await this.storage.get<any>("quiz");
    if (quiz && quiz.created_at + QUIZ_TTL * 1000 <= Date.now()) await this.storage.delete("quiz");
  }
}

function quizStore(env, code: string) {
  return env.QUIZ_STORE.get(env.QUIZ_STORE.idFromName(code));
}

async function readQuiz(env, code: string): Promise<any> {
  if (!/^\d{6}$/.test(code)) return null;
  const response = await quizStore(env, code).fetch("https://quiz.internal/");
  if (response.ok) return response.json();
  // Quizzes created before the migration may still be in the local cache.
  const hit = await caches.default.match(cacheKey(code));
  return hit ? hit.json().catch(() => null) : null;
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

  return `Tu prépares un quiz de révision en français. À partir du contenu ci-dessous, crée EXACTEMENT ${count} questions de révision, de difficulté ${diffLabel}.

TYPES DE QUESTIONS AUTORISÉS (n'utilise QUE ceux-ci, répartis équitablement) :
${formatSpec}

RÈGLES :
- Chaque question porte sur une notion réellement présente dans le cours — jamais d'invention.
- "choice" : 3 à 4 options plausibles, une seule correcte. "correct" = index de la bonne option (0-based).
- "multi" : 3 à 5 options, 2 correctes minimum. "correct" = tableau d'index corrects.
- "truefalse" : une affirmation sur le cours. "correct" = true ou false.
- "written" : question ouverte avec une réponse attendue en une phrase — "expected" = réponse modèle, "hint" = indice court.
- "prompt" = énoncé clair et concis en français. "time" = ${time} secondes pour tous.
- Utilise uniquement les formats demandés et répartis-les aussi équitablement que possible.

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
    if (!prompt || !Object.hasOwn(FORMAT_LABELS, type)) continue;
    const item: any = {
      id: out.length,
      type,
      prompt: prompt.slice(0, 1000),
      time: Math.max(5, Math.min(120, Number(q?.time) || timeDefault)),
    };
    if (item.type === "choice" || item.type === "multi") {
      const opts = (Array.isArray(q?.options) ? q.options : []).map((o) => String(o ?? "").trim()).slice(0, 6);
      if (opts.length < 2 || opts.some(o => !o)) continue;
      item.options = opts;
      const corr = q?.correct;
      const idx = Array.isArray(corr) ? corr : [corr];
      if (!idx.every(i => /^\d+$/.test(String(i)) && Number(i) < opts.length)) continue;
      item.correct = [...new Set(idx.map(Number))];
      if (!item.correct.length) continue;
      if (item.type === "choice") item.correct = item.correct[0];
    } else if (item.type === "truefalse") {
      const value = String(q.correct).trim().toLowerCase();
      if (!["true", "false", "vrai", "faux"].includes(value)) continue;
      item.correct = value === "true" || value === "vrai";
    } else {
      item.expected = String(q?.expected || "").trim().slice(0, 600);
      if (!item.expected) continue;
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
    const res = await fetch(`${site}/api/lumaquiz/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key, code, username, ttl: QUIZ_TTL }),
    });
    const result: any = await res.json();
    if (res.status === 409) return "taken";
    return res.ok && result?.ok === true;
  } catch {
    return false;
  }
}

// ---------- Handlers ----------

async function quizCreate(env, body: any, username: string) {
  if (!env.QUIZ_STORE || typeof env.LUMAQUIZ_DIRECTORY_KEY !== "string" || !env.LUMAQUIZ_DIRECTORY_KEY.trim()) {
    return json({ error: "La création de quiz n’est pas encore configurée sur ce compte." }, 503);
  }
  const source = await gatherSource(env, body);
  if ("error" in source) return json({ error: source.error }, 400);

  const count = Math.max(3, Math.min(30, Number(body?.count) || 10));
  const timeDefault = Math.max(5, Math.min(120, Number(body?.time_per_question) || 20));
  const commentaryInput = body?.commentary && typeof body.commentary === "object" ? body.commentary : {};
  const commentaryScreens = commentaryInput.screens && typeof commentaryInput.screens === "object" ? commentaryInput.screens : {};
  const commentaryMoments = commentaryInput.moments && typeof commentaryInput.moments === "object" ? commentaryInput.moments : {};
  const commentary = {
    enabled: commentaryInput.enabled === true,
    style: ["normal", "funny", "teasing"].includes(commentaryInput.style) ? commentaryInput.style : "normal",
    screens: {
      players: commentaryScreens.players === true,
      host: commentaryScreens.host === true,
    },
    moments: {
      after_question: commentaryMoments.after_question === true,
      final_ranking: commentaryMoments.final_ranking === true,
    },
  };
  const opts = {
    count,
    difficulty: body?.difficulty,
    formats: body?.formats,
    time_per_question: timeDefault,
  };

  // Accepter les anciens clients sans grader_model uniquement pour les trois
  // fournisseurs historiques. Valider avant de générer les questions.
  const graderProvider = String(body?.grader_provider || "").toLowerCase();
  const explicit = body?.grader_model != null;
  const graderModel = explicit ? body.grader_model : GRADER_MODELS[graderProvider];
  if ((explicit || graderProvider) && (
    !["gemini", "groq", "workers", "openai", "anthropic", "openrouter"].includes(graderProvider)
    || typeof graderModel !== "string" || !/^[a-zA-Z0-9_@.\/:+-]{1,200}$/.test(graderModel)
    || graderModel.includes("..")
  )) return json({ error: "Modèle de correction invalide." }, 400);
  const graderPlan = graderProvider
    ? { providers: [{ provider: graderProvider, model: graderModel, use_search: false, halt_on_error: explicit, enabled: true }] }
    : null;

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

  const fetchKey = `${crypto.randomUUID()}${crypto.randomUUID()}`;
  const quiz = {
    code: "",
    fetch_key: fetchKey,
    title: String(body?.title || "").trim().slice(0, 120) || source.title,
    subject_id: Number(body?.subject_id) || null,
    chapter_id: Number(body?.chapter_id) || null,
    host: username,
    created_at: Date.now(),
    questions,
    grader_plan: graderPlan,
    commentary,
  };
  let registered = false;
  for (let attempt = 0; attempt < 10; attempt++) {
    quiz.code = newCode();
    const store = quizStore(env, quiz.code);
    const saved = await store.fetch("https://quiz.internal/", { method: "PUT", body: JSON.stringify(quiz) });
    if (saved.status === 409) continue;
    if (!saved.ok) break;
    const status = await registerCode(env, quiz.code, username);
    if (status === true) { registered = true; break; }
    await store.fetch("https://quiz.internal/", { method: "DELETE" });
    if (status !== "taken") break;
  }
  if (!registered) {
    return json({ error: "Impossible de publier le code du quiz. Réessayez dans un instant." }, 503);
  }

  return json({
    code: quiz.code,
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

export async function QuizFunction(env, subpath, method, body, username, internal = false) {
  const action = String(subpath || "").replace(/^\/+|\/+$/g, "") || "create";
  if (method !== "POST") return json({ error: "method_not_allowed" }, 405);

  // The account worker validates the session for creation. The room uses
  // its local MAIN_CLIENT service binding for the remaining operations.
  if (action !== "create" && !internal) return json({ error: "forbidden" }, 403);
  if (action === "info") {
    const quiz = await readQuiz(env, String(body?.code || ""));
    if (!quiz) return json({ error: "quiz_not_found" }, 404);
    return json({ expires_at: quiz.created_at + QUIZ_TTL * 1000 });
  }
  if (action === "fetch") return await quizFetch(env, body);
  if (action === "grade") return await quizGrade(env, body);
  if (action === "create") {
    if (!username) return json({ error: "unauthorized" }, 401);
    return await quizCreate(env, body, username);
  }
  return json({ error: `Unknown quiz action: ${action}` }, 404);
}
