// One school_data database per account. Do not copy these choices from backups.
export async function privacySettings(env, method, body) {
  if (method === "POST" && body?.scope === "all_sessions") {
    const res = await env.AUTH_CLIENT_WORKER.fetch("https://authentication-client-worker/api/session/reset", {
      method:"POST", headers:{"Content-Type":"application/json"}, body:"{}"
    });
    return {revoked:res.ok};
  }
  const db = env.school_data;
  if (!db) return {error:"unavailable"};
  await db.prepare(`CREATE TABLE IF NOT EXISTS privacy_choices (
    id INTEGER PRIMARY KEY CHECK(id=1), homework_ai INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`).run();
  if (method === "PUT" && typeof body?.homeworkAI === "boolean") {
    await db.prepare(`INSERT INTO privacy_choices(id,homework_ai) VALUES (1,?)
      ON CONFLICT(id) DO UPDATE SET homework_ai=excluded.homework_ai,updated_at=CURRENT_TIMESTAMP`)
      .bind(body.homeworkAI ? 1 : 0).run();
  } else if (method === "DELETE" && body?.scope === "ed_snapshot") {
    const exists = await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='ed_imports'").first();
    if (exists) await db.prepare("DELETE FROM ed_imports").run();
    return {cleared:true};
  } else if (method !== "GET") return {error:"invalid_request"};
  const row = await db.prepare("SELECT homework_ai,updated_at FROM privacy_choices WHERE id=1").first();
  return {homeworkAI:row?.homework_ai === 1,updatedAt:row?.updated_at ?? null};
}
