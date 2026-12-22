// `smsai init` step 1: scan a project without a model (plan section 7, "smsai init").
// Reads manifests and config, never a P1 file, and returns a draft facts object. Every fact says
// which file it came from. A file the scan cannot read is recorded as "present, not read".
import { parseJson } from "../core/json-file.ts";
import { parseToml, type TomlTable, type TomlValue } from "../toml/toml.ts";
import {
  DEFAULT_LIMITS, GuardedReader, baseOf, dirOf, indexProject, isTestFile, nodeIO,
  type ProjectIndex, type ScanIO, type ScanLimits,
} from "./files.ts";
import { detectBranchPattern } from "./branch-pattern.ts";
import { proposeSourceFolders } from "./source-folders.ts";
import { TEMPLATE_PATH } from "../policy/core-protections.ts";

export interface Fact<T = string> {
  value: T;
  status: "detected" | "present, not read";
  /** Project-relative path of the file the fact came from, or "git <args>" for facts read with git. */
  source: string;
  /** sha256 of the source file as read, for refresh by hash. */
  hash?: string;
  note?: string;
}

export interface StackInfo {
  id: string;
  label: string;
  /** The catalog has a stack skill for it (JS/TS, Python). Others: agents follow the project's own conventions. */
  stackSkill: boolean;
  /** "no stack skill for <label>" when there is none. */
  message?: string;
}

export interface CommandInfo {
  kind: "build" | "lint" | "typecheck" | "test" | "format";
  command: string;
  /** Script name or tool section the command came from. */
  name: string;
  /** Folder the command runs in, when not the project root. */
  cwd?: string;
  /** The user allows the command network access inside the check sandbox (m4/PLAN.md S1). Never set by the scan. */
  network?: boolean;
}

export interface InitFacts {
  schema: 1;
  stacks: Array<Fact<StackInfo>>;
  packageManagers: Array<Fact<string>>;
  workspaceTools: Array<Fact<string>>;
  commands: Array<Fact<CommandInfo>>;
  testFrameworks: Array<Fact<string>>;
  testLocations: Array<Fact<string>>;
  docker: Array<Fact<string>>;
  ci: Array<Fact<string>>;
  /** Branches named in CI triggers (best-effort text match). */
  ciBranches: Array<Fact<string[]>>;
  infrastructure: Array<Fact<string>>;
  migrations: Array<Fact<string>>;
  envTemplates: Array<Fact<string>>;
  instructionFiles: Array<Fact<string>>;
  prTemplates: Array<Fact<string>>;
  git: {
    baseBranch: Fact<string> | null;
    branchSamples: Fact<string[]> | null;
    /** Template with the placeholders `{task}` and `{slug}` (for example `feature/{task}-{slug}`), derived only from existing branch names (see branch-pattern.ts); null when no consistent pattern is evident. */
    branchPattern: Fact<string> | null;
  };
  /** Folders where developers write (decision M1-3): proposed from source files found; the user confirms or edits them at `init --confirm`. Value is the allow pattern. */
  sourceFolders: Array<Fact<string>>;
  /** Source files directly in the project root, for which no folder is proposed. */
  rootSource: Fact<string> | null;
  /** Files that exist but could not be read or parsed; the user confirms their facts at `smsai init --confirm`. */
  notRead: Array<Fact<string>>;
  limits: { filesIndexed: number; indexTruncated: boolean; depthLimitedFolders: number; filesRead: number; bytesRead: number; readBudgetExhausted: boolean };
}

export interface ScanOptions {
  root: string;
  io?: ScanIO;
  limits?: Partial<ScanLimits>;
  /** Reuse an index built for the code map. */
  index?: ProjectIndex;
}

const JS_STACK = { javascript: "JavaScript", typescript: "TypeScript" };
const NO_SKILL: Record<string, string> = {
  go: "Go", php: "PHP", ruby: "Ruby", rust: "Rust", java: "Java", dotnet: ".NET",
};

const ROOT_MANIFESTS: Array<{ id: string; match: RegExp }> = [
  { id: "go", match: /(^|\/)go\.mod$/ },
  { id: "php", match: /(^|\/)composer\.json$/ },
  { id: "ruby", match: /(^|\/)Gemfile$/ },
  { id: "rust", match: /(^|\/)Cargo\.toml$/ },
  { id: "java", match: /(^|\/)(pom\.xml|build\.gradle(\.kts)?|settings\.gradle(\.kts)?)$/ },
  { id: "dotnet", match: /(^|\/)[^/]+\.(csproj|fsproj|vbproj|sln)$/ },
];

const MAX_PER_KIND = 40;

function parseableDepth(rel: string, maxSegments: number): boolean {
  return rel.split("/").length <= maxSegments;
}

export function scanProject(opts: ScanOptions): InitFacts {
  const io = opts.io ?? nodeIO;
  const limits: ScanLimits = { ...DEFAULT_LIMITS, ...opts.limits };
  const index = opts.index ?? indexProject(opts.root, io, limits);
  const reader = new GuardedReader(opts.root, io, limits);
  const files = index.files;
  const has = new Set(files);
  const facts: InitFacts = {
    schema: 1, stacks: [], packageManagers: [], workspaceTools: [], commands: [], testFrameworks: [], testLocations: [],
    docker: [], ci: [], ciBranches: [], infrastructure: [], migrations: [], envTemplates: [], instructionFiles: [],
    prTemplates: [], sourceFolders: [], rootSource: null, git: { baseBranch: null, branchSamples: null, branchPattern: null }, notRead: [],
    limits: { filesIndexed: files.length, indexTruncated: index.truncated, depthLimitedFolders: index.depthLimited, filesRead: 0, bytesRead: 0, readBudgetExhausted: false },
  };

  const add = <T>(list: Array<Fact<T>>, value: T, source: string, key?: (v: T) => string): void => {
    const k = key ?? ((v: T) => JSON.stringify(v));
    if (list.some((f) => k(f.value) === k(value) && f.source === source)) return;
    const hash = reader.hashes.get(source);
    list.push(hash ? { value, status: "detected", source, hash } : { value, status: "detected", source });
  };
  const addOnce = <T>(list: Array<Fact<T>>, value: T, source: string, id: (v: T) => string): void => {
    if (list.some((f) => id(f.value) === id(value))) return;
    add(list, value, source);
  };
  const notRead = (source: string, reason: string): void => {
    if (facts.notRead.some((f) => f.source === source)) return;
    facts.notRead.push({ value: "present, not read", status: "present, not read", source, note: reason });
  };
  const readJsonFile = (rel: string): Record<string, unknown> | null => {
    const r = reader.read(rel);
    if (!r.ok) return notRead(rel, r.reason), null;
    try {
      const v = parseJson(r.text, rel);
      if (v === null || typeof v !== "object" || Array.isArray(v)) return notRead(rel, "not a JSON object"), null;
      return v as Record<string, unknown>;
    } catch (err) {
      return notRead(rel, err instanceof Error ? err.message : String(err)), null;
    }
  };
  const readTomlFile = (rel: string): TomlTable | null => {
    const r = reader.read(rel);
    if (!r.ok) return notRead(rel, r.reason), null;
    try {
      return parseToml(r.text, rel);
    } catch (err) {
      return notRead(rel, err instanceof Error ? err.message : String(err)), null;
    }
  };
  const stack = (id: string, label: string, stackSkill: boolean, source: string): void => {
    const info: StackInfo = stackSkill ? { id, label, stackSkill } : { id, label, stackSkill, message: `no stack skill for ${label}` };
    addOnce(facts.stacks, info, source, (v) => v.id);
  };

  // ---- JS / TS ----
  const pkgFiles = files.filter((f) => baseOf(f) === "package.json" && parseableDepth(f, 5)).slice(0, 30);
  const rootPm = pmFromLock(has);
  let jsPm: string | null = rootPm;
  for (const pj of pkgFiles) {
    const dir = dirOf(pj);
    const pkg = readJsonFile(pj);
    const tsconfig = files.some((f) => dirOf(f) === dir && /^tsconfig(\.[^/]*)?\.json$/.test(baseOf(f)));
    const deps = pkg ? depNames(pkg) : new Set<string>();
    const isTs = tsconfig || deps.has("typescript");
    if (isTs) stack("typescript", JS_STACK.typescript, true, tsconfig ? files.find((f) => dirOf(f) === dir && /^tsconfig/.test(baseOf(f)))! : pj);
    else stack("javascript", JS_STACK.javascript, true, pj);
    if (dir === "" && pkg && typeof pkg["packageManager"] === "string") {
      jsPm = String(pkg["packageManager"]).split("@")[0]!;
      add(facts.packageManagers, jsPm, pj);
    }
    if (!pkg) continue;
    for (const fw of ["jest", "vitest", "mocha", "ava", "jasmine", "tap", "cypress", "@playwright/test", "playwright"]) {
      if (deps.has(fw)) addOnce(facts.testFrameworks, fw === "@playwright/test" ? "playwright" : fw, pj, (v) => v);
    }
    const scripts = pkg["scripts"];
    if (scripts && typeof scripts === "object" && !Array.isArray(scripts)) {
      for (const [name, body] of Object.entries(scripts as Record<string, unknown>)) {
        if (typeof body !== "string") continue;
        if (/\bnode\s+(--\S+\s+)*--test\b/.test(body)) addOnce(facts.testFrameworks, "node:test", pj, (v) => v);
        const kind = scriptKind(name);
        if (!kind) continue;
        const info: CommandInfo = { kind, command: runScript(jsPm ?? "npm", name), name };
        if (dir !== "") info.cwd = dir;
        add(facts.commands, info, pj);
      }
    }
  }
  if (jsPm) {
    const src = lockSource(has) ?? pkgFiles[0];
    if (src && !facts.packageManagers.some((f) => f.value === jsPm)) add(facts.packageManagers, jsPm, src);
  }
  if (files.some((f) => /^tsconfig(\.[^/]*)?\.json$/.test(f)) && !facts.stacks.some((f) => f.value.id === "typescript")) {
    stack("typescript", JS_STACK.typescript, true, files.find((f) => /^tsconfig/.test(f))!);
  }
  for (const [file, pm] of [["pnpm-lock.yaml", "pnpm"], ["package-lock.json", "npm"], ["yarn.lock", "yarn"], ["bun.lockb", "bun"], ["bun.lock", "bun"]] as const) {
    if (has.has(file)) addOnce(facts.packageManagers, pm, file, (v) => v);
  }
  for (const [file, tool] of [["pnpm-workspace.yaml", "pnpm workspaces"], ["nx.json", "nx"], ["turbo.json", "turborepo"], ["lerna.json", "lerna"], ["rush.json", "rush"]] as const) {
    if (has.has(file)) add(facts.workspaceTools, tool, file);
  }
  const rootPkg = has.has("package.json") ? readJsonFile("package.json") : null;
  if (rootPkg && rootPkg["workspaces"] !== undefined) add(facts.workspaceTools, "package.json workspaces", "package.json");

  // ---- Python ----
  const pyMarkers = files.filter((f) => /(^|\/)(pyproject\.toml|setup\.cfg|setup\.py|Pipfile|requirements[^/]*\.txt|uv\.lock|poetry\.lock|Pipfile\.lock|pdm\.lock)$/.test(f) && parseableDepth(f, 4));
  const pyRoot = pyMarkers.filter((f) => dirOf(f) === "");
  const pyPrimary = pyRoot[0] ?? pyMarkers[0];
  if (pyPrimary) stack("python", "Python", true, pyPrimary);
  for (const [file, pm] of [["uv.lock", "uv"], ["poetry.lock", "poetry"], ["Pipfile.lock", "pipenv"], ["pdm.lock", "pdm"]] as const) {
    if (has.has(file)) addOnce(facts.packageManagers, pm, file, (v) => v);
  }
  let pyRunner = has.has("uv.lock") ? "uv run " : has.has("poetry.lock") ? "poetry run " : "";
  const pyproject = has.has("pyproject.toml") ? readTomlFile("pyproject.toml") : null;
  if (pyproject) {
    const tool = (pyproject["tool"] ?? {}) as TomlTable;
    if (tool["poetry"] !== undefined) {
      addOnce(facts.packageManagers, "poetry", "pyproject.toml", (v) => v);
      if (!pyRunner) pyRunner = "poetry run ";
    }
    if (tool["uv"] !== undefined) addOnce(facts.packageManagers, "uv", "pyproject.toml", (v) => v);
    if (tool["pdm"] !== undefined) addOnce(facts.packageManagers, "pdm", "pyproject.toml", (v) => v);
    if (tool["hatch"] !== undefined) addOnce(facts.packageManagers, "hatch", "pyproject.toml", (v) => v);
    const py = (name: string, cmd: string, kind: CommandInfo["kind"]): void =>
      add(facts.commands, { kind, command: pyRunner + cmd, name: `tool.${name}` }, "pyproject.toml");
    if (tool["pytest"] !== undefined) {
      py("pytest", "pytest", "test");
      addOnce(facts.testFrameworks, "pytest", "pyproject.toml", (v) => v);
      const ini = (tool["pytest"] as TomlTable)["ini_options"] as TomlTable | undefined;
      const paths = ini?.["testpaths"];
      if (Array.isArray(paths)) for (const p of paths) if (typeof p === "string") add(facts.testLocations, p.replace(/\/$/, ""), "pyproject.toml");
    }
    if (tool["ruff"] !== undefined) py("ruff", "ruff check .", "lint");
    if (tool["flake8"] !== undefined) py("flake8", "flake8", "lint");
    if (tool["pylint"] !== undefined) py("pylint", "pylint", "lint");
    if (tool["mypy"] !== undefined) py("mypy", "mypy .", "typecheck");
    if (tool["pyright"] !== undefined) py("pyright", "pyright", "typecheck");
    if (tool["black"] !== undefined) py("black", "black --check .", "format");
    if (tool["tox"] !== undefined) py("tox", "tox", "test");
    if (tool["poe"] !== undefined) addOnce(facts.workspaceTools, "poethepoet", "pyproject.toml", (v) => v);
    if (depStrings(pyproject).some((d) => /^pytest\b/i.test(d))) addOnce(facts.testFrameworks, "pytest", "pyproject.toml", (v) => v);
    if (depStrings(pyproject).some((d) => /^django\b/i.test(d)) && has.has("manage.py")) addOnce(facts.testFrameworks, "django test runner", "manage.py", (v) => v);
  }
  if (has.has("pytest.ini")) {
    addOnce(facts.testFrameworks, "pytest", "pytest.ini", (v) => v);
    add(facts.commands, { kind: "test", command: `${pyRunner}pytest`, name: "pytest.ini" }, "pytest.ini");
  }
  if (has.has("tox.ini")) add(facts.commands, { kind: "test", command: `${pyRunner}tox`, name: "tox.ini" }, "tox.ini");
  if (has.has("pyrightconfig.json")) add(facts.commands, { kind: "typecheck", command: `${pyRunner}pyright`, name: "pyrightconfig.json" }, "pyrightconfig.json");
  if (has.has("mypy.ini")) add(facts.commands, { kind: "typecheck", command: `${pyRunner}mypy .`, name: "mypy.ini" }, "mypy.ini");
  if (has.has("setup.cfg")) {
    const r = reader.read("setup.cfg");
    if (!r.ok) notRead("setup.cfg", r.reason);
    else if (/^\[tool:pytest\]/m.test(r.text)) addOnce(facts.testFrameworks, "pytest", "setup.cfg", (v) => v);
  }
  for (const req of files.filter((f) => /^requirements[^/]*\.txt$/.test(f)).slice(0, 6)) {
    if (!facts.packageManagers.some((f) => f.value === "uv" || f.value === "poetry" || f.value === "pipenv" || f.value === "pdm")) {
      addOnce(facts.packageManagers, "pip", req, (v) => v);
    }
    const r = reader.read(req);
    if (!r.ok) notRead(req, r.reason);
    else if (/^\s*pytest\b/im.test(r.text)) addOnce(facts.testFrameworks, "pytest", req, (v) => v);
  }
  if (has.has("Pipfile")) addOnce(facts.packageManagers, "pipenv", "Pipfile", (v) => v);

  // ---- stacks with no skill ----
  for (const m of ROOT_MANIFESTS) {
    const hit = files.find((f) => m.match.test(f) && parseableDepth(f, 5));
    if (!hit) continue;
    stack(m.id, NO_SKILL[m.id]!, false, hit);
    const pm = { go: "go modules", php: "composer", ruby: "bundler", rust: "cargo", java: /gradle/.test(hit) ? "gradle" : "maven", dotnet: "dotnet" }[m.id]!;
    addOnce(facts.packageManagers, pm, hit, (v) => v);
    if (m.id === "rust" && baseOf(hit) === "Cargo.toml") {
      const cargo = readTomlFile(hit);
      if (cargo && cargo["workspace"] !== undefined) add(facts.workspaceTools, "cargo workspace", hit);
    }
    if (m.id === "php" || m.id === "ruby" || m.id === "go") {
      if (files.some((f) => isTestFile(f) && f.endsWith(m.id === "go" ? ".go" : m.id === "php" ? ".php" : ".rb"))) {
        addOnce(facts.testFrameworks, m.id === "go" ? "go test" : m.id === "php" ? "phpunit" : "rspec", hit, (v) => v);
      }
    }
  }

  // ---- test locations ----
  const testDirs = new Map<string, string>();
  for (const f of files) {
    if (!isTestFile(f)) continue;
    const dir = dirOf(f) || ".";
    if (!testDirs.has(dir)) testDirs.set(dir, f);
  }
  for (const [dir, example] of [...testDirs].slice(0, MAX_PER_KIND)) add(facts.testLocations, dir, example);

  // ---- Docker, CI, infra, migrations, templates, instruction files ----
  for (const f of files) {
    const b = baseOf(f);
    const lower = f.toLowerCase();
    if (!parseableDepth(f, 6)) continue;
    if (/^(dockerfile(\..+)?|.+\.dockerfile|docker-compose[^/]*\.ya?ml|compose(\.[^/]+)?\.ya?ml)$/i.test(b)) add(facts.docker, f, f);
    if (/^\.github\/workflows\/[^/]+\.ya?ml$/.test(f)) {
      add(facts.ci, f, f);
      const r = reader.read(f, 256 * 1024);
      if (!r.ok) notRead(f, r.reason);
      else {
        const branches = ciBranches(r.text);
        if (branches.length > 0) add(facts.ciBranches, branches, f);
      }
    } else if (/^(\.gitlab-ci\.yml|Jenkinsfile|azure-pipelines\.yml|bitbucket-pipelines\.yml|\.travis\.yml|\.circleci\/config\.yml|\.drone\.yml)$/.test(f)) add(facts.ci, f, f);
    if (/\.tf$/.test(f) || /(^|\/)(Pulumi\.ya?ml|Chart\.ya?ml|serverless\.ya?ml|cdk\.json|skaffold\.ya?ml|kustomization\.ya?ml)$/.test(f)) {
      if (facts.infrastructure.length < MAX_PER_KIND) add(facts.infrastructure, f, f);
    }
    if (b.startsWith(".env") && TEMPLATE_PATH.test(f)) add(facts.envTemplates, f, f);
    if (/^(AGENTS\.md|CLAUDE\.md|GEMINI\.md|\.cursorrules|\.github\/copilot-instructions\.md|\.windsurfrules)$/.test(f) ||
      /(^|\/)(AGENTS|CLAUDE)\.md$/.test(f) && parseableDepth(f, 4)) add(facts.instructionFiles, f, f);
    if (/^(\.github\/|docs\/)?pull_request_template\.md$/.test(lower) || /^\.github\/pull_request_template\/[^/]+\.md$/.test(lower)) add(facts.prTemplates, f, f);
  }
  const migDirs = new Set<string>();
  for (const f of files) {
    const segs = f.split("/");
    for (let i = 0; i < segs.length - 1; i++) {
      if (/^(migrations?|migrate|alembic)$/i.test(segs[i]!)) {
        const dir = segs.slice(0, i + 1).join("/");
        if (!migDirs.has(dir) && migDirs.size < MAX_PER_KIND) {
          migDirs.add(dir);
          add(facts.migrations, dir, f);
        }
        break;
      }
    }
  }

  // ---- git (read-only) ----
  const sym = io.git(opts.root, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"])?.trim();
  if (sym) {
    facts.git.baseBranch = { value: sym.replace(/^origin\//, ""), status: "detected", source: "git symbolic-ref refs/remotes/origin/HEAD" };
  } else {
    const local = io.git(opts.root, ["for-each-ref", "--format=%(refname:short)", "refs/heads"])?.split("\n").map((s) => s.trim()).filter(Boolean) ?? [];
    const guess = ["main", "master", "develop", "trunk"].find((b) => local.includes(b));
    if (guess) facts.git.baseBranch = { value: guess, status: "detected", source: "git for-each-ref refs/heads", note: "no origin/HEAD; guessed from local branch names" };
  }
  const refs = io.git(opts.root, ["for-each-ref", "--count=200", "--format=%(refname:short)", "refs/heads", "refs/remotes"]);
  if (refs !== null) {
    const names = [...new Set(refs.split("\n").map((s) => s.trim().replace(/^origin\//, "")).filter((s) => s && s !== "origin" && s !== "HEAD" && !s.endsWith("/HEAD")))];
    if (names.length > 0) facts.git.branchSamples = { value: names.slice(0, 20), status: "detected", source: "git for-each-ref refs/heads refs/remotes" };
    const bp = detectBranchPattern(names, facts.git.baseBranch?.value);
    if (bp) {
      facts.git.branchPattern = {
        value: bp.pattern, status: "detected", source: "git for-each-ref refs/heads refs/remotes",
        note: `${bp.matching.length} of ${bp.candidates} existing branches match, e.g. ${bp.matching.slice(0, 3).join(", ")}`,
      };
    }
  }

  facts.limits.filesRead = reader.paths.length;
  facts.limits.bytesRead = reader.bytesRead;
  facts.limits.readBudgetExhausted = reader.budgetExhausted;
  sortFacts(facts);
  const other = [...facts.migrations, ...facts.infrastructure, ...facts.ci].map((f) => dirOf(f.source));
  const sf = proposeSourceFolders(files, other, (p) => reader.hashes.get(p));
  facts.sourceFolders = sf.folders;
  facts.rootSource = sf.rootSource;
  return facts;
}

function sortFacts(f: InitFacts): void {
  const byKey = (a: Fact<unknown>, b: Fact<unknown>): number => {
    const ka = `${a.source}\u0000${JSON.stringify(a.value)}`;
    const kb = `${b.source}\u0000${JSON.stringify(b.value)}`;
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  };
  for (const k of ["stacks", "packageManagers", "workspaceTools", "commands", "testFrameworks", "testLocations", "docker", "ci", "ciBranches", "infrastructure", "migrations", "envTemplates", "instructionFiles", "prTemplates", "notRead"] as const) {
    (f[k] as Array<Fact<unknown>>).sort(byKey);
  }
}

function pmFromLock(has: Set<string>): string | null {
  if (has.has("pnpm-lock.yaml")) return "pnpm";
  if (has.has("yarn.lock")) return "yarn";
  if (has.has("bun.lockb") || has.has("bun.lock")) return "bun";
  if (has.has("package-lock.json")) return "npm";
  return null;
}

function lockSource(has: Set<string>): string | undefined {
  return ["pnpm-lock.yaml", "yarn.lock", "bun.lockb", "bun.lock", "package-lock.json"].find((f) => has.has(f));
}

function depNames(pkg: Record<string, unknown>): Set<string> {
  const out = new Set<string>();
  for (const k of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
    const d = pkg[k];
    if (d && typeof d === "object" && !Array.isArray(d)) for (const n of Object.keys(d)) out.add(n);
  }
  return out;
}

function runScript(pm: string, name: string): string {
  if (pm === "yarn") return `yarn ${name}`;
  return `${pm} run ${name}`;
}

function scriptKind(name: string): CommandInfo["kind"] | null {
  if (/^(pre|post)/.test(name) && /^(pre|post)(build|test|lint|typecheck)/.test(name)) return null;
  if (/^(build|compile)(:|$)/.test(name)) return "build";
  if (/^(lint|eslint|stylelint)(:|$)/.test(name)) return "lint";
  if (/^(typecheck|type-check|check-types|tsc|types|check:types)(:|$)/.test(name)) return "typecheck";
  if (/^(test|tests|jest|vitest|spec|e2e)(:|$)/.test(name)) return "test";
  if (/^(format|prettier)(:|$)/.test(name)) return "format";
  return null;
}

function depStrings(t: TomlTable): string[] {
  const out: string[] = [];
  const project = t["project"] as TomlTable | undefined;
  const collect = (v: TomlValue | undefined): void => {
    if (typeof v === "string") out.push(v.trim());
    else if (Array.isArray(v)) v.forEach(collect);
    else if (v && typeof v === "object") Object.values(v).forEach(collect);
  };
  collect(project?.["dependencies"]);
  collect(project?.["optional-dependencies"]);
  collect(t["dependency-groups"]);
  const poetry = (t["tool"] as TomlTable | undefined)?.["poetry"] as TomlTable | undefined;
  if (poetry) {
    for (const k of ["dependencies", "dev-dependencies"]) if (poetry[k] && typeof poetry[k] === "object") out.push(...Object.keys(poetry[k] as TomlTable));
    const groups = poetry["group"] as TomlTable | undefined;
    if (groups) for (const g of Object.values(groups)) {
      const deps = (g as TomlTable)["dependencies"];
      if (deps && typeof deps === "object") out.push(...Object.keys(deps as TomlTable));
    }
  }
  return out;
}

/** Branch names listed under `branches:` in a workflow's text: `[a, b]` or a `- a` list. Best-effort. */
function ciBranches(text: string): string[] {
  const out = new Set<string>();
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s*)branches(?:-ignore)?:\s*(.*)$/.exec(lines[i]!);
    if (!m || /ignore/.test(lines[i]!)) continue;
    const rest = m[2]!.replace(/#.*$/, "").trim();
    if (rest.startsWith("[")) {
      for (const b of rest.replace(/^\[|\].*$/g, "").split(",")) out.add(b.trim().replace(/^['"]|['"]$/g, ""));
    } else if (rest === "") {
      const indent = m[1]!.length;
      for (let j = i + 1; j < lines.length; j++) {
        const li = /^(\s*)-\s*(.+?)\s*(#.*)?$/.exec(lines[j]!);
        if (!li || li[1]!.length < indent) break;
        out.add(li[2]!.replace(/^['"]|['"]$/g, ""));
      }
    } else out.add(rest.replace(/^['"]|['"]$/g, ""));
  }
  out.delete("");
  return [...out];
}
