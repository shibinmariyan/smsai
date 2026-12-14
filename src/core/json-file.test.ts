import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { JsonFileError, lineColumnAt, parseJson, readJson, stringifyJson, writeJsonAtomic } from "./json-file.ts";
import { tempDir } from "../test-support/tmp.ts";

test("a trailing comma is reported with path, line and column (R50)", () => {
  const text = '{\n  "schema": 1,\n  "allow": {},\n}\n';
  assert.throws(() => parseJson(text, ".smsai/policy.json"), (e: unknown) => {
    assert.ok(e instanceof JsonFileError);
    assert.equal(e.path, ".smsai/policy.json");
    assert.equal(e.line, 4);
    assert.ok(e.column >= 1);
    assert.match(e.message, /^\.smsai\/policy\.json:4:\d+: /);
    return true;
  });
});

test("an empty or cut-off file still gets a position", () => {
  assert.throws(() => parseJson('{"a": ', "f.json"), (e: unknown) => e instanceof JsonFileError && e.line === 1);
  assert.throws(() => parseJson("", "f.json"), (e: unknown) => e instanceof JsonFileError && e.line === 1 && e.column === 1);
});

test("JSONC comments are refused, not accepted", () => {
  assert.throws(() => parseJson('{ // note\n "a": 1 }', "f.json"), JsonFileError);
});

test("lineColumnAt counts from 1", () => {
  assert.deepEqual(lineColumnAt("ab\ncd", 0), { line: 1, column: 1 });
  assert.deepEqual(lineColumnAt("ab\ncd", 4), { line: 2, column: 2 });
});

test("written JSON has sorted keys, 2-space indent and a newline", () => {
  assert.equal(stringifyJson({ b: 1, a: { d: [{ z: 1, y: 2 }], c: true } }),
    '{\n  "a": {\n    "c": true,\n    "d": [\n      {\n        "y": 2,\n        "z": 1\n      }\n    ]\n  },\n  "b": 1\n}\n');
});

test("atomic write replaces the file and leaves no temp file", () => {
  const dir = tempDir();
  const path = join(dir, "sub", "state.json");
  writeJsonAtomic(path, { v: 1 });
  writeJsonAtomic(path, { v: 2 });
  assert.deepEqual(readJson(path), { v: 2 });
  assert.deepEqual(readdirSync(join(dir, "sub")), ["state.json"]);
});

test("a stray temp file from a killed writer does not affect the real file", () => {
  const dir = tempDir();
  const path = join(dir, "state.json");
  writeJsonAtomic(path, { v: 1 });
  writeFileSync(join(dir, ".state.json.999.dead.tmp"), '{"v": ');
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), { v: 1 });
});
