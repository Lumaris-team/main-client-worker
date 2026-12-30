// Customization — préférences d'apparence GLOBALES, stockées dans la
// table `customization` de la D1 settings : une ligne par préférence
// (setting en PK), colonnes du schéma « personalization »
// (default_light + default_dark + preferences + older_choice + active).
//
// GET  /api/settings/customization → { settings: { <key>: { value,
//        default_light, default_dark, older_choice } } }
// POST /api/settings/customization → { settings: { <key>: <value> } }
//        Chaque écriture conserve l'ancienne valeur dans older_choice
//        (permet au frontend de proposer « revenir en arrière »).

import { logWarn, errMsg } from "../../log.js";

// Registre des préférences connues : clé → défauts usine par mode.
// `active` = valeur courante ; default_light/default_dark = valeurs d'usine
// selon le thème (utilisées par le reset et le changement de mode).
const SETTING_DEFAULTS = {
  theme_mode:            { light: "light", dark: "dark" },
  background_type:       { light: "gradient", dark: "gradient" },
  gradient_style:        { light: "diffuse", dark: "diffuse" },
  gradient_orientation:  { light: "135deg", dark: "135deg" },
  color1:                { light: "#F4F8FF", dark: "#04070F" },
  color2:                { light: "#B9E6FF", dark: "#0B2540" },
  color3:                { light: "#BCC4FF", dark: "#1B4E8C" },
  solid_color:           { light: "#F4F8FF", dark: "#04070F" },
  font_family:           { light: "Inter, ui-sans-serif, system-ui, sans-serif", dark: "Inter, ui-sans-serif, system-ui, sans-serif" },
  font_weight:           { light: "500", dark: "500" },
  font_size:             { light: "16", dark: "16" },
  widget_background_style:      { light: "lumaris", dark: "lumaris" },
  widget_gradient_style:        { light: "diffuse", dark: "diffuse" },
  widget_gradient_orientation:  { light: "135deg", dark: "135deg" },
  widget_background_color1:     { light: "#04070F", dark: "#04070F" },
  widget_background_color2:     { light: "#0B2540", dark: "#0B2540" },
  widget_background_color3:     { light: "#1B4E8C", dark: "#1B4E8C" },
  widget_solid_color:           { light: "#080912", dark: "#080912" },
  widget_font_family:           { light: "rounded", dark: "rounded" },
  widget_font_weight:           { light: "500", dark: "500" },
  widget_font_scale:            { light: "regular", dark: "regular" },
  widget_font_color_mode:       { light: "automatic", dark: "automatic" },
  widget_font_color:            { light: "#F2F0EB", dark: "#F2F0EB" },
};

// Défaut « actif » quand l'utilisateur n'a encore aucune ligne : le thème
// sombre historique, sinon les valeurs light.
const FALLBACK_ACTIVE = { theme_mode: "dark" };

// Anciens noms de colonnes (avant la migration clé/valeur) → nouvelles clés.
const LEGACY_KEYS = {
  background_type: "background_type",
  background_gradient_style: "gradient_style",
  background_gradient_orientation: "gradient_orientation",
  background_color_1: "color1",
  background_color_2: "color2",
  background_color_3: "color3",
  background_solid_color: "solid_color",
  background_font_family: "font_family",
  background_font_weight: "font_weight",
  background_font_size: "font_size",
};

const SETTING_RE = /^[a-z0-9_]{1,60}$/;
const ENUM_VALUES = {
  gradient_style: ["linear", "radial", "diffuse"],
  widget_background_style: ["lumaris", "app", "gradient", "liquid_glass", "system", "basic", "solid"],
  widget_gradient_style: ["linear", "radial", "diffuse"],
  widget_font_family: ["system", "rounded", "serif", "monospaced"],
  widget_font_weight: ["400", "500", "600", "700", "800"],
  widget_font_scale: ["small", "regular", "large"],
  widget_font_color_mode: ["automatic", "lumaris", "custom"],
};
const WIDGET_HEX_KEYS = new Set([
  "widget_background_color1", "widget_background_color2", "widget_background_color3",
  "widget_solid_color", "widget_font_color",
]);
const WIDGET_ORIENTATIONS = new Set(["0deg", "45deg", "90deg", "135deg", "180deg", "225deg", "270deg", "315deg"]);

function normalizedSettingValue(key, rawValue) {
  const value = String(rawValue).trim();
  const allowed = ENUM_VALUES[key];
  if (allowed && !allowed.includes(value)) return null;
  if (key === "widget_gradient_orientation" && !WIDGET_ORIENTATIONS.has(value)) return null;
  if (WIDGET_HEX_KEYS.has(key) && !/^#[0-9a-f]{6}$/i.test(value)) return null;
  return WIDGET_HEX_KEYS.has(key) ? value.toUpperCase() : value;
}

function normalizePath(path) {
  return path.replace(/^\/+/, "");
}

function defaultFor(key, mode) {
  return SETTING_DEFAULTS[key]?.[mode] ?? null;
}

function fallbackActive(key) {
  return FALLBACK_ACTIVE[key] ?? defaultFor(key, "dark") ?? defaultFor(key, "light");
}

export async function CustomizationFunction(env, path, method, body, sessionPayload) {
  const subpath = normalizePath(path || "");

  if (subpath && subpath !== "/") {
    return { error: "unknown_settings_route" };
  }

  if (method === "GET") {
    return await getCustomizationSettings(env);
  }

  if (method === "POST" || method === "PUT" || method === "PATCH") {
    const settings = body?.settings ?? body;
    return await setCustomizationSettings(env, settings);
  }

  return { error: "method_not_allowed" };
}

async function getCustomizationSettings(env) {
  try {
    const db = env.settings;
    const { results } = await db.prepare(
      "SELECT setting, default_light, default_dark, preferences, older_choice, active FROM customization"
    ).all();

    const rows = new Map((results || []).map((r) => [r.setting, r]));
    const settings = {};
    for (const key of Object.keys(SETTING_DEFAULTS)) {
      const row = rows.get(key) as any;
      settings[key] = {
        value: row?.active ?? fallbackActive(key),
        default_light: row?.default_light ?? defaultFor(key, "light"),
        default_dark: row?.default_dark ?? defaultFor(key, "dark"),
        older_choice: row?.older_choice ?? null,
        preferences: row?.preferences ?? null,
      };
    }
    return { settings };
  } catch (error) {
    logWarn("settings.customization.fetch_failed", { error: errMsg(error) });
    return { error: "failed_to_fetch_settings" };
  }
}

async function setCustomizationSettings(env, settings) {
  try {
    const db = env.settings;
    if (!settings || typeof settings !== "object") return { error: "invalid_settings" };

    // Accepte la map plate {clé: valeur} et les anciens noms de colonnes.
    const entries = [];
    for (const [rawKey, rawValue] of Object.entries(settings)) {
      const key = LEGACY_KEYS[rawKey] || rawKey;
      if (!SETTING_DEFAULTS[key] || !SETTING_RE.test(key)) continue;
      if (rawValue === undefined || rawValue === null) continue;
      const value = normalizedSettingValue(key, rawValue);
      if (value !== null) entries.push([key, value]);
    }
    if (!entries.length) return { error: "no_valid_settings" };

    const saved = {};
    for (const [key, value] of entries) {
      // Valeur précédente → older_choice (undo côté frontend).
      const prev = await db.prepare(
        "SELECT active FROM customization WHERE setting = ?"
      ).bind(key).first();
      const older = prev?.active && prev.active !== value ? prev.active : null;

      await db.prepare(
        `INSERT INTO customization (setting, default_light, default_dark, active, older_choice, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
         ON CONFLICT(setting) DO UPDATE SET
           active = excluded.active,
           older_choice = COALESCE(excluded.older_choice, customization.older_choice),
           default_light = COALESCE(customization.default_light, excluded.default_light),
           default_dark = COALESCE(customization.default_dark, excluded.default_dark),
           updated_at = CURRENT_TIMESTAMP`
      ).bind(key, defaultFor(key, "light"), defaultFor(key, "dark"), value, older).run();
      saved[key] = value;
    }

    return { settings: saved };
  } catch (error) {
    logWarn("settings.customization.save_failed", { error: errMsg(error) });
    return { error: "failed_to_save_settings" };
  }
}
