// Plan section 8 item 7: an accepted handoff ends up in the run folder; the copies agents wrote under docs/handoffs/ go.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { moveHandoffFiles } from "./handoff-files.ts";

function setup(): { project: string; runDir: string } {
  const project = mkdtempSync(join(tmpdir(), "smsai-handoff-move-"));
  const runDir = join(project, ".smsai/runs/run-T-0001");
  mkdirSync(join(runDir, "handoffs"), { recursive: true });
  mkdirSync(join(project, "docs/handoffs"), { recursive: true });
  return { project, runDir };
}
const REL = "handoffs/lld-T-0001-att-1.json";
const untracked = (): boolean => false;

test("an accepted handoff under docs/handoffs/ moves into the run folder: the body is kept beside the record and both originals are removed", () => {
  const { project, runDir } = setup();
  writeFileSync(join(project, "docs/handoffs/lld-att-1.json"), "{}");
  writeFileSync(join(project, "docs/handoffs/lld-att-1.md"), "# body\n");
  const moved = moveHandoffFiles(project, runDir, "docs/", REL, ["docs/handoffs/lld-att-1.json", "docs/handoffs/lld-att-1.md"], untracked);
  assert.deepEqual(moved, ["docs/handoffs/lld-att-1.json", "docs/handoffs/lld-att-1.md"]);
  assert.equal(readFileSync(join(runDir, "handoffs/lld-T-0001-att-1.md"), "utf8"), "# body\n");
  assert.equal(existsSync(join(project, "docs/handoffs/lld-att-1.json")), false);
  assert.equal(existsSync(join(project, "docs/handoffs/lld-att-1.md")), false);
});

test("files outside docs/handoffs/, tracked files and symbolic links are left where they are", () => {
  const { project, runDir } = setup();
  mkdirSync(join(project, "agent-out"));
  writeFileSync(join(project, "agent-out/h.json"), "{}");
  writeFileSync(join(project, "docs/handoffs/t.json"), "{}");
  writeFileSync(join(project, "outside.md"), "x");
  symlinkSync(join(project, "outside.md"), join(project, "docs/handoffs/t.md"));
  assert.deepEqual(moveHandoffFiles(project, runDir, "docs", REL, ["agent-out/h.json", "agent-out/h.md"], untracked), []);
  assert.deepEqual(moveHandoffFiles(project, runDir, "docs", REL, ["docs/handoffs/t.json", "docs/handoffs/t.md"], (p) => p.endsWith(".json")), []);
  assert.ok(existsSync(join(project, "agent-out/h.json")));
  assert.ok(existsSync(join(project, "docs/handoffs/t.json")));
  assert.ok(existsSync(join(project, "outside.md")));
});
