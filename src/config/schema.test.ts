import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { ConfigError, loadValidated, validate, type Schema } from "./schema.ts";
import { tempDir } from "../test-support/tmp.ts";

const schema: Schema = {
  type: "object",
  fields: {
    id: { type: "string", pattern: /^[a-z]+$/ },
    kind: { type: "string", enum: ["a", "b"], optional: true },
    stages: { type: "array", items: { type: "object", fields: { inputs: { type: "array", items: { type: "string" } } } } },
  },
};

test("R50: errors carry a field path such as stages[3].inputs[0]", () => {
  const stages = Array.from({ length: 4 }, () => ({ inputs: [] as unknown[] }));
  stages[3] = { inputs: [7] };
  const issues = validate(schema, { id: "x", stages });
  assert.deepEqual(issues.map((i) => i.path), ["stages[3].inputs[0]"]);
  assert.match(issues[0]!.message, /expected a string/);
});

test("R50: unknown fields, missing required fields, bad enum and pattern are all reported", () => {
  const issues = validate(schema, { id: "X1", kind: "c", extra: 1 });
  assert.deepEqual(issues.map((i) => i.path).sort(), ["extra", "id", "kind", "stages"]);
});

test("R50: a valid document has no issues; optional fields may be absent", () => {
  assert.deepEqual(validate(schema, { id: "x", stages: [] }), []);
});

test("R50: arrays can require unique items and a minimum length", () => {
  const s: Schema = { type: "array", items: { type: "string" }, unique: true, minItems: 2 };
  assert.equal(validate(s, ["a"]).length, 1);
  assert.deepEqual(validate(s, ["a", "a"]).map((i) => i.path), ["[1]"]);
});

test("R4: an unparseable, missing or invalid file throws one ConfigError naming the file and line", () => {
  const dir = tempDir();
  const bad = join(dir, "x.json");
  writeFileSync(bad, '{\n  "id": "x",\n}\n');
  assert.throws(() => loadValidated(bad, schema), (e: unknown) => {
    assert.ok(e instanceof ConfigError);
    assert.equal(e.file, bad);
    assert.match(e.message, /x\.json: \(file\): line 3, column \d+/);
    return true;
  });
  assert.throws(() => loadValidated(join(dir, "missing.json"), schema), (e: unknown) => e instanceof ConfigError && /file not found/.test(e.message));
  writeFileSync(bad, '{"id": 1}');
  assert.throws(() => loadValidated(bad, schema), (e: unknown) => e instanceof ConfigError && e.issues.length === 2 && /x\.json: id: expected a string/.test(e.message));
});
