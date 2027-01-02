// Section Compte — profil (prénom/nom), centre de notifications in-app et
// changement de mot de passe étudiant.
//
// GET    /api/settings/account                    → { profile, notifications, unread }
// PUT    /api/settings/account/profile            → { first_name, last_name }
// POST   /api/settings/account/notifications/read → { id } | { all: true }
// DELETE /api/settings/account/notifications      → { id }
// POST   /api/settings/account/password           → { current, next }
// POST   /api/settings/account/logins             → { cursor?, limit?, all? }
// POST   /api/settings/account/logins/block       → { seq, blocked }
//
// Le mot de passe n'est jamais stocké en clair : authentication-client-worker
// vérifie l'actuel et calcule l'empreinte salée du nouveau (routes internes),
// puis l'updater écrit cette empreinte dans le Secret Store.

const NAME_MAX = 60;
const PASSWORD_MIN = 8;
const PASSWORD_MAX = 200;
const NOTIFICATIONS_LIMIT = 50;

const cleanName = (value) =>
  String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, NAME_MAX);

export async function addAccountNotification(db, userId, { kind, title, body = null, link = null }) {
  await db.prepare(
    `INSERT INTO account_notifications (id, user_id, kind, title, body, link, created_at)
     VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`
  ).bind(crypto.randomUUID(), userId, kind, title, body, link).run();
}

async function readNotifications(db, userId) {
  const { results } = await db.prepare(
    `SELECT id, kind, title, body, link, read_at, created_at
       FROM account_notifications WHERE user_id = ?
      ORDER BY created_at DESC LIMIT ?`
  ).bind(userId, NOTIFICATIONS_LIMIT).all();
  const notifications = (results || []).map((row) => ({
    id: row.id,
    kind: row.kind,
    title: row.title,
    body: row.body,
    link: row.link,
    read: !!row.read_at,
    created_at: row.created_at,
  }));
  return { notifications, unread: notifications.filter((n) => !n.read).length };
}

// Le prénom peut aussi vivre dans le Secrets Store du compte
// (USER_FIRST_NAME) : valeur initiale tant que le profil n'a jamais
// été enregistré, puis miroir à chaque sauvegarde via l'UPDATER.
async function storeFirstName(env) {
  const binding = env.USER_FIRST_NAME;
  if (typeof binding === "string") return binding;
  if (binding && typeof binding.get === "function") {
    try { return await binding.get(); } catch { /* store indisponible */ }
  }
  return "";
}

async function mirrorFirstNameToStore(env, firstName) {
  const value = cleanName(firstName);
  if (!value || !env.UPDATER) return;
  await env.UPDATER.fetch("https://updater.internal/credentials/store/USER_FIRST_NAME", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ value }),
  }).catch(() => null);
}

const COMMON_PASSWORDS = new Set([
  "password", "password1", "password123", "motdepasse", "motdepasse1", "motdepasse123",
  "azertyuiop", "azerty123", "qwertyuiop", "qwerty123", "iloveyou", "jetaime123",
  "12345678", "123456789", "1234567890", "87654321", "11223344", "abcd1234",
  "lumaris1", "lumaris123", "ecoledirecte", "bonjour123", "admin123", "welcome1",
]);

// Refuse the first guesses of an attacker: common, repeated or derived from
// the username. Length matters more than imposed symbols.
function isWeakPassword(password, username) {
  const value = password.trim().toLowerCase();
  const name = String(username || "").toLowerCase();
  return COMMON_PASSWORDS.has(value) || new Set(value).size < 4 ||
    (name.length >= 3 && value.replace(/[\d\W_]+$/, "") === name);
}

async function verifyCurrentPassword(env, ip, password, role = "student") {
  if (!env.AUTH_CLIENT_WORKER) return { ok: false, error: "auth_binding_missing" };
  const res = await env.AUTH_CLIENT_WORKER.fetch("https://authentication-client-worker/api/password/verify", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "CF-Connecting-IP": ip,
      "X-Lumaris-Client-IP": ip,
    },
    body: JSON.stringify({ password, role }),
  });
  if (res.status === 403) return { ok: false, error: "wrong_password" };
  if (res.status === 429) return { ok: false, error: "too_many_attempts" };
  if (!res.ok) return { ok: false, error: "auth_unavailable" };
  return { ok: true };
}

// Both roles share one username, so equal passwords would open the student
// space to a parent login. Returns an error code, or null when distinct.
async function passwordConflict(env, ip, next, otherRole) {
  const check = await verifyCurrentPassword(env, ip, next, otherRole);
  if (check.ok) return "password_shared";
  return check.error === "wrong_password" ? null : check.error;
}

// Without a valid hash nothing is written: an older authentication worker
// must never lead to a clear password being stored.
async function storePassword(env, name, password) {
  const hashed = await env.AUTH_CLIENT_WORKER.fetch("https://authentication-client-worker/api/password/hash", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password }),
  }).catch(() => null);
  const hash = hashed?.ok ? (await hashed.json().catch(() => null))?.hash : null;
  if (typeof hash !== "string" || !hash.startsWith("pbkdf2-sha256$")) return false;
  const res = await env.UPDATER.fetch(`https://updater.internal/credentials/store/${name}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ value: hash }),
  });
  return res.ok;
}

async function changeStudentPassword(env, ip, body, username) {
  const current = typeof body?.current === "string" ? body.current : "";
  const next = typeof body?.next === "string" ? body.next : "";
  if (!current) return { error: "missing_current_password" };
  if (next.length < PASSWORD_MIN || next.length > PASSWORD_MAX) return { error: "invalid_new_password" };
  if (next === current) return { error: "same_password" };
  if (isWeakPassword(next, username)) return { error: "weak_password" };

  const verified = await verifyCurrentPassword(env, ip, current);
  if (!verified.ok) return { error: verified.error };
  const conflict = await passwordConflict(env, ip, next, "parent");
  if (conflict) return { error: conflict };

  if (!env.UPDATER) return { error: "updater_binding_missing" };
  if (!await storePassword(env, "MAIN_PASSWORD", next)) return {error:"update_failed"};
  const reset = await env.AUTH_CLIENT_WORKER.fetch("https://authentication-client-worker/api/session/reset", {
    method:"POST", headers:{"Content-Type":"application/json"}, body:"{}"
  }).catch(() => null);
  if (!reset?.ok) return {changed:true, revocationPending:true};
  return { changed: true };
}

export async function AccountFunction(env, sub, method, body, sessionPayload, ip) {
  const userId = sessionPayload?.sub ?? sessionPayload?.username ?? "anonymous";
  const db = env.settings;
  if (!db) return { error: "settings_db_unavailable" };
  const path = (sub || "").replace(/\/+$/, "");

  if (method === "GET" && path === "") {
    const profileRow = await db.prepare(
      "SELECT first_name, last_name FROM account_profile WHERE user_id = ?"
    ).bind(userId).first();
    // Repli sur le Secrets Store uniquement si le profil n'a JAMAIS été
    // enregistré — une fois la page Compte remplie, D1 fait foi (y compris
    // pour un prénom volontairement vidé).
    const first_name = profileRow
      ? (profileRow.first_name ?? "")
      : await storeFirstName(env);
    const profile = { first_name, last_name: profileRow?.last_name ?? "" };
    return { profile, ...(await readNotifications(db, userId)) };
  }

  if (method === "PUT" && path === "/profile") {
    const first_name = cleanName(body?.first_name);
    const last_name = cleanName(body?.last_name);
    await db.prepare(
      `INSERT INTO account_profile (user_id, first_name, last_name, updated_at)
       VALUES (?, ?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(user_id) DO UPDATE SET
         first_name = excluded.first_name,
         last_name = excluded.last_name,
         updated_at = CURRENT_TIMESTAMP`
    ).bind(userId, first_name, last_name).run();
    await mirrorFirstNameToStore(env, first_name);
    return { profile: { first_name, last_name } };
  }

  if (method === "POST" && path === "/notifications/read") {
    if (body?.all === true) {
      await db.prepare(
        "UPDATE account_notifications SET read_at = CURRENT_TIMESTAMP WHERE user_id = ? AND read_at IS NULL"
      ).bind(userId).run();
    } else if (typeof body?.id === "string" && body.id) {
      await db.prepare(
        "UPDATE account_notifications SET read_at = CURRENT_TIMESTAMP WHERE user_id = ? AND id = ?"
      ).bind(userId, body.id).run();
    } else {
      return { error: "invalid_request" };
    }
    return readNotifications(db, userId);
  }

  if (method === "DELETE" && path === "/notifications") {
    if (typeof body?.id !== "string" || !body.id) return { error: "invalid_request" };
    await db.prepare("DELETE FROM account_notifications WHERE user_id = ? AND id = ?")
      .bind(userId, body.id).run();
    return readNotifications(db, userId);
  }

  if (method === "POST" && path === "/password") {
    return changeStudentPassword(env, ip, body, userId);
  }

  // Mot de passe parent : contrairement au mot de passe étudiant, aucun
  // ancien mot de passe n'est exigé — la session compte suffit (les sessions
  // "parent" sont déjà refusées en amont par le garde parent_read_only).
  if (method === "POST" && path === "/parents-password") {
    const next = typeof body?.next === "string" ? body.next : "";
    if (next.length < PASSWORD_MIN || next.length > PASSWORD_MAX) return { error: "invalid_new_password" };
    if (isWeakPassword(next, userId)) return { error: "weak_password" };
    if (!env.UPDATER) return { error: "updater_binding_missing" };
    const conflict = await passwordConflict(env, ip, next, "student");
    if (conflict) return { error: conflict };
    if (!await storePassword(env, "PARENTS_PASSWORD", next)) return { error: "update_failed" };
    const reset = await env.AUTH_CLIENT_WORKER.fetch("https://authentication-client-worker/api/session/reset-role", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ role: "parent" }),
    }).catch(() => null);
    return reset?.ok ? { changed: true } : { changed: true, revocationPending: true };
  }

  // Historique des connexions : relaye à authentication-client-worker via
  // le service binding, filtré sur l'utilisateur de la session.
  if (method === "POST" && path === "/logins") {
    if (!env.AUTH_CLIENT_WORKER) return { error: "auth_binding_missing" };
    const res = await env.AUTH_CLIENT_WORKER.fetch("https://authentication-client-worker/api/logins", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Lumaris-Client-IP": ip },
      body: JSON.stringify({
        cursor: typeof body?.cursor === "string" ? body.cursor : null,
        limit: typeof body?.limit === "number" ? body.limit : 20,
        all: body?.all === true,
        account: userId,
      }),
    }).catch(() => null);
    if (!res?.ok) return { error: "auth_unavailable" };
    return res.json();
  }

  // Bloque ou débloque le réseau d'une connexion de l'historique.
  if (method === "POST" && path === "/logins/block") {
    if (!env.AUTH_CLIENT_WORKER) return { error: "auth_binding_missing" };
    const res = await env.AUTH_CLIENT_WORKER.fetch("https://authentication-client-worker/api/logins/block", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Lumaris-Client-IP": ip },
      body: JSON.stringify({ seq: body?.seq, blocked: body?.blocked === true }),
    }).catch(() => null);
    return (await res?.json().catch(() => null)) ?? { error: "auth_unavailable" };
  }

  return { error: "method_not_allowed" };
}
