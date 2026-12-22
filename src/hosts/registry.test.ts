// M4 item 4: the host-neutral commands reach a host only through the registry, for the hosts the project was set up for.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixture, SAMPLE_PROJECT } from "../commands/fixture.ts";
import { must } from "../commands/g2-support.ts";
import { LOCK_PATH } from "../setup/types.ts";
import { DEFAULT_HOST, HOSTS, projectHosts } from "./registry.ts";

const setLockHosts = (dir: string, hosts: string[]): void => {
  const f = join(dir, LOCK_PATH);
  const lock = JSON.parse(readFileSync(f, "utf8")) as { hosts: string[] };
  lock.hosts = hosts;
  writeFileSync(f, JSON.stringify(lock, null, 2));
};

test("every host has a unique id and an adapter with the same id", () => {
  assert.equal(new Set(HOSTS.map((h) => h.id)).size, HOSTS.length);
  for (const h of HOSTS) assert.equal(h.adapter.id, h.id);
  assert.ok(HOSTS.some((h) => h.id === DEFAULT_HOST));
});

test("projectHosts: the lock's hosts; the default before setup; an unknown id is returned, never dropped", async () => {
  const fx = fixture(SAMPLE_PROJECT);
  assert.deepEqual(projectHosts(fx.dir).hosts.map((h) => h.id), [DEFAULT_HOST]);
  must(await fx.cli("setup"));
  assert.deepEqual(projectHosts(fx.dir), { hosts: [HOSTS.find((h) => h.id === DEFAULT_HOST)], unknown: [] });
  setLockHosts(fx.dir, [DEFAULT_HOST, "no-such-host"]);
  const p = projectHosts(fx.dir);
  assert.deepEqual(p.hosts.map((h) => h.id), [DEFAULT_HOST]);
  assert.deepEqual(p.unknown, ["no-such-host"]);
});

test("doctor: one line per host; an unknown host in the lock stops; --host must be known", async () => {
  const fx = fixture(SAMPLE_PROJECT);
  must(await fx.cli("setup"));
  const one = await fx.cli("doctor");
  assert.match(one.out, /^doctor \(claude-code: (enforced|not enforced)\)/m);
  const j = await fx.json<{ level: string; hosts: Array<{ host: string; level: string }> }>("doctor");
  assert.deepEqual(j.hosts.map((h) => h.host), ["claude-code"]);
  assert.equal(j.level, j.hosts[0]!.level);
  const bad = await fx.cli("doctor", "--host", "no-such-host");
  assert.equal(bad.code, 2);
  assert.match(bad.err, /unknown host "no-such-host"; known: claude-code/);
  setLockHosts(fx.dir, [DEFAULT_HOST, "no-such-host"]);
  const d = await fx.cli("doctor");
  assert.equal(d.code, 1);
  assert.match(d.out, /stop: \[hosts\] the project is set up for host "no-such-host"/);
});

test("run start refuses while the project is set up for a host this SMSAI does not know", async () => {
  const fx = fixture(SAMPLE_PROJECT);
  must(await fx.cli("setup"));
  setLockHosts(fx.dir, [DEFAULT_HOST, "no-such-host"]);
  const { runStartRefusal } = await import("../commands/prerun.ts");
  const r = runStartRefusal({ out: () => {}, err: () => {}, env: { SMSAI_HOME: join(fx.dir, ".home") }, stdin: () => "" }, fx.dir);
  assert.ok(r, "expected a refusal");
  assert.ok(JSON.stringify(r).includes("no-such-host"));
});
