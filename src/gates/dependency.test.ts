import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "../test-support/tmp.ts";
import {
  checkDependencies, editDistance, formatDependencyReport, interpretLookup, lookAlikes, lookupArgv, namedInDesign, parseInstallCommand, readProjectDependencies,
  type LookupResult, type LookupRunner,
} from "./dependency.ts";

const ok = (stdout: string): LookupResult => ({ exitCode: 0, stdout, stderr: "" });
const fail = (stderr: string, exitCode = 1): LookupResult => ({ exitCode, stdout: "", stderr });

/** A registry in memory: npm and pip answers for the names it knows; E404 otherwise. Never touches the network. */
function fakeRegistry(npm: Record<string, string[]> = {}, pip: Record<string, string[]> = {}): { run: LookupRunner; calls: string[][] } {
  const calls: string[][] = [];
  const run: LookupRunner = (argv) => {
    calls.push([...argv]);
    if (argv[0] === "npm") return npm[argv[2]!] ? ok(JSON.stringify(npm[argv[2]!])) : fail("npm error code E404\nnpm error 404 Not Found - GET https://registry.npmjs.org/x");
    if (argv[0] === "pip") return pip[argv[3]!] ? ok(`${argv[3]} (1)\nAvailable versions: ${pip[argv[3]!]!.join(", ")}\n`) : fail("ERROR: No matching distribution found for x");
    return fail("unexpected");
  };
  return { run, calls };
}

test("parseInstallCommand: names and exact versions per package manager; flags and non-installs are skipped", () => {
  const p = (...a: string[]) => parseInstallCommand(a);
  assert.deepEqual(p("npm", "install", "--save-dev", "left-pad@1.3.0", "@scope/pkg", "-w", "web", "lodash"), {
    ecosystem: "npm", tool: "npm",
    packages: [{ name: "left-pad", version: "1.3.0", registry: true }, { name: "@scope/pkg", registry: true }, { name: "lodash", registry: true }],
  });
  assert.equal(p("npm", "install"), null);
  assert.equal(p("npm", "ci"), null);
  assert.equal(p("yarn", "install"), null);
  assert.deepEqual(p("pnpm", "add", "zod@^3")?.packages, [{ name: "zod", version: "^3", registry: true }]);
  assert.deepEqual(p("npm", "i", "./local", "git+https://x/y.git", "foo.tgz")?.packages.map((x) => x.registry), [false, false, false]);
  assert.deepEqual(p("pip", "install", "-r", "req.txt", "requests==2.31.0", "flask>=2", "pkg[extra]"), {
    ecosystem: "pypi", tool: "pip",
    packages: [{ name: "requests", version: "2.31.0", registry: true }, { name: "flask", registry: true }, { name: "pkg", registry: true }],
  });
  assert.equal(p("pip", "install", "-r", "req.txt"), null);
  assert.equal(p("pip", "install", "."), null);
  assert.equal(p("python3", "-m", "pip", "install", "x1")?.ecosystem, "pypi");
  assert.equal(p("uv", "add", "httpx")?.packages[0]?.name, "httpx");
  assert.equal(p("uv", "pip", "install", "httpx")?.packages[0]?.name, "httpx");
  assert.equal(p("uv", "sync"), null);
  assert.equal(p("poetry", "add", "rich")?.ecosystem, "pypi");
  assert.deepEqual(p("cargo", "add", "serde@1.0.1", "-F", "derive")?.packages, [{ name: "serde", version: "1.0.1", registry: true }]);
  assert.deepEqual(p("dotnet", "add", "App.csproj", "package", "Serilog", "--version", "3.1.1")?.packages, [{ name: "Serilog", version: "3.1.1", registry: true }]);
  assert.deepEqual(p("go", "get", "github.com/x/y@v1.2.3")?.packages, [{ name: "github.com/x/y", version: "v1.2.3", registry: true }]);
  assert.deepEqual(p("composer", "require", "a/b:^2")?.packages, [{ name: "a/b", version: "^2", registry: true }]);
  assert.equal(p("git", "status"), null);
  assert.equal(p(), null);
});

test("editDistance and lookAlikes: one transposition or one letter away is flagged; exact, short and distant names are not", () => {
  assert.equal(editDistance("lodash", "lodahs"), 1);
  assert.equal(editDistance("express", "expres"), 1);
  assert.equal(editDistance("react", "reakt"), 1);
  const known = ["lodash", "express", "react", "requests", "python-dateutil"];
  assert.deepEqual(lookAlikes("npm", "lodahs", known), ["lodash"]);
  assert.deepEqual(lookAlikes("npm", "expresss", known), ["express"]);
  assert.deepEqual(lookAlikes("npm", "lodash", known), []); // itself
  assert.deepEqual(lookAlikes("npm", "reakt", known), ["react"]);
  assert.deepEqual(lookAlikes("npm", "reakts", known), ["react"]); // 6 characters: two edits are allowed
  assert.deepEqual(lookAlikes("npm", "abc", ["abd"]), []); // too short to compare
  assert.deepEqual(lookAlikes("npm", "totally-different", known), []);
  assert.deepEqual(lookAlikes("pypi", "python_dateutil", known), []); // pip treats _ and - as the same name
  assert.deepEqual(lookAlikes("pypi", "python-dateutl", known), ["python-dateutil"]);
});

test("namedInDesign: whole names only, in prose or code, scoped names and python separators", () => {
  assert.equal(namedInDesign("npm", "zod", ["We validate input with `zod` at the edge."]), true);
  assert.equal(namedInDesign("npm", "zod", ["use zod."]), true);
  assert.equal(namedInDesign("npm", "zod", ["use zod-to-json-schema"]), false);
  assert.equal(namedInDesign("npm", "lodash", ["lodash.merge is used"]), false);
  assert.equal(namedInDesign("npm", "@types/node", ["dev: @types/node@22"]), true);
  assert.equal(namedInDesign("npm", "node", ["dev: @types/node@22"]), false);
  assert.equal(namedInDesign("pypi", "python-dateutil", ["python_dateutil handles time zones"]), true);
  assert.equal(namedInDesign("npm", "Chalk", ["chalk"]), true);
  assert.equal(namedInDesign("npm", "left-pad", []), false);
});

test("interpretLookup: only a registry not-found is not-found; a network failure is unverifiable", () => {
  assert.equal(interpretLookup("npm", "x", undefined, fail("npm error code E404")).existence, "not-found");
  assert.equal(interpretLookup("npm", "x", undefined, fail("npm error code ENOTFOUND registry.npmjs.org")).existence, "unverifiable");
  assert.equal(interpretLookup("npm", "x", undefined, { exitCode: null, stdout: "", stderr: "spawn npm ENOENT" }).existence, "unverifiable");
  assert.equal(interpretLookup("pypi", "x", undefined, fail("ERROR: No matching distribution found for x")).existence, "not-found");
  assert.equal(interpretLookup("pypi", "x", undefined, fail("Connection timed out")).existence, "unverifiable");
  assert.deepEqual(interpretLookup("npm", "x", "1.0.0", ok('["1.0.0","1.1.0"]')).version, "found");
  assert.deepEqual(interpretLookup("npm", "x", "v1.1.0", ok('["1.0.0","1.1.0"]')).version, "found");
  assert.deepEqual(interpretLookup("npm", "x", "9.9.9", ok('["1.0.0"]')).version, "not-found");
  assert.deepEqual(interpretLookup("npm", "x", "^1", ok('["1.0.0"]')).version, "unchecked");
  assert.deepEqual(interpretLookup("npm", "x", "2.0.0", ok('"2.0.0"')).version, "found"); // npm prints a bare string for one version
  assert.equal(interpretLookup("pypi", "x", "2.0", ok("x (2.0)\nAvailable versions: 2.0, 1.9")).version, "found");
  assert.equal(interpretLookup("cargo", "serde", undefined, ok('serde = "1.0.200"    # A framework\nserde_json = "1"')).existence, "exists");
  assert.equal(interpretLookup("cargo", "serd", undefined, ok('serde = "1.0.200"')).existence, "not-found");
  assert.equal(interpretLookup("nuget", "Serilog", undefined, ok(JSON.stringify({ version: 2, searchResult: [{ sourceName: "nuget.org", packages: [{ id: "Serilog", latestVersion: "3" }] }] }))).existence, "exists");
  assert.equal(interpretLookup("nuget", "Nope", undefined, ok(JSON.stringify({ version: 2, searchResult: [] }))).existence, "not-found");
  assert.equal(interpretLookup("go", "github.com/x/y", undefined, fail("go: module github.com/x/y: not found")).existence, "not-found");
  assert.ok(lookupArgv("npm", "x")![0] === "npm" && lookupArgv("composer", "x") === null);
});

test("R60: a package that does not exist fails; one the registry knows and the design names passes", () => {
  const dir = tempDir("smsai-dep-");
  const reg = fakeRegistry({ zod: ["3.22.0", "3.23.8"] });
  const good = checkDependencies({ argv: ["npm", "install", "zod@3.23.8"], projectDir: dir, designTexts: ["Input validation uses zod."], run: reg.run });
  assert.equal(good.ok, true);
  assert.deepEqual(formatDependencyReport(good), []);
  const made = checkDependencies({ argv: ["npm", "install", "zod-validate-pro"], projectDir: dir, designTexts: ["the LLD uses zod-validate-pro for input"], run: reg.run });
  assert.equal(made.ok, false);
  assert.deepEqual(made.entries[0]!.refusals.map((r) => r.code), ["not-found"]);
  assert.match(formatDependencyReport(made)[0]!, /refused not-found/);
});

test("R60: a package not in the approved design is refused even if it exists", () => {
  const dir = tempDir("smsai-dep-");
  const r = checkDependencies({ argv: ["pip", "install", "requests"], projectDir: dir, designTexts: ["we use httpx"], run: fakeRegistry({}, { requests: ["2.31.0"] }).run });
  assert.equal(r.ok, false);
  assert.deepEqual(r.entries[0]!.refusals.map((x) => x.code), ["not-in-design"]);
});

test("R60: a name one character from a popular package is flagged, not refused", () => {
  const dir = tempDir("smsai-dep-");
  const r = checkDependencies({ argv: ["npm", "install", "lodahs"], projectDir: dir, designTexts: ["lodahs"], run: fakeRegistry({ lodahs: ["1.0.0"] }).run });
  assert.equal(r.ok, true);
  assert.deepEqual(r.entries[0]!.flags.map((f) => [f.code, f.similarTo]), [["look-alike", ["lodash"]]]);
  assert.match(formatDependencyReport(r)[0]!, /flagged look-alike/);
});

test("R60: a name close to one already in the project is flagged; a declared dependency is not looked up", () => {
  const dir = tempDir("smsai-dep-");
  writeFileSync(join(dir, "package.json"), JSON.stringify({ dependencies: { "my-internal-lib": "1.0.0" }, devDependencies: { vitest: "1" } }));
  assert.deepEqual(readProjectDependencies(dir).npm?.sort(), ["my-internal-lib", "vitest"]);
  const reg = fakeRegistry({ "my-internal-lb": ["1.0.0"] });
  const r = checkDependencies({ argv: ["npm", "add", "my-internal-lb", "vitest"], projectDir: dir, designTexts: ["my-internal-lb"], run: reg.run });
  assert.equal(r.entries[0]!.flags[0]?.similarTo[0], "my-internal-lib");
  assert.equal(r.entries[1]!.existing, true);
  assert.equal(reg.calls.length, 1); // vitest was not looked up
});

test("R60: a registry that cannot be reached, a path source and an ecosystem without a lookup are refused, never passed", () => {
  const dir = tempDir("smsai-dep-");
  const down: LookupRunner = () => fail("npm error code ENOTFOUND");
  assert.deepEqual(checkDependencies({ argv: ["npm", "i", "zod"], projectDir: dir, designTexts: ["zod"], run: down }).entries[0]!.refusals.map((x) => x.code), ["unverifiable"]);
  assert.deepEqual(checkDependencies({ argv: ["npm", "i", "./vendor/x"], projectDir: dir, designTexts: ["x"], run: down }).entries[0]!.refusals.map((x) => x.code), ["not-registry"]);
  assert.deepEqual(checkDependencies({ argv: ["composer", "require", "a/b"], projectDir: dir, designTexts: ["a/b"], run: down }).entries[0]!.refusals.map((x) => x.code), ["no-lookup"]);
  assert.deepEqual(checkDependencies({ argv: ["npm", "i", "zod@9.9.9"], projectDir: dir, designTexts: ["zod"], run: fakeRegistry({ zod: ["3.0.0"] }).run }).entries[0]!.refusals.map((x) => x.code), ["version-not-found"]);
});

test("a command that adds nothing passes without a lookup; the project's popular list adds names", () => {
  const dir = tempDir("smsai-dep-");
  const reg = fakeRegistry();
  const none = checkDependencies({ argv: ["npm", "ci"], projectDir: dir, designTexts: [], run: reg.run });
  assert.equal(none.ok, true);
  assert.equal(none.command, null);
  assert.equal(reg.calls.length, 0);
  mkdirSync(join(dir, ".smsai"));
  writeFileSync(join(dir, ".smsai", "popular-packages.json"), JSON.stringify({ schema: 1, npm: ["acme-widgets"] }));
  const r = checkDependencies({ argv: ["npm", "i", "acme-widgest"], projectDir: dir, designTexts: ["acme-widgest"], run: fakeRegistry({ "acme-widgest": ["1.0.0"] }).run });
  assert.deepEqual(r.entries[0]!.flags[0]?.similarTo, ["acme-widgets"]);
  writeFileSync(join(dir, ".smsai", "popular-packages.json"), JSON.stringify({ schema: 1, nope: [] }));
  assert.match(checkDependencies({ argv: ["npm", "i", "zod"], projectDir: dir, designTexts: ["zod"], run: fakeRegistry({ zod: ["1.0.0"] }).run }).problems[0]!, /unknown ecosystem nope/);
});
