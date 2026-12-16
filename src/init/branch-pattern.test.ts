import { test } from "node:test";
import assert from "node:assert/strict";
import { branchShape, detectBranchPattern } from "./branch-pattern.ts";

const pat = (names: string[], base?: string): string | null => detectBranchPattern(names, base)?.pattern ?? null;

test("branch pattern: ticket key and slug under a prefix", () => {
  assert.equal(pat(["main", "feature/PROJ-12-add-login", "feature/PROJ-15-fix-cache", "feature/PROJ-20-export-csv"], "main"), "feature/{task}-{slug}");
});

test("branch pattern: numeric task, underscore separator, no prefix", () => {
  assert.equal(pat(["123_add-login", "124_fix-cache"]), "{task}_{slug}");
  assert.equal(pat(["feature/101-add-login", "feature/102-fix-cache"]), "feature/{task}-{slug}");
});

test("branch pattern: prefix and slug only", () => {
  assert.equal(pat(["feature/add-login", "feature/fix-cache", "main"]), "feature/{slug}");
});

test("branch pattern: null when the evidence is thin or mixed", () => {
  assert.equal(pat([]), null);
  assert.equal(pat(["main"]), null);
  assert.equal(pat(["feature/PROJ-1-add-login"]), null, "one branch is not a pattern");
  assert.equal(pat(["main", "develop", "master"]), null, "long-lived names are not evidence");
  assert.equal(pat(["feature/PROJ-1-a", "bugfix/PROJ-2-b", "hotfix/x-y", "wip", "release/1.2.0"]), null, "no dominant shape");
  assert.equal(pat(["fix-login", "add-cache", "update-docs"]), null, "bare slugs say nothing about a convention");
});

test("branch pattern: one dominant prefix of two thirds is enough, the base branch is excluded", () => {
  assert.equal(pat(["trunk-x", "feature/A-1-one", "feature/A-2-two", "feature/A-3-three", "bugfix/A-4-four"], "trunk-x"), "feature/{task}-{slug}");
  assert.equal(pat(["feature/A-1-one", "feature/A-2-two", "bugfix/A-3-three"]), "feature/{task}-{slug}", "2 of 3");
  assert.equal(pat(["feature/A-1-one", "feature/A-2-two", "bugfix/A-3-three", "bugfix/A-4-four"]), null, "2 of 4");
});

test("branch shape: lower-case keys and versions are not tasks", () => {
  assert.equal(branchShape("fix/proj-12-thing"), "fix/{slug}");
  assert.equal(branchShape("release/1.2.0"), null);
  assert.equal(branchShape("feature/PROJ-12"), null);
  assert.equal(branchShape("feature/PROJ-12-Add Login"), null);
});
