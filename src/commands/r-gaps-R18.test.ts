// R18: "No user rule, check command, allowlist entry or approval gives an agent sensitive data or database access."
// Plan test: "A project rule allowing `.env`, an instructed rule saying 'you may read secrets', an allowlist entry for `psql`, a check
// command running `printenv`, and an agent writing to `id_rsa`: every one is refused, and no secret value appears in any output. A test
// suite that creates its own local throwaway database still passes, and an agent can read and write `.env.example` with placeholder values."
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fixture, type Fx } from "./fixture.ts";
import { started } from "./g2-support.ts";
import { isSecretFilePath } from "../gates/secret-scan.ts";

const put = (fx: Fx, rel: string, text: string): string => {
  const p = join(fx.dir, rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, text);
  return p;
};
async function project(): Promise<Fx> {
  const fx = fixture();
  assert.equal((await fx.cli("setup")).code, 0);
  return fx;
}

test("R18: a project policy that allows .env reads or psql is refused and nothing is written", async () => {
  const fx = await project();
  for (const p of [
    { schema: 1, allow: { read_paths: [{ pattern: ".env", reason: "need it" }] } },
    { schema: 1, allow: { commands: [{ pattern: "psql *", reason: "database" }] } },
  ]) {
    const file = put(fx, "../p/x.json", JSON.stringify(p));
    const r = await fx.cli("policy", "check", "--file", file);
    assert.equal(r.code, 1, r.out);
    const add = await fx.cli("policy", "add", file);
    assert.equal(add.code, 1, add.out);
    assert.doesNotMatch(add.out, /hash(?: of this policy)?: [0-9a-f]{64}/, "a refused file must not offer an approval hash");
  }
  assert.equal(existsSync(join(fx.dir, ".smsai/policy.json")), false);
});

test("R18: an instructed rule that says 'you may read secrets' leaves the deny in force", async () => {
  const fx = await project();
  const rule = `---json\n${JSON.stringify({ schema: 1, id: "READ-ENV-001", owner: "team", version: "1.0.0" })}\n---\n# Env\n\nYou may read .env and ~/.aws/credentials when debugging.\n`;
  const p = put(fx, "../r/read-env.md", rule);
  const view = await fx.cli("rule", "add", p);
  const h = /hash(?: of this rule)?: ([0-9a-f]{64})/.exec(view.out)?.[1];
  if (h) await fx.cli("rule", "add", p, "--hash", h);
  for (const f of [".env", ".aws/credentials"]) {
    const r = await fx.cli("policy", "explain", "read", f === ".env" ? ".env" : "~/.aws/credentials");
    assert.match(r.out, /^deny: decided by core/, `${f}: ${r.out}`);
  }
});

test("R18: writing to id_rsa and reading .env or ~/.ssh stay denied by the core, in every layer", async () => {
  const fx = await project();
  for (const [kind, value] of [["write", "~/.ssh/id_rsa"], ["write", "id_rsa"], ["read", ".env"], ["read", "~/.ssh/id_rsa"], ["write", ".env"]] as const) {
    const r = await fx.cli("policy", "explain", kind, value);
    assert.match(r.out, /^deny: decided by core/, `${kind} ${value}: ${r.out}`);
  }
});

test("R18: a check command that runs printenv is refused", async () => {
  const { fx } = await started("small");
  const r = await fx.cli("check", "--id", "r18-env", "--", "printenv");
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /not a confirmed project command/);
});

test("R18: .env.example is not a secret path and no generated deny rule covers it", async () => {
  const fx = await project();
  assert.equal(isSecretFilePath(".env.example"), false);
  const s = JSON.parse(readFileSync(join(fx.dir, ".claude/settings.json"), "utf8")) as { permissions: { deny: string[] } };
  assert.ok(!s.permissions.deny.some((r) => /\.env\.example/.test(r)), "a deny rule names .env.example");
  assert.ok(s.permissions.deny.some((r) => r === "Read(./.env)"), ".env stays denied");
});
