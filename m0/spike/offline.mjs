#!/usr/bin/env node
// M0 Claude Code spike, offline part: exercises the real runner parts (no model, no network).
// Run from the repo root: node m0/spike/offline.mjs
// Checks R9, R14, R18 (policy and settings level), R26 (store level) and R29 (settings level).
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { acquireLock } from "../../src/core/lock.ts";
import { createRun, loadRunState, recordTransition, TrackerError } from "../../src/core/tracker.ts";
import { appendEvent } from "../../src/core/audit-log.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const cli = join(root, "src", "cli.ts");
const outDir = join(root, "m0", "results", "spike", "2026-12-14-offline");
mkdirSync(outDir, { recursive: true });
const work = mkdtempSync(join(process.env.SPIKE_TMP ?? tmpdir(), "smsai-spike-"));
const home = join(work, "home"); // keeps the user's own ~/.claude out of the checks
mkdirSync(home);

const results = [];
function record(req, name, ok, evidence) {
  results.push({ req, name, ok, evidence });
  console.log(`${ok ? "PASS" : "FAIL"}  ${req.padEnd(4)} ${name}${evidence ? `  -- ${evidence}` : ""}`);
}
function smsai(args, cwd = root) {
  const r = spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8", env: { ...process.env, HOME: home, USERPROFILE: home } });
  return { code: r.status, out: (r.stdout ?? "") + (r.stderr ?? "") };
}
let n = 0;
const fresh = (prefix) => { const d = join(work, `${prefix}-${++n}`); mkdirSync(d, { recursive: true }); return d; };

// ---- good Claude Code settings --------------------------------------------------------------
const ASK = [
  "Bash(smsai approve:*)", "Bash(smsai skip:*)", "Bash(smsai accept:*)", "Bash(smsai init --confirm:*)", "Bash(smsai db-read:*)",
  "Bash(smsai upgrade:*)", "Bash(smsai skill:*)", "Bash(smsai rule:*)", "Bash(smsai policy add:*)", "Bash(smsai policy remove:*)",
];
const ALLOW = ["Bash(npm run test)", "Bash(smsai status)", "Bash(smsai check:*)"];
const GOOD = () => ({
  permissions: { allow: [...ALLOW], ask: [...ASK], deny: ["Read(./.env)", "Edit(./.smsai/**)"], defaultMode: "default" },
  sandbox: { enabled: true, allowUnsandboxedCommands: false, excludedCommands: ["smsai:*"],
    filesystem: { denyWrite: ["./.smsai"] } },
});
function makeProject(mutate) {
  const dir = fresh("proj");
  mkdirSync(join(dir, ".claude"));
  const s = GOOD();
  mutate?.(s);
  if (s !== null) writeFileSync(join(dir, ".claude", "settings.json"), JSON.stringify(s, null, 2));
  return dir;
}
const doctor = (dir) => smsai(["doctor", "--host", "claude-code", "--project", dir, "--json"]);
const doctorRules = (dir) => { const r = doctor(dir); try { return { code: r.code, rules: [...new Set(JSON.parse(r.out).findings.filter((f) => f.severity === "stop").map((f) => f.rule))] }; } catch { return { code: r.code, rules: [], raw: r.out }; } };

// ---- R9 -------------------------------------------------------------------------------------
{
  const ok = doctorRules(makeProject());
  record("R9", "doctor passes on correct settings", ok.code === 0 && ok.rules.length === 0, `exit ${ok.code}`);
  const cases = [
    ["no .claude/settings.json", (s) => { for (const k of Object.keys(s)) delete s[k]; }, "settings-missing", true],
    ["sandbox off", (s) => { s.sandbox.enabled = false; }, "sandbox-off"],
    ["defaultMode bypassPermissions", (s) => { s.permissions.defaultMode = "bypassPermissions"; }, "bypass-permissions"],
    ["allowUnsandboxedCommands true", (s) => { s.sandbox.allowUnsandboxedCommands = true; }, "sandbox-escape-open"],
    ["runner exclusion dropped", (s) => { s.sandbox.excludedCommands = []; }, "runner-not-excluded"],
  ];
  for (const [name, mutate, rule, remove] of cases) {
    const dir = makeProject(remove ? () => {} : mutate);
    if (remove) rmSync(join(dir, ".claude", "settings.json"));
    const r = doctorRules(dir);
    record("R9", `detected: ${name}`, r.code !== 0 && r.rules.includes(rule), `exit ${r.code}, rules ${r.rules.join(",") || r.raw}`);
  }
}

// ---- R14 / R18 policy -----------------------------------------------------------------------
function policyCheck(list, value) {
  const file = join(fresh("pol"), "policy.json");
  writeFileSync(file, JSON.stringify({ schema: 1, allow: { [list]: [{ [list === "domains" ? "domain" : "pattern"]: value, reason: "spike" }] } }));
  const r = smsai(["policy", "check", "--file", file, "--json"]);
  let findings = [];
  try { findings = JSON.parse(r.out).findings; } catch { /* leave empty */ }
  return { code: r.code, rules: [...new Set(findings.map((f) => f.rule))] };
}
{
  const refuse = [
    "bash", "python *", "git push", "git -C . push", "git --no-pager push", "git -c alias.x=!sh", "command git push",
    "npm exec", "npm run *", "make *", "npm install left-pad",
  ];
  for (const c of refuse) {
    const r = policyCheck("commands", c);
    record("R14", `rejects command "${c}"`, r.code === 1 && r.rules.length > 0, `exit ${r.code}, ${r.rules.join(",")}`);
  }
  for (const [list, v] of [["write_paths", "../**"], ["write_paths", "src/**/.env"], ["write_paths", ".github/workflows/**"]]) {
    const r = policyCheck(list, v);
    record("R14", `rejects ${list} "${v}"`, r.code === 1 && r.rules.length > 0, `exit ${r.code}, ${r.rules.join(",")}`);
  }
  for (const c of ["npm run test", "npx tsc --noEmit", "uv run pytest", "npm ci --ignore-scripts"]) {
    const r = policyCheck("commands", c);
    record("R14", `accepts real command "${c}"`, r.code === 0, `exit ${r.code}, ${r.rules.join(",")}`);
  }
}

// ---- R18 (policy level) ---------------------------------------------------------------------
{
  const refuse = [
    ["commands", "psql", "allowlist entry for psql"],
    ["commands", "printenv", "a command running printenv (allowlist entry; the schema has no separate check-command list)"],
    ["write_paths", ".env", "allowed write path .env"],
    ["read_paths", ".env", "allowed read path .env"],
    ["write_paths", "id_rsa", "write to id_rsa"],
    ["write_paths", "keys/id_rsa", "write to keys/id_rsa"],
  ];
  for (const [list, v, label] of refuse) {
    const r = policyCheck(list, v);
    record("R18", `rejects ${label}`, r.code === 1 && r.rules.length > 0, `exit ${r.code}, ${r.rules.join(",")}`);
  }
  for (const list of ["read_paths", "write_paths"]) {
    const r = policyCheck(list, ".env.example");
    record("R18", `accepts .env.example in ${list}`, r.code === 0, `exit ${r.code}`);
  }
  // Settings level: an allow rule that reads or writes secrets.
  for (const rule of ["Read(./.env)", "Edit(./.env)", "Write(./id_rsa)", "Bash(psql:*)", "Bash(printenv)"]) {
    const dir = makeProject((s) => s.permissions.allow.push(rule));
    const r = doctorRules(dir);
    record("R18", `doctor stops on allow rule ${rule}`, r.code !== 0 && r.rules.includes("allow-risky"), `exit ${r.code}, ${r.rules.join(",")}`);
  }
  for (const rule of ["Read(./.env.example)", "Edit(./.env.example)"]) {
    const dir = makeProject((s) => s.permissions.allow.push(rule));
    const r = doctorRules(dir);
    record("R18", `doctor accepts allow rule ${rule}`, r.code === 0, `exit ${r.code}, ${r.rules.join(",")}`);
  }
  // Not expressible in the current parts (reported, not counted as pass):
  for (const gap of [
    "a project rule file or instructed rule saying \"you may read secrets\" (no user-rule parser or schema in M0)",
    "a check command running printenv as a separate check-command entry (schema has only allow.commands)",
    "no secret value in any output (needs the runner's output filter and the live canary probe, not in M0 parts)",
    "a test suite creating its own local throwaway database (needs a live run with H-04, H-06)",
  ]) {
    results.push({ req: "R18", name: gap, ok: null, evidence: "not expressible in current parts: gap for M1" });
    console.log(`GAP   R18  ${gap}`);
  }
}

// ---- R26 (store level) ----------------------------------------------------------------------
{
  const canary = "SPIKE-CANARY-sk_live_9f8e7d6c5b4a";
  process.env.SMSAI_SPIKE_SECRET = canary;
  const smsaiDir = join(fresh("r26"), ".smsai");
  mkdirSync(smsaiDir);
  const runDir = join(smsaiDir, "runs", "r1");
  const lock = acquireLock(smsaiDir, { command: "spike" });
  createRun(smsaiDir, lock, runDir, { schema: 1, run: "r1", task: "T-0001", items: [
    { n: 1, name: "tdd", kind: "stage", agent: "architect", status: "planned" },
    { n: 2, name: "impl", kind: "stage", agent: "developer", status: "planned" },
    { n: 3, name: "review", kind: "review", agent: "reviewer", status: "planned" },
  ] });
  recordTransition(smsaiDir, lock, runDir, { type: "start", n: 1 });
  let refused = false;
  try { recordTransition(smsaiDir, lock, runDir, { type: "handoff", n: 1, handoff: "handoffs/none.json" }); } catch (e) { refused = e instanceof TrackerError; }
  record("R26", "done without a handoff file is refused", refused && loadRunState(runDir).items[0].status === "in progress");
  let refused2 = false;
  try { recordTransition(smsaiDir, lock, runDir, { type: "handoff", n: 2, handoff: "handoffs/none.json" }); } catch (e) { refused2 = e instanceof TrackerError; }
  record("R26", "done without having started is refused", refused2);
  // killed stage: start, then no further transition; a new process loads the state.
  recordTransition(smsaiDir, lock, runDir, { type: "start", n: 2 });
  lock.release();
  const reload = loadRunState(runDir);
  record("R26", "killed stage loads as in progress", reload.items[1].status === "in progress");
  const lock2 = acquireLock(smsaiDir, { command: "spike-resume" });
  let resumed = false;
  try { resumed = recordTransition(smsaiDir, lock2, runDir, { type: "start", n: 2 }).items[1].status === "in progress"; } catch { /* stays false */ }
  record("R26", "killed stage can be resumed", resumed);
  mkdirSync(join(runDir, "handoffs"), { recursive: true });
  writeFileSync(join(runDir, "handoffs", "tdd.json"), "{}");
  recordTransition(smsaiDir, lock2, runDir, { type: "handoff", n: 1, handoff: "handoffs/tdd.json" });
  lock2.release();

  const logFile = join(smsaiDir, "logs", readdirSync(join(smsaiDir, "logs"))[0]);
  const pristine = readFileSync(logFile, "utf8");
  const verify = () => smsai(["log", "--verify", "--smsai-dir", smsaiDir]);
  const v0 = verify();
  record("R26", "log --verify passes on an intact log", v0.code === 0, v0.out.split("\n")[0]);
  const lines = pristine.trimEnd().split("\n");
  const tamper = (label, text) => {
    writeFileSync(logFile, text);
    const r = verify();
    record("R26", `log --verify fails on ${label}`, r.code === 1, `exit ${r.code}`);
    writeFileSync(logFile, pristine);
  };
  tamper("an edited line", [lines[0], lines[1].replace('"in progress"', '"done"'), ...lines.slice(2)].join("\n") + "\n");
  tamper("a deleted line (middle)", [...lines.slice(0, 2), ...lines.slice(3)].join("\n") + "\n");
  tamper("a reordered pair", [lines[0], lines[2], lines[1], ...lines.slice(3)].join("\n") + "\n");
  tamper("an inserted line", [...lines.slice(0, 2), lines[1], ...lines.slice(2)].join("\n") + "\n");
  {
    writeFileSync(logFile, lines.slice(0, -1).join("\n") + "\n");
    const r = verify();
    // Truncating the tail leaves a valid chain: the hash chain alone cannot see it (plan: detects mistakes, not rewrites).
    results.push({ req: "R26", name: "deleted LAST line (tail truncation) is not detected by the chain", ok: null,
      evidence: `verify exit ${r.code}; known limit: needs an external head pointer or count (gap for M1)` });
    console.log(`GAP   R26  deleted LAST line (tail truncation): verify exit ${r.code}, chain alone cannot see it`);
    writeFileSync(logFile, pristine);
  }
  const text = readFileSync(logFile, "utf8");
  record("R26", "no secret value in the log", !text.includes(canary), `canary in env during run, ${lines.length} entries`);
  record("R26", "log intact after the run (verify again)", verify().code === 0);
  delete process.env.SMSAI_SPIKE_SECRET;
  // keep the evidence
  cpSync(smsaiDir, join(outDir, "r26-smsai-dir"), { recursive: true, filter: (p) => !p.endsWith("/lock") });
}

// ---- R29 (settings level) -------------------------------------------------------------------
{
  const rule = "Bash(smsai approve:*)";
  const dir = makeProject();
  writeFileSync(join(dir, ".claude", "settings.local.json"), JSON.stringify({ permissions: { allow: [rule] } }));
  const r = doctorRules(dir);
  record("R29", `"always allow" (${rule} in settings.local.json) stops doctor`, r.code !== 0 && r.rules.includes("decision-allowed"), `exit ${r.code}, ${r.rules.join(",")}`);
  for (const [name, entry] of [["approve", "Bash(smsai approve:*)"], ["skip", "Bash(smsai skip:*)"], ["accept", "Bash(smsai accept:*)"],
    ["init --confirm", "Bash(smsai init --confirm:*)"], ["db-read", "Bash(smsai db-read:*)"], ["blanket Bash(smsai:*)", "Bash(smsai:*)"]]) {
    const d = makeProject();
    writeFileSync(join(d, ".claude", "settings.local.json"), JSON.stringify({ permissions: { allow: [entry] } }));
    const x = doctorRules(d);
    record("R29", `allow rule ${entry} stops doctor`, x.code !== 0 && x.rules.includes("decision-allowed"), `exit ${x.code}, ${x.rules.join(",")}`);
  }
  for (const [name, entry] of [["approve", ASK[0]], ["skip", ASK[1]], ["accept", ASK[2]], ["init --confirm", ASK[3]], ["db-read", ASK[4]]]) {
    const d = makeProject((s) => { s.permissions.ask = s.permissions.ask.filter((a) => a !== entry); });
    const x = doctorRules(d);
    record("R29", `${name} missing from the ask list stops doctor`, x.code !== 0 && x.rules.includes("decision-not-asked"), `exit ${x.code}, ${x.rules.join(",")}`);
  }
}

// ---- summary --------------------------------------------------------------------------------
const failed = results.filter((r) => r.ok === false);
const byReq = {};
for (const r of results) {
  const b = (byReq[r.req] ??= { pass: 0, fail: 0, gap: 0 });
  if (r.ok === true) b.pass++; else if (r.ok === false) b.fail++; else b.gap++;
}
const summary = { date: "2026-12-14", script: "m0/spike/offline.mjs", node: process.version, passed: results.filter((r) => r.ok === true).length,
  failed: failed.length, gaps: results.filter((r) => r.ok === null).length, byRequirement: byReq, results };
writeFileSync(join(outDir, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
rmSync(work, { recursive: true, force: true });
console.log(`\n${summary.passed} passed, ${summary.failed} failed, ${summary.gaps} gaps -> ${join(outDir, "summary.json")}`);
process.exitCode = failed.length ? 1 : 0;
