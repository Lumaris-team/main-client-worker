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
    const response = await env.UPDATER.fetch(new Request(`https://update-client-account${path}`, {
      method,
      headers: { Accept: "application/json" },
    }));
    const body = withoutDetails(await response.json().catch(() => ({})));
    return { status: response.status, body, ok: response.ok };
  } catch {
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
