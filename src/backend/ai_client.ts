// Client for ai-client-worker — every Lumaris AI call goes through the
// AI_CLIENT service binding. This worker no longer touches Workers AI
// directly; model execution, conversations and AI gateways live in the
// dedicated AI worker.
//
// Route mapping (ai-client-worker):
//   <category|chat|conversations|limits|...>  → AIfunction router
//   run                                      → internal model call
//     (workspace features pass gateway: "workspace")

async function aiFetch(env, pathWithQuery, { method = "POST", body, headers, allowError = false }: any = {}) {
  if (!env.AI_CLIENT) {
    throw new Error("AI_CLIENT service binding is not configured");
  }
  const fwd = new Headers();
  for (const h of ["content-type"]) {
    const v = headers?.get?.(h);
    if (v) fwd.set(h, v);
  }
  const init: any = { method, headers: fwd };
  if (method !== "GET" && method !== "HEAD") {
    if (body instanceof FormData) {
      // Re-encoding FormData generates a new boundary.
      fwd.delete("content-type");
      init.body = body;
    } else {
      init.body = JSON.stringify(body ?? {});
      if (!fwd.has("content-type")) fwd.set("Content-Type", "application/json");
    }
  }
  const res = await env.AI_CLIENT.fetch(new Request(`https://ai.internal/${pathWithQuery}`, init));
  const data = await res.json().catch(() => ({}));
  // Expected refusals (missing key, provider down) carry a readable message.
  // Internal failures (5xx) still throw and stay hidden from the browser.
  if (allowError && res.status < 500 && data?.error) return data;
  if (!res.ok || (data?.error && !allowError)) {
    throw new Error(data?.error || `AI worker error (${res.status})`);
  }
  return data;
}

// Proxied /api/ai/* route — returns the AIfunction result object.
export async function aiProxy(env, subPath, method, body, headers, search = "") {
  return await aiFetch(env, `${subPath || ""}${search}`, { method, body, headers });
}

// Internal model call for workspace features (learning, stats…).
// Always routed through the "workspace" AI gateway.
// conversationId/conversationName turn the call into a stored conversation
// (chapter Q&A); omit them for stateless generation (tests, flashcards…).
type AiRunOptions = {
  model: string;
  prompt: string;
  maxTokens: number;
  gateway?: string;
  conversationId?: string | null;
  conversationName?: string | null;
  titleGenerationModel?: string | null;
  context?: string;
  userId?: string;
  webSearch?: boolean;
  webSearchQuery?: string;
  image?: unknown;
  plan?: unknown;
  chatPreferences?: unknown;
};

export async function aiRun(env: any, options: AiRunOptions) {
  const {
    model, prompt, maxTokens, gateway = "workspace",
    conversationId, conversationName, titleGenerationModel,
    context, userId, webSearch, webSearchQuery, image, plan, chatPreferences,
  } = options;
  const data = await aiFetch(env, "run", {
    method: "POST",
    body: { model, prompt, maxTokens, gateway, conversationId, conversationName, titleGenerationModel, context, userId, webSearch, webSearchQuery, image, plan, chatPreferences },
  });
  return {
    ok: !!data?.ok,
    provider: data?.provider || null,
    model: data?.model || null,
    response: data?.response,
    error: data?.error,
    raw: data?.raw,
  };
}

// Speech-to-text via ai-client-worker → Groq Whisper. Used by the lesson
// import voice tab on browsers without the Web Speech API.
export async function aiTranscribe(env, { audio, mime, lang }: any = {}) {
  return await aiFetch(env, "transcribe", {
    method: "POST",
    body: { audio, mime, lang },
  });
}

// Live model catalog for one provider (settings → AI preferences picker).
export async function aiModels(env, provider) {
  return await aiFetch(env, `models?provider=${encodeURIComponent(provider)}`, { method: "GET", allowError: true });
}

export async function aiProviders(env, subpath = "", method = "GET", body = {}, search = "") {
  return await aiFetch(env, `providers${subpath}${search}`, { method, body, allowError: true });
}

// AI usage limits (settings stats page).
export async function aiLimits(env) {
  return await aiFetch(env, "limits", { method: "GET" });
}

// AI Search retrieval over the D1-backed instances (lumaris-subjects,
// lumaris-learning, lumaris-timetable, lumaris-school). Returns
// { ok, chunks } — ok:false means "unavailable", callers fall back.
export async function aiSearch(env, { instance, query, filters, topK, threshold }: any = {}) {
  return await aiFetch(env, "search", {
    method: "POST",
    body: { instance, query, filters, topK, threshold },
  });
}
