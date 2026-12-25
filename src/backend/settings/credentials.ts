// Proxy to update-client-account's /credentials routes. The updater owns
// the Cloudflare API token and writes the secrets on mega-client-worker /
// ed-client-worker; this worker only forwards the authenticated request.
// Secret values are write-only — GET returns which ones are set.

const UPDATER_BASE = "https://updater.internal/credentials";

async function updaterFetch(env, sub, method, body) {
  if (!env.UPDATER) throw new Error("UPDATER service binding is not configured");
  const res = await env.UPDATER.fetch(new Request(`${UPDATER_BASE}${sub}`, {
    method,
    headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }));
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `Updater error (${res.status})`);
  return data;
}

export async function CredentialsFunction(env, sub, method, body) {
  const path = sub || "";
  if (method === "GET" && (!path || path === "/")) {
    return await updaterFetch(env, "", "GET", undefined);
  }
  if ((method === "PUT" || method === "POST" || method === "DELETE") && /^\/(ed|mega|ai)-client-worker\/[A-Z_]+$/.test(path)) {
    return await updaterFetch(env, path, method, method === "DELETE" ? undefined : body);
  }
  return { error: "method_not_allowed" };
}
