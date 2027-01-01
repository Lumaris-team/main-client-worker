const UPDATE_ACTIONS: Record<string, string> = {
  updater: "/workers/update-client-account",
  all: "/api/internal/all",
  database: "/storage",
  gateway: "/gateway",
  main: "/workers/main-client-worker",
  vocal: "/workers/luma-client-worker",
  ai: "/workers/ai-client-worker",
  school: "/workers/ed-client-worker",
  files: "/workers/mega-client-worker",
  quiz: "/workers/lumaquiz-client-worker",
  account: "/workers/authentication-client-worker",
  automation: "/workers/crons-client-worker",
};

export function canManageServer(payload: any) {
  return payload?.role === "student" && typeof payload?.sub === "string" && Boolean(payload.sub);
}

// Raw failure details (SQL, URLs, provider answers) stay in the Worker logs.
// Short machine codes are kept: the interface translates them.
function hideDetail(value: unknown) {
  const text = String(value ?? "");
  if (/CLOUDFLARE_ACCOUNT_TOKEN.*(?:not configured|missing)/i.test(text)) return "cloudflare_token_missing";
  if (/CLOUDFLARE_ACCOUNT_ID.*(?:not configured|missing)/i.test(text)) return "cloudflare_account_missing";
  if (/unknown worker/i.test(text)) return "worker_not_configured";
  if (/\b(?:401|403)\b|unauthori[sz]ed|forbidden|permission denied/i.test(text)) return "cloudflare_access_denied";
  if (/\b404\b|not found|unknown route/i.test(text)) return "updater_route_unavailable";
  if (/github|repository archive|cannot download repository/i.test(text)) return "worker_source_unavailable";
  if (/^[a-z0-9_]{1,64}$/.test(text)) return text;
  console.warn(JSON.stringify({ lvl: "warn", ev: "server.step.failed", error: text.slice(0, 1000) }));
  return "step_failed";
}

function withoutDetails(value: any): any {
  if (Array.isArray(value)) return value.map(withoutDetails);
  if (!value || typeof value !== "object") return value;
  const failed = value.status === "error";
  return Object.fromEntries(Object.entries(value).map(([key, item]: [string, any]) => {
    if (key === "error" && item) return [key, hideDetail(typeof item === "string" ? item : JSON.stringify(item))];
    if (key === "errors" && Array.isArray(item)) {
      return [key, item.map((entry) => hideDetail(typeof entry === "string" ? entry : JSON.stringify(entry)))];
    }
    if (key === "message" && failed) return [key, hideDetail(item)];
    return [key, withoutDetails(item)];
  }));
}

async function updaterRequest(env, path: string, method: "GET" | "POST") {
  if (!env.UPDATER?.fetch) {
    return { status: 503, body: { error: "updater_unavailable" }, ok: false };
  }
  try {
    // Keep the same internal hostname used by the other updater callers
    // (credentials and usage statistics) so the worker's internal-only route
    // check has one canonical origin.
    const response = await env.UPDATER.fetch(new Request(`https://updater.internal${path}`, {
      method,
      headers: { Accept: "application/json" },
    }));
    const parsed = await response.json().catch(() => ({}));
    const body = parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? withoutDetails(parsed)
      : {};
    if (!response.ok && !body?.error) {
      body.error = response.status === 404
        ? "updater_route_unavailable"
        : response.status === 401 || response.status === 403
          ? "cloudflare_access_denied"
          : "step_failed";
    }
    return { status: response.status, body, ok: response.ok };
  } catch (error) {
    const name = error instanceof Error ? error.name : "Error";
    const message = error instanceof Error ? error.message : String(error ?? "");
    console.warn(JSON.stringify({
      lvl: "warn",
      ev: "settings.updater.unreachable",
      path,
      name,
      message: message.slice(0, 300),
    }));
    return { status: 502, body: { error: "updater_unreachable" }, ok: false };
  }
}

function safeWorkerReport(workers: any) {
  if (!Array.isArray(workers)) return [];
  return workers.map((item) => ({
    name: String(item?.name || ""),
    worker: String(item?.worker || ""),
    exists: item?.exists === true,
    version_id: typeof item?.version_id === "string" ? item.version_id : null,
    schedules: Array.isArray(item?.schedules) ? item.schedules.map(String) : [],
    workers_dev: typeof item?.workers_dev === "boolean" ? item.workers_dev : null,
    ...(typeof item?.error === "string" ? { error: item.error.slice(0, 240) } : {}),
  }));
}

export async function ServerSettingsFunction(env, path: string, method: string, body: any = {}) {
  if (path === "/diagnostics" && method === "GET") {
    const [fleet, resources] = await Promise.all([
      updaterRequest(env, "/all", "GET"),
      updaterRequest(env, "/resources", "GET"),
    ]);
    if (!fleet.ok && !resources.ok) {
      return { status: 503, body: { error: "diagnostics_unavailable" } };
    }
    return {
      status: 200,
      body: {
        checked_at: fleet.body?.checked_at || new Date().toISOString(),
        workers: safeWorkerReport(fleet.body?.workers),
        storage: fleet.body?.storage || null,
        ai_gateways: fleet.body?.ai_gateways || [],
        manager: fleet.ok && fleet.body?.manager && typeof fleet.body.manager === "object"
          ? {
              token_configured: fleet.body.manager.token_configured === true,
              account_configured: fleet.body.manager.account_configured === true,
            }
          : null,
        resources: resources.ok ? resources.body : { error: "resources_unavailable" },
        ...(fleet.ok ? {} : { fleet_error: "fleet_diagnostics_unavailable" }),
      },
    };
  }

  if (path === "/action" && method === "POST") {
    const action = typeof body?.action === "string" ? body.action : "";
    const updaterPath = UPDATE_ACTIONS[action];
    if (!updaterPath) return { status: 400, body: { error: "unknown_server_action" } };
    const result = await updaterRequest(env, updaterPath, "POST");
    return {
      status: result.status,
      body: { action, result: result.body },
    };
  }

  return { status: 404, body: { error: "not_found" } };
}
