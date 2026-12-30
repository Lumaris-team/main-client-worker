import test from "node:test";
import assert from "node:assert/strict";
import "./resolve.mjs";
const { CustomizationFunction } = await import("../src/backend/settings/customization.ts");

test("empty customization D1 returns the Lumaris diffuse gradient defaults", async () => {
  const env = { settings: { prepare() { return { async all() { return { results: [] }; } }; } } };
  const result = await CustomizationFunction(env, "/", "GET", {}, { role: "student" });

  assert.equal(result.settings.gradient_style.value, "diffuse");
  assert.equal(result.settings.gradient_style.default_light, "diffuse");
  assert.equal(result.settings.gradient_style.default_dark, "diffuse");
  assert.equal(result.settings.color1.default_dark, "#04070F");
  assert.equal(result.settings.color2.default_dark, "#0B2540");
  assert.equal(result.settings.color3.default_dark, "#1B4E8C");
  assert.equal(result.settings.widget_gradient_style.value, "diffuse");
});

test("customization accepts and stores diffuse app and widget gradients", async () => {
  const writes = [];
  const env = {
    settings: {
      prepare(sql) {
        return {
          bind(...values) {
            return {
              async first() { return null; },
              async run() { writes.push({ sql, values }); return { success: true }; },
            };
          },
        };
      },
    },
  };
  const result = await CustomizationFunction(env, "/", "POST", {
    background_gradient_style: "diffuse",
    widget_gradient_style: "diffuse",
  }, { role: "student" });

  assert.deepEqual(result.settings, { gradient_style: "diffuse", widget_gradient_style: "diffuse" });
  assert.deepEqual(writes.map(({ values }) => values.slice(0, 4)), [
    ["gradient_style", "diffuse", "diffuse", "diffuse"],
    ["widget_gradient_style", "diffuse", "diffuse", "diffuse"],
  ]);
});
