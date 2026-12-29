// Internal service state never belongs in the iOS mirror, export or import.
const privateTables = new Set(["ed_session","ed_device","ed_imports","device_tokens","privacy_choices","session_tokens","ai_provider_secrets","ai_provider_usage_daily"]);
export function portableTable(name) {
  return typeof name === "string" && !privateTables.has(name.toLowerCase()) &&
    !/^(?:sqlite_|_cf_|d1_migrations$)/i.test(name);
}

const ED_PRIVATE_KEY = /(?:token|cookie|password|motdepasse|authorization|^gtk$|^fa$|^cn$|^cv$|^login$|username|email|^mail$|telephone|phone|adresse|address|^commentaires$|^comments?$|^eleve$|^etudiant$|^student$|^account$|^accounts$|^compte$|^personne$|^utilisateur$|^user$|enseignant|professeur|^prof$|teacher|formateur|personnel|intervenant|responsable|auteur|author|created[_-]?by|id[_-]?(?:auteur|author|prof|teacher|enseignant|intervenant|eleve|etudiant|student|utilisateur|account|compte|personne)|(?:nom|prenom|name|firstname|lastname)[_-]?(?:eleve|etudiant|student|personne|utilisateur|user|account|compte|prof|professeur|enseignant|teacher|intervenant))/i;
const ED_PEDAGOGICAL_NAME_CONTEXT = new Set(["matiere", "subject", "discipline", "module", "classe"]);

// Strip credentials, student identity, and teacher identity from ED results
// and old snapshots before returning data to a caller or a portable export.
export function schoolData(value, parents = []) {
  if (Array.isArray(value)) return value.map((child) => schoolData(child, parents));
  if (!value || typeof value !== "object") return value;
  const result = Object.create(null);
  for (const [k,v] of Object.entries(value)) {
    const lower = k.toLowerCase();
    if (ED_PRIVATE_KEY.test(k) || k === "__proto__") continue;
    if (["nom", "prenom", "name", "firstname", "lastname"].includes(lower) &&
        !parents.some((parent) => ED_PEDAGOGICAL_NAME_CONTEXT.has(parent.toLowerCase()))) continue;
    result[k] = schoolData(v, [...parents.slice(-3), k]);
  }
  return result;
}
