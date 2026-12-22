import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isCatalogId, MESSAGES, msg } from "./messages.ts";

const here = dirname(fileURLToPath(import.meta.url));
const sources = readdirSync(here).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && f !== "messages.ts");

test("R2: every id used by runner source is in the catalog, and every catalog id is used", () => {
  const used = new Set<string>();
  for (const f of sources) {
    const text = readFileSync(join(here, f), "utf8");
    assert.doesNotMatch(text, /\bmsg\(\s*[^"\s]/, `${f}: msg() must be called with a string literal id so this test can see it`);
    for (const m of text.matchAll(/\bmsg\(\s*"([^"]+)"/g)) used.add(m[1]!);
  }
  const unknown = [...used].filter((id) => !isCatalogId(id));
  assert.deepEqual(unknown, [], "ids used but not in the catalog");
  const unused = MESSAGES.map((m) => m.id).filter((id) => !used.has(id));
  assert.deepEqual(unused, [], "catalog ids nothing uses");
});

test("R2: the catalog is well formed: unique ids, text, 'when', and placeholders match params", () => {
  const ids = MESSAGES.map((m) => m.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const m of MESSAGES) {
    assert.match(m.id, /^[a-z]+(-[a-z]+)*(\.[a-z-]+)+$|^runner\.busy$/);
    assert.ok(m.text.length > 0 && m.when.length > 0, m.id);
    const placeholders = [...m.text.matchAll(/\{(\w+)\}/g)].map((x) => x[1]!).sort();
    assert.deepEqual([...new Set(placeholders)], [...m.params].sort(), `${m.id}: placeholders differ from params`);
  }
});

test("R2: msg refuses an id that is not in the catalog and a missing parameter", () => {
  assert.throws(() => msg("not.in.catalog"), /not in the catalog/);
  assert.throws(() => msg("task.created"), /needs parameter task/);
  assert.equal(msg("task.created", { task: "T-0001" }).text.includes("T-0001"), true);
});
