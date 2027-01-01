import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import "./resolve.mjs";
const { LumaFunction } = await import("../src/backend/luma/index.ts");
const { WorkspaceFunction } = await import("../src/backend/settings/workspace.ts");
const { periodKey } = await import("../src/backend/luma/parent_quota.ts");

// Real SQLite behind the D1 interface: the counter relies on SQL behaviour.
function d1() {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE workspace_prefs (user_id TEXT NOT NULL, setting TEXT NOT NULL, default_value TEXT, value TEXT,
    active TEXT DEFAULT '1', updated_at TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (user_id, setting))`);
  return {
    prepare: (sql) => ({
      bind: (...values) => ({
        first: async () => db.prepare(sql).get(...values) ?? null,
        all: async () => ({ results: db.prepare(sql).all(...values) }),
        run: async () => ({ meta: db.prepare(sql).run(...values) }),
      }),
    }),
  };
}

const student = { sub: "yoan", role: "student" };
const parent = { sub: "yoan", role: "parent" };

function environment(reply) {
  return {
    settings: d1(),
    LUMA_CLIENT: { fetch: async (request) => Response.json(await reply(new URL(request.url).pathname)) },
  };
}
const ask = async (env, body = { text: "Quels sont les devoirs ?" }) => (await (await LumaFunction(env, "turn", "POST", body, parent)).json()).resp;
const setQuota = (env, value) => WorkspaceFunction(env, "PUT", { setting: "luma.parent.quota", value }, student);

test("parents are stopped at the limit chosen by the student", async () => {
  const env = environment(() => ({ type: "answer", text: "Aucun devoir.", show: true }));
  assert.deepEqual((await setQuota(env, { limit: 2, period: "day" })).saved, ["luma.parent.quota"]);
  assert.equal((await ask(env)).text, "Aucun devoir.");
  assert.equal((await ask(env)).text, "Aucun devoir.");
  const refused = await ask(env);
  assert.equal(refused.quota_reached, true);
  assert.match(refused.text, /2 questions par jour/);
  const status = (await (await LumaFunction(env, "parent-quota", "GET", {}, student)).json()).resp;
  assert.deepEqual(status, { limit: 2, period: "day", used: 2 });
  assert.equal((await LumaFunction(env, "parent-quota", "GET", {}, parent)).status, 403);
});

test("a question that needs two requests counts once, and its ticket works once", async () => {
  const env = environment((path) => path === "/parent-turn"
    ? { type: "research", plan: { type: "inspect_databases", databases: ["school_data"] } }
    : { type: "answer", text: "15 de moyenne.", show: true });
  await setQuota(env, { limit: 1, period: "week" });
  const research = await ask(env);
  assert.ok(research.plan.ticket);
  const second = { text: "Les notes ?", execute_plan: research.plan };
  assert.equal((await ask(env, second)).text, "15 de moyenne.");
  assert.equal((await ask(env, second)).quota_reached, true);
});

test("an error gives the question back, zero disables Luma, no rule means unlimited", async () => {
  let broken = true;
  const env = environment(() => { if (broken) throw new Error("panne"); return { type: "answer", text: "Oui.", show: true }; });
  await setQuota(env, { limit: 1, period: "day" });
  assert.match((await ask(env)).error, /panne/);
  broken = false;
  assert.equal((await ask(env)).text, "Oui.");
  await setQuota(env, { limit: 0, period: "day" });
  assert.match((await ask(env)).text, /pas activée/);
  await setQuota(env, { limit: null, period: "day" });
  for (let i = 0; i < 3; i++) assert.equal((await ask(env)).text, "Oui.");
});

test("invalid rules are refused and weeks start on Monday in France", async () => {
  const env = environment(() => ({}));
  for (const value of [{ limit: -1, period: "day" }, { limit: 1.5, period: "day" }, { limit: 3, period: "month" }, "3", null]) {
    assert.equal((await setQuota(env, value)).error, "invalid_parent_quota");
  }
  assert.equal(periodKey("week", new Date("2027-01-03T12:00:00Z")), "week.2026-12-28");
  assert.equal(periodKey("day", new Date("2026-12-31T23:30:00Z")), "day.2027-01-01");
});

test("conversations are read from the gateway only", async () => {
  const id = "luma-123456789012";
  const env = environment(() => { throw new Error("no other copy may be read"); });
  const read = async (path) => (await (await LumaFunction(env, path, "GET", {}, student)).json()).resp;
  env.AI_CLIENT = { fetch: async (request) => Response.json(new URL(request.url).pathname === "/conversations"
    ? { conversations: [{ id, name: "Mes notes", lastMessageAt: "2027-01-01T10:00:00Z", messageCount: 2 }] }
    : { messages: [{ role: "user", content: "Mes notes ?" }, { role: "assistant", content: "15." }] }) };
  assert.equal((await read("conversations")).conversations[0].name, "Mes notes");
  assert.equal((await read(`conversations/${id}`)).messages.length, 2);
  env.AI_CLIENT = { fetch: async () => Response.json({ conversations: [], historyError: "missing_credentials" }) };
  assert.match((await read("conversations")).error, /pas lisibles/);
});

test("the request carries its own state between the two calls of a student", async () => {
  const calls = [];
  const conversation = { conversation_id: "luma-123456789012", conversation_name: "Mes notes" };
  const turnId = "n.luma-123456789012";
  const env = {
    luma_data: { prepare: () => { throw new Error("nothing may be stored"); } },
    LUMA_CLIENT: { fetch: async (request) => {
      const path = new URL(request.url).pathname, body = await request.json();
      calls.push({ path, body });
      return Response.json(path === "/turn"
        ? { type: "research", turn_id: turnId, databases: ["school_data"], ...conversation }
        : { type: "answer", turn_id: turnId, text: "15.", show: true, ...conversation });
    } },
  };
  const turn = async (body) => (await (await LumaFunction(env, "turn", "POST", body, student)).json()).resp;
  const recent = [{ role: "user", text: "Bonjour" }];
  const first = await turn({ text: "Mes notes ?", recent });
  assert.equal(first.type, "research");
  const answer = await turn({ text: "Mes notes ?", recent, execute_turn_id: first.turn_id, databases: first.databases, conversation_name: first.conversation_name });
  assert.equal(answer.text, "15.");
  const { path, body } = calls.at(-1);
  assert.equal(path, "/continue");
  assert.equal(body.text, "Mes notes ?");
  assert.equal(body.turn_id, turnId);
  assert.deepEqual(body.previous, { type: "inspect_databases", databases: ["school_data"] });
  assert.deepEqual(body.recent, recent);
  assert.equal(calls[0].body.catalog.some((item) => item.database === "luma_data"), false);
});
