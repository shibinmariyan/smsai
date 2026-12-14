// The official TOML test suite (toml-test), TOML 1.0.0 files only: every valid file parses to the expected
// value and every invalid file is refused. Files and their source: ./toml-test/ (SOURCE.md). Plan section 6.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseTomlBytes } from "./toml.ts";

const DIR = join(fileURLToPath(new URL(".", import.meta.url)), "toml-test");
const FILES = readFileSync(join(DIR, "files-toml-1.0.0"), "utf8").split("\n").filter((l) => l.endsWith(".toml"));

interface Tagged {
  type: string;
  value: string;
}
const isTagged = (v: unknown): v is Tagged =>
  v !== null && typeof v === "object" && !Array.isArray(v) && typeof (v as Tagged).type === "string" && typeof (v as Tagged).value === "string" && Object.keys(v).length === 2;

// Date-times come back as their source text; compare them as instants or normalised text.
const normTime = (s: string): string => s.replace(" ", "T").replace("t", "T").replace("z", "Z");

function same(ours: unknown, exp: unknown): boolean {
  if (isTagged(exp)) {
    const { type, value } = exp;
    if (type === "string") return ours === value;
    if (type === "integer") return typeof ours === "bigint" ? ours === BigInt(value) : ours === Number(value);
    if (type === "float") {
      if (/nan$/.test(value)) return typeof ours === "number" && Number.isNaN(ours);
      if (/inf$/.test(value)) return ours === (value.startsWith("-") ? -Infinity : Infinity);
      return ours === Number(value);
    }
    if (type === "bool") return ours === (value === "true");
    if (type.startsWith("date") || type.startsWith("time")) {
      if (typeof ours !== "string") return false;
      const a = normTime(ours);
      const b = normTime(value);
      return a === b || (!Number.isNaN(Date.parse(a)) && Date.parse(a) === Date.parse(b));
    }
    return false;
  }
  if (Array.isArray(exp)) return Array.isArray(ours) && ours.length === exp.length && exp.every((e, i) => same(ours[i], e));
  if (exp !== null && typeof exp === "object") {
    if (ours === null || typeof ours !== "object" || Array.isArray(ours)) return false;
    const want = Object.keys(exp);
    const got = Object.keys(ours);
    return want.length === got.length && want.every((k) => same((ours as Record<string, unknown>)[k], (exp as Record<string, unknown>)[k]));
  }
  return false;
}

test("toml-test 1.0.0: the suite is present", () => {
  assert.ok(FILES.length > 700, `expected the TOML 1.0.0 file list, got ${FILES.length} files`);
});

test("toml-test 1.0.0: every valid file parses to the expected value", () => {
  const failures: string[] = [];
  for (const f of FILES.filter((x) => x.startsWith("valid/"))) {
    try {
      const got = parseTomlBytes(readFileSync(join(DIR, f)), f);
      const want: unknown = JSON.parse(readFileSync(join(DIR, f.replace(/\.toml$/, ".json")), "utf8"));
      if (!same(got, want)) failures.push(`${f}: wrong value`);
    } catch (e) {
      failures.push(`${f}: refused: ${(e as Error).message}`);
    }
  }
  assert.deepEqual(failures, []);
});

test("toml-test 1.0.0: every invalid file is refused", () => {
  const accepted: string[] = [];
  for (const f of FILES.filter((x) => x.startsWith("invalid/"))) {
    try {
      parseTomlBytes(readFileSync(join(DIR, f)), f);
      accepted.push(f);
    } catch {
      // refused, as it must be
    }
  }
  assert.deepEqual(accepted, []);
});
