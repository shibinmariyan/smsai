// Decision M1-3: developer write rules come from the source folders confirmed at `init --confirm`; everything else stays denied.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fixture, snapshot, SAMPLE_PROJECT, type Fx } from "./fixture.ts";

const allowOf = (fx: Fx): string[] => (JSON.parse(readFileSync(join(fx.dir, ".claude/settings.json"), "utf8")) as { permissions: { allow: string[] } }).permissions.allow;
const writeRules = (fx: Fx): string[] => allowOf(fx).filter((r) => /^(Edit|Write)\(/.test(r));
const hashOf = async (fx: Fx): Promise<string> => createHash("sha256").update(readFileSync(join(fx.dir, ".smsai/facts.json"))).digest("hex");
const withoutSmsai = (s: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(s).filter(([k]) => !k.startsWith(".smsai")));

test("M1-3: no developer write rule before init --confirm; folders become rules after confirm and sync; uninstall restores the tree", async () => {
  const fx = fixture({ ...SAMPLE_PROJECT, "tests/index.test.js": "import '../src/index.js';\n" });
  const before = snapshot(fx.dir);
  assert.equal((await fx.cli("setup")).code, 0);
  assert.ok(!writeRules(fx).some((r) => r.includes("(./src/")), "no source rule before the scan");
  const scan = await fx.cli("init", "--scan");
  assert.match(scan.out, /developer write folder: src\/\*\* \(from src\/index\.js/);
  assert.match(scan.out, /developer write folder: tests\/\*\*/);
  const sync1 = await fx.cli("sync");
  assert.equal(sync1.code, 0, sync1.out + sync1.err);
  assert.ok(!writeRules(fx).some((r) => /\(\.\/src\//.test(r)), "scanned but not confirmed: still no rule");
  let d = await fx.cli("doctor");
  assert.match(d.out, /developer writes come from the folders confirmed at init --confirm: facts not confirmed/);

  const c = await fx.cli("init", "--confirm", "--hash", await hashOf(fx));
  assert.equal(c.code, 0, c.out + c.err);
  assert.match(c.out, /developer write folders confirmed: src\/\*\*, tests\/\*\*/);
  d = await fx.cli("doctor");
  assert.equal(d.code, 1, "generated settings are stale until sync");
  assert.equal((await fx.cli("sync")).code, 0);
  assert.deepEqual(writeRules(fx).filter((r) => r.includes("(./src/")).sort(), ["Edit(./src/**)", "Write(./src/**)"]);
  // The QA Engineer's own paths already include tests/** and the Infra Engineer's docs/impl/**: rules are per session, not per agent (B3).
  assert.ok(writeRules(fx).includes("Edit(./tests/**)") && writeRules(fx).includes("Edit(./docs/impl/**)"));
  assert.ok(!allowOf(fx).some((r) => /^(Edit|Write)\((\.\/)?\*\*?\)$/.test(r) || r === "Edit(./**)" || r === "Write(./**)"), "a blanket rule is never generated");
  d = await fx.cli("doctor");
  assert.equal(d.code, 0, d.out);
  assert.match(d.out, /developer writes: src\/\*\*, tests\/\*\* \(confirmed at init --confirm\)/);

  // Editing the facts after confirmation withdraws the rules again (the hash no longer matches).
  const facts = JSON.parse(readFileSync(join(fx.dir, ".smsai/facts.json"), "utf8")) as { sourceFolders: unknown[] };
  facts.sourceFolders.pop();
  fx.write(".smsai/facts.json", JSON.stringify(facts, null, 2) + "\n");
  assert.equal((await fx.cli("sync")).code, 0);
  assert.ok(!writeRules(fx).some((r) => r.includes("(./src/")), "stale confirmation gives no rule");

  assert.equal((await fx.cli("uninstall")).code, 0);
  assert.ok(!existsSync(join(fx.dir, ".claude/settings.json")));
  assert.deepEqual(withoutSmsai(snapshot(fx.dir)), withoutSmsai(before));
});

test("M1-3: a hand-edited sourceFolders entry changes the hash and is checked at confirm", async () => {
  const fx = fixture(SAMPLE_PROJECT);
  await fx.cli("setup");
  await fx.cli("init", "--scan");
  const path = join(fx.dir, ".smsai/facts.json");
  const facts = JSON.parse(readFileSync(path, "utf8")) as { sourceFolders: Array<Record<string, unknown>> };
  facts.sourceFolders.push({ value: "**", status: "detected", source: "hand edit" });
  fx.write(".smsai/facts.json", JSON.stringify(facts, null, 2) + "\n");
  const bad = await fx.cli("init", "--confirm", "--hash", await hashOf(fx));
  assert.equal(bad.code, 1);
  assert.match(bad.out, /may not write/);
  facts.sourceFolders.pop();
  facts.sourceFolders.push({ value: ".github/workflows/**", status: "detected", source: "hand edit" });
  fx.write(".smsai/facts.json", JSON.stringify(facts, null, 2) + "\n");
  assert.equal((await fx.cli("init", "--confirm", "--hash", await hashOf(fx))).code, 1);
});

test("M1-3: a project with source only at the root gets no developer folder, and says so", async () => {
  const fx = fixture({ "main.py": "print('hi')\n", "helpers.py": "x = 1\n", "pyproject.toml": "[project]\nname = \"flat\"\n" });
  await fx.cli("setup");
  const scan = await fx.cli("init", "--scan");
  assert.match(scan.out, /developer write folders: none found/);
  assert.match(scan.out, /2 source file\(s\) at the project root/);
  assert.equal((await fx.cli("init", "--confirm", "--hash", await hashOf(fx))).code, 0);
  assert.equal((await fx.cli("sync")).code, 0);
  assert.ok(!writeRules(fx).some((r) => r.includes("py")), "no root rule");
  const d = await fx.cli("doctor");
  assert.match(d.out, /no source folders were confirmed/);
});
