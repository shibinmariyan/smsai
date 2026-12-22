// `smsai bug` handler tests (R36). src/cli.ts does not dispatch `bug` yet, so the handler is called directly.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fixture, type Fx } from "./fixture.ts";
import { bug } from "./bug.ts";
import type { Io } from "./common.ts";
import { loadTasks } from "../run/index.ts";
import { bugOfTask, loadBug } from "../bugs/index.ts";

const run = async (fx: Fx, ...args: string[]) => {
  const lines: string[] = [];
  const io: Io = { out: (l) => lines.push(l), err: (l) => lines.push(l), env: fx.env };
  let code: number;
  try {
    code = await bug([...args, "--project", fx.dir], io);
  } catch (e) {
    code = 2;
    lines.push(String((e as Error).message));
  }
  return { code, out: lines.join("\n") };
};
const NEW = ["new", "--title", "Login fails on empty password", "--severity", "high", "--step", "open login", "--step", "submit empty", "--expected", "a message", "--actual", "a 500 page"];
const idOf = (out: string): string => /id: (BUG-\d{6})/.exec(out)![1]!;
async function project(): Promise<Fx> {
  const fx = fixture();
  assert.equal((await fx.cli("setup")).code, 0);
  return fx;
}

test("new files a bug with status new; list and show read it; priority is not a filing flag", async () => {
  const fx = await project();
  const r = await run(fx, ...NEW, "--owner", "dev-1");
  assert.equal(r.code, 0);
  const id = idOf(r.out);
  assert.equal(id, "BUG-000001");
  assert.match(r.out, /No work starts until the user triages it/);
  assert.match((await run(fx, "list")).out, /BUG-000001  new  high  Login fails/);
  assert.match((await run(fx, "show", id)).out, /BUG-000001  new/);
  assert.equal((await run(fx, ...NEW, "--priority", "P1")).code, 2);
  assert.equal((await run(fx, "new", "--title", "x", "--severity", "urgent", "--expected", "a", "--actual", "b")).code, 2);
  const noStep = await run(fx, "new", "--title", "x", "--severity", "low", "--expected", "a", "--actual", "b");
  assert.equal(noStep.code, 1);
  assert.match(noStep.out, /at least one reproduction step/);
});

test("QA and Security file out-of-scope bugs as new with a suggested owner; a security bug stays local", async () => {
  const fx = await project();
  const a = await run(fx, ...NEW, "--by", "qa", "--owner", "dev-2");
  const id = idOf(a.out);
  assert.equal(loadBug({ projectDir: fx.dir, docsDir: join(fx.dir, "docs") }, id)!.meta["filed_by"], "qa");
  const s = await run(fx, ...NEW, "--by", "security", "--security");
  assert.match(s.out, /kept local/);
  assert.equal(existsSync(join(fx.dir, ".smsai/reports/bugs", `${idOf(s.out)}.md`)), true);
});

test("event: the user's events work; triage, then set priority; a wrong event is refused", async () => {
  const fx = await project();
  const id = idOf((await run(fx, ...NEW)).out);
  assert.equal((await run(fx, "event", id, "reproduced")).code, 2); // a runner event is not a command
  assert.equal((await run(fx, "event", id, "triage")).code, 0);
  const again = await run(fx, "event", id, "triage");
  assert.equal(again.code, 1);
  assert.match(again.out, /triaged; triage applies from new/);
  assert.equal((await run(fx, "set", id, "--priority", "P2", "--ticket", "PAY-3")).code, 0);
  assert.match(readFileSync(join(fx.dir, "docs/bugs", `${id}.md`), "utf8"), /"priority": "P2"/);
  assert.match((await run(fx, "check")).out, /matches the runner's record/);
});

test("fix BUG-x: refused until triaged, then creates a task linked to the bug; a second one is refused while it is open", async () => {
  const fx = await project();
  const id = idOf((await run(fx, ...NEW)).out);
  const early = await run(fx, "fix", id);
  assert.equal(early.code, 1);
  assert.match(early.out, /not triaged/);
  await run(fx, "event", id, "triage");
  const r = await run(fx, "fix", id);
  assert.equal(r.code, 0, r.out);
  const task = /task: (T-\d{4})/.exec(r.out)![1]!;
  const smsai = join(fx.dir, ".smsai");
  assert.equal(bugOfTask(smsai, task), id);
  assert.match(loadTasks(smsai).tasks.find((t) => t.id === task)!.request, /^fix BUG-000001: Login fails/);
  const second = await run(fx, "fix", id);
  assert.equal(second.code, 1);
  assert.match(second.out, /already has the open task/);
  // nothing committed names the local task id
  assert.doesNotMatch(readFileSync(join(fx.dir, "docs/bugs", `${id}.md`), "utf8"), /T-\d{4}/);
});

test("check reports an edited status (exit 1) and fix refuses the bug", async () => {
  const fx = await project();
  const id = idOf((await run(fx, ...NEW)).out);
  await run(fx, "event", id, "triage");
  const f = join(fx.dir, "docs/bugs", `${id}.md`);
  writeFile(f, readFileSync(f, "utf8").replace('"status": "triaged"', '"status": "closed"'));
  const c = await run(fx, "check");
  assert.equal(c.code, 1);
  assert.match(c.out, /status is "closed" but the runner last set "triaged"/);
  assert.match((await run(fx, "fix", id)).out, /does not match the runner's record/);
});

import { writeFileSync } from "node:fs";
const writeFile = writeFileSync;
