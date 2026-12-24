import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "../test-support/tmp.ts";
import { knownIdFn } from "./common.ts";

test("citable ids: a document's own id and the ids in its text, plus the criteria it covers and the assumptions it declares", () => {
  const dir = tempDir("smsai-known-");
  mkdirSync(join(dir, "docs", "lld"), { recursive: true });
  const meta = { id: "LLD-000001", task: "T-0001", covers: ["AC-1", "AC-2"], assumptions: [{ id: "A-001", text: "names are strings", status: "open" }] };
  writeFileSync(join(dir, "docs", "lld", "LLD-000001.md"), `---json\n${JSON.stringify(meta, null, 2)}\n---\n# LLD-000001\n\nServes BR-PAY-001.AC1.\n`);
  const known = knownIdFn(dir);
  for (const id of ["LLD-000001", "AC-1", "AC-2", "A-001", "BR-PAY-001.AC1", "BR-PAY-001"]) assert.equal(known(id), true, id);
  for (const id of ["AC-3", "A-002", "LLD-000002", "BR-PAY-002"]) assert.equal(known(id), false, id);
});
