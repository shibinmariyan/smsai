// M4 item 6: the Codex adapter (a machine file, roles, skills, the Lead in AGENTS.md), its settings check and usage reader.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fixture, SAMPLE_PROJECT } from "../../commands/fixture.ts";
import { must } from "../../commands/g2-support.ts";
import { MACHINE_TOKENS, unrenderMachine, machineVars } from "../../setup/machine.ts";
import { codexConfigToml, CODEX_PROJECT_DOC_MAX_BYTES, existsOn, profileEntries } from "./config.ts";
import { runStartRefusal } from "../../commands/prerun.ts";
import { projectTrusted } from "./settings-check.ts";
import { readCodexUsage } from "./usage.ts";

const PP = { protected: ["legal"], forbidden: ["deep/secret-dir/**"], readDenied: ["vault/**"] };
const P = MACHINE_TOKENS.project;

test("profile entries: secrets by name, protected paths read-only, nothing under a missing folder that would stop Codex's sandbox", () => {
  const present = new Set(["~", "~/.ssh", "config", "deep", ".github", ".env", "vault"]);
  const e = new Map(profileEntries(PP, (r) => present.has(r)));
  assert.equal(e.get("~/.ssh"), "none");
  // a secret path that does not exist is left out: Codex's sandbox would create an empty placeholder for it
  // (smoke 211818: five empty .env* files in the project, and the run start refused the dirty tree)
  assert.equal(e.get(`${P}/.env.local`), undefined, "missing .env.local: left out");
  assert.equal(e.get("~/.aws"), undefined, "missing ~/.aws: left out, so nothing is created in the home");
  assert.equal(e.get("~/.claude/.credentials.json"), undefined, "its folder is missing: left out");
  assert.equal(e.get(`${P}/.env`), "none");
  assert.equal(e.get(`${P}/config/credentials*.json`), "none");
  assert.equal(e.get(`${P}/vault`), "none");
  assert.equal(e.get(`${P}/.smsai`), "read");
  assert.equal(e.get(`${P}/AGENTS.md`), "read");
  assert.equal(e.get(`${P}/.github/workflows`), "read", ".github exists, so the entry stays where it is");
  assert.equal(e.get(`${P}/legal`), "read");
  assert.equal(e.get(`${P}/deep/secret-dir`), "read");
  const none = new Map(profileEntries(PP, (r) => r === "~"));
  assert.equal(none.get(`${P}/.github`), "read", "a missing .github is protected whole, so .github/workflows cannot be created");
  assert.equal(none.get(`${P}/.github/workflows`), undefined);
  assert.equal(none.get(`${P}/deep`), "read");
});

test("trust: the table form and the inline form, quoted keys, other projects ignored", () => {
  assert.ok(projectTrusted('[projects."/a/b"]\ntrust_level = "trusted"\n', "/a/b"));
  assert.ok(projectTrusted("model = 'x'\n[projects.'/a/b']\n  trust_level = 'trusted' # yes\n", "/a/b"));
  assert.ok(projectTrusted('[projects]\n"/a/b" = { trust_level = "trusted" }\n', "/a/b"));
  assert.ok(!projectTrusted('[projects."/a/b"]\ntrust_level = "untrusted"\n', "/a/b"));
  assert.ok(!projectTrusted('[projects."/a/bc"]\ntrust_level = "trusted"\n', "/a/b"));
  assert.ok(!projectTrusted('[projects."/a/b"]\n[other]\ntrust_level = "trusted"\n', "/a/b"));
});

test("setup for Codex: a machine config hidden from git, roles without the Lead, skills, the Lead in AGENTS.md with consent", async () => {
  const fx = fixture(SAMPLE_PROJECT);
  must(await fx.cli("setup", "--hosts", "codex", "--consent-instructions"));
  const dir = realpathSync(fx.dir);
  const cfg = readFileSync(join(fx.dir, ".codex/config.toml"), "utf8");
  assert.ok(cfg.includes(`"${dir}/.smsai" = "read"`), "this machine's absolute paths are written");
  assert.ok(!cfg.includes("{{SMSAI_"), "no token is left");
  assert.match(cfg, /^approval_policy = "never"$/m);
  assert.match(cfg, /\[mcp_servers\.smsai\]\n(?:[^\n]*\n){0,3}default_tools_approval_mode = "approve"/);
  assert.ok(cfg.indexOf("default_permissions") < cfg.indexOf("["), "top-level keys before any table");
  const roles = readdirSync(join(fx.dir, ".codex/agents")).sort();
  assert.ok(roles.includes("smsai-architect.toml") && !roles.includes("smsai-lead.toml"), roles.join(","));
  const role = readFileSync(join(fx.dir, ".codex/agents/smsai-architect.toml"), "utf8");
  assert.match(role, /^name = "smsai-architect"$/m);
  assert.ok(!/^(tools|default_permissions|sandbox_mode)\s*=/m.test(role), "no key Codex drops a role for, or ignores (H-14, H-15)");
  assert.ok(existsSync(join(fx.dir, ".agents/skills/smsai-handoff/SKILL.md")));
  const agentsMd = readFileSync(join(fx.dir, "AGENTS.md"), "utf8");
  assert.match(agentsMd, /run every `smsai` command through the `smsai` MCP tool/);
  // Machine file: hidden from git in committed mode, and the lock holds the hash of the machine-neutral template.
  const exclude = readFileSync(join(fx.dir, ".git/info/exclude"), "utf8");
  assert.match(exclude, /^\/\.codex\/config\.toml$/m);
  assert.ok(!/^\/\.codex\/agents/m.test(exclude), "roles are committed");
  const lock = JSON.parse(readFileSync(join(fx.dir, ".smsai/generated.lock"), "utf8")) as { files: Array<{ path: string; sha256: string; machine?: boolean }> };
  const l = lock.files.find((f) => f.path === ".codex/config.toml")!;
  assert.equal(l.machine, true);
  assert.equal(l.sha256, createHash("sha256").update(unrenderMachine(cfg, machineVars(fx.dir))).digest("hex"));
  // The doctor: untrusted until the user trusts the project in their own Codex config, which SMSAI never writes.
  const d1 = await fx.cli("doctor");
  assert.match(d1.out, /codex: not enforced/);
  assert.match(d1.out, /project-not-trusted/);
  // Run start refuses too: without trust Codex applies no SMSAI profile (found 2026-12-22: the check named only the
  // Claude Code and OpenCode rules).
  const refusal = runStartRefusal({ out() {}, err() {}, env: fx.env }, fx.dir);
  assert.ok(refusal?.problems.some((p) => p.code === "project-not-trusted"), JSON.stringify(refusal));
  const codexHome = join(fx.env["HOME"]!, ".codex");
  mkdirSync(codexHome, { recursive: true });
  writeFileSync(join(codexHome, "config.toml"), `[projects.${JSON.stringify(dir)}]\ntrust_level = "trusted"\n`);
  const d2 = await fx.cli("doctor");
  assert.match(d2.out, /doctor \(codex: partly enforced\)/);
  // A hand edit stops the check; sync puts the file back (a machine file is SMSAI's alone).
  writeFileSync(join(fx.dir, ".codex/config.toml"), cfg.replace('approval_policy = "never"', 'approval_policy = "on-request"'));
  // (Through the CLI: the check renders with the home folder of the process, the fixture's.)
  assert.match((await fx.cli("doctor")).out, /config-changed/);
  must(await fx.cli("sync"));
  assert.equal(readFileSync(join(fx.dir, ".codex/config.toml"), "utf8"), cfg);
  assert.match((await fx.cli("doctor")).out, /doctor \(codex: partly enforced\)/);
  // A secret file created after setup is not hidden yet: the doctor (and so the run start) stops until sync adds it.
  assert.ok(!readFileSync(join(fx.dir, ".codex/config.toml"), "utf8").includes('/.env.local" = "none"'));
  writeFileSync(join(fx.dir, ".env.local"), "TOKEN=x\n");
  assert.match((await fx.cli("doctor")).out, /config-changed/);
  assert.ok(runStartRefusal({ out() {}, err() {}, env: fx.env }, fx.dir)?.problems.some((p) => p.code === "config-changed"));
  must(await fx.cli("sync"));
  assert.ok(readFileSync(join(fx.dir, ".codex/config.toml"), "utf8").includes('/.env.local" = "none"'));
  assert.match((await fx.cli("doctor")).out, /doctor \(codex: partly enforced\)/);
  rmSync(join(fx.dir, ".env.local"));
  must(await fx.cli("sync"));
  // Uninstall removes the machine file and the exclude line.
  must(await fx.cli("uninstall"));
  assert.ok(!existsSync(join(fx.dir, ".codex/config.toml")));
  assert.ok(!/config\.toml/.test(readFileSync(join(fx.dir, ".git/info/exclude"), "utf8")));
});

test("usage: sessions of this project only, sub-agents grouped under their root, a fork's copied records not counted twice", () => {
  const home = mkdtempSync(join(tmpdir(), "smsai-codex-home-"));
  const proj = realpathSync(mkdtempSync(join(tmpdir(), "smsai-codex-proj-")));
  try {
    const day = join(home, "sessions/2026/12/22");
    mkdirSync(day, { recursive: true });
    const meta = (id: string, cwd: string, extra: Record<string, unknown> = {}) => JSON.stringify({ type: "session_meta", payload: { id, session_id: extra["session_id"] ?? id, cwd, base_instructions: "x".repeat(100_000), ...extra } });
    const usage = (thread: string, input: number, cached: number, out: number, ts: string) => JSON.stringify({ timestamp: ts, type: "token_usage_record", payload: { thread_id: thread, response_id: `r-${thread}-${input}`, model: "gpt-6-luna", usage: { input_tokens: input, cached_input_tokens: cached, cache_write_input_tokens: 0, output_tokens: out, reasoning_output_tokens: 5 } } });
    writeFileSync(join(day, "rollout-a.jsonl"), [meta("root", proj), usage("root", 1000, 400, 50, "2026-12-22T10:00:00Z")].join("\n") + "\n");
    writeFileSync(join(day, "rollout-b.jsonl"), [meta("sub", proj, { session_id: "root", parent_thread_id: "root", agent_role: "smsai-architect" }), meta("root", proj), usage("root", 1000, 400, 50, "2026-12-22T10:00:00Z"), usage("sub", 200, 0, 20, "2026-12-22T10:01:00Z")].join("\n") + "\n");
    writeFileSync(join(day, "rollout-c.jsonl"), [meta("other", "/elsewhere"), usage("other", 9, 0, 9, "2026-12-22T10:02:00Z")].join("\n") + "\n");
    const r = readCodexUsage(proj, { codexHome: home });
    assert.ok(r.available, JSON.stringify(r));
    if (!r.available) return;
    assert.equal(r.sessions.length, 1);
    const s = r.sessions[0]!;
    assert.equal(s.sessionId, "root");
    assert.deepEqual(s.main!.tokens, { input: 600, output: 50, cacheRead: 400, cacheWrite: 0 });
    assert.equal(s.subAgents.length, 1);
    assert.equal(s.subAgents[0]!.agentId, "smsai-architect");
    assert.deepEqual(s.subAgents[0]!.tokens, { input: 200, output: 20, cacheRead: 0, cacheWrite: 0 });
    assert.equal(s.tokens.input, 800);
    assert.deepEqual(r.problems, []);
    assert.equal(readCodexUsage("/nowhere", { codexHome: home }).available, false);
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(proj, { recursive: true, force: true });
  }
});

test("the AGENTS.md budget in Codex's config leaves room for the Lead's card and the project's own instructions", () => {
  const toml = codexConfigToml({ pathPolicy: { protected: [], forbidden: [] } as never });
  assert.match(toml, new RegExp(`^project_doc_max_bytes = ${CODEX_PROJECT_DOC_MAX_BYTES}$`, "m"));
  const lead = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../../templates/agents/lead.md"), "utf8");
  // the card must stay well inside the budget: at most three quarters of it, so a project's own AGENTS.md fits too
  assert.ok(Buffer.byteLength(lead) <= CODEX_PROJECT_DOC_MAX_BYTES * 0.75, `lead.md is ${Buffer.byteLength(lead)} bytes`);
});

test("an empty file Codex left at a protected path counts as missing, so the profile and the up-to-date check do not move", () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "smsai-codex-ph-")));
  try {
    const pp = { protected: [], forbidden: [], readDenied: [] } as never;
    const reads = (): string[] => profileEntries(pp, existsOn(dir)).filter(([, a]) => a === "read").map(([p]) => p.replace(/^[^/]*\//, "")).filter((p) => p.startsWith(".github") || p.startsWith(".circleci"));
    const before = reads();
    assert.deepEqual(before, [".github", ".circleci"]);
    writeFileSync(join(dir, ".github"), ""); // the placeholders a sandboxed command leaves behind
    writeFileSync(join(dir, ".circleci"), "");
    assert.deepEqual(reads(), before);
    rmSync(join(dir, ".github"));
    mkdirSync(join(dir, ".github")); // a real folder: its protected children are named, as before
    assert.ok(reads().includes(".github/workflows"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
