import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "../test-support/tmp.ts";
import { PLANNED_SKILLS, cardSkillNames, checkContent } from "./content.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const copy = (): string => {
  const dir = tempDir();
  cpSync(join(ROOT, "templates"), join(dir, "templates"), { recursive: true });
  return dir;
};

test("R2: the shipped agent cards and document templates have no problems", () => {
  assert.deepEqual(checkContent(ROOT), []);
});

test("a missing card is reported", () => {
  const dir = copy();
  rmSync(join(dir, "templates", "agents", "qa.md"));
  assert.match(checkContent(dir).map((p) => p.message).join("\n"), /agent "qa" has no card/);
});

test("a card whose front matter id does not match its file name is reported", () => {
  const dir = copy();
  const f = join(dir, "templates", "agents", "dev-2.md");
  writeFileSync(f, readFileSync(f, "utf8").replace('"id": "dev-2"', '"id": "dev-1"'));
  assert.match(checkContent(dir).map((p) => p.message).join("\n"), /expected "dev-2"/);
});

test("a card that does not parse is reported", () => {
  const dir = copy();
  writeFileSync(join(dir, "templates", "agents", "lead.md"), "no front matter\n");
  assert.equal(checkContent(dir).some((p) => p.file.endsWith("lead.md")), true);
});

test("an approved template without a Risks heading is reported", () => {
  const dir = copy();
  const f = join(dir, "templates", "docs", "BRD.md");
  writeFileSync(f, readFileSync(f, "utf8").replace("## Risks", "## Dangers"));
  assert.match(checkContent(dir).map((p) => p.message).join("\n"), /missing heading "Risks"/);
});

test("R32: an LLD template whose tests heading is renamed fails the traceability check", () => {
  const dir = copy();
  const f = join(dir, "templates", "docs", "LLD.md");
  writeFileSync(f, readFileSync(f, "utf8").replace("## Planned tests", "## Checks"));
  assert.match(checkContent(dir).map((p) => p.message).join("\n"), /traceability gate does not see a planned test/);
});

test("a missing template is reported", () => {
  const dir = copy();
  rmSync(join(dir, "templates", "docs", "SEC.md"));
  assert.match(checkContent(dir).map((p) => p.message).join("\n"), /no template for document type SEC/);
});

test("R2: a catalog message with no Lead instruction is reported", () => {
  const dir = copy();
  const f = join(dir, "templates", "agents", "lead.md");
  writeFileSync(f, readFileSync(f, "utf8").replace("`status.idle`", "`status.idle-gone`"));
  const text = checkContent(dir).map((p) => p.message).join("\n");
  assert.match(text, /catalog message status\.idle has no instruction/);
  assert.match(text, /names status\.idle-gone, which is not in the message catalog/);
});

test("S6: a skill named on a card that does not exist is reported; planned skills and families are accepted", () => {
  const dir = copy();
  const f = join(dir, "templates", "agents", "qa.md");
  writeFileSync(f, readFileSync(f, "utf8").replace("`bug-report`", "`bug-reprt`, `nosuch-*`"));
  const msgs = checkContent(dir).map((p) => p.message).join("\n");
  assert.match(msgs, /skill `bug-reprt`, which is not in templates\/skills/);
  assert.match(msgs, /family `nosuch-\*`/);
  assert.doesNotMatch(msgs, /ml-in-apps|ui-styling|`stack-\*`/);
});

test("S6: a removed skill folder is reported against every card that names it", () => {
  const dir = copy();
  rmSync(join(dir, "templates", "skills", "handoff"), { recursive: true });
  assert.equal(checkContent(dir).filter((p) => /skill `handoff`/.test(p.message)).length, 9);
});

test("S6: cardSkillNames reads only the Skills section", () => {
  assert.deepEqual(cardSkillNames("## Other\n\n`x-y`\n\n## Skills\n\n`a`, `stack-*` and `b`.\n\n## Next\n`c`\n"), ["a", "stack-*", "b"]);
});

test("S6: PLANNED_SKILLS lists no skill that already ships", () => {
  for (const n of PLANNED_SKILLS) assert.equal(existsSync(join(ROOT, "templates", "skills", n)), false, `${n} ships now; remove it from PLANNED_SKILLS`);
});

test("the Lead single-quotes every smsai commit value (gate 2026-12-24-js-092729: unquoted parentheses were refused)", () => {
  const lead = readFileSync(join(ROOT, "templates", "agents", "lead.md"), "utf8");
  assert.match(lead, /smsai commit --title '<PR title>' --summary '<summary>' --test '<test notes>'/);
  for (const line of lead.split("\n").filter((l) => l.includes("run `smsai commit"))) {
    assert.match(line, /--title '|the same way as for `handoff\.cleared`/, line);
  }
});
