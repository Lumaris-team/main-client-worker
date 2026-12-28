// Storage API — backed by the `storage` D1 database.
// Tables: "artificial-intelligence" (deleted/censored AI conversations)
//         files (MEGA-backed file metadata — id = MEGA node ID, the value
//         referenced by attachments_id on tasks/subjects/chapters).
//
// Files themselves live on MEGA via mega-client-worker; this database only
// keeps the lightweight metadata needed to resolve attachments without
// loading file content.

const FILES_TABLE_SQL = `CREATE TABLE IF NOT EXISTS files (
  id TEXT PRIMARY KEY,
  path TEXT NOT NULL,
  name TEXT NOT NULL,
  size INTEGER NOT NULL DEFAULT 0,
  last_modified TEXT,
  created TEXT NOT NULL DEFAULT (datetime('now'))
)`;

const AI_TABLE_SQL = `CREATE TABLE IF NOT EXISTS "artificial-intelligence" (
  conversation_id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'deleted',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
)`;

let tablesReady = false;

async function ensureStorageTables(db) {
  if (tablesReady) return;
  await db.prepare(FILES_TABLE_SQL).run();
  await db.prepare(AI_TABLE_SQL).run();
  // Multi-source files: "mega" rows keep id = MEGA node ID; "ed" rows use the
  // ÉcoleDirecte UNC path as id and store it again in remote_path.
  for (const ddl of [
    "ALTER TABLE files ADD COLUMN source TEXT NOT NULL DEFAULT 'mega'",
    "ALTER TABLE files ADD COLUMN remote_path TEXT",
  ]) {
    try { await db.prepare(ddl).run(); } catch { /* column already exists */ }
  }
  await db.prepare("CREATE INDEX IF NOT EXISTS idx_files_path ON files(path)").run();
  await db.prepare("CREATE INDEX IF NOT EXISTS idx_files_name ON files(name)").run();
  await db.prepare('CREATE INDEX IF NOT EXISTS idx_ai_status ON "artificial-intelligence"(status)').run();
  tablesReady = true;
}

function normalizeSlashes(p) {
  return String(p || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
}

// path stored in DB is lumaris/-relative, e.g. "files/attachments/tasks/x.pdf"
// source: "mega" (default, id = MEGA node id) or "ed" (id = ED UNC path,
// remote_path = same UNC — the deep reference ED needs for download).
export async function registerFile(env, { id, path, name, size, last_modified = null, modified = null, source = "mega", remote_path = null }) {
  if (!env.storage || !id) return;
  const db = env.storage;
  await ensureStorageTables(db);
  const cleanPath = normalizeSlashes(path);
  const cleanName = String(name || cleanPath.split("/").pop() || "").slice(0, 255);
  await db
    .prepare(
      `INSERT INTO files (id, path, name, size, last_modified, source, remote_path)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         path = excluded.path,
         name = excluded.name,
         size = excluded.size,
         last_modified = excluded.last_modified,
         source = excluded.source,
         remote_path = excluded.remote_path`
    )
    .bind(
      String(id), cleanPath, cleanName, Number(size) || 0,
      typeof (last_modified || modified) === "string" && String(last_modified || modified).length <= 64
        ? String(last_modified || modified) : new Date().toISOString(),
      source === "ed" ? "ed" : "mega",
      remote_path ? String(remote_path) : null
    )
    .run();
}

export async function removeFileByPath(env, path) {
  if (!env.storage) return;
  const db = env.storage;
  await ensureStorageTables(db);
  await db.prepare("DELETE FROM files WHERE path = ?").bind(normalizeSlashes(path)).run();
}

export async function renameFileRow(env, oldPath, newPath, newName) {
  if (!env.storage) return;
  const db = env.storage;
  await ensureStorageTables(db);
  const previous = normalizeSlashes(oldPath), next = normalizeSlashes(newPath);
  await db.batch([
    db.prepare("UPDATE files SET path = ?, name = ? WHERE path = ? AND source = 'mega'")
      .bind(next, String(newName || "").slice(0,255), previous),
    db.prepare("UPDATE files SET path = ? || substr(path,length(?) + 1) WHERE instr(path, ?) = 1 AND source = 'mega'")
      .bind(next,previous,previous+"/")
  ]);
}

export async function lookupFiles(env, ids) {
  if (!env.storage) return { files: [] };
  const db = env.storage;
  await ensureStorageTables(db);
  const clean = [...new Set((ids || []).map(String).filter(Boolean))].slice(0, 200);
  if (!clean.length) return { files: [] };
  if (clean.length > 100) {
    const first = await lookupFiles(env, clean.slice(0,100));
    const second = await lookupFiles(env, clean.slice(100));
    return { files:[...first.files,...second.files] };
  }
  const placeholders = clean.map(() => "?").join(",");
  const { results } = await db
    .prepare(`SELECT id, path, name, size, last_modified, created, source, remote_path FROM files WHERE id IN (${placeholders})`)
    .bind(...clean)
    .all();
  return { files: results || [] };
}

export async function listFiles(env, { search, limit }: any = {}) {
  if (!env.storage) return { files: [] };
  const db = env.storage;
  await ensureStorageTables(db);
  const q = String(search || "").trim().slice(0, 120);
  const lim = Math.min(Math.max(Number(limit) || 100, 1), 300);
  const like = `%${q.replace(/[%_]/g, (c) => `\\${c}`)}%`;
  const { results } = q
    ? await db.prepare(
        `SELECT id, path, name, size, last_modified, created, source, remote_path FROM files
         WHERE name LIKE ? ESCAPE '\\' OR path LIKE ? ESCAPE '\\'
         ORDER BY name COLLATE NOCASE LIMIT ?`
      ).bind(like, like, lim).all()
    : await db.prepare(
        `SELECT id, path, name, size, last_modified, created, source, remote_path FROM files
         ORDER BY name COLLATE NOCASE LIMIT ?`
      ).bind(lim).all();
  return { files: results || [] };
}

export async function StorageFunction(env, path, method, body) {
  if (method === "POST" && path === "files/lookup") {
    return await lookupFiles(env, body?.ids);
  }
  if (method === "POST" && path === "files/list") {
    return await listFiles(env, body || {});
  }
  // Register file rows for non-MEGA sources (ED cloud/workspace) so the
  // attachments pipeline (lookup → chips → download) stays uniform.
  // body: { file: {id,path,name,size,source,remote_path} } or { files: [...] }
  if (method === "POST" && path === "files/register") {
    const rows = Array.isArray(body?.files) ? body.files : (body?.file ? [body.file] : []);
    if (!env.storage) throw new Error("Storage unavailable");
    let registered = 0;
    for (const f of rows.slice(0, 100)) {
      if (!f?.id) continue;
      await registerFile(env, f);
      registered++;
    }
    return { registered };
  }
  throw new Error("Invalid storage path");
}
