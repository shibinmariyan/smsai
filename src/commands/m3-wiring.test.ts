// M3 wiring through the real CLI: `rule`, `policy`, `usage` dispatch, `approve request`, the approval view of policy files, rules and requests, doctor on budgets.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fixture, type Fx } from "./fixture.ts";
import { RUNNER_ALLOW, ASK } from "../hosts/claude-code/settings.ts";
import { verifyLog } from "../core/audit-log.ts";
import { checkScriptSupport } from "./common.ts";
import { CHECK_SCRIPTS_SUBJECT, scriptTargets, scriptsHash } from "../gates/check-scripts.ts";

const write = (fx: Fx, rel: string, v: unknown): string => {
  const p = join(fx.dir, rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, typeof v === "string" ? v : JSON.stringify(v, null, 2));
  return p;
};
async function project(): Promise<Fx> {
  const fx = fixture();
  assert.equal((await fx.cli("setup")).code, 0);
  return fx;
}
const policyFile = { schema: 1, allow: { commands: [{ pattern: "npm run e2e", reason: "end-to-end suite" }] } };

test("rule, policy and usage are dispatched, and the help lists them", async () => {
  const fx = await project();
  assert.match((await fx.cli("rule", "list")).out, /rules: 0/);
  assert.match((await fx.cli("policy", "requests")).out, /requests: 0/);
  assert.match((await fx.cli("usage", "estimate", "--tier", "small")).out, /estimate \(not a bill\)/);
  assert.equal((await fx.cli("usage", "report")).code, 2);
  const help = (await fx.cli("--help")).out;
  for (const w of ["rule add", "policy add", "approve request", "usage report", "estimate --tier"]) assert.match(help, new RegExp(w));
});

test("approve request: refused until the request was shown at its hash; then this user's approval applies and is logged", async () => {
  const fx = await project();
  const p = write(fx, "../p/e2e.json", policyFile);
  // viewing the file shows the entries and records each allow as shown
  const view = await fx.cli("approval-view", p);
  assert.equal(view.code, 0, view.out + view.err);
  assert.match(view.out, /allow\.commands: npm run e2e \[enforced, loosens/);
  const fileHash = /hash: ([0-9a-f]{64})/.exec(view.out)![1]!;
  assert.equal((await fx.cli("policy", "add", p, "--hash", fileHash)).code, 0);
  const req = JSON.parse((await fx.cli("policy", "requests", "--json")).out).requests[0] as { id: string; hash: string };

  // a request that no view showed (a different home) is refused
  const mate = fixtureEnv(fx, "mate");
  const notShown = await runWith(fx, mate, "approve", "request", req.id, "--hash", req.hash);
  assert.equal(notShown.code, 1);
  assert.match(notShown.out, /never shown/);

  assert.equal((await fx.cli("approve", "request", req.id, "--hash", "0".repeat(64))).code, 1);
  const ok = await fx.cli("approve", "request", req.id, "--hash", req.hash);
  assert.equal(ok.code, 0, ok.out + ok.err);
  assert.match((await fx.cli("policy", "explain", "command", "npm run e2e")).out, /^allow/);
  assert.match((await fx.cli("policy", "requests")).out, /approved by you/);
  assert.equal((await fx.cli("approve", "request", "R-00000000", "--hash", req.hash)).code, 1);
  assert.equal(verifyLog(join(fx.dir, ".smsai")).ok, true);
  assert.match(readFileSync(join(fx.dir, ".smsai/logs", readdirSyncOne(join(fx.dir, ".smsai/logs"))), "utf8"), /"subject":"request"/);
});

test("approval-view of a request by id shows it and records it as shown; of a rule shows its strength; a document still works", async () => {
  const fx = await project();
  const p = write(fx, "../p/e2e.json", policyFile);
  const fileHash = /hash: ([0-9a-f]{64})/.exec((await fx.cli("approval-view", p)).out)![1]!;
  await fx.cli("policy", "add", p, "--hash", fileHash);
  const req = JSON.parse((await fx.cli("policy", "requests", "--json")).out).requests[0] as { id: string; hash: string };
  const v = await fx.cli("approval-view", req.id);
  assert.equal(v.code, 0, v.out);
  assert.match(v.out, new RegExp(`smsai approve request ${req.id} --hash ${req.hash}`));
  assert.equal((await fx.cli("approval-view", "R-ffffffff")).code, 1);

  const rule = write(fx, "../r/a.md", `---json\n${JSON.stringify({ schema: 1, id: "API-AUTH-001", owner: "team", version: "1.0.0" })}\n---\n# Auth\n\nUse the in-house library.\n`);
  const rv = await fx.cli("approval-view", rule);
  assert.equal(rv.code, 0, rv.out);
  assert.match(rv.out, /strength: instructed/);

  const bad = write(fx, "../p/bad.json", { schema: 1, allow: { read_paths: [{ pattern: ".env", reason: "x" }] } });
  assert.equal((await fx.cli("approval-view", bad)).code, 1);
});

test("doctor names an invalid budgets entry; a valid one passes", async () => {
  const fx = await project();
  const f = join(fx.dir, ".smsai/smsai.json");
  const cfg = JSON.parse(readFileSync(f, "utf8"));
  writeFileSync(f, JSON.stringify({ ...cfg, budgets: { run: { warn_tokens: 10, pause_tokens: 5 } } }));
  const bad = await fx.cli("doctor");
  assert.match(bad.out, /\[budgets\] budgets\.run\.warn_tokens must not exceed pause_tokens/);
  writeFileSync(f, JSON.stringify({ ...cfg, budgets: { run: { warn_tokens: 5, pause_tokens: 10 } } }));
  assert.doesNotMatch((await fx.cli("doctor")).out, /\[budgets\]/);
});

test("host settings: decisions are on the ask list, only the read-only commands are allowed", () => {
  for (const c of ["smsai rule add", "smsai rule remove", "smsai policy add", "smsai policy remove", "smsai approve"]) assert.ok(ASK.includes(`Bash(${c}:*)`), c);
  for (const c of ["smsai usage report:*", "smsai usage estimate:*", "smsai rule list:*", "smsai policy requests:*", "smsai policy explain:*"]) assert.ok(RUNNER_ALLOW.includes(`Bash(${c})`), c);
  for (const c of ["smsai rule add", "smsai rule remove", "smsai policy add", "smsai policy remove", "smsai approve"]) assert.ok(!RUNNER_ALLOW.some((a) => a.startsWith(`Bash(${c}`)), c);
});

const readdirSyncOne = (d: string): string => readdirSync(d).filter((f) => f.endsWith(".jsonl"))[0]!;
const CLI = join(dirname(new URL(import.meta.url).pathname), "..", "cli.ts");
function fixtureEnv(fx: Fx, name: string): NodeJS.ProcessEnv {
  return { ...fx.env, SMSAI_HOME: join(fx.env["SMSAI_HOME"]!, name), SMSAI_USER: name };
}
function runWith(fx: Fx, env: NodeJS.ProcessEnv, ...args: string[]): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [CLI, ...args, "--project", fx.dir], { env, cwd: fx.dir });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    p.on("close", (code) => resolve({ code: code ?? -1, out }));
  });
}

test("plan item 10: a check command's request view lists the scripts it pins, its approval records their hash, and `approve check-scripts` needs a shown view", async () => {
  const fx = await project();
  write(fx, "package.json", { name: "x", scripts: { lint: "eslint ." } });
  const p = write(fx, "../p/gate.json", { schema: 1, check_commands: [{ name: "lint", command: "npm run lint", gate: "implementation", reason: "lint at the gate" }] });
  const fileHash = /hash: ([0-9a-f]{64})/.exec((await fx.cli("approval-view", p)).out)![1]!;
  assert.equal((await fx.cli("policy", "add", p, "--hash", fileHash)).code, 0);
  const req = JSON.parse((await fx.cli("policy", "requests", "--json")).out).requests[0] as { id: string; hash: string };
  const v = await fx.cli("approval-view", req.id);
  assert.match(v.out, /Scripts pinned \(a later change refuses the check's gate\):\n {2}package\.json#scripts\.lint: [0-9a-f]{64}/);
  assert.equal((await fx.cli("approve", "request", req.id, "--hash", req.hash)).code, 0);
  const io = { out: () => {}, err: () => {}, env: fx.env };
  const support = checkScriptSupport(io, fx.dir);
  assert.equal(support.approvedScripts(req.id, req.hash), scriptsHash(scriptTargets(fx.dir, "npm run lint")));

  const ref = `run-T-0001:${req.id}`;
  const hash = "a".repeat(64);
  assert.equal((await fx.cli("approve", "check-scripts", "not-a-ref", "--hash", hash)).code, 2);
  const unseen = await fx.cli("approve", "check-scripts", ref, "--hash", hash);
  assert.equal(unseen.code, 1);
  assert.match(unseen.out, /never shown at this hash/);
  support.shown([{ subject: CHECK_SCRIPTS_SUBJECT, ref, sha256: hash }]);
  const ok = await fx.cli("approve", "check-scripts", ref, "--hash", hash);
  assert.equal(ok.code, 0, ok.out + ok.err);
  assert.equal(support.accepted(ref, hash), true);
  assert.equal(support.accepted(ref, "b".repeat(64)), false);
  assert.equal(verifyLog(join(fx.dir, ".smsai")).ok, true);
});

test("plan item 10: a check command whose script runs a protected command is shown as refused and cannot be approved", async () => {
  const fx = await project();
  write(fx, "package.json", { name: "x", scripts: { lint: "eslint . && printenv" } });
  const p = write(fx, "../p/gate.json", { schema: 1, check_commands: [{ name: "lint", command: "npm run lint", gate: "implementation", reason: "lint at the gate" }] });
  const fileHash = /hash: ([0-9a-f]{64})/.exec((await fx.cli("approval-view", p)).out)![1]!;
  assert.equal((await fx.cli("policy", "add", p, "--hash", fileHash)).code, 0);
  const req = JSON.parse((await fx.cli("policy", "requests", "--json")).out).requests[0] as { id: string; hash: string };
  assert.match((await fx.cli("approval-view", req.id)).out, /Refused by the core protections, so it cannot be approved:\n {2}package\.json#scripts\.lint runs "printenv"/);
  const r = await fx.cli("approve", "request", req.id, "--hash", req.hash, "--json");
  assert.equal(r.code, 1);
  assert.equal(JSON.parse(r.out).message.id, "approve.check-script-protected");
});

test("approval-view upgrade shows the upgrade view without the ask-list dialog and can never apply it", async () => {
  const fx = await project();
  const v = await fx.cli("approval-view", "upgrade");
  assert.equal(v.code, 0, v.out + v.err);
  assert.match(v.out, /nothing to upgrade/);
  assert.equal((await fx.cli("approval-view", "upgrade", "--hash", "a".repeat(64))).code, 2);
  assert.equal((await fx.cli("approval-view", "upgrade", "now")).code, 2);
  assert.ok(RUNNER_ALLOW.some((r) => r.startsWith("Bash(smsai approval-view")), "approval-view runs without a dialog");
  assert.ok(ASK.includes("Bash(smsai upgrade:*)"), "the upgrade itself stays on the ask list");
});
