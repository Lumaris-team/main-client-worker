import { verifySessionToken } from "./session.js";
import { logError, errMsg } from "../../log.js";
// Auth API: exchanges one-time token for JWT via authentication-client-worker binding

export async function Auth(env, path, method, body, request) {

  // POST /api/auth/exchange  { username, oneTimeToken } -> { jwt, oneTimeToken }
  if (path === "exchange" && method === "POST") {
    const username = String(body?.username || "").trim();
    const oneTimeToken = String(body?.oneTimeToken || "");
    
    if (!username || !oneTimeToken) {
      return { valid: false, reason: "missing_params" };
    }

    // Call authentication-client-worker via service binding
    const authWorker = env.AUTH_CLIENT_WORKER;
    if (!authWorker) {
      logError("auth.binding_missing", { op: "exchange" });
      return { valid: false, reason: "binding_missing" };
    }

    try {
      const response = await authWorker.fetch("https://authentication-client-worker/api/renew-jwt", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ username, oneTimeToken }),
      });

      if (!response.ok) {
        // 404 de l'auth worker = jeton invalide/expiré — refus
        // définitif. Toute autre erreur = panne interne → les clients
        // (iOS « rester connecté ») doivent pouvoir les distinguer.
        return { valid: false, reason: response.status === 404 ? "token_invalid" : "auth_worker_error" };
      }

      const data = await response.json();
      if (!data?.jwt || !data?.oneTimeToken) return { valid: false, reason: "auth_worker_error" };
      return { valid: true, jwt: data.jwt, oneTimeToken: data.oneTimeToken, role: data.role || "student" };
    } catch (e) {
      logError("auth.exchange.failed", { error: errMsg(e) });
      return { valid: false, reason: "auth_worker_error" };
    }
  }

  // POST /api/auth/remember { username, oneTimeToken } -> { sessionId }
  // Creates the persistent "rester connecté" session — the site worker stores
  // the returned id in an HttpOnly cookie on the site domain.
  if (path === "remember" && method === "POST") {
    const username = String(body?.username || "").trim();
    const oneTimeToken = String(body?.oneTimeToken || "");
    if (!username || !oneTimeToken) return { valid: false, reason: "missing_params" };
    const authWorker = env.AUTH_CLIENT_WORKER;
    if (!authWorker) return { valid: false, reason: "binding_missing" };
    try {
      const response = await authWorker.fetch("https://authentication-client-worker/api/session/create", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ username, oneTimeToken }),
      });
      if (!response.ok) return { valid: false, reason: "auth_worker_error" };
      const data = await response.json();
      if (!data?.sessionId) return { valid: false, reason: "auth_worker_error" };
      return { valid: true, sessionId: data.sessionId };
    } catch (e) {
      logError("auth.remember.failed", { error: errMsg(e) });
      return { valid: false, reason: "auth_worker_error" };
    }
  }

  // POST /api/auth/session-resolve { sessionId } -> { jwt, oneTimeToken, username, role }
  // Cookie-session bootstrap: mints a fresh JWT + rotated one-time token.
  if (path === "session-resolve" && method === "POST") {
    const sessionId = String(body?.sessionId || "");
    if (!sessionId) return { valid: false, reason: "missing_params" };
    const authWorker = env.AUTH_CLIENT_WORKER;
    if (!authWorker) return { valid: false, reason: "binding_missing" };
    try {
      const response = await authWorker.fetch("https://authentication-client-worker/api/session/resolve", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ sessionId }),
      });
      if (!response.ok) {
        // 404 = session expirée/révoquée → refus définitif ; le reste =
        // panne worker → les clients gardent leur sessionId et réessaient.
        return { valid: false, reason: response.status === 404 ? "session_expired" : "auth_worker_error" };
      }
      const data = await response.json();
      return {
        valid: !!(data?.jwt && data?.oneTimeToken && data?.username),
        reason: data?.jwt && data?.oneTimeToken && data?.username ? undefined : "auth_worker_error",
        jwt: data?.jwt,
        oneTimeToken: data?.oneTimeToken,
        username: data?.username,
        role: data?.role || "student",
      };
    } catch (e) {
      logError("auth.session_resolve.failed", { error: errMsg(e) });
      return { valid: false, reason: "auth_worker_error" };
    }
  }

  // POST /api/auth/session-revoke { sessionId } -> { revoked: true }
  if (path === "session-revoke" && method === "POST") {
    const sessionId = String(body?.sessionId || "");
    if (!sessionId) return { valid: false, reason: "missing_params" };
    const authWorker = env.AUTH_CLIENT_WORKER;
    if (!authWorker) return { valid: false, reason: "binding_missing" };
    try {
      const response = await authWorker.fetch("https://authentication-client-worker/api/session/revoke", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId }),
      });
      return { valid: response.ok, revoked: response.ok };
    } catch (e) {
      logError("auth.session_revoke.failed", { error: errMsg(e) });
      return { valid: false, reason: "auth_worker_error" };
    }
  }

  if (path === "verify-jwt" && method === "POST") {
    const session = await verifySessionToken(env,body?.jwt);
    if (!session.valid) return {valid:false};
    const {sub,role,exp} = session.payload;
    return {valid:true,payload:{sub,role,exp}};
  }
  if (path === "logout" && method === "POST") {
    const token = request.headers.get("Authorization")?.match(/^Bearer (.+)$/i)?.[1];
    const session = await verifySessionToken(env,token);
    if (!session.valid) return {revoked:false};
    const response = await env.AUTH_CLIENT_WORKER.fetch("https://authentication-client-worker/api/session/logout",{
      method:"POST", headers:{"Content-Type":"application/json"},body:JSON.stringify({sid:session.payload.sid})
    });
    return {revoked:response.ok};
  }
  return {valid:false};
}
