// The script files a policy check command runs, and their hash (plan section 8 item 10: "the command, and a hash of the
// script files it runs (for example the `package.json` script it calls) ... a changed script needs a new approval").
// The hash covers only the named script, never the configs and code that script loads (the plan says so). Decision
// 2026-12-21: pinned at approval (project requests) and at run start (every layer); a change refuses the gate until the user
// accepts it (`smsai approve check-scripts`) or approves the request again.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { readJson, writeJsonAtomic } from "../core/json-file.ts";
import { checkCommandAllow } from "../policy/check.ts";
import { resolveInside, safeRelative } from "../run/inputs.ts";

/** One script a command runs: a file (`scripts/lint.sh`) or a package.json script (`package.json#scripts.lint`). `sha256` null: it does not exist. */
export interface ScriptTarget { path: string; sha256: string | null }

const sha = (b: Buffer | string): string => createHash("sha256").update(b).digest("hex");

/** Package managers whose `<pm> <name>` or `<pm> run <name>` runs a package.json script. */
const PACKAGE_MANAGERS = new Set(["npm", "pnpm", "yarn", "bun"]);
const RUN_WORDS = new Set(["run", "run-script", "rum", "urn"]);
/** npm's lifecycle shorthands: `npm test` runs the "test" script. */
const NPM_SHORTHAND: Record<string, string> = { test: "test", t: "test", tst: "test", start: "start", stop: "stop", restart: "restart" };
/** Interpreters whose first non-option argument is the script file. */
const INTERPRETERS = new Set(["node", "python", "python3", "bash", "sh", "zsh", "ruby", "perl", "php", "tsx", "ts-node", "deno"]);
const MAKEFILES = ["GNUmakefile", "makefile", "Makefile"];

function packageScripts(projectDir: string): Record<string, unknown> | null {
  const p = join(projectDir, "package.json");
  if (!existsSync(p)) return null;
  try {
    const v = readJson(p) as { scripts?: unknown } | null;
    return v && typeof v.scripts === "object" && v.scripts !== null && !Array.isArray(v.scripts) ? (v.scripts as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The script, with the pre and post scripts npm also runs. A script that is not there is recorded as missing (null). */
function scriptTargetsOf(projectDir: string, name: string): ScriptTarget[] {
  const scripts = packageScripts(projectDir) ?? {};
  const out: ScriptTarget[] = [];
  for (const n of [`pre${name}`, name, `post${name}`]) {
    const v = scripts[n];
    if (n !== name && typeof v !== "string") continue;
    out.push({ path: `package.json#scripts.${n}`, sha256: typeof v === "string" ? sha(v) : null });
  }
  return out;
}

/** A project-relative script file; null for a path outside the project (not one of the project's scripts). A missing file, or one that resolves outside the project, has sha256 null. */
function fileTarget(projectDir: string, rel: string): ScriptTarget | null {
  const safe = safeRelative(rel);
  if (!safe) return null;
  const real = resolveInside(projectDir, safe);
  return { path: safe, sha256: real ? sha(readFileSync(real)) : null };
}

/**
 * The scripts `command` runs, as far as the command line names them. A program on PATH (eslint, pytest) names no script, so
 * the list is empty; so is a command that cannot be split without a shell (the gate refuses those anyway).
 */
export function scriptTargets(projectDir: string, command: string): ScriptTarget[] {
  const argv = command.trim().split(/\s+/).filter(Boolean);
  if (argv.length === 0) return [];
  const prog = basename(argv[0]!);
  const args = argv.slice(1);
  if (PACKAGE_MANAGERS.has(prog)) {
    const first = args.find((a) => !a.startsWith("-"));
    if (first === undefined) return [];
    if (RUN_WORDS.has(first)) {
      const name = args.slice(args.indexOf(first) + 1).find((a) => !a.startsWith("-"));
      return name ? scriptTargetsOf(projectDir, name) : [];
    }
    if (prog === "npm") return NPM_SHORTHAND[first] ? scriptTargetsOf(projectDir, NPM_SHORTHAND[first]!) : [];
    if (prog === "bun" && first === "test") return []; // bun's own test runner
    // pnpm, yarn and bun run a script by its bare name when the project has one.
    const scripts = packageScripts(projectDir);
    return scripts && typeof scripts[first] === "string" ? scriptTargetsOf(projectDir, first) : [];
  }
  if (INTERPRETERS.has(prog)) {
    const rest = prog === "deno" && args[0] === "run" ? args.slice(1) : args;
    if (rest.includes("-m") || rest.includes("-c") || rest.includes("-e")) return []; // a module or inline code: no file
    const file = rest.find((a) => !a.startsWith("-"));
    const t = file ? fileTarget(projectDir, file) : null;
    return t ? [t] : [];
  }
  if (prog === "make") {
    // Match the folder's real names, not existsSync: on a case-insensitive file system (macOS, Windows) "makefile"
    // exists when the file is "Makefile", and the recorded path must be the one git and the path checks see.
    let names: Set<string>;
    try { names = new Set(readdirSync(projectDir)); } catch { names = new Set(); }
    const f = MAKEFILES.find((m) => names.has(m));
    const t = f ? fileTarget(projectDir, f) : null;
    return t ? [t] : [];
  }
  if (argv[0]!.includes("/")) {
    const t = fileTarget(projectDir, argv[0]!);
    return t ? [t] : [];
  }
  return [];
}

/** One hash over every target, in path order. A command with no script files has the hash of the empty list. */
export function scriptsHash(targets: readonly ScriptTarget[]): string {
  return sha(JSON.stringify([...targets].sort((a, b) => a.path.localeCompare(b.path)).map((t) => [t.path, t.sha256])));
}

/** The hash `smsai approve check-scripts` takes: this run, this entry at this entry hash, these scripts. */
export function checkScriptsApprovalHash(run: string, entryHash: string, scripts: string): string {
  return sha(`check-scripts\0${run}\0${entryHash}\0${scripts}`);
}

export const CHECK_SCRIPTS_SUBJECT = "check-scripts";
export const CHECK_SCRIPTS_FILE = "check-scripts.json";

export interface ScriptPin { hash: string; files: ScriptTarget[] }
export interface ScriptPins { schema: 1; pinned_at: string; pins: Record<string, ScriptPin> }

/** Pin every check command's scripts at run start, once (a recovered start keeps the first pins). */
export function writeScriptPins(runDir: string, projectDir: string, entries: ReadonlyArray<{ id: string; command: string }>, now: Date): ScriptPins {
  const existing = readScriptPins(runDir);
  if (existing) return existing;
  const pins: Record<string, ScriptPin> = {};
  for (const e of entries) {
    const files = scriptTargets(projectDir, e.command);
    pins[e.id] = { hash: scriptsHash(files), files };
  }
  const doc: ScriptPins = { schema: 1, pinned_at: now.toISOString(), pins };
  writeJsonAtomic(join(runDir, CHECK_SCRIPTS_FILE), doc);
  return doc;
}

export function readScriptPins(runDir: string): ScriptPins | null {
  const p = join(runDir, CHECK_SCRIPTS_FILE);
  if (!existsSync(p)) return null;
  const v = readJson(p) as ScriptPins | null;
  if (!v || v.schema !== 1 || typeof v.pins !== "object" || v.pins === null) throw new Error(`${p}: not a schema 1 check-scripts file`);
  return v;
}

/** The paths whose hash differs between two lists (added, removed or changed). */
export function changedScripts(before: readonly ScriptTarget[], now: readonly ScriptTarget[]): string[] {
  const a = new Map(before.map((t) => [t.path, t.sha256]));
  const b = new Map(now.map((t) => [t.path, t.sha256]));
  return [...new Set([...a.keys(), ...b.keys()])].filter((p) => a.get(p) !== b.get(p)).sort();
}

// ---- the core protections on the script text (plan item 10: "the command, and ... the script files it runs, is checked
// against the core protection deny rules") ---------------------------------------------------------------------------

export interface ScriptProtectionIssue { path: string; segment: string; message: string }

/** Commands of a shell text, one per entry: split at `&&`, `||`, `;`, `|` and line ends, plus what `$(...)` and backticks run. Comment lines are dropped. */
export function shellSegments(text: string): string[] {
  const lines = text.split(/\r?\n/).filter((l) => !/^\s*#/.test(l));
  const body = lines.join("\n");
  const inner = [...body.matchAll(/\$\(([^()]*)\)|`([^`]*)`/g)].map((m) => m[1] ?? m[2] ?? "");
  return [body, ...inner]
    .flatMap((t) => t.split(/&&|\|\||;|\||\n/))
    .map((s) => s.replace(/\$\(([^()]*)\)|`([^`]*)`/g, " ").replace(/^[\s(){}!]+|[\s(){}]+$/g, "").trim())
    .filter((s) => s.length > 0 && !/^(then|else|fi|do|done|esac)$/.test(s));
}

const SHELL_FILE = /\.(sh|bash|zsh)$/;

/** The text of each script a command runs that is a command line: package.json scripts and shell script files. */
function scriptTexts(projectDir: string, command: string): Array<{ path: string; text: string }> {
  const out: Array<{ path: string; text: string }> = [];
  const scripts = packageScripts(projectDir) ?? {};
  for (const t of scriptTargets(projectDir, command)) {
    if (t.sha256 === null) continue;
    const m = /^package\.json#scripts\.(.+)$/.exec(t.path);
    if (m) {
      const v = scripts[m[1]!];
      if (typeof v === "string") out.push({ path: t.path, text: v });
      continue;
    }
    const real = resolveInside(projectDir, t.path);
    if (!real) continue;
    const text = readFileSync(real, "utf8");
    if (SHELL_FILE.test(t.path) || /^#!.*\b(ba|z)?sh\b/.test(text)) out.push({ path: t.path, text });
  }
  return out;
}

/**
 * Each command in the scripts that the core protections refuse (`core-protection-*` rules only: chains and pipes are how
 * scripts are written, so the rules for standing allows do not apply). Empty when there is nothing to refuse.
 */
export function scriptProtectionIssues(projectDir: string, command: string): ScriptProtectionIssue[] {
  const out: ScriptProtectionIssue[] = [];
  for (const s of scriptTexts(projectDir, command)) {
    for (const segment of shellSegments(s.text)) {
      // `set` with options only (`set -euo pipefail`) sets shell options; plain `set` prints every variable and stays refused.
      if (/^set(\s+[-+][A-Za-z]+(\s+[a-z]+)?)+$/.test(segment)) continue;
      const hit = checkCommandAllow(segment).find((i) => i.rule.startsWith("core-protection-"));
      if (hit) out.push({ path: s.path, segment: segment.slice(0, 120), message: hit.message });
    }
  }
  return out;
}
