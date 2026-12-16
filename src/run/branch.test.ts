import { test } from "node:test";
import assert from "node:assert/strict";
import { SLUG_MAX, slugOf } from "./branch.ts";

test("branch slug: a long request is cut at a word boundary, never inside a word", () => {
  const s = slugOf("add a greeting function that returns a friendly hello for every visitor");
  assert.ok(s.length <= SLUG_MAX, s);
  assert.equal(s, "add-a-greeting-function-that-returns-a");
  assert.ok(!s.endsWith("-"));
});

test("branch slug: a word that ends exactly at the limit is kept whole", () => {
  const text = `${"a".repeat(SLUG_MAX - 5)} word and more`;
  assert.equal(slugOf(text), `${"a".repeat(SLUG_MAX - 5)}-word`);
});

test("branch slug: one word longer than the limit is cut hard; short text is unchanged", () => {
  assert.equal(slugOf("x".repeat(SLUG_MAX + 10)), "x".repeat(SLUG_MAX));
  assert.equal(slugOf("Fix the Login bug"), "fix-the-login-bug");
});
