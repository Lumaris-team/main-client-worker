import { portableTable } from "./privacy.js";
// D1 export / import — a single ordered JSON document covering every
// database, downloadable from the settings page and re-importable to
// restore or merge data.
//
// Export shape (deterministic — databases, tables and rows are sorted so
// two exports of the same state diff cleanly):
//   { format: "lumaris-export", version: 1, exported_at,
//     databases: { <d1>: { <table>: [row, ...] } } }
//
// Import is "smart": it validates the envelope, skips unknown databases
// and tables, filters row fields to real columns, converts booleans, and
// upserts by primary key (INSERT OR REPLACE) so re-importing the same
// file is idempotent. Tables without a primary key are skipped — without
// one there is no safe way to merge.

const D1_BINDINGS = ["timetable", "subjects_data", "school_data", "emails", "settings", "storage", "learning"];
const ROW_LIMIT = 100000;
const BATCH = 100;

function stableRowKey(row) {
  // Deterministic ordering independent of column order.
  return JSON.stringify(Object.keys(row).sort().map((k) => [k, row[k]]));
}

async function dumpDatabaseOrdered(db) {
  const { results: tables } = await db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' ORDER BY name")
    .all();
  const out = {};
  for (const { name } of tables ?? []) {
    if (!portableTable(name)) continue;
    try {
      const { results } = await db
        .prepare(`SELECT * FROM "${name.replace(/"/g, '""')}" LIMIT ${ROW_LIMIT}`)
        .all();
      out[name] = (results ?? []).sort((a, b) => stableRowKey(a).localeCompare(stableRowKey(b)));
    } catch (e) {
      out[name] = { error: "unavailable" };
    }
  }
  return out;
}

export async function ExportFunction(env) {
  const databases = {};
  await Promise.all(D1_BINDINGS.map(async (key) => {
    const db = env[key];
    if (!db) return;
    try {
      databases[key] = await dumpDatabaseOrdered(db);
    } catch (e) {
      databases[key] = { error: "unavailable" };
    }
  }));
  // Insertion order = sorted keys → the serialized JSON is ordered.
  const ordered = {};
  for (const key of Object.keys(databases).sort()) ordered[key] = databases[key];
  return {
    format: "lumaris-export",
    version: 1,
    exported_at: new Date().toISOString(),
    databases: ordered,
  };
}

function normalizeImportPayload(body) {
  const src = body?.databases && typeof body.databases === "object" ? body : null;
  if (!src) return null;
  // Accept both the export envelope and a bare { databases: {...} } dump.
  return src.databases;
}

async function tableInfo(db, table) {
  const { results } = await db.prepare(`PRAGMA table_info("${table.replace(/"/g, '""')}")`).all();
  return results || [];
}

async function tableExists(db, table) {
  const row = await db.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name = ?"
  ).bind(table).first();
  return !!row;
}

// Compat : les anciens exports stockaient customization en colonnes fixes
// (background_type, background_color_1…) — on les éclate en lignes
// clé/valeur du nouveau schéma (user_id, setting, active…).
const LEGACY_CUSTOMIZATION_MAP = {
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

function expandCustomizationRows(rows) {
  const out = [];
  for (const row of rows) {
    if (!row || typeof row !== "object" || Array.isArray(row)) continue;
    const isLegacy = Object.keys(LEGACY_CUSTOMIZATION_MAP).some((k) => row[k] !== undefined);
    if (!isLegacy) { out.push(row); continue; }
    for (const [col, key] of Object.entries(LEGACY_CUSTOMIZATION_MAP)) {
      if (row[col] === undefined || row[col] === null) continue;
      out.push({ setting: key, active: String(row[col]) });
    }
  }
  return out;
}

function coerceValue(v) {
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v === undefined) return null;
  return v;
}

export async function ImportFunction(env, method, body) {
  if (method !== "POST") return { error: "method_not_allowed" };
  const databases = normalizeImportPayload(body);
  if (!databases || typeof databases !== "object" || Array.isArray(databases)) {
    return { error: "invalid_export_file" };
  }

  const stats = { databases: 0, tables: 0, rows: 0, skipped_tables: [], errors: [] };

  for (const [dbName, tables] of Object.entries(databases)) {
    const db = env[dbName];
    if (!db || !D1_BINDINGS.includes(dbName) || !tables || typeof tables !== "object") continue;
    stats.databases++;

    for (const [table, rows] of Object.entries(tables)) {
      if (!portableTable(table)) { stats.skipped_tables.push("Données techniques ignorées"); continue; }
      if (!Array.isArray(rows)) continue; // { error } entries from a partial dump
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(table)) { stats.skipped_tables.push(`${dbName}.${table}: invalid name`); continue; }
      try {
        if (!(await tableExists(db, table))) { stats.skipped_tables.push(`${dbName}.${table}: table missing`); continue; }
        const cols = await tableInfo(db, table);
        const colNames = new Set(cols.map((c) => c.name));
        const pkCols = cols.filter((c) => c.pk > 0).map((c) => c.name);
        if (!pkCols.length) { stats.skipped_tables.push(`${dbName}.${table}: no primary key`); continue; }

        // Keep only real columns, coerce booleans, drop fully-empty rows.
        const sourceRows = (dbName === "settings" && table === "customization")
          ? expandCustomizationRows(rows)
          : rows;
        const clean = [];
        for (const row of sourceRows.slice(0, ROW_LIMIT)) {
          if (!row || typeof row !== "object" || Array.isArray(row)) continue;
          const fields = {};
          for (const [k, v] of Object.entries(row)) {
            if (colNames.has(k)) fields[k] = coerceValue(v);
          }
          if (Object.keys(fields).length) clean.push(fields);
        }
        if (!clean.length) continue;

        const keys = [...new Set(clean.flatMap((r) => Object.keys(r)))];
        // INSERT OR REPLACE needs every PK column present — rows missing one
        // can't be safely merged, so they are skipped individually.
        const writable = clean.filter((r) => pkCols.every((c) => r[c] !== undefined && r[c] !== null));
        const dropped = clean.length - writable.length;
        if (dropped) stats.skipped_tables.push(`${dbName}.${table}: ${dropped} row(s) without PK`);
        if (!writable.length) continue;

        const colsSql = keys.map((k) => `"${k}"`).join(", ");
        const placeholders = keys.map(() => "?").join(", ");
        const stmt = db.prepare(`INSERT OR REPLACE INTO "${table}" (${colsSql}) VALUES (${placeholders})`);
        for (let i = 0; i < writable.length; i += BATCH) {
          const chunk = writable.slice(i, i + BATCH);
          await db.batch(chunk.map((r) => stmt.bind(...keys.map((k) => r[k] ?? null))));
        }
        stats.tables++;
        stats.rows += writable.length;
      } catch (e) {
        stats.errors.push(`${dbName}.${table}: import impossible`);
      }
    }
  }

  return { imported: true, ...stats };
}
