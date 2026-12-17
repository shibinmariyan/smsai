// R44: "A policy or host-settings change during a run stops it at the next runner call."
// Plan test: "Change `policy.json` and a generated permission file mid-run: the next runner command stops the run and names the change."
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { started } from "./g2-support.ts";

test("R44: a change to .smsai/policy.json mid-run stops the next runner command and names the change", { todo: "R44: `stage start` after .smsai/policy.json was edited mid-run succeeds (exit 0); no stop, no mention of the change" }, async () => {
  const { fx } = await started("small");
  writeFileSync(join(fx.dir, ".smsai/policy.json"), JSON.stringify({ schema: 1, deny: { write_paths: [{ pattern: "legal/**", reason: "legal owns it" }] } }));
  const r = await fx.cli("stage", "start", "lld");
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /policy/i);
});

test("R44: a change to the generated .claude/settings.json mid-run stops the next runner command and names the change", { todo: "R44: `stage start` after .claude/settings.json gained an allow rule mid-run succeeds (exit 0); no stop" }, async () => {
  const { fx } = await started("small");
  const f = join(fx.dir, ".claude/settings.json");
  const s = JSON.parse(readFileSync(f, "utf8")) as { permissions: { allow: string[] } };
  s.permissions.allow.push("Bash(npm publish:*)");
  writeFileSync(f, JSON.stringify(s, null, 2));
  const r = await fx.cli("stage", "start", "lld");
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /settings/i);
});
