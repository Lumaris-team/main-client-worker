import test from "node:test";
import assert from "node:assert/strict";
import "./resolve.mjs";
const { WorkspaceFunction } = await import("../src/backend/settings/workspace.ts");

function makeDb() {
  const rows = new Map();
  return {
    prepare(sql) {
      return {
        bind(...values) {
          return {
            all: async () => ({
              results: [...rows.values()].filter((row) => row.user_id === values[0]),
            }),
            run: async () => {
              if (sql.startsWith("DELETE")) {
                rows.delete(`${values[0]}\u001f${values[1]}`);
                return { success: true };
              }
              rows.set(`${values[0]}\u001f${values[1]}`, {
                user_id: values[0],
                setting: values[1],
                default_value: values[2],
                value: values[3],
                active: values[4],
              });
              return { success: true };
            },
          };
        },
      };
    },
  };
}

test("navbar order preferences preserve required links and filter unknown pages", async () => {
  const env = { settings: makeDb() };
  const session = { sub: "user-1" };
  const saved = await WorkspaceFunction(env, "PUT", {
    setting: "site.navbar.order",
    value: ["files", "files", "workspace", "unknown"],
    default_value: ["workspace", "all", "luma"],
  }, session);
  assert.deepEqual(saved.saved, ["site.navbar.order"]);

  const loaded = await WorkspaceFunction(env, "GET", {}, session);
  assert.deepEqual(loaded.prefs["site.navbar.order"].value, ["files", "workspace", "all"]);
  assert.deepEqual(loaded.prefs["site.navbar.order"].default_value, ["workspace", "all", "luma"]);
});

test("navbar order rejects non-list values and can be reset", async () => {
  const env = { settings: makeDb() };
  const session = { sub: "user-2" };
  const invalid = await WorkspaceFunction(env, "PUT", {
    setting: "site.navbar.order",
    value: { workspace: true },
  }, session);
  assert.equal(invalid.error, "invalid_navbar_order");

  await WorkspaceFunction(env, "PUT", {
    setting: "site.navbar.order",
    value: ["workspace", "all"],
  }, session);
  const removed = await WorkspaceFunction(env, "DELETE", { setting: "site.navbar.order" }, session);
  assert.equal(removed.deleted, "site.navbar.order");
  const loaded = await WorkspaceFunction(env, "GET", {}, session);
  assert.equal(loaded.prefs["site.navbar.order"], undefined);
});
