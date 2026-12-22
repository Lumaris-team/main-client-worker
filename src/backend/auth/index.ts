// Auth API: exchanges one-time token for JWT via authentication-client-worker binding

export async function Auth(env, path, method, body, request) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";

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
      console.error("AUTH_CLIENT_WORKER binding not configured");
      return { valid: false, reason: "binding_missing" };
    }

    try {
      const response = await authWorker.fetch("https://authentication-client-worker/api/renew-jwt", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "CF-Connecting-IP": ip,
          // Cloudflare may rewrite CF-Connecting-IP on service-binding
          // subrequests — carry the client IP in a private header too so the
          // auth worker can still match it against the login-time record.
          "X-Lumaris-Client-IP": ip,
        },
        body: JSON.stringify({ username, oneTimeToken }),
      });

      if (!response.ok) {
        // 404 de l'auth worker = jeton invalide/expiré/ip mismatch — refus
        // définitif. Toute autre erreur = panne interne → les clients
        // (iOS « rester connecté ») doivent pouvoir les distinguer.
        return { valid: false, reason: response.status === 404 ? "token_invalid" : "auth_worker_error" };
      }

      const data = await response.json();
      if (!data?.jwt || !data?.oneTimeToken) return { valid: false, reason: "auth_worker_error" };
      return { valid: true, jwt: data.jwt, oneTimeToken: data.oneTimeToken, role: data.role || "student" };
    } catch (e) {
      console.error("AUTH_WORKER_ERROR:", e);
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
          "CF-Connecting-IP": ip,
          "X-Lumaris-Client-IP": ip,
        },
        body: JSON.stringify({ username, oneTimeToken }),
      });
      if (!response.ok) return { valid: false, reason: "auth_worker_error" };
      const data = await response.json();
      if (!data?.sessionId) return { valid: false, reason: "auth_worker_error" };
      return { valid: true, sessionId: data.sessionId };
    } catch (e) {
      console.error("AUTH_WORKER_ERROR:", e);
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
          "CF-Connecting-IP": ip,
          "X-Lumaris-Client-IP": ip,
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
      console.error("AUTH_WORKER_ERROR:", e);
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
      await authWorker.fetch("https://authentication-client-worker/api/session/revoke", {
        method: "POST",
        headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip, "X-Lumaris-Client-IP": ip },
        body: JSON.stringify({ sessionId }),
      });
      return { valid: true, revoked: true };
    } catch (e) {
      console.error("AUTH_WORKER_ERROR:", e);
      return { valid: false, reason: "auth_worker_error" };
    }
  }

  // POST /api/auth/verify-jwt  { jwt } -> { valid, payload }
  if (path === "verify-jwt" && method === "POST") {
    const jwt = String(body?.jwt || "");
    if (!jwt) {
      return { valid: false, reason: "missing_jwt" };
    }

    // Verify JWT locally using same secret as authentication-client-worker
    try {
      const parts = jwt.split(".");
      if (parts.length !== 3) {
        return { valid: false, reason: "invalid_jwt_format" };
      }

      // Get JWT secret
      const jwtSecret = await getJWTSecret(env);
      if (!jwtSecret) {
        return { valid: false, reason: "no_secret" };
      }

      // Verify signature
      const [headerB64, payloadB64, signatureB64] = parts;
      const expected = await sign(`${headerB64}.${payloadB64}`, jwtSecret);
      if (expected !== signatureB64) {
        return { valid: false, reason: "bad_signature" };
      }

      const payload = decodeJwtPart(payloadB64);
      if (!payload || typeof payload !== "object") {
        return { valid: false, reason: "jwt_parse_error" };
      }
      const now = Math.floor(Date.now() / 1000);
      
      // A token without a numeric exp never expires — reject it outright.
      if (typeof payload.exp !== "number" || payload.exp < now) {
        return { valid: false, reason: "jwt_expired" };
      }

      return { valid: true, payload };
    } catch (e) {
      return { valid: false, reason: "jwt_parse_error" };
    }
  }

  return { valid: false, reason: "unknown_route" };
}

// Helper functions for JWT operations
async function getJWTSecret(env) {
  const binding = env.JWT_SECRET_KEY;
  if (typeof binding === "string") return binding;
  if (binding && typeof binding.get === "function") {
    try {
      return await binding.get();
    } catch (e) {
      console.error("JWT_SECRET_KEY get error:", e);
      return null;
    }
  }
  return null;
}

async function hmacKey(secret) {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

async function sign(signingInput, secret) {
  const key = await hmacKey(secret);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(signingInput));
  return bytesToBase64Url(new Uint8Array(sig));
}

function bytesToBase64Url(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToBytes(input) {
  const pad = input.length % 4 === 0 ? "" : "=".repeat(4 - (input.length % 4));
  const base64 = input.replace(/-/g, "+").replace(/_/g, "/") + pad;
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function base64UrlToString(input) {
  return new TextDecoder().decode(base64UrlToBytes(input));
}

function decodeJwtPart(part) {
  try {
    return JSON.parse(base64UrlToString(part));
  } catch (e) {
    return null;
  }
}
