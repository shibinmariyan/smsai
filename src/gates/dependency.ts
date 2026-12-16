// The dependency check (plan section 8 item 19, R60). Before any install the runner:
//   1. refuses a name that is not in the approved design (TDD or LLD)                          -> hard
//   2. looks the name (and exact version) up with the package manager's read-only command      -> hard (a made-up name fails)
//   3. flags a name one or two characters from a widely used package or one already in the project -> detective: shown to the user
//      and the Security Reviewer, not a refusal.
// The install itself still needs the user's approval (the ask list). The lookup runs through an injected function, so tests never
// need the network; `spawnLookup` is the real one. No advisory (vulnerability) source is part of this check: the plan names none.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ECOSYSTEMS, loadPopular, type Ecosystem } from "./dependency-popular.ts";

export interface RequestedPackage {
  name: string;
  /** Exactly what was asked for after the name: `1.2.3`, `^1`, `latest`; absent for none. */
  version?: string;
  /** False for a path, URL, git or archive source: not a registry name, so it cannot be looked up. */
  registry: boolean;
}
export interface InstallCommand {
  ecosystem: Ecosystem;
  tool: string;
  packages: RequestedPackage[];
}

// ---- parsing an install command -------------------------------------------------------------------------------

const NODE_TOOLS = new Set(["npm", "pnpm", "yarn", "bun"]);
const NODE_VALUE_FLAGS = new Set(["-w", "--workspace", "--registry", "--prefix", "--cwd", "--filter", "-C", "--tag", "--cache", "--userconfig"]);
const PIP_VALUE_FLAGS = new Set(["-r", "--requirement", "-e", "--editable", "-c", "--constraint", "-i", "--index-url", "--extra-index-url", "-t", "--target", "--python", "-p", "--group", "-G", "--prefix"]);
const CARGO_VALUE_FLAGS = new Set(["--features", "-F", "--package", "-p", "--manifest-path", "--rename", "--registry", "--path", "--git", "--branch", "--tag", "--rev"]);

const nonRegistry = (s: string): boolean => /^(?:\.{0,2}\/|~|[A-Za-z]:[\\/]|[a-z+]+:\/\/|git\+|file:|github:|gitlab:|bitbucket:|link:|workspace:|npm:|.*\.(?:tgz|tar\.gz|whl|zip)$)/i.test(s);

function positionals(args: readonly string[], valueFlags: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const t = args[i]!;
    if (t.startsWith("-")) {
      if (valueFlags.has(t) && !t.includes("=")) i++;
      continue;
    }
    out.push(t);
  }
  return out;
}

function pkg(name: string, version: string | undefined, registry = true): RequestedPackage {
  return { name, ...(version !== undefined && version !== "" ? { version } : {}), registry };
}

function splitNodeSpec(s: string): RequestedPackage {
  if (nonRegistry(s)) return pkg(s, undefined, false);
  const at = s.lastIndexOf("@");
  return at > 0 ? pkg(s.slice(0, at), s.slice(at + 1)) : pkg(s, undefined);
}

function splitPipSpec(s: string): RequestedPackage {
  if (nonRegistry(s)) return pkg(s, undefined, false);
  const m = /^([A-Za-z0-9][A-Za-z0-9._-]*)(?:\[[^\]]*\])?\s*(.*)$/.exec(s);
  if (!m) return pkg(s, undefined, false);
  const exact = /^==\s*([^\s,;]+)$/.exec(m[2]!.split(";")[0]!.trim());
  return pkg(m[1]!, exact?.[1]);
}

/** The packages an install command would add, or null when the command is not an install of named packages. */
export function parseInstallCommand(argv: readonly string[]): InstallCommand | null {
  if (argv.length === 0) return null;
  const prog = (argv[0]!.replace(/\\/g, "/").split("/").at(-1) ?? "").toLowerCase().replace(/\.(exe|cmd|bat)$/, "").replace(/^(python|pip)\d+(\.\d+)?$/, "$1");
  let args = argv.slice(1);
  let tool = prog;
  const make = (ecosystem: Ecosystem, packages: RequestedPackage[]): InstallCommand | null => (packages.length > 0 ? { ecosystem, tool, packages } : null);

  if (NODE_TOOLS.has(prog)) {
    const sub = args.find((t) => !t.startsWith("-"));
    if (!sub || !["install", "i", "add"].includes(sub)) return null;
    if (prog === "yarn" && sub !== "add") return null;
    const rest = positionals(args.slice(args.indexOf(sub) + 1), NODE_VALUE_FLAGS);
    return make("npm", rest.map(splitNodeSpec));
  }
  if (prog === "python" && args[0] === "-m" && args[1] === "pip") {
    tool = "pip";
    args = args.slice(2);
    return parseInstallCommand(["pip", ...args]);
  }
  if (prog === "pip") {
    if (args.find((t) => !t.startsWith("-")) !== "install") return null;
    return make("pypi", positionals(args.slice(args.indexOf("install") + 1), PIP_VALUE_FLAGS).filter((t) => t !== ".").map(splitPipSpec));
  }
  if (prog === "uv") {
    const subs = args.filter((t) => !t.startsWith("-"));
    if (subs[0] === "add") return make("pypi", positionals(args.slice(args.indexOf("add") + 1), PIP_VALUE_FLAGS).map(splitPipSpec));
    if (subs[0] === "pip" && subs[1] === "install") return make("pypi", positionals(args.slice(args.indexOf("install") + 1), PIP_VALUE_FLAGS).filter((t) => t !== ".").map(splitPipSpec));
    return null;
  }
  if (prog === "poetry" || prog === "pdm" || prog === "pipenv") {
    const sub = args.find((t) => !t.startsWith("-"));
    if (!sub || (prog === "pipenv" ? sub !== "install" : sub !== "add")) return null;
    return make("pypi", positionals(args.slice(args.indexOf(sub) + 1), PIP_VALUE_FLAGS).map(splitPipSpec));
  }
  if (prog === "cargo") {
    if (args.find((t) => !t.startsWith("-")) !== "add") return null;
    return make("cargo", positionals(args.slice(args.indexOf("add") + 1), CARGO_VALUE_FLAGS).map((s) => {
      if (nonRegistry(s)) return pkg(s, undefined, false);
      const at = s.lastIndexOf("@");
      return at > 0 ? pkg(s.slice(0, at), s.slice(at + 1)) : pkg(s, undefined);
    }));
  }
  if (prog === "dotnet") {
    const i = args.indexOf("package");
    if (args[0] !== "add" || i < 0 || i + 1 >= args.length) return null;
    const name = args[i + 1]!;
    if (name.startsWith("-")) return null;
    const vi = args.findIndex((t, k) => k > i && (t === "-v" || t === "--version"));
    const eq = args.find((t) => t.startsWith("--version="));
    return make("nuget", [pkg(name, vi >= 0 ? args[vi + 1] : eq?.slice("--version=".length))]);
  }
  if (prog === "go") {
    if (args[0] !== "get") return null;
    return make("go", positionals(args.slice(1), new Set()).map((s) => {
      const at = s.lastIndexOf("@");
      return at > 0 ? pkg(s.slice(0, at), s.slice(at + 1)) : pkg(s, undefined);
    }));
  }
  if (prog === "composer") {
    if (args[0] !== "require") return null;
    return make("composer", positionals(args.slice(1), new Set()).map((s) => {
      const c = s.indexOf(":");
      return c > 0 ? pkg(s.slice(0, c), s.slice(c + 1)) : pkg(s, undefined);
    }));
  }
  if (prog === "gem") {
    if (args[0] !== "install") return null;
    return make("gem", positionals(args.slice(1), new Set(["-v", "--version"])).map((s) => pkg(s, undefined)));
  }
  return null;
}

// ---- the read-only lookup -----------------------------------------------------------------------------------------

export interface LookupResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
}
/** Runs a read-only lookup command. Tests inject a fake; `spawnLookup` is the real one. */
export type LookupRunner = (argv: readonly string[]) => LookupResult;

/** argv for each ecosystem's read-only lookup, or null where none is defined here.
 *  UNVERIFIED: the commands and the output parsing below follow each tool's documented output as recalled on 2026-12-16 and
 *  were tested only against canned output, never live. Probe each against the real tool before relying on it. */
export function lookupArgv(eco: Ecosystem, name: string): string[] | null {
  switch (eco) {
    case "npm": return ["npm", "view", name, "versions", "--json"];
    case "pypi": return ["pip", "index", "versions", name];
    case "nuget": return ["dotnet", "package", "search", name, "--exact-match", "--format", "json"];
    case "cargo": return ["cargo", "search", name, "--limit", "10"];
    case "go": return ["go", "list", "-m", "-versions", name];
    default: return null;
  }
}

export const spawnLookup: LookupRunner = (argv) => {
  const r = spawnSync(argv[0]!, argv.slice(1), { encoding: "utf8", timeout: 30_000, maxBuffer: 4 * 1024 * 1024, shell: false });
  return { exitCode: r.status, stdout: r.stdout ?? "", stderr: (r.stderr ?? "") + (r.error ? ` ${r.error.message}` : "") };
};

export type Existence = "exists" | "not-found" | "unverifiable";
export type VersionStatus = "found" | "not-found" | "unchecked";
export interface Interpreted {
  existence: Existence;
  version: VersionStatus;
  detail: string;
}

const NOT_FOUND: Record<string, RegExp> = {
  npm: /\bE404\b|404 Not Found|is not in this registry/i,
  pypi: /No matching distribution found|from versions: none|Could not find a version/i,
  go: /not found|no matching versions|cannot find module|invalid version|404|410/i,
};
const EXACT_VERSION = /^v?\d+(?:\.\d+)*(?:[-+.][0-9A-Za-z.-]+)?$/;

function versionsIn(eco: Ecosystem, out: string): string[] {
  if (eco === "npm") {
    try {
      const v = JSON.parse(out) as unknown;
      return Array.isArray(v) ? v.map(String) : typeof v === "string" ? [v] : [];
    } catch {
      return [];
    }
  }
  if (eco === "pypi") return (/Available versions:\s*(.*)/i.exec(out)?.[1] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (eco === "go") return out.trim().split(/\s+/).slice(1);
  return [];
}

function nugetHas(out: string, name: string): boolean {
  const want = name.toLowerCase();
  const walk = (v: unknown): boolean => {
    if (Array.isArray(v)) return v.some(walk);
    if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      if (typeof o["id"] === "string" && o["id"].toLowerCase() === want) return true;
      return Object.values(o).some(walk);
    }
    return false;
  };
  try {
    return walk(JSON.parse(out));
  } catch {
    return false;
  }
}

/** Read a lookup's result. Only a not-found answer from the registry means "not found": a network or tool failure is "unverifiable". */
export function interpretLookup(eco: Ecosystem, name: string, version: string | undefined, r: LookupResult): Interpreted {
  const err = `${r.stderr}\n${r.stdout}`;
  if (eco === "nuget" || eco === "cargo") {
    if (r.exitCode !== 0) return { existence: "unverifiable", version: "unchecked", detail: `the lookup failed (exit ${r.exitCode}); the package manager or network is unavailable` };
    const has = eco === "nuget" ? nugetHas(r.stdout, name) : r.stdout.split("\n").some((l) => l.toLowerCase().startsWith(`${name.toLowerCase()} = `));
    return has ? { existence: "exists", version: "unchecked", detail: "found; the version is not checked for this ecosystem" } : { existence: "not-found", version: "unchecked", detail: "the registry search has no package with exactly this name" };
  }
  if (r.exitCode !== 0) {
    return NOT_FOUND[eco]?.test(err)
      ? { existence: "not-found", version: "unchecked", detail: "the registry has no package with this name" }
      : { existence: "unverifiable", version: "unchecked", detail: `the lookup failed (exit ${r.exitCode}) without a not-found answer; the registry or network is unavailable` };
  }
  const versions = versionsIn(eco, r.stdout);
  if (versions.length === 0 && eco === "npm" && r.stdout.trim() === "") return { existence: "not-found", version: "unchecked", detail: "the registry returned no versions" };
  if (version === undefined || !EXACT_VERSION.test(version)) return { existence: "exists", version: "unchecked", detail: "found; no exact version was requested" };
  const norm = (v: string): string => v.replace(/^v/, "");
  return versions.some((v) => norm(v) === norm(version))
    ? { existence: "exists", version: "found", detail: "found with this version" }
    : { existence: "exists", version: "not-found", detail: `the package exists but version ${version} is not published` };
}

// ---- look-alike names -----------------------------------------------------------------------------------------

/** Optimal string alignment distance: insert, delete, substitute, swap two neighbours. */
export function editDistance(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, d[i - 2]![j - 2]! + 1);
      d[i]![j] = v;
    }
  }
  return d[a.length]![b.length]!;
}

/** Package names compare lowercased; Python treats `-`, `_` and `.` as one. */
export const normalizeName = (eco: Ecosystem, name: string): string => (eco === "pypi" ? name.toLowerCase().replace(/[-_.]+/g, "-") : name.toLowerCase());

/**
 * Names within the distance limit of `name`, excluding `name` itself. The plan says "one or two characters"; a name under 6
 * characters is held to one, and under 4 is not compared, so short names do not match half the registry.
 */
export function lookAlikes(eco: Ecosystem, name: string, known: Iterable<string>): string[] {
  const n = normalizeName(eco, name);
  if (n.length < 4) return [];
  const limit = n.length >= 6 ? 2 : 1;
  const out = new Set<string>();
  for (const k of known) {
    const c = normalizeName(eco, k);
    if (c === n) return []; // the name is itself a known one
    if (Math.abs(c.length - n.length) <= limit && editDistance(n, c) <= limit) out.add(k);
  }
  return [...out].sort();
}

// ---- the project's own dependencies ----------------------------------------------------------------------------

/** Names already declared: `package.json` (all four dependency groups) and `requirements*.txt`. Other manifests are not read yet. */
export function readProjectDependencies(projectDir: string): Partial<Record<Ecosystem, string[]>> {
  const out: Partial<Record<Ecosystem, string[]>> = {};
  const pj = join(projectDir, "package.json");
  if (existsSync(pj)) {
    try {
      const j = JSON.parse(readFileSync(pj, "utf8")) as Record<string, unknown>;
      out.npm = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"].flatMap((g) => Object.keys((j[g] as object | undefined) ?? {}));
    } catch {
      out.npm = [];
    }
  }
  const rq = join(projectDir, "requirements.txt");
  if (existsSync(rq)) {
    out.pypi = readFileSync(rq, "utf8").split("\n").map((l) => /^([A-Za-z0-9][A-Za-z0-9._-]*)/.exec(l.trim())?.[1]).filter((x): x is string => !!x);
  }
  return out;
}

// ---- named in the approved design --------------------------------------------------------------------------------

const esc = (s: string): string => s.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");

/** Does any design text name the package? A whole-name match, not a part of a longer name. */
export function namedInDesign(eco: Ecosystem, name: string, texts: readonly string[]): boolean {
  const body = eco === "pypi" ? name.split(/[-_.]+/).map(esc).join("[-_.]") : esc(name);
  const re = new RegExp(`(?<![A-Za-z0-9_@/.-])${body}(?![A-Za-z0-9_-]|\\.[A-Za-z0-9])`, "i");
  return texts.some((t) => re.test(t));
}

// ---- the check ---------------------------------------------------------------------------------------------------

export interface DependencyProblem {
  code: "not-in-design" | "not-found" | "version-not-found" | "unverifiable" | "not-registry" | "no-lookup";
  message: string;
}
export interface DependencyFlag {
  code: "look-alike";
  message: string;
  similarTo: string[];
}
export interface DependencyEntry {
  name: string;
  version?: string;
  ecosystem: Ecosystem;
  /** Already declared in the project: not a new dependency, not looked up. */
  existing: boolean;
  refusals: DependencyProblem[];
  flags: DependencyFlag[];
}
export interface DependencyReport {
  /** True when nothing is refused. Flags do not refuse; they must be shown to the user and the Security Reviewer. */
  ok: boolean;
  command: InstallCommand | null;
  entries: DependencyEntry[];
  problems: string[];
}

export interface DependencyCheckInput {
  argv: readonly string[];
  projectDir: string;
  /** Text of the approved TDD and LLD documents (the runner reads them; only approved ones count). */
  designTexts: readonly string[];
  run: LookupRunner;
}

export function checkDependencies(input: DependencyCheckInput): DependencyReport {
  const command = parseInstallCommand(input.argv);
  if (!command) return { ok: true, command: null, entries: [], problems: [] };
  const eco = command.ecosystem;
  const project = readProjectDependencies(input.projectDir)[eco] ?? [];
  const projectNorm = new Set(project.map((n) => normalizeName(eco, n)));
  const { popular, problems } = loadPopular(input.projectDir);
  const known = [...new Set([...(popular[eco] ?? []), ...project])];
  const entries: DependencyEntry[] = command.packages.map((p) => {
    const entry: DependencyEntry = { name: p.name, ...(p.version !== undefined ? { version: p.version } : {}), ecosystem: eco, existing: false, refusals: [], flags: [] };
    if (!p.registry) {
      entry.refusals.push({ code: "not-registry", message: `${p.name} is a path, URL or archive, not a registry name; it cannot be looked up and needs the user's decision` });
      return entry;
    }
    if (projectNorm.has(normalizeName(eco, p.name))) {
      entry.existing = true;
      return entry;
    }
    if (!namedInDesign(eco, p.name, input.designTexts)) entry.refusals.push({ code: "not-in-design", message: `${p.name} is not named in the approved design (TDD or LLD)` });
    const argv = lookupArgv(eco, p.name);
    if (!argv) {
      entry.refusals.push({ code: "no-lookup", message: `no read-only lookup is defined for ${eco}; ${p.name} cannot be verified` });
    } else {
      const r = interpretLookup(eco, p.name, p.version, input.run(argv));
      if (r.existence === "not-found") entry.refusals.push({ code: "not-found", message: `${p.name}: ${r.detail}` });
      else if (r.existence === "unverifiable") entry.refusals.push({ code: "unverifiable", message: `${p.name}: ${r.detail}` });
      else if (r.version === "not-found") entry.refusals.push({ code: "version-not-found", message: `${p.name}: ${r.detail}` });
    }
    const like = lookAlikes(eco, p.name, known);
    if (like.length > 0) entry.flags.push({ code: "look-alike", similarTo: like, message: `${p.name} is one or two characters from ${like.join(", ")}; check it is the package meant` });
    return entry;
  });
  return { ok: entries.every((e) => e.refusals.length === 0), command, entries, problems };
}

/** One line per refusal or flag, for the runner to print; empty when everything passed. */
export function formatDependencyReport(r: DependencyReport): string[] {
  return r.entries.flatMap((e) => [...e.refusals.map((x) => `refused ${x.code}: ${x.message}`), ...e.flags.map((x) => `flagged ${x.code}: ${x.message}`)]);
}

export { ECOSYSTEMS };
