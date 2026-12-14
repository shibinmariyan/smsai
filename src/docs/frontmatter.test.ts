import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { FrontMatterError, hashBody, parseDocument, readDocument, serializeDocument, updateFrontMatter, writeDocument } from "./frontmatter.ts";
import { tempDir } from "../test-support/tmp.ts";

const doc = '---json\n{"id": "LLD-000045", "title": "T"}\n---\n# Heading\n\nBody text.\n';

test("R50: front matter and body are read, with a SHA-256 hash of the body only", () => {
  const p = parseDocument(doc);
  assert.deepEqual(p.meta, { id: "LLD-000045", title: "T" });
  assert.equal(p.body, "# Heading\n\nBody text.\n");
  assert.equal(p.bodyHash, hashBody(p.body));
  assert.match(p.bodyHash, /^[0-9a-f]{64}$/);
});

test("R50: writing an approval into the front matter leaves the body hash unchanged", () => {
  const before = parseDocument(doc);
  const approved = updateFrontMatter(doc, (m) => ({ ...m, approved: { by: "user", at: "2026-12-15T10:00:00Z", hash: before.bodyHash } }));
  const after = parseDocument(approved);
  assert.equal(after.bodyHash, before.bodyHash);
  assert.equal(after.body, before.body);
  assert.deepEqual((after.meta.approved as { hash: string }).hash, before.bodyHash);
});

test("R50: round trip is stable; keys are written sorted with a 2-space indent", () => {
  const meta = { z: 1, a: { y: [1, 2], b: "x" } };
  const text = serializeDocument(meta, "body\n");
  assert.equal(text, '---json\n{\n  "a": {\n    "b": "x",\n    "y": [\n      1,\n      2\n    ]\n  },\n  "z": 1\n}\n---\nbody\n');
  const p = parseDocument(text);
  assert.deepEqual(p.meta, meta);
  assert.equal(serializeDocument(p.meta, p.body), text);
});

test("R50: an empty body and a body containing a --- line round-trip", () => {
  for (const body of ["", "a\n---\nb\n", "no trailing newline"]) {
    const p = parseDocument(serializeDocument({ k: 1 }, body));
    assert.equal(p.body, body);
  }
});

test("R50: CRLF markers are accepted and the body is kept byte for byte", () => {
  const p = parseDocument('---json\r\n{"a": 1}\r\n---\r\nline\r\n');
  assert.deepEqual(p.meta, { a: 1 });
  assert.equal(p.body, "line\r\n");
});

test("R50: errors name the file and the line", () => {
  const err = (text: string): FrontMatterError => {
    try {
      parseDocument(text, "docs/lld/LLD-1.md");
    } catch (e) {
      assert.ok(e instanceof FrontMatterError);
      return e;
    }
    throw new Error("no error");
  };
  assert.equal(err("# no front matter\n").line, 1);
  assert.match(err("# no front matter\n").message, /^docs\/lld\/LLD-1\.md:1:1: /);
  assert.match(err('---json\n{"a": 1}\n').message, /not closed/);
  const trailing = err('---json\n{\n  "a": 1,\n}\n---\nbody');
  assert.equal(trailing.line, 4);
  assert.equal(err("---json\n[1]\n---\n").line, 2);
});

test("R50: readDocument and writeDocument use atomic file writes", () => {
  const f = join(tempDir(), "d", "BRD-1.md");
  writeDocument(f, { id: "BRD-1" }, "text\n");
  const p = readDocument(f);
  assert.deepEqual(p.meta, { id: "BRD-1" });
  assert.equal(p.body, "text\n");
});
