// Decision A1, deferred 2026-12-22 (user): the Core/module split waits until before M7, but no host adapter may add to the
// role and stage names written into code. An adapter reads agents and stages from the team config; only the Lead, which
// is the Core's own orchestrator, may be named. This test fails if an adapter names any other agent or stage.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const json = (rel: string): Record<string, unknown> => JSON.parse(readFileSync(join(ROOT, rel), "utf8")) as Record<string, unknown>;

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return sources(p);
    return f.endsWith(".ts") && !f.endsWith(".test.ts") ? [p] : [];
  });
}

test("A1 guard: host adapters name no agent or stage except the Lead; they read them from the team config", () => {
  const stages = (json("templates/config/stages.json")["stages"] as Array<{ id: string }>).map((s) => s.id);
  const agents = (json("templates/config/agents.json")["agents"] as Array<{ id: string }>).map((a) => a.id).filter((a) => a !== "lead");
  const names = [...new Set([...stages, ...agents])];
  assert.ok(names.includes("qa") && names.includes("dev-1"), "the names come from the shipped config");
  const hits: string[] = [];
  for (const file of sources(join(ROOT, "src", "hosts"))) {
    const text = readFileSync(file, "utf8");
    for (const n of names) if (new RegExp(`["'\`]${n.replace(/[-]/g, "\\-")}["'\`]`).test(text)) hits.push(`${file.slice(ROOT.length + 1)}: "${n}"`);
  }
  assert.deepEqual(hits, []);
});
