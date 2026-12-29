// Device push-token registry — backed by the `device_tokens` table in the
// `timetable` D1 database. Native apps (iOS/macOS/watchOS/Android) register
// their APNs/FCM token here after login; the cron grades job reads them to
// send push notifications.
//
// Columns: token_id, platform, push_token, app_version, device_name,
//          created_at, last_seen, audience, disabled
// audience ("student" | "parent") is declared in update-client-account's
// schema.json. Parent notification choices are never stored here: they stay
// on the device, which filters the silent pushes it receives.

const PLATFORMS = new Set(["ios", "ipados", "macos", "watchos", "android", "windows"]);

let tableReady = false;

async function ensureTable(db) {
  if (tableReady) return;
  await db.prepare(`CREATE TABLE IF NOT EXISTS device_tokens (
    token_id INTEGER NOT NULL,
    platform TEXT NOT NULL,
    push_token TEXT NOT NULL,
    app_version TEXT,
    device_name TEXT,
    created_at TEXT,
    last_seen TEXT,
    audience TEXT,
    disabled BOOLEAN NOT NULL DEFAULT 0
  )`).run();
  tableReady = true;
}

let audienceColumn = false;
async function hasAudienceColumn(db) {
  if (audienceColumn) return true;
  const { results } = await db.prepare("PRAGMA table_info(device_tokens)").all();
  audienceColumn = (results || []).some((column) => column.name === "audience");
  return audienceColumn;
}

async function findByToken(db, token) {
  return db.prepare("SELECT * FROM device_tokens WHERE push_token = ?").bind(token).first();
}

export async function DevicesFunction(env, method, body, session: any = null) {
  const db = env.timetable;
  if (!db) throw new Error("timetable D1 binding is not configured");
  await ensureTable(db);

  if (method === "GET") {
    const { results } = await db.prepare(
      "SELECT token_id, platform, app_version, device_name, created_at, last_seen FROM device_tokens WHERE disabled = 0 ORDER BY platform, last_seen DESC"
    ).all();
    return { devices: results || [] };
  }

  if (method !== "POST") throw new Error(`Unsupported method: ${method}`);

  const action = String(body?.action || "register");
  const token = String(body?.token || body?.push_token || "").trim();
  if (!token || token.length > 4096 || !/^[\x21-\x7e]+$/.test(token)) throw new Error("token requis");

  switch (action) {
    case "register": {
      const platform = String(body?.platform || "").trim().toLowerCase();
      if (!PLATFORMS.has(platform)) throw new Error(`platform invalide: ${platform}`);
      const audience = session?.role === "parent" ? "parent" : "student";
      const audienceReady = await hasAudienceColumn(db);
      // Without the column a parent device would receive the student's alerts.
      if (audience === "parent" && !audienceReady) throw new Error("device_schema_update_required");
      const now = new Date().toISOString();
      const existing = await findByToken(db, token);
      if (existing) {
        await db.prepare(
          "UPDATE device_tokens SET platform = ?, app_version = ?, device_name = ?, last_seen = ?, disabled = 0 WHERE push_token = ?"
        ).bind(platform, body?.app_version ?? existing.app_version,
               body?.device_name ?? existing.device_name, now, token).run();
        if (audienceReady) await db.prepare("UPDATE device_tokens SET audience = ? WHERE push_token = ?").bind(audience, token).run();
        return { registered: true, token_id: existing.token_id, updated: true };
      }
      const row = await db.prepare("SELECT COALESCE(MAX(token_id), 0) + 1 AS id FROM device_tokens").first();
      const id = Number(row?.id) || 1;
      await db.prepare(
        "INSERT INTO device_tokens (token_id, platform, push_token, app_version, device_name, created_at, last_seen, disabled) VALUES (?, ?, ?, ?, ?, ?, ?, 0)"
      ).bind(id, platform, token, body?.app_version ?? null,
             body?.device_name ?? null, now, now).run();
      if (audienceReady) await db.prepare("UPDATE device_tokens SET audience = ? WHERE push_token = ?").bind(audience, token).run();
      return { registered: true, token_id: id };
    }

    case "unregister": {
      const existing = await findByToken(db, token);
      if (!existing) return { unregistered: true, found: false };
      await db.prepare("UPDATE device_tokens SET disabled = 1, last_seen = ? WHERE push_token = ?")
        .bind(new Date().toISOString(), token).run();
      return { unregistered: true, token_id: existing.token_id };
    }

    default:
      throw new Error(`Unknown devices action: ${action}`);
  }
}
