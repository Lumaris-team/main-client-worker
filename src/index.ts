import { privacySettings } from "./backend/settings/privacy.js";
import { schoolData } from "./backend/database/privacy.js";
// Workflows
import { CheckGradesWorkflow } from "./workflows/check_grades.js";

// API features
// ÉcoleDirecte lives in ed-client-worker and MEGA storage in
// mega-client-worker, both reached through service bindings — this worker
// only proxies /api/ed/* and /api/files/* requests to them.
import { aiProxy, aiModels, aiProviders } from "./backend/ai_client.js";
import { LumaFunction } from "./backend/luma/index.js";
import { Cache } from "./backend/cache/index.js";
import { Auth } from "./backend/auth/index.js";
import { verifySessionToken } from "./backend/auth/session.js";
import { Pomodoro } from "./backend/database/pomodoro.js";
import { WebsitesFunction } from "./backend/database/websites.js";
import { megaFilesProxy, megaFileUploadStream } from "./backend/mega_client.js";
import { StorageFunction, registerFile, removeFileByPath, renameFileRow } from "./backend/storage/index.js";
import { TasksFunction } from "./backend/database/tasks.js";
import { EdMarksFunction } from "./backend/database/ed_marks.js";
import { getEdSnapshot } from "./backend/database/ed_snapshot.js";
import { DevicesFunction } from "./backend/database/devices.js";
import { SubjectsFunction } from "./backend/database/subjects.js";
import { DumpFunction } from "./backend/database/dump.js";
import { ExportFunction, ImportFunction } from "./backend/database/transfer.js";
import { LearningFunction } from "./backend/learning/index.js";
import { QuizFunction } from "./backend/quiz/index.js";
import { ToolsFunction } from "./backend/tools/index.js";
import { StatsFunction } from "./backend/settings/stats.js";
import { CustomizationFunction } from "./backend/settings/customization.js";
import { CredentialsFunction } from "./backend/settings/credentials.js";
import { WorkspaceFunction } from "./backend/settings/workspace.js";
import { AccountFunction } from "./backend/settings/account.js";
import { needsPro, PlanFunction } from "./backend/settings/plan.js";
import { ServerSettingsFunction, canManageServer } from "./backend/settings/server.js";
  
import { acceptsFileGrant, acceptTransport, acceptsPublicRoute, apiHeaders, readBody } from "./backend/auth/http.js";
import { logInfo, logWarn, logError, errMsg, job } from "./log.js";

// Keep the storage D1 `files` table in sync with MEGA operations.
// files.id = MEGA node ID — the value referenced by attachments_id.
async function syncFilesTable(env, sub, method, body, resp) {
  try {
    if (method === "POST" && ["upload", "upload-stream"].includes(sub) && resp?.nodeId) {
      const relativePath = body instanceof FormData ? body.get("relativePath") : body?.relativePath;
      if (relativePath) {
        await registerFile(env, {
          id: resp.nodeId,
          path: `files/${relativePath}`,
          name: resp.name || relativePath.split("/").pop(),
          size: resp.size,
        });
      }
    } else if (method === "DELETE" && sub.startsWith("delete/")) {
      const relativePath = decodeURIComponent(sub.slice("delete/".length));
      await removeFileByPath(env, `files/${relativePath}`);
    } else if (method === "POST" && sub === "rename" && body?.oldPath && body?.newName) {
      const oldFull = `files/${body.oldPath}`;
      const dir = body.oldPath.includes("/") ? body.oldPath.slice(0, body.oldPath.lastIndexOf("/")) : "";
      const newFull = dir ? `${dir}/${body.newName}` : body.newName;
      await renameFileRow(env, oldFull, `files/${newFull}`, body.newName);
    }
  } catch (e) {
    logWarn("storage.files_sync.failed", { error: errMsg(e) });
  }
}

async function handle(request, env, ctx) {
    const url = new URL(request.url);
    const method = request.method;
    const headers = request.headers
    const corsHeaders = apiHeaders;
    const failure = (status, error) => Response.json({error},{status,headers:corsHeaders});
    if (!acceptTransport(request)) return failure(403,"forbidden");
    if (method === "OPTIONS") return new Response(null,{status:204,headers:corsHeaders});
    if (url.pathname.startsWith("/api/auth/")) {
      const path = url.pathname.slice("/api/auth/".length);
      if (method !== "POST" || !["exchange","verify-jwt","remember","session-resolve","session-revoke","logout"].includes(path)) {
        return failure(404,"not_found");
      }
      try {
        const input = await readBody(request,url.pathname);
        const result = await Auth(env,path,method,input,request);
        return Response.json(result,{headers:corsHeaders});
      } catch (e) {
        if (e instanceof RangeError) return failure(413,"too_large");
        if (e instanceof SyntaxError) return failure(400,"invalid_request");
        logWarn("auth.request.error", { path, error: errMsg(e) });
        return failure(503,"unavailable");
      }
    }

    // The site confirms a new quiz code with the account that created it.
    // No session here: the answer is yes or no to a short-lived random proof.
    if (url.pathname === "/api/quiz/confirm") {
      if (method !== "POST") return failure(404,"not_found");
      try {
        const result = await QuizFunction(env, "confirm", method, await readBody(request,url.pathname), "");
        return new Response(result.body, { status: result.status, headers: corsHeaders });
      } catch (e) {
        if (e instanceof RangeError) return failure(413,"too_large");
        if (e instanceof SyntaxError) return failure(400,"invalid_request");
        logWarn("quiz.confirm.error", { error: errMsg(e) });
        return failure(503,"unavailable");
      }
    }

    if (url.pathname.startsWith("/api/")) {
      // LumaQuiz internals: info/fetch/grade/report are only reachable through the
      // service-binding hostname ("main-client-worker") — public traffic
      // always arrives on the account workers.dev hostname, so this cannot
      // be spoofed. fetch_key inside the quiz record authenticates each call.
      const isQuizInternal = url.origin === "https://main-client-worker" && method === "POST" &&
        ["/api/quiz/info", "/api/quiz/fetch", "/api/quiz/grade", "/api/quiz/report"].includes(url.pathname);
      // Every data route requires a valid JWT in the Authorization header.
      // /api/auth/* are intentionally reachable without one (they bootstrap the login + token exchange).
      const authHeader = headers.get("Authorization") || "";
      const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : null;
      const drive = authHeader.startsWith("LumarisFiles ");
      if (drive) {
        if (!acceptsFileGrant(url.pathname,method,headers.get("content-type") || "")) return failure(403,"forbidden");
        try {
          const check = await env.AUTH_CLIENT_WORKER.fetch("https://authentication-client-worker/api/session/files-check", {
            method:"POST",body:JSON.stringify({grant:authHeader.slice("LumarisFiles ".length)})
          });
          if (!check.ok) return failure(503,"unavailable");
          if ((await check.json())?.valid !== true) return failure(401,"unauthorized");
        } catch { return failure(503,"unavailable"); }
      }
      const session = isQuizInternal || drive ? { valid: true, payload: {} } : await verifySessionToken(env, bearer);
      if (!session.valid) return session.unavailable ? failure(503,"unavailable") : failure(401,"unauthorized");
      if (!acceptsPublicRoute(url.pathname,method)) return failure(404,"not_found");
      // Parent sessions (same username, PARENTS_PASSWORD login) are read-only
      // and scoped to what the parents page needs: task/subject lists and the
      // ED read endpoints. Everything else is refused.
      if (session.payload?.role === "parent") {
        const parentOk =
          ((url.pathname === "/api/luma/turn" || url.pathname === "/api/luma/transcribe") && method === "POST") ||
          ((url.pathname === "/api/tasks/list" || url.pathname === "/api/tasks/meta") && method === "POST") ||
          (url.pathname === "/api/subjects/list" && method === "POST") ||
          // Register/unregister this device's own push token, nothing else.
          (url.pathname === "/api/devices" && method === "POST") ||
          ((url.pathname === "/api/ed/marks" || url.pathname === "/api/ed/marks/") && method === "GET") ||
          (url.pathname === "/api/ed/grades" && method === "GET") ||
          (url.pathname === "/api/ed/timetable" && method === "GET") ||
          (url.pathname === "/api/ed/homeworks" && method === "GET");
        if (!parentOk) {
          return new Response(JSON.stringify({ error: "forbidden", reason: "parent_read_only" }), {
            status: 403,
            headers: corsHeaders,
          });
        }
      }
      if (!isQuizInternal && await needsPro(env, url.pathname, method)) return failure(402, "pro_required");
      const rawUpload = method === "POST" && url.pathname === "/api/files/upload-stream";
      let rawUploadSize = 0;
      let body;
      try {
        if (rawUpload) {
          const contentType = (headers.get("content-type") || "").toLowerCase();
          const rawSize = headers.get("x-file-size");
          rawUploadSize = rawSize === null ? NaN : Number(rawSize);
          const relativePath = url.searchParams.get("path") || "";
          if (contentType !== "application/octet-stream" || !relativePath || relativePath.length > 1024 ||
              !request.body || !Number.isSafeInteger(rawUploadSize) || rawUploadSize < 0) {
            return failure(400, "invalid_upload");
          }
          if (rawUploadSize > 64 * 1024 * 1024) return failure(413, "too_large");
          const contentLength = headers.get("content-length");
          if (contentLength && Number(contentLength) !== rawUploadSize) return failure(400, "invalid_upload_size");
          body = { relativePath };
        } else {
          body = await readBody(request,url.pathname);
        }
      }
      catch (e) { return e instanceof RangeError ? failure(413,"too_large") : failure(400,"invalid_request"); }
      try {
        // Ecole directe paths → proxied to ed-client-worker via service binding
        let resp;
        // Manual school marks live in school_data.ed_marks (local D1) — they
        // must NOT be proxied to ed-client-worker which has no such binding.
        if (url.pathname === "/api/files/grant" && method === "POST") {
          if (!session.payload?.sid || session.payload.role !== "student") return failure(403,"forbidden");
          const grant = await env.AUTH_CLIENT_WORKER.fetch("https://authentication-client-worker/api/session/files-grant", {
            method:"POST",body:JSON.stringify({sid:session.payload.sid,previous:typeof body?.previous === "string" ? body.previous : ""})
          });
          resp = await grant.json();
          if (!grant.ok || !resp?.grant) return failure(503,"unavailable");
        } else if (url.pathname === "/api/luma" || url.pathname.startsWith("/api/luma/")) {
          const sub = url.pathname.slice("/api/luma".length).replace(/^\/+/, "");
          const result = await LumaFunction(env, sub, method, body, session.payload);
          return new Response(result.body, { status: result.status, headers: { ...corsHeaders, "Cache-Control": "no-store" } });
        } else if (url.pathname === "/api/ed/marks" || url.pathname === "/api/ed/marks/") {
          resp = await EdMarksFunction(env, method, body);
        } else if (url.pathname === "/api/ed/import" && method === "POST") {
          // Only filtered data feeds reach ED_CLIENT. Session credentials and
          // the original login response never cross this boundary.
          if (session.payload?.role !== "student") return failure(403, "student_account_required");
          if (!env.ED_CLIENT) throw new Error("ED_CLIENT service binding is not configured");
          const edRes = await env.ED_CLIENT.fetch(new Request("https://ed.internal/import", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body ?? {}),
          }));
          const edData = await edRes.json().catch(() => ({}));
          // Any import failure still returns the last normalized D1 snapshot
          // when one exists, so the UI can keep showing the last real data.
          if (edData?.error) {
            try {
              const cached = await getEdSnapshot(env);
              if (cached) edData.cached = cached;
            } catch { /* snapshot is best-effort */ }
          }
          resp = edData;
        } else if (url.pathname.startsWith("/api/ed/")) {
          if (!env.ED_CLIENT) throw new Error("ED_CLIENT service binding is not configured");
          const sub = url.pathname.slice("/api/ed/".length);
          if (sub.startsWith("files/")) return failure(410, "ed_files_are_client_only");
          const edHeaders = new Headers();
          for (const h of ["filter", "content-type"]) {
            const v = headers.get(h);
            if (v) edHeaders.set(h, v);
          }
          if (session.payload?.role === "parent") {
            edHeaders.set("filter", "true");
          }
          const edRes = await env.ED_CLIENT.fetch(new Request(`https://ed.internal/${sub}`, {
            method,
            headers: edHeaders,
            ...(method === "POST" ? { body: JSON.stringify(body ?? {}) } : {}),
          }));
          const edData = await edRes.json().catch(() => ({}));
          if (!edRes.ok) {
            throw new Error(edData?.error || `ED worker error (${edRes.status})`);
          } else {
            resp = edData;
          }
        } else if (url.pathname.startsWith("/api/files/")) {
          // Files live in mega-client-worker via the MEGA_CLIENT binding;
          // the storage D1 keeps the lightweight metadata (id = MEGA node ID)
          if (!env.MEGA_CLIENT) throw new Error("MEGA_CLIENT service binding is not configured");
          const sub = url.pathname.slice("/api/files/".length);
          const clientIp = request.headers.get("CF-Connecting-IP") || "";
          if (sub.startsWith("content/") && method === "GET") {
            const download = await env.MEGA_CLIENT.fetch(new Request("https://mega.internal/" + sub, {
              headers: clientIp ? { "X-Lumaris-Client-IP": clientIp } : {},
            }));
            if (!download.ok) return failure(download.status, "download_failed");
            return new Response(download.body, {headers:{...corsHeaders,
              "Content-Type":"application/octet-stream","Content-Disposition":"attachment"}});
          }
          if (drive && sub === "upload" && !(body instanceof FormData)) return failure(400,"invalid_upload");
          try {
            resp = rawUpload
              ? await megaFileUploadStream(env, body.relativePath, request.body, rawUploadSize, clientIp)
              : await megaFilesProxy(env, sub, method, body, headers, clientIp);
          } catch (e: any) {
            if (e?.status === 404) return failure(404, "not_found");
            if (e?.status === 400) return failure(400, "invalid_request");
            if (e?.status === 413) return failure(413, "too_large");
            if (e?.status === 415) return failure(415, "invalid_upload_type");
            throw e;
          }
          await syncFilesTable(env, sub, method, body, resp);
        } else if (url.pathname.startsWith("/api/storage/")) {
          resp = await StorageFunction(env, url.pathname.slice("/api/storage/".length), method, body);
        } else if (url.pathname === "/api/ai/translate" && method === "POST") {
          if (session.payload?.role !== "student") return failure(403,"forbidden");
          const text = typeof body?.text === "string" ? body.text : "";
          if (!text.trim() || text.length > 30000) return failure(400,"invalid_translation_text");
          const source = String(body?.source || ""), target = String(body?.target || "");
          if (!/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/.test(source) ||
              !/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/.test(target) || source.toLowerCase() === target.toLowerCase())
            return failure(400,"invalid_translation_languages");
          const userId = session.payload?.sub ?? session.payload?.email ?? "anonymous";
          if (!userId || !env.settings) return failure(503,"translation_settings_unavailable");
          const saved = await env.settings.prepare(
            "SELECT value FROM workspace_prefs WHERE user_id = ? AND setting = 'translation.config' AND active != '0'"
          ).bind(userId).first();
          let config;
          try { config = JSON.parse(saved?.value || "{}"); } catch { config = {}; }
          if (config.provider !== "gemini" || !/^[A-Za-z0-9._-]{1,120}$/.test(String(config.model || "")))
            return failure(409,"gemini_translation_not_configured");
          resp = await aiProxy(env,"translate","POST",{
            text, source, target, model:config.model, preserveTechnical:body.preserveTechnical !== false
          },headers);
        } else if (url.pathname.startsWith("/api/ai/")) {
          // AI lives in ai-client-worker via the AI_CLIENT service binding.
          // userId permet au worker IA de charger les préférences par
          // utilisateur (ex. priorité des modèles pour les titres).
          // Toujours issu de la session, jamais de la requête.
          if (method === "POST" && body && typeof body === "object" && !Array.isArray(body)) {
            body.userId = session.payload?.sub || session.payload?.username || null;
          }
          resp = await aiProxy(env, url.pathname.slice("/api/ai/".length), method, body, headers, url.search);
        } else if (url.pathname.startsWith("/api/pomodoro/")) {
          resp = await Pomodoro(env, url.pathname.slice("/api/pomodoro/".length), method, body);
        } else if (url.pathname.startsWith("/api/websites/")) {
          resp = await WebsitesFunction(env, url.pathname.slice("/api/websites/".length), method, body);
        } else if (url.pathname.startsWith("/api/tools/")) {
          resp = await ToolsFunction(env, url.pathname.slice("/api/tools/".length), method, body);
        } else if (url.pathname === "/api/dump" || url.pathname === "/api/dump/") {
          resp = await DumpFunction(env, method);
        } else if (url.pathname === "/api/settings/export" || url.pathname === "/api/settings/export/") {
          resp = await ExportFunction(env);
        } else if (url.pathname === "/api/settings/import" || url.pathname === "/api/settings/import/") {
          resp = await ImportFunction(env, method, body);
        } else if (url.pathname === "/api/settings/plan" && method === "GET") {
          resp = await PlanFunction(env);
        } else if (url.pathname === "/api/settings/privacy") {
          resp = await privacySettings(env,method,body);
        } else if (url.pathname === "/api/settings/stats" || url.pathname === "/api/settings/stats/") {
          resp = await StatsFunction(env);
        } else if (url.pathname === "/api/settings/server/diagnostics" || url.pathname === "/api/settings/server/action") {
          if (!canManageServer(session.payload)) return failure(403, "student_account_required");
          const sub = url.pathname.slice("/api/settings/server".length);
          const result = await ServerSettingsFunction(env, sub, method, body);
          return Response.json({ resp: result.body }, { status: result.status, headers: corsHeaders });
        } else if (url.pathname === "/api/settings/customization" || url.pathname === "/api/settings/customization/") {
          resp = await CustomizationFunction(env, url.pathname.slice("/api/settings/customization".length), method, body, session.payload);
        } else if (url.pathname === "/api/settings/credentials" || url.pathname.startsWith("/api/settings/credentials/")) {
          resp = await CredentialsFunction(env, url.pathname.slice("/api/settings/credentials".length), method, body);
        } else if (url.pathname === "/api/settings/account" || url.pathname.startsWith("/api/settings/account/")) {
          resp = await AccountFunction(env, url.pathname.slice("/api/settings/account".length), method, body,
            session.payload, request.headers.get("CF-Connecting-IP") || "unknown");
        } else if (url.pathname === "/api/settings/workspace" || url.pathname === "/api/settings/workspace/") {
          resp = await WorkspaceFunction(env, method, body, session.payload);
        } else if (url.pathname === "/api/settings/ai-models" || url.pathname === "/api/settings/ai-models/") {
          resp = await aiModels(env, url.searchParams.get("provider") || "");
        } else if (url.pathname === "/api/settings/ai-providers" || url.pathname.startsWith("/api/settings/ai-providers/")) {
          const subpath = url.pathname.slice("/api/settings/ai-providers".length);
          resp = await aiProviders(env, subpath, method, body, url.search);
        } else if (url.pathname === "/api/devices" || url.pathname === "/api/devices/") {
          resp = await DevicesFunction(env, method, body, session.payload);
        } else if (url.pathname === "/api/tasks" || url.pathname === "/api/tasks/" || url.pathname.startsWith("/api/tasks/")) {
          resp = await TasksFunction(env, url.pathname.slice("/api/tasks/".length), method, body, session.payload);
        } else if (url.pathname === "/api/subjects" || url.pathname === "/api/subjects/" || url.pathname.startsWith("/api/subjects/")) {
          resp = await SubjectsFunction(env, url.pathname.slice("/api/subjects/".length), method, body);
        } else if (url.pathname === "/api/quiz" || url.pathname === "/api/quiz/" || url.pathname.startsWith("/api/quiz/")) {
          const quiz = await QuizFunction(env, url.pathname.slice("/api/quiz".length), method, body,
            isQuizInternal ? "" : (session.payload?.sub || session.payload?.username || ""), isQuizInternal);
          // QuizFunction already produces a Response. Serializing it as an
          // object loses both its body and its status (including error codes).
          return new Response(quiz.body, { status: quiz.status, headers: { ...corsHeaders, "Cache-Control": "no-store" } });
        } else if (url.pathname === "/api/learning" || url.pathname === "/api/learning/" || url.pathname.startsWith("/api/learning/")) {
          resp = await LearningFunction(env, url.pathname.slice("/api/learning/".length), method, body, session.payload);
        };
        if (url.pathname.startsWith("/api/ed/")) resp = schoolData(resp);
        if (url.pathname.startsWith("/api/ai/") && resp && typeof resp === "object") {
          delete resp.raw;
          delete resp.gatewayMetadata;
        }
        // Return response
        return new Response(JSON.stringify({
          resp
        }), {
          headers: corsHeaders
        })
      } catch (e) {
        logError("api.request.error", { path: url.pathname, method, error: errMsg(e) });
        return failure(500,"service_unavailable");
      }
    }

    return new Response("Not found", { status: 404 });
}

export default {
  async fetch(request, env, ctx) {
    const t0 = Date.now();
    const path = new URL(request.url).pathname;
    try {
      const res = await handle(request, env, ctx);
      logInfo("http.request", { method: request.method, path, status: res.status, ms: Date.now() - t0 });
      return res;
    } catch (e) {
      logError("http.request.failed", { method: request.method, path, error: errMsg(e), ms: Date.now() - t0 });
      return Response.json({ error: "service_unavailable" }, { status: 500, headers: apiHeaders });
    }
  },

  async scheduled(event, env, ctx) {
    // Déclencher le workflow check_grades
    ctx.waitUntil(
      job("check-grades-trigger", () => env.CHECK_GRADES.create())
        .catch((error) => logError("workflow.trigger.failed", { workflow: "check_grades", error: errMsg(error) }))
    );
  }
}

// Export the workflows code
export { CheckGradesWorkflow };
export { QuizStore } from "./backend/quiz/index.js";
