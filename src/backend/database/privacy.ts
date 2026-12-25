// Internal service state never belongs in the iOS mirror, export or import.
const privateTables = new Set(["ed_session","ed_device","ed_imports","device_tokens","privacy_choices","session_tokens"]);
export function portableTable(name) {
  return typeof name === "string" && !privateTables.has(name.toLowerCase()) &&
    !/^(?:sqlite_|_cf_|d1_migrations$)/i.test(name);
}

// Strip service credentials recursively, including old snapshots and the
// nested login records returned by school APIs.
export function schoolData(value) {
  if (Array.isArray(value)) return value.map(schoolData);
  if (!value || typeof value !== "object") return value;
  const result = Object.create(null);
  for (const [k,v] of Object.entries(value)) {
    if (/token|cookie|password|motdepasse|authorization|^gtk$|^fa$|^cn$|^cv$|secret|^originalLogin$|^__proto__$/i.test(k)) continue;
    result[k] = schoolData(v);
  }
  return result;
}
