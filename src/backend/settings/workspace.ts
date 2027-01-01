// Workspace preferences — generic per-user key/value store backed by the
// `workspace_prefs` table in the settings D1 (same idea as the
// `customization`/`securities` tables: setting + default + active, never a
// fixed column per preference).
//
// GET  /api/settings/workspace          → { prefs: { <setting>: {value, default_value, active} } }
// PUT  /api/settings/workspace          → { setting, value, default_value?, active? } upsert
//                                        or { prefs: { <setting>: <value> } } bulk upsert
// DELETE /api/settings/workspace        → body { setting } removes the override

import { PARENT_QUOTA_SETTING, normalizedParentQuota } from "../luma/parent_quota.js";

const SETTING_RE = /^[a-z0-9_.:-]{1,80}$/i;
const NAVBAR_ORDER_SETTING = "site.navbar.order";
const NAVBAR_ITEMS = new Set(["workspace", "all", "home", "luma", "ai", "files", "tools", "websites"]);

function normalizedNavbarOrder(value) {
  if (!Array.isArray(value) || value.length > NAVBAR_ITEMS.size) return null;
  const order = [...new Set(value.filter((id) => typeof id === "string" && NAVBAR_ITEMS.has(id)))];
  for (const required of ["workspace", "all"]) if (!order.includes(required)) order.push(required);
  return order;
}

export async function WorkspaceFunction(env, method, body, sessionPayload) {
  const userId = sessionPayload?.sub ?? sessionPayload?.email ?? "anonymous";
  const db = env.settings;
  if (!db) return { error: "settings_db_unavailable" };

  if (method === "GET") {
    const { results } = await db.prepare(
      "SELECT setting, default_value, value, active FROM workspace_prefs WHERE user_id = ?"
    ).bind(userId).all();
    const prefs = {};
    for (const row of results || []) {
      let value = row.value;
      try { value = value ? JSON.parse(value) : null; } catch { /* keep raw */ }
      let def = row.default_value;
      try { def = def ? JSON.parse(def) : null; } catch { /* keep raw */ }
      prefs[row.setting] = { value, default_value: def, active: row.active !== "0" };
    }
    return { prefs };
  }

  if (method === "DELETE") {
    const setting = body?.setting;
    if (!setting || !SETTING_RE.test(setting)) return { error: "invalid_setting" };
    await db.prepare("DELETE FROM workspace_prefs WHERE user_id = ? AND setting = ?")
      .bind(userId, setting).run();
    return { deleted: setting };
  }

  if (method === "PUT" || method === "POST" || method === "PATCH") {
    const entries = [];
    if (body?.prefs && typeof body.prefs === "object") {
      for (const [k, v] of Object.entries(body.prefs)) entries.push({ setting: k, value: v });
    } else if (body?.setting) {
      entries.push({
        setting: body.setting,
        value: body.value,
        default_value: body.default_value,
        active: body.active,
      });
    }
    const saved = [];
    for (const e of entries) {
      if (!SETTING_RE.test(e.setting)) continue;
      const value = e.setting === NAVBAR_ORDER_SETTING ? normalizedNavbarOrder(e.value)
        : e.setting === PARENT_QUOTA_SETTING ? normalizedParentQuota(e.value) : e.value;
      if (e.setting === PARENT_QUOTA_SETTING && !value) return { error: "invalid_parent_quota" };
      const defaultValue = e.setting === NAVBAR_ORDER_SETTING
        ? normalizedNavbarOrder(e.default_value ?? ["workspace", "all", "luma"])
        : e.default_value;
      if (e.setting === NAVBAR_ORDER_SETTING && !value) return { error: "invalid_navbar_order" };
      const valueJson = value === undefined ? null : JSON.stringify(value);
      const defJson = defaultValue === undefined ? null : JSON.stringify(defaultValue);
      const active = e.active === undefined ? "1" : (e.active ? "1" : "0");
      await db.prepare(
        `INSERT INTO workspace_prefs (user_id, setting, default_value, value, active, updated_at)
         VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(user_id, setting) DO UPDATE SET
           default_value = COALESCE(excluded.default_value, workspace_prefs.default_value),
           value = COALESCE(excluded.value, workspace_prefs.value),
           active = excluded.active,
           updated_at = CURRENT_TIMESTAMP`
      ).bind(userId, e.setting, defJson, valueJson, active).run();
      saved.push(e.setting);
    }
    return { saved };
  }

  return { error: "method_not_allowed" };
}
