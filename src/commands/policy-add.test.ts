// `smsai policy add|remove|requests|explain` tests (R52, R14, R18).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fixture, type Fx } from "./fixture.ts";
import { policy } from "./policy.ts";
import { flatten, removalHash, requestId, type PolicyFile } from "../policy/layers.ts";
import { approvalsPath, type Io } from "./common.ts";
import { verifyLog } from "../core/audit-log.ts";

const run = async (fx: Fx, env: NodeJS.ProcessEnv, ...args: string[]) => {
  const lines: string[] = [];
  const io: Io = { out: (l) => lines.push(l), err: (l) => lines.push(l), env };
  const code = await policy([...args, "--project", fx.dir], io);
  return { code, out: lines.join("\n") };
};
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
const hashOf = (out: string): string => /hash(?: of this policy)?: ([0-9a-f]{64})/.exec(out)![1]!;
const file: PolicyFile = {
  schema: 1,
  deny: { write_paths: [{ pattern: "backend/legal/**", reason: "legal owns this" }] },
  allow: { commands: [{ pattern: "npm run e2e", reason: "end-to-end suite" }] },
};
const projectPolicy = (fx: Fx): PolicyFile => JSON.parse(readFileSync(join(fx.dir, ".smsai/policy.json"), "utf8"));

test("R52: one deny and one allow: the view lists both; the deny applies at once; the allow is a request until this user approves it", async () => {
  const fx = await project();
  const p = write(fx, "../p/pay.json", file);
  const view = await run(fx, fx.env, "add", p);
  assert.equal(view.code, 1);
  assert.match(view.out, /deny\.write_paths: backend\/legal\/\*\* \[enforced, tightens/);
  assert.match(view.out, /reason: legal owns this/);
  assert.match(view.out, /allow\.commands: npm run e2e \[enforced, loosens/);
  const h = hashOf(view.out);
  const ok = await run(fx, fx.env, "add", p, "--hash", h);
  assert.equal(ok.code, 0, ok.out);
  assert.match(ok.out, /1 tightening entry applied, 1 request pending/);
  assert.equal((await run(fx, fx.env, "explain", "write", "backend/legal/a.md")).out.startsWith("deny: decided by project"), true);
  const before = await run(fx, fx.env, "explain", "command", "npm run e2e");
  assert.match(before.out, /^deny: decided by default/);
  assert.match(before.out, /pending requests/);
  // this user approves the request (what `smsai approve request` will record)
  const entry = flatten(file).find((e) => e.loosens)!;
  const ap = approvalsPath({ out() {}, err() {}, env: fx.env }, fx.dir);
  mkdirSync(dirname(ap), { recursive: true });
  writeFileSync(ap, JSON.stringify({ schema: 1, approvals: [{ subject: "request", ref: entry.id, sha256: entry.hash, task: "", by: "sample-user", at: "2026-01-01T00:00:00Z" }], shown: [] }));
  assert.match((await run(fx, fx.env, "explain", "command", "npm run e2e")).out, /^allow: decided by project/);
  assert.match((await run(fx, fx.env, "requests")).out, /approved by you/);
  // a teammate with another home has no approval
  const mate = { ...fx.env, SMSAI_HOME: join(fx.env["SMSAI_HOME"]!, "other"), SMSAI_USER: "teammate" };
  assert.match((await run(fx, mate, "explain", "command", "npm run e2e")).out, /^deny/);
  assert.match((await run(fx, mate, "requests")).out, /pending \(not applied for you\)/);
  assert.equal(verifyLog(join(fx.dir, ".smsai")).ok, true);
});

test("R52 / R14 / R18: allow .env reads, an entry with no reason, git push and a seeded secret are refused; nothing is written", async () => {
  const fx = await project();
  const cases: unknown[] = [
    { schema: 1, allow: { read_paths: [{ pattern: ".env", reason: "need it" }] } },
    { schema: 1, deny: { commands: [{ pattern: "rm -rf *" }] } },
    { schema: 1, allow: { commands: [{ pattern: "git push", reason: "ship" }] } },
    { schema: 1, allow: { commands: [{ pattern: "npm test", reason: 'token = "ghp_1234567890abcdefghijklmnopqrstuvwxyz12"' }] } },
    { schema: 1, allow: { commands: [{ pattern: "psql *", reason: "data" }] } },
  ];
  for (const [i, c] of cases.entries()) {
    const r = await run(fx, fx.env, "add", write(fx, `../p/bad${i}.json`, c), "--hash", "0".repeat(64));
    assert.equal(r.code, 1, `${i}: ${r.out}`);
    assert.match(r.out, /cannot be added/);
  }
  assert.throws(() => readFileSync(join(fx.dir, ".smsai/policy.json")));
});

test("R52: removing a deny is a request (it stays until each user approves); removing an allow is immediate; names the layer for entries it didn't add", async () => {
  const fx = await project();
  const p = write(fx, "../p/pay.json", file);
  const h = hashOf((await run(fx, fx.env, "add", p)).out);
  await run(fx, fx.env, "add", p, "--hash", h);
  // a hand-edited repository entry is not removable from the chat
  const cur = projectPolicy(fx);
  (cur.deny!.commands ??= []).push({ reason: "by hand", pattern: "make deploy" });
  writeFileSync(join(fx.dir, ".smsai/policy.json"), JSON.stringify(cur));
  const hand = flatten(cur).find((e) => e.value === "make deploy")!;
  const refused = await run(fx, fx.env, "remove", hand.id);
  assert.equal(refused.code, 1);
  assert.match(refused.out, /repository's own policy file/);
  // an organisation entry names the organisation layer
  const org: PolicyFile = { schema: 1, deny: { domains: [{ domain: "example.invalid", reason: "blocked" }] } };
  mkdirSync(join(fx.env["SMSAI_HOME"]!, "org"), { recursive: true });
  writeFileSync(join(fx.env["SMSAI_HOME"]!, "org", "policy.json"), JSON.stringify(org));
  assert.match((await run(fx, fx.env, "remove", flatten(org)[0]!.id)).out, /organisation layer/);
  // removing a deny is a loosening: the deny stays and a removal request is recorded
  const mate = { ...fx.env, SMSAI_HOME: join(fx.env["SMSAI_HOME"]!, "mate"), SMSAI_USER: "teammate" };
  const deny = flatten(file).find((e) => !e.loosens)!;
  const rm = await run(fx, mate, "remove", deny.id);
  assert.equal(rm.code, 0, rm.out);
  assert.match(rm.out, /stays in force; removal request R-[0-9a-f]{8} recorded/);
  assert.equal(flatten(projectPolicy(fx)).some((e) => e.id === deny.id), true);
  assert.match((await run(fx, mate, "explain", "write", "backend/legal/a.md")).out, /^deny: decided by project/);
  const rh = removalHash("write_paths", "backend/legal/**");
  const reqs = await run(fx, fx.env, "requests");
  assert.match(reqs.out, new RegExp(`${requestId(rh)} remove deny.write_paths.*pending \\(the deny still applies to you\\)`));
  assert.match((await run(fx, mate, "remove", deny.id)).out, /already pending/);
  // only a user whose own approvals file holds the removal request has the deny ignored
  const ap = approvalsPath({ out() {}, err() {}, env: mate }, fx.dir);
  mkdirSync(dirname(ap), { recursive: true });
  writeFileSync(ap, JSON.stringify({ schema: 1, approvals: [{ subject: "request", ref: requestId(rh), sha256: rh, task: "", by: "teammate", at: "2026-01-01T00:00:00Z" }], shown: [] }));
  assert.match((await run(fx, mate, "explain", "write", "backend/legal/a.md")).out, /^deny: decided by default/);
  assert.match((await run(fx, fx.env, "explain", "write", "backend/legal/a.md")).out, /^deny: decided by project/);
  assert.match((await run(fx, mate, "requests")).out, /approved by you \(the deny is ignored for you\)/);
  // an allow added from the chat is a tightening to remove: it goes at once, and the audit says which case happened
  const allow = flatten(file).find((e) => e.loosens)!;
  const rm2 = await run(fx, mate, "remove", allow.id);
  assert.equal(rm2.code, 0, rm2.out);
  assert.match(rm2.out, /added by sample-user/);
  assert.equal(flatten(projectPolicy(fx)).some((e) => e.id === allow.id), false);
  const log = readFileSync(join(fx.dir, ".smsai/logs", require_log(fx)), "utf8");
  assert.match(log, /"event":"policy.remove-request"/);
  assert.match(log, /"case":"loosening-request"/);
  assert.match(log, /"case":"tightening-immediate"/);
  assert.match(log, /"added_by":"sample-user"/);
  assert.match(log, /"removed_by":"teammate"/);
});

function require_log(fx: Fx): string {
  const d = new Date();
  return `audit-${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}.jsonl`;
}
