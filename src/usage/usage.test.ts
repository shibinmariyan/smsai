import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, chmodSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "../test-support/tmp.ts";
import { attributeUsage, projectSlug, readClaudeCodeUsage } from "./claude-code.ts";
import { estimateCost, findPrice, loadPricing, type PricingTable } from "./pricing.ts";

function line(id: string, ts: string, model: string, u: Record<string, unknown>, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ type: "assistant", timestamp: ts, futureField: { x: 1 }, message: { id, model, usage: u, content: [] }, ...extra });
}
const U = (i: number, o: number, cr: number, cw: number) => ({ input_tokens: i, output_tokens: o, cache_read_input_tokens: cr, cache_creation_input_tokens: cw, brand_new: "x" });

function fixture() {
  const root = tempDir();
  const project = "/work/my_proj.v2";
  const dir = join(root, projectSlug(project));
  mkdirSync(join(dir, "s1", "subagents"), { recursive: true });
  writeFileSync(
    join(dir, "s1.jsonl"),
    [
      line("m1", "2026-12-15T10:00:00Z", "claude-a", U(10, 20, 100, 5)),
      line("m1", "2026-12-15T10:00:01Z", "claude-a", U(10, 20, 100, 5)), // second content block of the same message
      JSON.stringify({ type: "user", message: { content: "hi" } }),
      line("m2", "2026-12-15T10:05:00Z", "claude-a", U(1, 2, 3, 4)),
    ].join("\n") + "\n",
  );
  writeFileSync(join(dir, "s1", "subagents", "agent-ab12.jsonl"), line("s1", "2026-12-15T10:02:00Z", "claude-b", U(7, 8, 9, 10), { isSidechain: true }) + "\n");
  return { root, project, dir };
}

test("R7: slug replaces every non-alphanumeric character", () => {
  assert.equal(projectSlug("/work/my_proj.v2"), "-work-my-proj-v2");
});

test("R7: tokens per session and per sub-agent, duplicate lines of one message counted once", () => {
  const { root, project } = fixture();
  const r = readClaudeCodeUsage(project, { recordsRoot: root });
  assert.ok(r.available);
  assert.equal(r.sessions.length, 1);
  const s = r.sessions[0]!;
  assert.deepEqual(s.main?.tokens, { input: 11, output: 22, cacheRead: 103, cacheWrite: 9 });
  assert.equal(s.main?.requests.length, 2);
  assert.deepEqual(s.main?.models, ["claude-a"]);
  assert.equal(s.subAgents.length, 1);
  assert.equal(s.subAgents[0]?.agentId, "ab12");
  assert.deepEqual(s.subAgents[0]?.models, ["claude-b"]);
  assert.deepEqual(s.tokens, { input: 18, output: 30, cacheRead: 112, cacheWrite: 19 });
  assert.equal(s.main?.firstTimestamp, "2026-12-15T10:00:00Z");
  assert.equal(r.problems.length, 0);
});

test("R7: an unparseable line is counted and reported, not skipped silently", () => {
  const { root, project, dir } = fixture();
  writeFileSync(join(dir, "s2.jsonl"), line("a", "2026-12-15T11:00:00Z", "claude-a", U(1, 1, 1, 1)) + "\n{not json\n" + JSON.stringify({ type: "assistant", message: { id: "z", model: "x" } }) + "\n");
  const r = readClaudeCodeUsage(project, { recordsRoot: root });
  assert.ok(r.available);
  const kinds = r.problems.map((p) => `${p.kind}@${p.line}`);
  assert.deepEqual(kinds, ["unparsed-line@2", "missing-usage@3"]);
  assert.equal(r.sessions.find((s) => s.sessionId === "s2")?.main?.tokens.input, 1);
});

test("R7: a usage object missing a field gives unknown, not zero", () => {
  const { root, project, dir } = fixture();
  writeFileSync(join(dir, "s3.jsonl"), line("a", "2026-12-15T11:00:00Z", "claude-a", { input_tokens: 5, output_tokens: 6 }) + "\n");
  const r = readClaudeCodeUsage(project, { recordsRoot: root, sessionId: "s3" });
  assert.ok(r.available);
  assert.equal(r.sessions.length, 1);
  assert.deepEqual(r.sessions[0]?.tokens, { input: 5, output: 6, cacheRead: null, cacheWrite: null });
});

test("R7: absent records return available false with a reason", () => {
  const root = tempDir();
  const r = readClaudeCodeUsage("/nowhere/at/all", { recordsRoot: root });
  assert.equal(r.available, false);
  assert.match(r.available ? "" : r.reason, /no Claude Code session records/);
  const empty = tempDir();
  mkdirSync(join(empty, projectSlug("/p")));
  const r2 = readClaudeCodeUsage("/p", { recordsRoot: empty });
  assert.equal(r2.available, false);
});

test("R7: an unreadable folder or file is reported, not guessed", (t) => {
  if (process.getuid?.() === 0) return t.skip("root can read everything");
  const { root, project, dir } = fixture();
  const bad = join(dir, "s4.jsonl");
  writeFileSync(bad, "x");
  chmodSync(bad, 0o000);
  const r = readClaudeCodeUsage(project, { recordsRoot: root });
  assert.ok(r.available);
  assert.ok(r.problems.some((p) => p.kind === "unreadable-file" && p.file === bad));
  chmodSync(dir, 0o000);
  const r2 = readClaudeCodeUsage(project, { recordsRoot: root });
  chmodSync(dir, 0o755);
  assert.equal(r2.available, false);
});

test("R28: usage is attributed to run, stage and agent windows by timestamp", () => {
  const { root, project } = fixture();
  const r = readClaudeCodeUsage(project, { recordsRoot: root });
  const a = attributeUsage(r, [
    { id: "run", start: "2026-12-15T09:59:00Z", end: "2026-12-15T10:10:00Z" },
    { id: "stage-1", start: "2026-12-15T10:00:00Z", end: "2026-12-15T10:03:00Z" },
    { id: "agent-1", start: "2026-12-15T10:01:30Z", end: "2026-12-15T10:02:30Z" },
    { id: "later", start: "2026-12-15T12:00:00Z", end: "2026-12-15T12:01:00Z" },
  ]);
  assert.ok("windows" in a);
  const w = Object.fromEntries(a.windows.map((x) => [x.id, x]));
  assert.equal(w["run"]?.requestCount, 3);
  assert.equal(w["stage-1"]?.requestCount, 2);
  assert.deepEqual(w["agent-1"]?.byModel, { "claude-b": { input: 7, output: 8, cacheRead: 9, cacheWrite: 10 } });
  assert.equal(w["later"]?.requestCount, 0);
  assert.equal(a.unattributed.requestCount, 0);
});

test("R28: requests outside every window and without timestamps are reported separately", () => {
  const { root, project, dir } = fixture();
  writeFileSync(join(dir, "s5.jsonl"), JSON.stringify({ type: "assistant", message: { id: "n", model: "m", usage: U(1, 1, 1, 1) } }) + "\n");
  const r = readClaudeCodeUsage(project, { recordsRoot: root });
  const a = attributeUsage(r, [{ id: "w", start: "2026-12-15T10:00:00Z", end: "2026-12-15T10:00:30Z" }]);
  assert.ok("windows" in a);
  assert.equal(a.windows[0]?.requestCount, 1);
  assert.equal(a.untimed.requestCount, 1);
  assert.equal(a.unattributed.requestCount, 2);
  assert.throws(() => attributeUsage(r, [{ id: "bad", start: "2026-12-15T10:00:30Z", end: "2026-12-15T10:00:00Z" }]));
});

test("R7: attribution on a host without records says not available", () => {
  const a = attributeUsage({ available: false, reason: "none" }, []);
  assert.deepEqual(a, { available: false, reason: "none" });
});

const TABLE: PricingTable = {
  version: 1,
  currency: "USD",
  unit: "per_million_tokens",
  models: {
    "test-model": { input: 1, output: 2, cache_read: 0.5, cache_write: 3, source: "synthetic test data", as_of: "2026-01-01", verified: true },
    "unverified": { input: 1, output: 1, cache_read: 1, cache_write: 1, source: "synthetic", as_of: null, verified: false },
    "nulls": { input: null, output: null, cache_read: null, cache_write: null, source: "s", as_of: null, verified: false },
  },
};

test("R7: cost is computed from the table and labelled an estimate", () => {
  const c = estimateCost({ "test-model": { input: 1_000_000, output: 500_000, cacheRead: 2_000_000, cacheWrite: 100_000 } }, TABLE);
  assert.equal(c.label, "estimate");
  assert.equal(c.estimate, true);
  assert.equal(c.total, 1 + 1 + 1 + 0.3);
  assert.equal(c.complete, true);
  assert.equal(c.usesUnverifiedPrices, false);
});

test("R7: a model with no price or a null price makes the cost incomplete, never a guess", () => {
  const t = { input: 1000, output: 1000, cacheRead: 0, cacheWrite: 0 };
  const c = estimateCost({ "test-model": t, "ghost-model": t, nulls: t }, TABLE);
  assert.equal(c.complete, false);
  assert.equal(c.models.find((m) => m.model === "ghost-model")?.cost, null);
  assert.equal(c.models.find((m) => m.model === "nulls")?.cost, null);
  assert.equal(c.total, 0.001 + 0.002);
  assert.equal(estimateCost({ "ghost-model": t }, TABLE).total, null);
});

test("R7: unknown token categories make that model's cost incomplete; unverified prices are flagged", () => {
  const c = estimateCost({ unverified: { input: 1_000_000, output: 0, cacheRead: null, cacheWrite: 0 } }, TABLE);
  assert.equal(c.models[0]?.cost, null);
  assert.match(c.models[0]?.reason ?? "", /cache read tokens unknown/);
  const d = estimateCost({ unverified: { input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0 } }, TABLE);
  assert.equal(d.total, 1);
  assert.equal(d.usesUnverifiedPrices, true);
});

test("R7: dated model ids match their family entry, longest key wins", () => {
  const t: PricingTable = { ...TABLE, models: { ...TABLE.models, fam: TABLE.models["test-model"]!, "fam-big": TABLE.models["unverified"]! } };
  assert.equal(findPrice(t, "fam-20260101")?.key, "fam");
  assert.equal(findPrice(t, "fam-big-20260101")?.key, "fam-big");
  assert.equal(findPrice(t, "famous"), null);
});

test("R7: the shipped pricing template loads and carries only sourced prices", () => {
  const t = loadPricing();
  const entries = Object.values(t.models);
  assert.ok(entries.length > 0);
  for (const e of entries) {
    // A verified entry cites its source and date; an unverified one carries no price.
    if (e.verified) assert.ok(e.source.startsWith("https://") && e.as_of !== null);
    else assert.equal(e.input, null);
  }
  assert.equal(estimateCost({ "claude-sonnet-x": { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 } }, t).total, null);
});

test("R4: an invalid pricing file fails loudly", () => {
  const dir = tempDir();
  const p = join(dir, "p.json");
  writeFileSync(p, JSON.stringify({ version: 1, currency: "USD", unit: "per_million_tokens", models: { m: { input: "1" } } }));
  assert.throws(() => loadPricing(p), /models\.m/);
  writeFileSync(p, "{oops");
  assert.throws(() => loadPricing(p), /p\.json:1/);
});
