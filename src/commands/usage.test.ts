import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "../test-support/tmp.ts";
import { writeJsonAtomic } from "../core/json-file.ts";
import { projectSlug } from "../usage/index.ts";
import { usageCmd } from "./usage.ts";
import type { Io } from "./common.ts";

function io() {
  const out: string[] = [];
  const err: string[] = [];
  const i: Io = { out: (l) => out.push(l), err: (l) => err.push(l), env: {} };
  return { i, out };
}

function project(budgets: unknown) {
  const dir = tempDir();
  const smsai = join(dir, ".smsai");
  cpSync(new URL("../../templates/config", import.meta.url), smsai, { recursive: true });
  writeJsonAtomic(join(smsai, "smsai.json"), { schema: 1, smsai_version: "0.1.0", requires: ">=0.1.0,<1", mode: "local", hosts: [], budgets });
  const runDir = join(smsai, "runs", "r1");
  mkdirSync(runDir, { recursive: true });
  writeJsonAtomic(join(runDir, "state.json"), { schema: 1, run: "r1", task: "t", items: [{ n: 1, name: "lld", kind: "stage", agent: "architect", status: "done", started: "2026-12-15T10:00:00Z", finished: "2026-12-15T10:05:00Z", tokens: 900 }] });
  writeJsonAtomic(join(runDir, "attempts.json"), { schema: 1, run: "r1", task: "t", tier: "standard", created: "2026-12-15T09:59:00Z", attempts: [], produced: [], routes: [], omitted: [] });
  const root = tempDir();
  const rec = join(root, projectSlug(dir));
  mkdirSync(rec);
  writeFileSync(join(rec, "s.jsonl"), JSON.stringify({ type: "assistant", timestamp: "2026-12-15T10:01:00Z", message: { id: "a", model: "claude-sonnet-5-5", usage: { input_tokens: 1000, output_tokens: 500, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } }) + "\n");
  return { dir, root, runDir };
}

test("R7: usage report prints per-stage tokens and an estimate, and --write keeps the snapshot", async () => {
  const p = project({});
  const { i, out } = io();
  assert.equal(await usageCmd(["report", "--run", "r1", "--project", p.dir, "--records-root", p.root, "--write"], i), 0);
  assert.match(out.join("\n"), /1\. lld .*input 1000, output 500/);
  assert.match(out.join("\n"), /estimated cost 0\.0070 USD/);
  assert.ok(existsSync(join(p.runDir, "usage.json")));
});

test("R7: a stage over its cap exits 1 and writes a budget.pause audit entry with --write", async () => {
  const p = project({ stages: { lld: { pause_tokens: 1000 } } });
  const { i, out } = io();
  assert.equal(await usageCmd(["report", "--run", "r1", "--project", p.dir, "--records-root", p.root, "--write"], i), 1);
  assert.match(out.join("\n"), /over the cap by 500/);
  const log = (await import("node:fs")).readdirSync(join(p.dir, ".smsai", "logs"));
  assert.ok(log.some((f) => f.startsWith("audit-")));
});

test("R7: without records the report says so; a bad budgets config is a usage error", async () => {
  const p = project({ fallback: { agent_starts_per_stage: 2 } });
  const a = io();
  assert.equal(await usageCmd(["report", "--run", "r1", "--project", p.dir, "--records-root", join(p.root, "none")], a.i), 0);
  assert.match(a.out.join("\n"), /usage: not available/);
  const bad = project({ run: { warn_tokens: 5, pause_tokens: 1 } });
  await assert.rejects(async () => usageCmd(["report", "--run", "r1", "--project", bad.dir, "--records-root", bad.root], io().i), /must not exceed/);
});

test("R7: usage estimate lists the tier's stages from recorded runs, and 'no estimate' where there are none", async () => {
  const p = project({});
  const { i, out } = io();
  assert.equal(await usageCmd(["estimate", "--tier", "standard", "--project", p.dir], i), 0);
  const text = out.join("\n");
  assert.match(text, /not a bill/);
  assert.match(text, /lld: 900 tokens \[history\]/);
  assert.match(text, /qa: no estimate/);
});

test("R7: plain usage keeps the old behaviour", async () => {
  const p = project({});
  const { i, out } = io();
  assert.equal(await usageCmd(["--project", p.dir, "--records-root", join(p.root, "none")], i), 0);
  assert.match(out.join("\n"), /not available/);
});
