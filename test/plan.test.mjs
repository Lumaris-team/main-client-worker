import test from "node:test";
import assert from "node:assert/strict";
import { needsPro, planFrom } from "../src/backend/settings/plan.ts";

const now = Date.parse("2027-01-10T12:00:00Z");

test("an account that the team does not manage keeps every function", () => {
  assert.equal(planFrom([], now).pro, true);
  assert.equal(planFrom([{ name: "message", value: "Bonjour" }], now).pro, true);
});

test("Lumaris Pro ends by itself at its date", () => {
  assert.equal(planFrom([{ name: "pro_until", value: "2027-01-11T00:00:00Z" }], now).pro, true);
  assert.equal(planFrom([{ name: "pro_until", value: "2027-01-10T00:00:00Z" }], now).pro, false);
  assert.equal(planFrom([{ name: "pro_until", value: "" }], now).pro, false);
});

test("without Pro, AI is refused but old conversations stay readable", async () => {
  const env = { settings: { prepare: () => ({ all: async () => ({ results: [{ name: "pro_until", value: "" }] }) }) } };
  assert.equal(await needsPro(env, "/api/ai/chat", "POST"), true);
  assert.equal(await needsPro(env, "/api/luma/turn", "POST"), true);
  assert.equal(await needsPro(env, "/api/ed/import", "POST"), true);
  assert.equal(await needsPro(env, "/api/ai/conversations", "GET"), false);
  assert.equal(await needsPro(env, "/api/tasks/list", "POST"), false);
});
