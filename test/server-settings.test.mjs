import test from "node:test";
import assert from "node:assert/strict";
import "./resolve.mjs";
import { ServerSettingsFunction, canManageServer } from "../src/backend/settings/server.ts";

test("server settings require a verified student session", () => {
  assert.equal(canManageServer({ role: "student", sub: "user-1" }), true);
  assert.equal(canManageServer({ role: "parent", sub: "user-1" }), false);
  assert.equal(canManageServer({ role: "student" }), false);
  assert.equal(canManageServer(undefined), false);
});

test("server updates use fixed updater paths and never forward the session token", async () => {
  const calls = [];
  const env = { UPDATER: { async fetch(request) {
    calls.push(request);
    return Response.json({ name: "main-client-worker", status: "updated" });
  } } };
  const result = await ServerSettingsFunction(env, "/action", "POST", { action: "main" });
  assert.equal(result.status, 200);
  assert.equal(new URL(calls[0].url).pathname, "/workers/main-client-worker");
  assert.equal(calls[0].headers.has("Authorization"), false);

  const invalid = await ServerSettingsFunction(env, "/action", "POST", { action: "https://evil.test" });
  assert.equal(invalid.status, 400);
  assert.equal(calls.length, 1);
});

test("the public database action reaches the updater storage reconciliation route", async () => {
  const calls = [];
  const env = { UPDATER: { async fetch(request) {
    calls.push(request);
    return Response.json({ rows_updated: ["customization: 2 (ensure_rows defaults)"] });
  } } };
  const result = await ServerSettingsFunction(env, "/action", "POST", { action: "database" });
  assert.equal(result.status, 200);
  assert.equal(new URL(calls[0].url).origin, "https://updater.internal");
  assert.equal(new URL(calls[0].url).pathname, "/storage");
  assert.equal(calls[0].method, "POST");
  assert.deepEqual(result.body.result.rows_updated, ["customization: 2 (ensure_rows defaults)"]);
});

test("an unreachable updater is logged and returned as a safe error code", async (t) => {
  const warnings = [];
  t.mock.method(console, "warn", (message) => warnings.push(message));
  const env = { UPDATER: { async fetch() {
    throw new Error("service binding connection reset");
  } } };

  const result = await ServerSettingsFunction(env, "/action", "POST", { action: "updater" });

  assert.equal(result.status, 502);
  assert.equal(result.body.result.error, "updater_unreachable");
  assert.match(warnings[0], /settings\.updater\.unreachable/);
  assert.match(warnings[0], /service binding connection reset/);
  assert.equal(JSON.stringify(result.body).includes("connection reset"), false);
});

test("diagnostics keep deployment metadata private and expose no secret values", async () => {
  const env = { UPDATER: { async fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === "/all") return Response.json({
      checked_at: "2026-12-29T10:00:00.000Z",
      workers: [{ name: "ai-client-worker", worker: "ai-client-worker", exists: true, version_id: "v1", version_metadata: { secret: "must not leave updater" } }],
      storage: { errors: [] },
      ai_gateways: [],
    });
    return Response.json({ secrets_store: [{ name: "Lumaris", secrets: [{ name: "AI_KEY" }] }] });
  } } };
  const result = await ServerSettingsFunction(env, "/diagnostics", "GET");
  assert.equal(result.status, 200);
  assert.equal(result.body.workers[0].version_id, "v1");
  assert.equal("version_metadata" in result.body.workers[0], false);
  assert.equal(JSON.stringify(result.body).includes("must not leave updater"), false);
  assert.equal(JSON.stringify(result.body).includes("AI_KEY"), true);
});
