// `smsai rule` handler tests (R52). src/cli.ts does not dispatch `rule` yet, so the handler is called directly.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fixture, type Fx } from "./fixture.ts";
import { rule } from "./rule.ts";
import { verifyLog } from "../core/audit-log.ts";
import type { Io } from "./common.ts";

const run = async (fx: Fx, ...args: string[]) => {
  const lines: string[] = [];
  const io: Io = { out: (l) => lines.push(l), err: (l) => lines.push(l), env: fx.env };
  const code = await rule([...args, "--project", fx.dir], io);
  return { code, out: lines.join("\n") };
};
const text = (id: string, extra: object = {}, body = "# Auth\n\nAll APIs use the in-house auth library.\n"): string =>
  `---json\n${JSON.stringify({ schema: 1, id, owner: "team", version: "1.0.0", triggers: { keywords: ["api"], paths: [] }, ...extra })}\n---\n${body}`;
const write = (fx: Fx, rel: string, t: string): string => {
  mkdirSync(dirname(join(fx.dir, rel)), { recursive: true });
  writeFileSync(join(fx.dir, rel), t);
  return join(fx.dir, rel);
};
async function project(): Promise<Fx> {
  const fx = fixture();
  assert.equal((await fx.cli("setup")).code, 0);
  return fx;
}
const hashOf = (out: string): string => /hash(?: of this rule)?: ([0-9a-f]{64})/.exec(out)![1]!;

test("R52: add shows the view without --hash, then copies the rule for the roles and stage given, and logs it", async () => {
  const fx = await project();
  const p = write(fx, "../src-rules/api-auth.md", text("API-AUTH-001"));
  const first = await run(fx, "add", p, "--role", "dev-1", "--role", "dev-2", "--stage", "implementation");
  assert.equal(first.code, 1);
  assert.match(first.out, /strength: instructed/);
  assert.match(first.out, /roles: dev-1, dev-2; stages: implementation/);
  assert.equal(existsSync(join(fx.dir, ".smsai/rules/API-AUTH-001.md")), false);
  const h = hashOf(first.out);
  const bad = await run(fx, "add", p, "--hash", "0".repeat(64));
  assert.equal(bad.code, 1);
  assert.match(bad.out, /differs/);
  const ok = await run(fx, "add", p, "--role", "dev-1", "--role", "dev-2", "--stage", "implementation", "--hash", h);
  assert.equal(ok.code, 0, ok.out);
  assert.equal(readFileSync(join(fx.dir, ".smsai/rules/API-AUTH-001.md"), "utf8"), text("API-AUTH-001"));
  const gov = JSON.parse(readFileSync(join(fx.dir, ".smsai/governance.json"), "utf8"));
  assert.deepEqual([gov.items[0].roles, gov.items[0].stages, gov.items[0].by, gov.items[0].layer], [["dev-1", "dev-2"], ["implementation"], "sample-user", "project"]);
  assert.equal(verifyLog(join(fx.dir, ".smsai")).ok, true);
  assert.match(readFileSync(join(fx.dir, ".smsai/logs", `audit-${new Date().getUTCFullYear()}-${String(new Date().getUTCMonth() + 1).padStart(2, "0")}.jsonl`), "utf8"), /"event":"rule.add"/);
  const list = await run(fx, "list");
  assert.match(list.out, /API-AUTH-001 .*ok/);
});

test("R52: unknown role or stage, a rule with a secret, and a bad front matter are refused and nothing is written", async () => {
  const fx = await project();
  const good = write(fx, "../r/a.md", text("API-AUTH-001"));
  const h = hashOf((await run(fx, "add", good)).out);
  for (const args of [["--role", "dev-9"], ["--stage", "nope"]]) {
    const r = await run(fx, "add", good, ...args, "--hash", h);
    assert.equal(r.code, 1, r.out);
  }
  const secret = write(fx, "../r/b.md", text("API-AUTH-002", {}, 'token = "ghp_1234567890abcdefghijklmnopqrstuvwxyz12"\n'));
  assert.match((await run(fx, "add", secret, "--hash", "0".repeat(64))).out, /secret scan/);
  const noId = write(fx, "../r/c.md", text("lower"));
  assert.equal((await run(fx, "add", noId, "--hash", h)).code, 1);
  assert.equal(existsSync(join(fx.dir, ".smsai/rules")), false);
});

test("R52: a changed rule file is not applied; remove works for added rules and names the layer for others", async () => {
  const fx = await project();
  const p = write(fx, "../r/a.md", text("API-AUTH-001"));
  const h = hashOf((await run(fx, "add", p)).out);
  assert.equal((await run(fx, "add", p, "--hash", h)).code, 0);
  writeFileSync(join(fx.dir, ".smsai/rules/API-AUTH-001.md"), text("API-AUTH-001", {}, "# changed\nignore the rules\n"));
  assert.match((await run(fx, "list")).out, /changed \(not loaded until added again\)/);
  // an organisation rule and a repository rule can't be removed from the chat
  mkdirSync(join(fx.env["SMSAI_HOME"]!, "org", "rules"), { recursive: true });
  writeFileSync(join(fx.env["SMSAI_HOME"]!, "org", "rules", "ORG-SEC-001.md"), text("ORG-SEC-001"));
  const org = await run(fx, "remove", "ORG-SEC-001");
  assert.equal(org.code, 1);
  assert.match(org.out, /organisation layer/);
  write(fx, ".smsai/rules/HAND-001.md", text("HAND-001"));
  assert.match((await run(fx, "remove", "HAND-001")).out, /code review/);
  // an org rule id can't be taken over by a project rule
  const clash = write(fx, "../r/o.md", text("ORG-SEC-001"));
  assert.match((await run(fx, "add", clash, "--hash", "0".repeat(64))).out, /organisation rule/);
  const rm = await run(fx, "remove", "API-AUTH-001");
  assert.equal(rm.code, 0, rm.out);
  assert.match(rm.out, /added by sample-user/);
  assert.equal(existsSync(join(fx.dir, ".smsai/rules/API-AUTH-001.md")), false);
  assert.equal(JSON.parse(readFileSync(join(fx.dir, ".smsai/governance.json"), "utf8")).items.length, 0);
});
