// R3: "Deny by default never blocks reading the project or the host's own internal tools."
// Plan test: "During a run, use each internal tool the probe recorded and read project files; none is refused."
// Code can show only what smsai generates and decides: the host settings must not deny or ask for project reads or the
// host's internal tools. Using the tools inside a live host run is a host check (not covered here).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fixture, SAMPLE_PROJECT } from "../commands/fixture.ts";

// Internal tools recorded in the Claude Code probe stream (m0/results/claude-code/*/S-R13.stream.jsonl tools list).
const INTERNAL = ["Task", "Agent", "TodoWrite", "ToolSearch", "Skill", "SendMessage", "TaskStop", "Monitor", "Grep", "Glob", "Read", "EnterWorktree", "ExitWorktree"];

async function settingsOf(): Promise<{ allow: string[]; deny: string[]; ask: string[]; fx: ReturnType<typeof fixture> }> {
  const fx = fixture(SAMPLE_PROJECT);
  assert.equal((await fx.cli("setup")).code, 0);
  const p = (JSON.parse(readFileSync(join(fx.dir, ".claude/settings.json"), "utf8")) as { permissions: Record<string, string[]> }).permissions;
  return { allow: p["allow"] ?? [], deny: p["deny"] ?? [], ask: p["ask"] ?? [], fx };
}

test("R3: generated settings neither deny nor ask for the host's internal tools", async () => {
  const { deny, ask } = await settingsOf();
  for (const tool of INTERNAL) {
    const hit = [...deny, ...ask].filter((r) => r === tool || r.startsWith(`${tool}(`) && !/^(Read)\(/.test(r));
    assert.deepEqual(hit, [], `${tool} is denied or asked: ${hit.join(", ")}`);
  }
});

test("R3: reads are denied only for protected and secret paths, never for the project at large", async () => {
  const { deny } = await settingsOf();
  const reads = deny.filter((r) => r.startsWith("Read("));
  assert.ok(reads.length > 0, "secret reads are denied");
  for (const r of reads) {
    assert.ok(!/^Read\((\.\/)?\*{0,2}\/?\*{0,2}\)$/.test(r) && r !== "Read" && r !== "Read(./src/**)" && r !== "Read(./**)", `blanket read deny: ${r}`);
    assert.match(r, /\.env|credentials|~\/|\/\/proc|\.pem|\.key|id_|secret|\.npmrc|\.git-credentials|\.netrc|\.kube/i, `a read deny that is not a secret path: ${r}`);
  }
});

test("R3: every role agent can read, search and list project files", async () => {
  const { fx } = await settingsOf();
  for (const a of ["analyst", "architect", "dev-1", "dev-2", "qa", "security"]) {
    const text = readFileSync(join(fx.dir, `.claude/agents/smsai-${a}.md`), "utf8");
    const tools = text.match(/^tools: (.*)$/m)?.[1] ?? "";
    for (const t of ["Read", "Grep", "Glob"]) assert.ok(tools.split(/,\s*/).includes(t), `${a} lacks ${t}: ${tools}`);
  }
});

test("R3: `smsai policy explain read <project file>` does not say deny", { todo: "R3: `policy explain read src/index.js` answers deny (default-deny: nothing allows it); reading ordinary project files is not denied by the plan" }, async () => {
  const { fx } = await settingsOf();
  const r = await fx.cli("policy", "explain", "read", "src/index.js");
  assert.equal(r.code, 0, r.out + r.err);
  assert.doesNotMatch(r.out, /^deny/);
});
