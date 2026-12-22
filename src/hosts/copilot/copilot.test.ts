// M4 item 7: the Copilot adapter (hook, agents, skills, MCP entry, Lead), the user settings, the settings check, usage.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fixture, SAMPLE_PROJECT } from "../../commands/fixture.ts";
import { must } from "../../commands/g2-support.ts";
import { checkCopilotSettings, missingUserSettings, writeUserSettings } from "./settings-check.ts";
import { readCopilotUsage } from "./usage.ts";

/** Run the generated hook on one event, as Copilot would: the event on stdin, the decision (if any) on stdout. */
function hook(dir: string, ev: Record<string, unknown>): { deny: string | null; code: number | null } {
  const r = spawnSync(process.execPath, [join(dir, ".github/hooks/smsai-hook.mjs"), join(dir, ".github/hooks/smsai-policy.json")], { input: JSON.stringify({ cwd: dir, ...ev }), encoding: "utf8", env: { PATH: process.env["PATH"] ?? "", COPILOT_PROJECT_DIR: dir } });
  const out = r.stdout.trim();
  return { deny: out ? (JSON.parse(out) as { permissionDecisionReason: string }).permissionDecisionReason : null, code: r.status };
}

test("setup for Copilot: hook, policy, agents, skills, the MCP entry, the Lead through AGENTS.md; the hook enforces the rules", async () => {
  const fx = fixture(SAMPLE_PROJECT);
  const refused = await fx.cli("setup", "--hosts", "copilot");
  assert.equal(refused.code, 2, refused.out + refused.err);
  assert.match(refused.err + refused.out, /not yet through its end-to-end test.*--preview-host copilot/s);
  must(await fx.cli("setup", "--hosts", "copilot", "--preview-host", "copilot", "--consent-instructions"));
  const dir = fx.dir;
  const hookJson = JSON.parse(readFileSync(join(dir, ".github/hooks/smsai.json"), "utf8")) as { hooks: { preToolUse: Array<{ bash: string }> } };
  assert.match(hookJson.hooks.preToolUse[0]!.bash, /\$COPILOT_HOOK_DIR\/smsai-hook\.mjs/);
  assert.ok(!hookJson.hooks.preToolUse[0]!.bash.includes(dir), "the committed hook names no machine path");
  const lead = readFileSync(join(dir, ".github/agents/smsai-lead.agent.md"), "utf8");
  assert.match(lead, /^name: "smsai-lead"$/m);
  assert.ok(!/^tools:/m.test(lead), "the Lead keeps the agent tool (H-19)");
  assert.ok(existsSync(join(dir, ".github/skills/smsai-handoff/SKILL.md")));
  assert.deepEqual((JSON.parse(readFileSync(join(dir, ".github/mcp.json"), "utf8")) as { mcpServers: Record<string, unknown> }).mcpServers["smsai"], { type: "local", command: "smsai", args: ["mcp"], tools: ["*"] });
  assert.match(readFileSync(join(dir, "AGENTS.md"), "utf8"), /@\.smsai\/agents\/lead\.md/);

  // The hook, run as Copilot runs it.
  assert.match(hook(dir, { toolName: "bash", toolArgs: { command: "smsai approve plan T-1 --hash x" } }).deny ?? "", /user's decision/);
  assert.match(hook(dir, { toolName: "bash", toolArgs: { command: "npm test && git rebase main" } }).deny ?? "", /git rebase/);
  assert.match(hook(dir, { toolName: "bash", toolArgs: { command: "printenv" } }).deny ?? "", /printenv/);
  assert.equal(hook(dir, { toolName: "bash", toolArgs: { command: "smsai status" } }).deny, null);
  assert.equal(hook(dir, { toolName: "bash", toolArgs: { command: "npm test" } }).deny, null);
  assert.match(hook(dir, { toolName: "create", toolArgs: { path: join(dir, ".smsai/state.json") } }).deny ?? "", /protected/);
  assert.match(hook(dir, { toolName: "edit", toolArgs: { path: ".github/hooks/smsai-policy.json" } }).deny ?? "", /protected/);
  assert.match(hook(dir, { toolName: "create", toolArgs: { path: "/etc/x" } }).deny ?? "", /inside the project/);
  assert.match(hook(dir, { toolName: "view", toolArgs: { path: ".env" } }).deny ?? "", /secrets/);
  assert.equal(hook(dir, { toolName: "view", toolArgs: { path: ".env.example" } }).deny, null);
  assert.equal(hook(dir, { toolName: "view", toolArgs: { path: "src/index.js" } }).deny, null);
  // Per agent (H-15): the analyst writes its documents, not source; apply_patch paths come from the patch text.
  const policy = JSON.parse(readFileSync(join(dir, ".github/hooks/smsai-policy.json"), "utf8")) as { agentWrites: Record<string, string[]> };
  const analystPath = policy.agentWrites["smsai-analyst"]![0]!.replace(/\*\*$/, "x.md").replace(/\*/g, "x");
  assert.equal(hook(dir, { toolName: "create", agentType: "smsai-analyst", toolArgs: { path: analystPath } }).deny, null, analystPath);
  assert.match(hook(dir, { toolName: "create", agentType: "smsai-analyst", toolArgs: { path: "src/a.js" } }).deny ?? "", /may not write src\/a\.js/);
  assert.match(hook(dir, { toolName: "apply_patch", agentType: "smsai-analyst", toolArgs: "*** Begin Patch\n*** Add File: src/b.js\n+x\n*** End Patch" }).deny ?? "", /may not write src\/b\.js/);
  assert.match(hook(dir, { toolName: "create", agentType: "someone-else", toolArgs: { path: analystPath } }).deny ?? "", /may not write/);
  // A broken event is a failed hook, which Copilot treats as a deny.
  const bad = spawnSync(process.execPath, [join(dir, ".github/hooks/smsai-hook.mjs"), join(dir, ".github/hooks/smsai-policy.json")], { input: "not json", encoding: "utf8" });
  assert.notEqual(bad.status, 0);

  // The doctor: the user settings, the trusted folder and `smsai` on the PATH are reported until they are there.
  const d1 = await fx.cli("doctor");
  assert.match(d1.out, /copilot: not enforced/);
  assert.match(d1.out, /--consent-user-settings/);
  assert.match(d1.out, /folder-not-trusted/);
});

test("user settings: SMSAI's policy is added to the user's lists, other keys and entries are kept, and a second write changes nothing", () => {
  const home = mkdtempSync(join(tmpdir(), "smsai-copilot-home-"));
  try {
    writeFileSync(join(home, "settings.json"), JSON.stringify({ banner: "never", sandbox: { userPolicy: { filesystem: { deniedPaths: ["my-secret"] }, network: { allowedHosts: ["example.com"] } } } }));
    const w = writeUserSettings(home);
    assert.ok(w.changed.length > 0);
    const s = JSON.parse(readFileSync(join(home, "settings.json"), "utf8")) as Record<string, any>;
    assert.equal(s.banner, "never");
    assert.deepEqual(s.sandbox.userPolicy.network, { allowedHosts: ["example.com"] });
    assert.ok(s.sandbox.userPolicy.filesystem.deniedPaths.includes("my-secret"));
    assert.ok(s.sandbox.userPolicy.filesystem.deniedPaths.includes(".env"));
    assert.ok(s.sandbox.userPolicy.filesystem.readonlyPaths.includes(".smsai"));
    assert.equal(s.sandbox.sandboxMcpServers, false);
    assert.equal(s.sandbox.allowBypass, false);
    assert.deepEqual(missingUserSettings(s), []);
    assert.deepEqual(writeUserSettings(home).changed, []);
    writeFileSync(join(home, "settings.json"), "{ not json");
    assert.throws(() => writeUserSettings(home), /not a JSON object/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("the settings check: enforced only with the user settings, a trusted folder and `smsai` on the PATH", () => {
  const home = mkdtempSync(join(tmpdir(), "smsai-copilot-home-"));
  const proj = realpathSync(mkdtempSync(join(tmpdir(), "smsai-copilot-proj-")));
  const bin = mkdtempSync(join(tmpdir(), "smsai-copilot-bin-"));
  try {
    const r1 = checkCopilotSettings(proj, { copilotHome: home, pathVar: bin });
    assert.equal(r1.level, "not enforced");
    assert.deepEqual(new Set(r1.findings.map((f) => f.rule)), new Set(["user-settings", "folder-not-trusted", "runner-not-on-path"]));
    writeUserSettings(home);
    writeFileSync(join(home, "config.json"), JSON.stringify({ trustedFolders: [join(proj, "..")] }));
    writeFileSync(join(bin, "smsai"), "#!/bin/sh\n");
    chmodSync(join(bin, "smsai"), 0o755);
    const r2 = checkCopilotSettings(proj, { copilotHome: home, pathVar: bin });
    assert.deepEqual(r2.findings, []);
    assert.equal(r2.level, "enforced");
  } finally {
    for (const d of [home, proj, bin]) rmSync(d, { recursive: true, force: true });
  }
});

test("usage: input without the cache, sub-agents by name, other projects left out", () => {
  const home = mkdtempSync(join(tmpdir(), "smsai-copilot-home-"));
  const proj = realpathSync(mkdtempSync(join(tmpdir(), "smsai-copilot-proj-")));
  try {
    const s = join(home, "session-state", "s1");
    mkdirSync(s, { recursive: true });
    const rec = (agentId: string | null, i: number, cr: number, cw: number, o: number) => JSON.stringify({ type: "session.usage_record", id: `u${i}-${agentId}`, timestamp: "2026-12-22T09:00:00Z", ...(agentId ? { agentId } : {}), data: { usage: { model: "gpt-6-luna", inputTokens: i, cacheReadTokens: cr, cacheWriteTokens: cw, outputTokens: o } } });
    writeFileSync(join(s, "events.jsonl"), [
      JSON.stringify({ type: "session.start", data: { sessionId: "s1", context: { cwd: proj } } }),
      rec(null, 15628, 9485, 6140, 315),
      JSON.stringify({ type: "subagent.started", agentId: "a1", data: { agentName: "smsai-architect" } }),
      rec("a1", 11877, 10752, 0, 71),
    ].join("\n") + "\n");
    const o = join(home, "session-state", "s2");
    mkdirSync(o);
    writeFileSync(join(o, "events.jsonl"), [JSON.stringify({ type: "session.start", data: { context: { cwd: "/elsewhere" } } }), rec(null, 5, 0, 0, 5)].join("\n") + "\n");
    const r = readCopilotUsage(proj, { copilotHome: home });
    assert.ok(r.available);
    if (!r.available) return;
    assert.equal(r.sessions.length, 1);
    assert.deepEqual(r.sessions[0]!.main!.tokens, { input: 3, output: 315, cacheRead: 9485, cacheWrite: 6140 });
    assert.equal(r.sessions[0]!.subAgents[0]!.agentId, "smsai-architect");
    assert.deepEqual(r.sessions[0]!.subAgents[0]!.tokens, { input: 1125, output: 71, cacheRead: 10752, cacheWrite: 0 });
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(proj, { recursive: true, force: true });
  }
});
