import { graphDocument } from "./graph-document.js";

const conflict = {error:"Cette collection a changé. Actualisez la liste ou enregistrez une copie."};

export async function subjectGraphs(db, action, method, body) {
  const subject = body?.subject_id;
  if (method !== "POST" || !Number.isSafeInteger(subject) || !["graphs/list","graphs/save","graphs/delete"].includes(action))
    return {error:"Requête de graphique incorrecte."};
  const row = await db.prepare("SELECT graphs FROM subjects WHERE subject_id = ?").bind(subject).first();
  if (!row) return {error:"Matière introuvable."};
  let entries;
  try {
    entries = JSON.parse(row.graphs ?? "[]");
    if (!Array.isArray(entries)) throw new Error();
    entries = entries.map(({id, revision, updated, document}) => {
      if (!id || !revision || typeof updated !== "string") throw new Error();
      return {id, revision, updated, document:graphDocument(document)};
    });
  } catch {
    return {error:"Impossible de lire les graphiques. Les données existantes ont été conservées."};
  }
  if (action === "graphs/list") return {graphs:entries};
  const index = entries.findIndex(entry => entry.id === body.id);
  if (body.id != null && (index < 0 || entries[index].revision !== body.revision)) return conflict;
  let saved;
  if (action === "graphs/delete") {
    if (index < 0) return conflict;
    entries.splice(index,1);
  } else {
    let document;
    try { document = graphDocument(body.document); }
    catch { return {error:"Format du graphique invalide ou trop volumineux."}; }
    if (!document.title.trim()) return {error:"Donnez un titre au graphique."};
    saved = {id:body.id ?? crypto.randomUUID(), revision:crypto.randomUUID(), updated:new Date().toISOString(), document};
    if (index < 0) entries.unshift(saved);
    else entries[index] = saved;
  }
  const json = JSON.stringify(entries);
  if (entries.length > 50 || new TextEncoder().encode(json).length > 768 * 1024)
    return {error:"Collection pleine (50 graphiques ou 768 Kio). Exportez des graphiques avant de libérer de la place."};
  // Compare the original value as well as the per-document revision. A
  // concurrent write to another graph must never be lost between read and write.
  const result = await db.prepare("UPDATE subjects SET graphs = ? WHERE subject_id = ? AND graphs IS ?")
    .bind(json,subject,row.graphs).run();
  if (!result.meta.changes) return conflict;
  return {graphs:entries, id:saved?.id, deleted:action === "graphs/delete"};
}
