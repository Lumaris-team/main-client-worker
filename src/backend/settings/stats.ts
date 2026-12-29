import { aiLimits } from "../ai_client.js";
import { getStorageStats } from "../database/storage_stats.js";
import { logWarn, errMsg } from "../../log.js";

// Every D1 database with its logical (user-facing) name — never the raw
// binding name. `timetable` holds tasks/events/lookups, `school_data` is
// the ÉcoleDirecte mirror, `learning` the study sessions & mastery.
const D1_DATABASES = [
  { key: "timetable", label: "Tâches & emploi du temps", binding: "timetable" },
  { key: "subjects_data", label: "Matières & chapitres", binding: "subjects_data" },
  { key: "school_data", label: "ÉcoleDirecte", binding: "school_data" },
  { key: "emails", label: "Emails", binding: "emails" },
  { key: "settings", label: "Paramètres & préférences", binding: "settings" },
  { key: "storage", label: "Fichiers & stockage", binding: "storage" },
  { key: "learning", label: "Apprentissage & progression", binding: "learning" },
  { key: "luma_data", label: "Assistant Luma", binding: "luma_data" },
];
const D1_FREE_ACCOUNT_STORAGE_GB = 5;

// Friendly French labels for known tables; unknown tables keep their name.
const TABLE_LABELS = {
  tasks: "Tâches",
  repeat_tasks: "Tâches récurrentes",
  events: "Événements",
  repeat_events: "Événements récurrents",
  trash: "Corbeille",
  trash_events: "Corbeille (événements)",
  subjects: "Matières",
  chapters: "Chapitres",
  labels: "Étiquettes",
  flags: "Drapeaux",
  types: "Types",
  methods: "Méthodes",
  priorities: "Priorités",
  attention: "Niveaux d'attention",
  folders: "Dossiers",
  templates: "Templates",
  marks: "Notes",
  timetable_mirror: "Emploi du temps (ED)",
  ed_homeworks: "Devoirs (ED)",
  learning_sessions: "Sessions d'apprentissage",
  mastery: "Maîtrise",
  notion_scores: "Scores par notion",
  error_log: "Erreurs récurrentes",
  files: "Fichiers",
  file_meta: "Méta fichiers",
  customization: "Personnalisation",
  securities: "Sécurité",
  workspace_prefs: "Préférences workspace",
  accounts: "Comptes",
  important: "Importants",
  personal: "Personnels",
  support: "Support",
  other: "Autres",
};

const tableLabel = (name) => TABLE_LABELS[name] || name;

// Real on-disk size of a D1 database via PRAGMA page_count × page_size.
async function d1SizeBytes(db) {
  const [pages, size] = await Promise.all([
    db.prepare("PRAGMA page_count").first(),
    db.prepare("PRAGMA page_size").first(),
  ]);
  return (Number(pages?.page_count) || 0) * (Number(size?.page_size) || 0);
}

// Per-table sizes via the dbstat virtual table (pgsize = bytes on disk,
// including indexes). Returns [] when dbstat is unavailable.
async function d1TableSizes(db) {
  try {
    const { results } = await db.prepare(
      `SELECT name, SUM(pgsize) AS bytes
       FROM dbstat
       WHERE name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'cf_%'
       GROUP BY name`
    ).all();
    return (results || [])
      .map((r) => ({ key: r.name, label: tableLabel(r.name), bytes: Number(r.bytes) || 0 }))
      .filter((t) => t.bytes > 0)
      .sort((a, b) => b.bytes - a.bytes);
  } catch {
    return [];
  }
}

async function getD1Stats(env) {
  const items = [];
  const tables = [];
  let totalBytes = 0;
  let availableDatabaseCount = 0;

  for (const def of D1_DATABASES) {
    const db = env[def.binding];
    if (db) availableDatabaseCount++;
    let bytes = 0;
    let dbTables = [];
    if (db) {
      try {
        [bytes, dbTables] = await Promise.all([d1SizeBytes(db), d1TableSizes(db)]);
      } catch (error) {
        logWarn("settings.stats.d1_size_failed", { error: errMsg(error) });
      }
    }
    totalBytes += bytes;
    items.push({ key: def.key, label: def.label, bytes, available: !!db, tables: dbTables });
    for (const t of dbTables) tables.push({ ...t, db: def.key });
  }

  return {
    totalBytes,
    // This is a clearly labelled Free-plan reference. Paid account limits are
    // account-specific and are not inferred from the number of D1 bindings.
    capacityGB: D1_FREE_ACCOUNT_STORAGE_GB,
    limitScope: "account",
    databaseCount: D1_DATABASES.length,
    availableDatabaseCount,
    limitLabel: "Référence Workers Free : 500 Mo par base, 5 Go cumulés par compte",
    items,
    // Flat per-table list for the frontend breakdown (Tâches, Matières, Chapitres…)
    tables: tables.sort((a, b) => b.bytes - a.bytes),
  };
}

async function getWorkerRequestStats(env) {
  if (!env.UPDATER?.fetch) return { available: false, reason: "updater_unavailable", daily: [] };
  try {
    const response = await env.UPDATER.fetch("https://updater.internal/analytics/workers-requests");
    const result = await response.json().catch(() => null);
    return response.ok && result && typeof result === "object"
      ? result
      : { available: false, reason: "analytics_unavailable", daily: [] };
  } catch {
    return { available: false, reason: "analytics_unavailable", daily: [] };
  }
}

export async function StatsFunction(env) {
  try {
    // Fetch AI usage limits from ai-client-worker (non-fatal if unavailable)
    const aiStats = await aiLimits(env).catch(() => ({
      daily: { used: null, unit: "tokens" },
      models: [],
    }));

    // Fetch storage statistics (MEGA files + D1 databases)
    const [storageStats, d1Stats, workerStats] = await Promise.all([
      getStorageStats(env),
      getD1Stats(env),
      getWorkerRequestStats(env),
    ]);

    return {
      ai: aiStats,
      storage: storageStats,
      d1: d1Stats,
      workers: workerStats,
    };
  } catch (error) {
    logWarn("settings.stats.fetch_failed", { error: errMsg(error) });
    return {
      ai: {
        daily: {
          used: null,
          unit: "tokens"
        },
        models: []
      },
      storage: {
        totalBytes: 0,
        capacityGB: 20,
        items: [
          { key: "files/", label: "lumaris/files/", bytes: 0 },
        ]
      },
      d1: {
        totalBytes: 0,
        capacityGB: D1_FREE_ACCOUNT_STORAGE_GB,
        limitScope: "account",
        databaseCount: D1_DATABASES.length,
        availableDatabaseCount: 0,
        limitLabel: "Référence Workers Free : 500 Mo par base, 5 Go cumulés par compte",
        items: [
          { key: "timetable", label: "Tâches & événements", bytes: 0, tables: [] },
          { key: "subjects_data", label: "Matières & chapitres", bytes: 0, tables: [] },
        ],
        tables: []
      },
      workers: { available: false, reason: "stats_unavailable", daily: [] },
    };
  }
}
