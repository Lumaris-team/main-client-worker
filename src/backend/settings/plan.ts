// Lumaris Pro, as decided by the Lumaris team. `account_state` is written by
// update-client-account. An account without a Pro date is not managed yet
// (created before this version): nothing is taken away from it.
// The end of a period needs no cleaning job: the date itself closes the access.
const PRO_ROUTES = /^\/api\/(?:ai|luma)(?:\/|$)/;
const TTL = 30_000;
let cache = { at: 0, plan: null };

export function planFrom(rows, now = Date.now()) {
  const state = Object.fromEntries((rows || []).map((row) => [row.name, row.value]));
  const until = Date.parse(state.pro_until || "");
  const managed = Object.hasOwn(state, "pro_until");
  return {
    managed,
    pro: !managed || until > now,
    pro_until: Number.isNaN(until) ? null : new Date(until).toISOString(),
    reason: state.pro_reason || "",
    message: state.message || "",
  };
}

export async function readPlan(env, now = Date.now()) {
  if (cache.plan && now - cache.at < TTL) return cache.plan;
  let rows = [];
  try { rows = (await env.settings.prepare("SELECT name, value FROM account_state").all()).results; }
  catch { /* table created with the first decision of the team */ }
  cache = { at: now, plan: planFrom(rows, now) };
  return cache.plan;
}

/** True when this request needs Lumaris Pro and the account does not have it. */
export async function needsPro(env, path, method) {
  // Reading older conversations and quotas stays possible.
  if (!(PRO_ROUTES.test(path) && method !== "GET") && !(path === "/api/ed/import" && method === "POST")) return false;
  return !(await readPlan(env)).pro;
}

/** Plan of the account, and when the team opened it. */
export async function PlanFunction(env) {
  let visits = [];
  try { visits = (await env.settings.prepare("SELECT at, action FROM admin_access ORDER BY at DESC LIMIT 20").all()).results; }
  catch { /* never opened */ }
  return { ...(await readPlan(env)), visits };
}
