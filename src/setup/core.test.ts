// Unit tests for the setup core: shared-JSON entries, marked blocks and the lock file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addEntry, createdContainers, detectFormat, hasEntry, parseObject, pruneCreated, removeEntry, serialize, type Json } from "./json-merge.ts";
import { blockText, findBlock, insertBlock, removeBlock } from "./blocks.ts";
import { emptyLock, readLock, writeLock } from "./lock.ts";
import { LOCK_PATH, type LockEntry } from "./types.ts";

const added = (r: ReturnType<typeof addEntry>): LockEntry => {
  assert.ok("added" in r, JSON.stringify(r));
  return r.added;
};

test("json-merge: format is detected and kept on serialize", () => {
  const tabbed = '{\n\t"a": 1\n}';
  const f = detectFormat(tabbed);
  assert.deepEqual(f, { indent: "\t", trailingNewline: false });
  assert.equal(serialize(parseObject(tabbed, "x.json"), f), tabbed);
  assert.deepEqual(detectFormat("{}\n"), { indent: "  ", trailingNewline: true });
});

test("json-merge: a top-level value that is not an object is refused", () => {
  assert.throws(() => parseObject("[1]", "x.json"), /expected a JSON object/);
  assert.throws(() => parseObject("null", "x.json"), /expected a JSON object/);
});

test("json-merge: add into a missing list creates it and records the created containers", () => {
  const data: Json = {};
  const e = added(addEntry(data, "s.json", ["permissions", "deny"], "add", "Read(./.env)"));
  assert.deepEqual(data, { permissions: { deny: ["Read(./.env)"] } });
  assert.deepEqual(createdContainers(e), [["permissions"], ["permissions", "deny"]]);
  assert.ok(hasEntry(data, e));
  assert.ok(removeEntry(data, e));
  assert.deepEqual(pruneCreated(data, createdContainers(e)), []);
  assert.deepEqual(data, {});
});

test("json-merge: the user's own list entry is reported present and never recorded", () => {
  const data: Json = { permissions: { deny: ["Read(./.env)", "Bash(rm:*)"] } };
  assert.deepEqual(addEntry(data, "s.json", ["permissions", "deny"], "add", "Read(./.env)"), { present: true });
  const e = added(addEntry(data, "s.json", ["permissions", "deny"], "add", "Read(./secret)"));
  assert.deepEqual(createdContainers(e), [], "appending to the user's list creates nothing");
  removeEntry(data, e);
  assert.deepEqual(data, { permissions: { deny: ["Read(./.env)", "Bash(rm:*)"] } });
});

test("json-merge: a clashing user value is a conflict and is left unchanged", () => {
  const data: Json = { permissions: { defaultMode: "acceptEdits" } };
  const r = addEntry(data, "s.json", ["permissions", "defaultMode"], "set", "dontAsk");
  assert.ok("conflict" in r);
  assert.equal((data.permissions as Json).defaultMode, "acceptEdits");
  assert.ok("conflict" in addEntry({ permissions: "x" }, "s.json", ["permissions", "deny"], "add", "y"));
  assert.ok("conflict" in addEntry({ permissions: { deny: "x" } }, "s.json", ["permissions", "deny"], "add", "y"));
});

test("json-merge: an entry the user changed after setup is not removed", () => {
  const data: Json = {};
  const e = added(addEntry(data, "s.json", ["env", "X"], "set", "false"));
  (data.env as Json).X = "true";
  assert.equal(removeEntry(data, e), false);
  pruneCreated(data, createdContainers(e));
  assert.deepEqual(data, { env: { X: "true" } });
});

test("json-merge: a created container the user added to is kept", () => {
  const data: Json = {};
  const e = added(addEntry(data, "s.json", ["sandbox", "excludedCommands"], "add", "smsai:*"));
  (data.sandbox as Json).enabled = true;
  removeEntry(data, e);
  pruneCreated(data, createdContainers(e));
  assert.deepEqual(data, { sandbox: { enabled: true } });
});

test("blocks: insert then remove restores the text exactly, with and without a final newline", () => {
  for (const original of ["", "# Project\n", "# Project"]) {
    const block = blockText("instructions", "html", "@.smsai/agents/lead.md\n\n");
    const { text, leadingNewline } = insertBlock(original, block);
    const found = findBlock(text, "instructions", "html");
    assert.ok(found);
    assert.equal(found.text, "<!-- smsai:begin instructions -->\n@.smsai/agents/lead.md\n<!-- smsai:end instructions -->\n");
    assert.equal(removeBlock(text, "instructions", "html", leadingNewline), original);
  }
});

test("blocks: hash style, missing end marker, and other ids are left alone", () => {
  const t = "node_modules/\n" + blockText("local", "hash", ".smsai/");
  assert.ok(findBlock(t, "local", "hash"));
  assert.equal(findBlock(t, "local", "html"), null);
  assert.equal(findBlock(t, "other", "hash"), null);
  const broken = "# smsai:begin local\n.smsai/\n";
  assert.equal(findBlock(broken, "local", "hash"), null);
  assert.equal(removeBlock(broken, "local", "hash", false), broken);
});

test("lock: write then read round-trips; a missing lock is null; an unknown schema is refused", () => {
  const root = mkdtempSync(join(tmpdir(), "smsai-lock-"));
  assert.equal(readLock(root), null);
  mkdirSync(join(root, ".smsai"), { recursive: true });
  const lock = emptyLock("committed", ["claude-code"]);
  writeLock(root, lock);
  assert.deepEqual(readLock(root), lock);
  writeFileSync(join(root, LOCK_PATH), JSON.stringify({ schema: 2, files: [] }));
  assert.throws(() => readLock(root), /not a generated.lock this version understands/);
});
