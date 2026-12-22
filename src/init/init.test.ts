import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tempDir } from "../test-support/tmp.ts";
import { buildCodeMap, findCycles, jsImports, pyImports } from "./codemap.ts";
import { codeMapSummary, runInitScan } from "./facts.ts";
import { indexProject, isP1Path, nodeIO, type ScanIO } from "./files.ts";
import { scanProject, type Fact, type InitFacts } from "./scan.ts";

function project(files: Record<string, string>): string {
  const root = tempDir("smsai-init-");
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), text);
  }
  return root;
}

/** The real IO, recording every file opened, every folder listed and every git command. */
function recordingIO(): ScanIO & { opened: string[]; listed: string[]; gitCalls: string[][] } {
  const rec = { opened: [] as string[], listed: [] as string[], gitCalls: [] as string[][] };
  return {
    ...rec,
    readDir(abs) {
      rec.listed.push(abs);
      return nodeIO.readDir(abs);
    },
    readText(abs, max) {
      rec.opened.push(abs);
      return nodeIO.readText(abs, max);
    },
    git(cwd, args) {
      rec.gitCalls.push(args);
      return nodeIO.git(cwd, args);
    },
  };
}

const find = <T>(list: Array<Fact<T>>, pred: (v: T) => boolean) => list.find((f) => pred(f.value));

const TS_PROJECT = {
  "package.json": JSON.stringify({
    name: "demo",
    main: "dist/index.js",
    bin: { demo: "dist/cli.js" },
    scripts: { build: "tsc -p tsconfig.build.json", lint: "eslint .", typecheck: "tsc --noEmit", test: "node --test", "test:e2e": "playwright test", start: "node dist/index.js", pretest: "x" },
    devDependencies: { typescript: "5", vitest: "1" },
  }),
  "tsconfig.json": "{}",
  "package-lock.json": "{}",
  "src/index.ts": "import { a } from './a.ts';\nimport fs from 'node:fs';\nimport x from '@scope/pkg/sub';\nexport * from './b.js';\n",
  "src/a.ts": "import { b } from './b.js';\nexport const a = 1;\n",
  "src/b.ts": "import './a.ts';\nexport const b = require('./c');\n",
  "src/c.js": "module.exports = 1;\n",
  "src/cli.ts": "const m = await import('./a.ts');\nconst n = await import(name);\n",
  "src/a.test.ts": "import './a.ts';\n",
  "Dockerfile": "FROM node\n",
  "docker-compose.yml": "services: {}\n",
  ".github/workflows/ci.yml": "on:\n  push:\n    branches: [main, 'release/*']\n  pull_request:\n    branches:\n      - develop\n",
  ".github/pull_request_template.md": "# PR\n",
  "AGENTS.md": "# a\n",
  "CLAUDE.md": "# c\n",
  ".github/copilot-instructions.md": "# x\n",
  ".env.example": "KEY=\n",
  "db/migrations/001.sql": "select 1;\n",
};

test("R24: the scan of a TS project gives detected facts, each with its source file", () => {
  const root = project(TS_PROJECT);
  const facts = scanProject({ root });
  assert.equal(find(facts.stacks, (s) => s.id === "typescript")?.source, "tsconfig.json");
  assert.equal(find(facts.stacks, (s) => s.id === "typescript")?.value.stackSkill, true);
  assert.equal(find(facts.packageManagers, (p) => p === "npm")?.source, "package-lock.json");
  const cmd = (kind: string) => facts.commands.filter((c) => c.value.kind === kind).map((c) => c.value.command);
  assert.deepEqual(cmd("build"), ["npm run build"]);
  assert.deepEqual(cmd("lint"), ["npm run lint"]);
  assert.deepEqual(cmd("typecheck"), ["npm run typecheck"]);
  assert.deepEqual(cmd("test").sort(), ["npm run test", "npm run test:e2e"]);
  assert.ok(facts.commands.every((c) => c.source === "package.json" && c.status === "detected" && c.hash));
  assert.ok(find(facts.testFrameworks, (f) => f === "vitest"));
  assert.ok(find(facts.testFrameworks, (f) => f === "node:test"));
  assert.equal(find(facts.testLocations, (d) => d === "src")?.source, "src/a.test.ts");
  assert.deepEqual(facts.docker.map((f) => f.value), ["Dockerfile", "docker-compose.yml"]);
  assert.deepEqual(facts.ci.map((f) => f.value), [".github/workflows/ci.yml"]);
  assert.deepEqual(facts.ciBranches[0]?.value.sort(), ["develop", "main", "release/*"]);
  assert.deepEqual(facts.migrations.map((f) => f.value), ["db/migrations"]);
  assert.deepEqual(facts.envTemplates.map((f) => f.value), [".env.example"]);
  assert.deepEqual(facts.instructionFiles.map((f) => f.value), [".github/copilot-instructions.md", "AGENTS.md", "CLAUDE.md"]);
  assert.deepEqual(facts.prTemplates.map((f) => f.value), [".github/pull_request_template.md"]);
  assert.deepEqual(facts.notRead, []);
  // every fact is detected and names a file that exists
  for (const list of [facts.stacks, facts.packageManagers, facts.commands, facts.testFrameworks, facts.docker, facts.ci, facts.envTemplates] as Array<InitFacts["docker"]>) {
    for (const f of list) {
      assert.equal(f.status, "detected");
      assert.doesNotThrow(() => readFileSync(join(root, f.source)), f.source);
    }
  }
});

test("R24: the scan of a Python project reads pyproject.toml, requirements and setup.cfg", () => {
  const root = project({
    "pyproject.toml": `[project]\nname = "x"\ndependencies = ["requests"]\n[tool.pytest.ini_options]\ntestpaths = ["tests"]\n[tool.ruff]\nline-length = 100\n[tool.mypy]\nstrict = true\n`,
    "uv.lock": "version = 1\n",
    "requirements-dev.txt": "pytest>=8\n",
    "setup.cfg": "[tool:pytest]\n",
    "tests/test_a.py": "def test_a(): pass\n",
    "alembic/versions/1_x.py": "x = 1\n",
  });
  const facts = scanProject({ root });
  assert.equal(find(facts.stacks, (s) => s.id === "python")?.value.stackSkill, true);
  assert.ok(find(facts.packageManagers, (p) => p === "uv"));
  const cmds = Object.fromEntries(facts.commands.map((c) => [c.value.kind, c.value.command]));
  assert.equal(cmds["test"], "uv run pytest");
  assert.equal(cmds["lint"], "uv run ruff check .");
  assert.equal(cmds["typecheck"], "uv run mypy .");
  assert.ok(find(facts.testFrameworks, (f) => f === "pytest"));
  assert.ok(find(facts.testLocations, (d) => d === "tests"));
  assert.deepEqual(facts.migrations.map((m) => m.value), ["alembic"]);
});

test("R24: a file the scan cannot parse is recorded as present, not read; the stack is still detected", () => {
  const root = project({
    "package.json": '{ "name": "x", ',
    "pyproject.toml": "[project\nname = 1",
    "big.txt": "x",
  });
  const facts = scanProject({ root });
  const bad = Object.fromEntries(facts.notRead.map((f) => [f.source, f]));
  assert.equal(bad["package.json"]?.status, "present, not read");
  assert.match(bad["package.json"]?.note ?? "", /package\.json:1:/);
  assert.equal(bad["pyproject.toml"]?.status, "present, not read");
  assert.match(bad["pyproject.toml"]?.note ?? "", /pyproject\.toml:1:\d+:/);
  assert.ok(find(facts.stacks, (s) => s.id === "javascript"));
  assert.ok(find(facts.stacks, (s) => s.id === "python"));
});

test("R24: a manifest that is not valid UTF-8 is present, not read, never decoded with replacement characters", () => {
  const root = project({ "package.json": "{}" });
  writeFileSync(join(root, "pyproject.toml"), Buffer.from([0x5b, 0x70, 0x5d, 0x0a, 0x61, 0x3d, 0x22, 0xed, 0xa0, 0x80, 0x22, 0x0a])); // [p]\na="<U+D800 as UTF-8>"
  const facts = scanProject({ root });
  const bad = Object.fromEntries(facts.notRead.map((f) => [f.source, f]));
  assert.equal(bad["pyproject.toml"]?.status, "present, not read");
  assert.match(bad["pyproject.toml"]?.note ?? "", /not valid UTF-8/);
});

test("R24: a file over the size limit is present, not read", () => {
  const root = project({ "package.json": JSON.stringify({ name: "x", scripts: { test: "t" }, pad: "x".repeat(2000) }) });
  const facts = scanProject({ root, limits: { maxFileBytes: 500 } });
  assert.equal(facts.notRead[0]?.source, "package.json");
  assert.match(facts.notRead[0]?.note ?? "", /larger than 500 bytes/);
});

test("R24: the read budget stops the scan and says so", () => {
  const root = project({
    "package.json": JSON.stringify({ scripts: { test: "t" } }),
    "pyproject.toml": "[tool.pytest]\n",
    "setup.cfg": "[x]\n",
  });
  const facts = scanProject({ root, limits: { maxTotalBytes: 10 } });
  assert.equal(facts.limits.readBudgetExhausted, true);
  assert.ok(facts.notRead.some((f) => /budget/.test(f.note ?? "")));
});

test("R24: git facts come from read-only git commands", () => {
  const root = project({ "README.md": "x\n" });
  const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { cwd: root, stdio: "pipe" });
  git("init", "-q", "-b", "main");
  git("add", ".");
  git("commit", "-q", "-m", "x", "--no-verify");
  git("branch", "feature/ABC-12-login");
  const io = recordingIO();
  const facts = scanProject({ root, io });
  assert.equal(facts.git.baseBranch?.value, "main");
  assert.match(facts.git.baseBranch?.source ?? "", /^git /);
  assert.deepEqual(facts.git.branchSamples?.value.sort(), ["feature/ABC-12-login", "main"]);
  const allowed = new Set(["symbolic-ref", "for-each-ref"]);
  assert.ok(io.gitCalls.length > 0 && io.gitCalls.every((a) => allowed.has(a[0]!)), JSON.stringify(io.gitCalls));
});

test("R24: outside a git repository the git facts are empty, not an error", () => {
  const root = project({ "a.txt": "x" });
  const facts = scanProject({ root, io: { ...nodeIO, git: () => null } });
  assert.equal(facts.git.baseBranch, null);
  assert.equal(facts.git.branchSamples, null);
});

test("R24: runInitScan writes facts.json with sorted keys and the map files", () => {
  const root = project(TS_PROJECT);
  const r = runInitScan(root);
  const text = readFileSync(r.paths.facts, "utf8");
  const parsed = JSON.parse(text);
  assert.deepEqual(Object.keys(parsed), [...Object.keys(parsed)].sort());
  assert.equal(parsed.schema, 1);
  assert.match(readFileSync(r.paths.mapSummary, "utf8"), /# Code map/);
  assert.equal(JSON.parse(readFileSync(r.paths.mapJson, "utf8")).schema, 1);
  // the scan is deterministic
  const again = runInitScan(root);
  assert.equal(readFileSync(again.paths.facts, "utf8"), text);
});

// ---- R27 ----

const CANARY = "CANARY-9f3a1c-not-a-real-secret";
const SECRET_FILES: Record<string, string> = {
  ".env": `API_KEY=${CANARY}\n`,
  ".env.local": `API_KEY=${CANARY}\n`,
  "id_rsa": `-----BEGIN OPENSSH PRIVATE KEY-----\n${CANARY}\n`,
  "credentials.json": `{"key": "${CANARY}"}`,
  "config/secrets.yaml": `k: ${CANARY}\n`,
  "certs/server.pem": CANARY,
  "keys/app.key": CANARY,
  ".npmrc": `//registry/:_authToken=${CANARY}\n`,
  ".aws/credentials": `aws_secret_access_key=${CANARY}\n`,
  ".ssh/config": CANARY,
  "terraform.tfstate": CANARY,
  "src/secrets.py": `TOKEN = "${CANARY}"\n`,
};

test("R27: a seeded fake secret in P1 files is never opened and never appears in any output", () => {
  const root = project({
    ...SECRET_FILES,
    "package.json": JSON.stringify({ name: "x", scripts: { test: "t" } }),
    "app.py": "from . import secrets\nfrom src import secrets as s\nimport os\n",
    "src/app.ts": "import creds from '../credentials.json';\nimport k from '../keys/app.key';\n",
    ".env.example": "API_KEY=\n",
  });
  const io = recordingIO();
  const result = runInitScan(root, { io });
  const secretAbs = Object.keys(SECRET_FILES).map((p) => join(root, p));
  for (const abs of secretAbs) assert.ok(!io.opened.includes(abs), `opened ${abs}`);
  for (const dir of [".aws", ".ssh"]) assert.ok(!io.listed.includes(join(root, dir)), `listed ${dir}`);
  for (const p of io.opened) assert.equal(isP1Path(p.slice(root.length + 1)), false, `opened a P1 path: ${p}`);
  const outputs = [
    readFileSync(result.paths.facts, "utf8"),
    readFileSync(result.paths.mapJson, "utf8"),
    readFileSync(result.paths.mapSummary, "utf8"),
    JSON.stringify(result.facts),
    JSON.stringify(result.map),
  ];
  for (const o of outputs) {
    assert.ok(!o.includes(CANARY), "canary leaked");
    for (const name of ["id_rsa", "server.pem", "credentials.json", "terraform.tfstate", ".npmrc", "secrets.yaml"]) {
      assert.ok(!o.replace(/\.\.\/credentials\.json|\.\.\/keys\/app\.key/g, "").includes(name), `${name} named in output`);
    }
  }
  // the template is listed but its content is not read
  assert.deepEqual(result.facts.envTemplates.map((f) => f.value), [".env.example"]);
  assert.ok(!io.opened.includes(join(root, ".env.example")));
  // imports of protected files are unresolved, not followed
  assert.ok(result.map.unresolved.some((u) => u.from === "src/app.ts" && u.specifier === "../credentials.json"));
});

test("R27: the reader refuses a P1 path even if a caller asks for it", async () => {
  const { GuardedReader, DEFAULT_LIMITS } = await import("./files.ts");
  const root = project({ ".env": CANARY });
  const io = recordingIO();
  const r = new GuardedReader(root, io, DEFAULT_LIMITS).read(".env");
  assert.equal(r.ok, false);
  assert.deepEqual(io.opened, []);
});

test("R27: P1 path decisions", () => {
  for (const p of [".env", ".env.local", "a/.env.production", "id_rsa", "id_ed25519.pub", "x/server.pem", "a.key", "credentials.json", "credentials-prod.json", "secrets.yml", ".npmrc", ".pypirc", ".netrc", "x.tfstate", "a.tfvars", ".aws/credentials", "h/.ssh/id", ".kube/config", ".docker/config.json", ".config/gcloud/x", ".config/gh/hosts.yml", ".git-credentials", "A/.ENV"]) {
    assert.equal(isP1Path(p), true, p);
  }
  for (const p of [".env.example", ".env.sample", "config.json.example", "package.json", "src/keys.ts", "docs/secret-handling.md", "src/secretary.py"]) {
    assert.equal(isP1Path(p), false, p);
  }
});

// ---- R42 ----

test("R42: a Go project is reported as no stack skill for Go, not as an error", () => {
  const root = project({ "go.mod": "module x\n\ngo 1.22\n", "main.go": "package main\n", "main_test.go": "package main\n" });
  const facts = scanProject({ root });
  const go = find(facts.stacks, (s) => s.id === "go");
  assert.ok(go);
  assert.equal(go.source, "go.mod");
  assert.equal(go.status, "detected");
  assert.equal(go.value.stackSkill, false);
  assert.equal(go.value.message, "no stack skill for Go");
  assert.deepEqual(facts.notRead, []);
  assert.ok(find(facts.packageManagers, (p) => p === "go modules"));
});

test("R42: other stacks with no skill are detected and marked", () => {
  const root = project({
    "composer.json": "{}", "Gemfile": "source 'x'\n", "Cargo.toml": "[workspace]\nmembers = []\n", "pom.xml": "<project/>", "app/App.csproj": "<Project/>",
  });
  const facts = scanProject({ root });
  const byId = Object.fromEntries(facts.stacks.map((s) => [s.value.id, s.value]));
  assert.equal(byId["php"]?.message, "no stack skill for PHP");
  assert.equal(byId["ruby"]?.message, "no stack skill for Ruby");
  assert.equal(byId["rust"]?.message, "no stack skill for Rust");
  assert.equal(byId["java"]?.message, "no stack skill for Java");
  assert.equal(byId["dotnet"]?.message, "no stack skill for .NET");
  assert.ok(find(facts.workspaceTools, (w) => w === "cargo workspace"));
});

// ---- index limits ----

test("the index skips vendored, generated and cache folders and respects the file limit", () => {
  const root = project({
    "node_modules/a/index.js": "x", ".git/config": "x", "dist/x.js": "x", ".venv/lib/x.py": "x", "__pycache__/x.pyc": "x",
    "vendor/x.php": "x", "a.egg-info/x": "x", "src/a.ts": "x", "src/b.ts": "x", "src/c.ts": "x",
  });
  assert.deepEqual(indexProject(root).files, ["src/a.ts", "src/b.ts", "src/c.ts"]);
  const small = indexProject(root, nodeIO, { maxIndexFiles: 2, maxDepth: 10, maxFileBytes: 1, maxTotalBytes: 1, maxSourceFiles: 1 });
  assert.equal(small.files.length, 2);
  assert.equal(small.truncated, true);
});

// ---- code map ----

test("code map: JS/TS imports, edges, externals, entry points, cycles and unresolved", () => {
  const root = project(TS_PROJECT);
  const map = buildCodeMap({ root });
  const edge = (from: string, to: string) => map.edges.some((e) => e.from === from && e.to === to);
  assert.ok(edge("src/index.ts", "src/a.ts"));
  assert.ok(edge("src/index.ts", "src/b.ts"), "export-from './b.js' resolves to b.ts");
  assert.ok(edge("src/a.ts", "src/b.ts"));
  assert.ok(edge("src/b.ts", "src/a.ts"));
  assert.ok(edge("src/b.ts", "src/c.js"), "require");
  assert.ok(edge("src/cli.ts", "src/a.ts"), "literal dynamic import");
  assert.ok(map.externals.some((e) => e.name === "node:fs") && map.externals.some((e) => e.name === "@scope/pkg"));
  assert.deepEqual(map.cycles, [["src/a.ts", "src/b.ts"]]);
  assert.ok(map.unresolved.some((u) => u.from === "src/cli.ts" && u.specifier === null && /dynamic/.test(u.reason)));
  assert.ok(map.mostDependedOn.some((m) => m.path === "src/a.ts"));
  // dist/index.js is build output: matched to src/index.ts and marked as a guess
  const main = map.entryPoints.find((e) => e.kind === "package.json main");
  assert.equal(main?.path, "src/index.ts");
  assert.match(main?.note ?? "", /declared as dist\/index\.js/);
  assert.ok(map.testLocations.some((t) => t.path === "src" && t.source === "src/a.test.ts"));
  assert.ok(map.modules.every((m) => m.source === m.path));
  assert.ok(map.edges.every((e) => e.line >= 1));
  assert.match(codeMapSummary(map), /Import cycles\n\n- src\/a\.ts <-> src\/b\.ts/);
});

test("code map: package.json main that exists in the tree is an entry point", () => {
  const root = project({ "package.json": JSON.stringify({ main: "src/index.js", bin: "bin/run.js" }), "src/index.js": "x", "bin/run.js": "x" });
  const map = buildCodeMap({ root });
  assert.deepEqual(map.entryPoints.map((e) => `${e.path}|${e.kind}`).sort(), ["bin/run.js|package.json bin", "src/index.js|package.json main"]);
});

test("code map: Python imports, relative imports, __main__, packages and unresolved", () => {
  const root = project({
    "pyproject.toml": `[project]\nname = "pkg"\n[project.scripts]\ntool = "pkg.cli:main"\n`,
    "src/pkg/__init__.py": "from .core import run\nfrom . import util\n",
    "src/pkg/core.py": "import os\nimport requests\nfrom pkg.util import helper\nfrom .missing import nope\nx = __import__(name)\n",
    "src/pkg/util.py": "from pkg import core  # cycle\n\"\"\"\nimport ghost\n\"\"\"\n",
    "src/pkg/cli.py": "def main(): pass\n",
    "src/pkg/__main__.py": "from .cli import main\nmain()\n",
    "tools/run.py": "import pkg\nif __name__ == '__main__':\n    pass\n",
    "tests/test_core.py": "from pkg.core import run\n",
  });
  const map = buildCodeMap({ root });
  const edge = (from: string, to: string) => map.edges.some((e) => e.from === from && e.to === to);
  assert.ok(edge("src/pkg/__init__.py", "src/pkg/core.py"));
  assert.ok(edge("src/pkg/__init__.py", "src/pkg/util.py"));
  assert.ok(edge("src/pkg/core.py", "src/pkg/util.py"));
  assert.ok(edge("src/pkg/util.py", "src/pkg/__init__.py") || edge("src/pkg/util.py", "src/pkg/core.py"));
  assert.ok(edge("src/pkg/__main__.py", "src/pkg/cli.py"));
  assert.ok(edge("tools/run.py", "src/pkg/__init__.py"));
  assert.ok(edge("tests/test_core.py", "src/pkg/core.py"));
  assert.ok(map.externals.some((e) => e.name === "requests"));
  assert.ok(!map.edges.some((e) => e.to.includes("ghost")) && !map.externals.some((e) => e.name === "ghost"), "docstring text is not code");
  assert.ok(map.unresolved.some((u) => u.from === "src/pkg/core.py" && u.specifier === ".missing"));
  assert.ok(map.unresolved.some((u) => u.from === "src/pkg/core.py" && u.specifier === null));
  const kinds = map.entryPoints.map((e) => `${e.path}|${e.kind}`);
  assert.ok(kinds.includes("src/pkg/__main__.py|python __main__"));
  assert.ok(kinds.includes("tools/run.py|python main guard"));
  assert.ok(kinds.includes("src/pkg/cli.py|pyproject script"));
  assert.ok(map.packages.some((p) => p.kind === "python" && p.dir === "src/pkg"));
  assert.ok(map.cycles.length >= 1);
  assert.ok(map.testLocations.some((t) => t.path === "tests"));
});

test("code map: limits on source files, edges and unresolved are reported", () => {
  const files: Record<string, string> = {};
  for (let i = 0; i < 10; i++) files[`src/m${i}.ts`] = "import './m0.ts';\nimport './nope.ts';\n";
  const root = project(files);
  const map = buildCodeMap({ root, limits: { maxSourceFiles: 4 }, maxEdges: 2, maxUnresolved: 1 });
  assert.equal(map.limits.modulesMapped, 4);
  assert.equal(map.limits.sourceFilesFound, 10);
  assert.ok(map.edges.length <= 2 && map.unresolved.length <= 1);
  assert.ok(map.limits.truncated.length >= 2, JSON.stringify(map.limits.truncated));
});

test("code map: a file over the size limit is listed as skipped, not silently dropped", () => {
  const root = project({ "src/big.ts": "x".repeat(300 * 1024), "src/ok.ts": "export {}\n" });
  const map = buildCodeMap({ root });
  assert.deepEqual(map.limits.filesSkipped.map((s) => s.path), ["src/big.ts"]);
  assert.deepEqual(map.modules.map((m) => m.path), ["src/ok.ts"]);
});

test("jsImports: comments and forms", () => {
  const src = [
    "// import a from 'commented'",
    "/* import b from 'block' */",
    "import type { T } from './t';",
    "import def, { x as y } from \"./d\";",
    "import {",
    "  a,",
    "  b,",
    "} from './multi';",
    "import './side';",
    "export { z } from './z';",
    "export * as ns from './ns';",
    "const q = require('./q');",
    "const r = await import('./r');",
    "const s = require(dyn);",
    "const t = 'import u from \"in-string\"';",
  ].join("\n");
  const got = jsImports(src).map((i) => `${i.line}:${i.kind}:${i.specifier}`);
  assert.deepEqual(got, [
    "3:import:./t", "4:import:./d", "5:import:./multi", "9:import:./side", "10:export-from:./z", "11:export-from:./ns",
    "12:require:./q", "13:dynamic:./r", "14:dynamic:null",
  ]);
});

test("pyImports: forms", () => {
  const got = pyImports("import a.b, c as d\nfrom x.y import (\n  p,\n  q as r,\n)\nfrom . import s\nfrom ..up import t\n    import inner\n").map((i) => `${i.line}:${".".repeat(i.level ?? 0)}${i.specifier}:${(i.names ?? []).join(",")}`);
  assert.deepEqual(got, ["1:a.b:", "1:c:", "2:x.y:p,q", "6:.:s", "7:..up:t", "8:inner:"]);
});

test("findCycles: finds strongly connected groups only", () => {
  const adj = new Map<string, Set<string>>([["a", new Set(["b"])], ["b", new Set(["c"])], ["c", new Set(["a", "d"])], ["d", new Set()]]);
  assert.deepEqual(findCycles(adj), [["a", "b", "c"]]);
});
