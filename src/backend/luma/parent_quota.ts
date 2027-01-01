// Number of questions parents may ask Luma, chosen from the student account.
//
// The rule is the student preference « luma.parent.quota » :
//   { limit: number | null, period: "day" | "week" }   null = unlimited, 0 = off
// Counters and one-time tickets are stored under a reserved owner, so neither
// the student preferences nor the parent pages can read or change them.
export const PARENT_QUOTA_SETTING = "luma.parent.quota";
const OWNER = "__parent__";
const MAX_LIMIT = 500;
const UNLIMITED = 1_000_000_000;

export function normalizedParentQuota(value: any) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const period = value.period === "week" ? "week" : value.period === "day" ? "day" : "";
  if (!period) return null;
  if (value.limit === null) return { limit: null, period };
  if (typeof value.limit !== "number" || !Number.isInteger(value.limit) || value.limit < 0 || value.limit > MAX_LIMIT) return null;
  return { limit: value.limit, period };
}

// Days and weeks follow French time: a quota must not restart at 2 a.m.
export function periodKey(period: string, now = new Date()) {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  if (period !== "week") return `day.${day}`;
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  return `week.${date.toISOString().slice(0, 10)}`;
}

async function readRule(env: any) {
  const row = await env.settings.prepare(
    "SELECT value FROM workspace_prefs WHERE setting = ? AND user_id <> ? AND active != '0' ORDER BY updated_at DESC LIMIT 1"
  ).bind(PARENT_QUOTA_SETTING, OWNER).first();
  try { return normalizedParentQuota(JSON.parse(row?.value)) || { limit: null, period: "day" }; }
  catch { return { limit: null, period: "day" }; }
}

export async function parentQuotaStatus(env: any) {
  const rule = await readRule(env);
  const row = await env.settings.prepare("SELECT value FROM workspace_prefs WHERE user_id = ? AND setting = ?")
    .bind(OWNER, `luma.parent.usage.${periodKey(rule.period)}`).first();
  return { ...rule, used: Number(row?.value) || 0 };
}

// Counts one question. A single statement checks and increments, so two
// simultaneous questions cannot both use the last one.
export async function consumeParentQuestion(env: any) {
  const rule = await readRule(env);
  const key = `luma.parent.usage.${periodKey(rule.period)}`;
  if (rule.limit === 0) return { allowed: false, key, ...rule };
  const row = await env.settings.prepare(`INSERT INTO workspace_prefs (user_id, setting, value, active, updated_at)
      VALUES (?, ?, '1', '1', CURRENT_TIMESTAMP)
      ON CONFLICT(user_id, setting) DO UPDATE SET
        value = CAST(CAST(workspace_prefs.value AS INTEGER) + 1 AS TEXT), updated_at = CURRENT_TIMESTAMP
      WHERE CAST(workspace_prefs.value AS INTEGER) < ?
      RETURNING value`).bind(OWNER, key, rule.limit ?? UNLIMITED).first();
  return { allowed: !!row, key, ...rule };
}

export async function refundParentQuestion(env: any, key: string) {
  await env.settings.prepare(`UPDATE workspace_prefs SET value = CAST(MAX(0, CAST(value AS INTEGER) - 1) AS TEXT)
    WHERE user_id = ? AND setting = ?`).bind(OWNER, key).run();
}

// The second half of a question (reading the data) presents the ticket issued
// by the first half. Without it, skipping the first half would be free.
export async function issueParentTicket(env: any) {
  const ticket = crypto.randomUUID();
  await env.settings.prepare("DELETE FROM workspace_prefs WHERE user_id = ? AND updated_at < datetime('now', '-15 days')").bind(OWNER).run();
  await env.settings.prepare(
    "INSERT INTO workspace_prefs (user_id, setting, value, active, updated_at) VALUES (?, ?, '1', '1', CURRENT_TIMESTAMP)"
  ).bind(OWNER, `luma.parent.ticket.${ticket}`).run();
  return ticket;
}

export async function useParentTicket(env: any, ticket: unknown) {
  if (!/^[\da-f-]{36}$/i.test(String(ticket || ""))) return false;
  const row = await env.settings.prepare(`DELETE FROM workspace_prefs WHERE user_id = ? AND setting = ?
    AND updated_at >= datetime('now', '-10 minutes') RETURNING setting`)
    .bind(OWNER, `luma.parent.ticket.${ticket}`).first();
  return !!row;
}

export function parentQuotaMessage(rule: { limit: number | null; period: string }) {
  if (rule.limit === 0) return "Luma n’est pas activée pour les parents. L’élève peut l’activer depuis la page Compte de Lumaris.";
  const count = `${rule.limit} question${rule.limit === 1 ? "" : "s"}`;
  return rule.period === "week"
    ? `La limite de ${count} par semaine est atteinte. Vous pourrez de nouveau interroger Luma lundi.`
    : `La limite de ${count} par jour est atteinte. Vous pourrez de nouveau interroger Luma demain.`;
}
