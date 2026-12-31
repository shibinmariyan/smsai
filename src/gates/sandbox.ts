// The runner's own sandbox for check commands (m4/PLAN.md S1, decided 2026-12-22: option (a)). Plan section 8 item 6
// says a check "runs inside the same sandbox as the agents", but the runner runs outside the host sandbox (Claude Code
// `excludedCommands`; Codex and Copilot through `smsai mcp`), so `smsai check -- npm test` would run test code an agent
// may have edited with the user's file and network access. Here the runner wraps each check itself:
//  - Linux: bubblewrap (`bwrap`), which every host sandbox on Linux already needs;
//  - macOS: `sandbox-exec` with a generated profile, verified by a real check in CI on macos-latest (2026-12-29);
//  - anything else, or a probe that fails: the check runs as before and its record says "not sandboxed" and why.
// Inside: the whole file system read-only; the project writable except the protected paths; the check's own HOME
// writable; P1 files in the project hidden; the real home hidden except the tool folders on PATH; network off unless the
// confirmed command allows it. These are the runner's rules for its own child; the agents' rules stay with each host.
import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, lstatSync, readdirSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathGlobToRegExp } from "../core/glob.ts";

export interface SandboxSpec {
  /** The project root: writable, except `readOnly` and `hidden`. */
  root: string;
  /** The check's HOME: writable. */
  home: string;
  /** Absolute paths inside the root that stay read-only (the protected paths that exist). */
  readOnly: string[];
  /** Absolute paths inside the root that are hidden: a file cannot be opened (bwrap: EACCES), a folder is empty. */
  hidden: string[];
  network: boolean;
  /** The walk stopped at its entry limit, so `readOnly` and `hidden` may miss deeper paths. */
  incomplete?: boolean;
}

export interface SandboxInfo {
  level: "sandboxed" | "not sandboxed";
  tool?: "bwrap" | "sandbox-exec";
  network?: boolean;
  reason?: string;
  incomplete?: boolean;
}

/** P1 file names (matched on the base name), the same set the host rules deny to reads; templates stay visible. */
export const HIDDEN_NAMES = [".env", ".env.*", "*credentials*.json", "*id_rsa*", "*id_ed25519*", "*.pem", "*.key", "*.p12", "*.pfx", "*.tfstate", "*.tfstate.*", "*.tfvars", ".netrc", ".git-credentials", ".npmrc", ".pypirc"];
export const VISIBLE_NAMES = [".env.example", ".env.sample", ".env.template", ".env.dist"];
/** Folders the walk does not enter: dependencies and caches, where a P1 file is not the project's own. */
const SKIP_DIRS = new Set(["node_modules", ".venv", "venv", "__pycache__", ".tox", ".mypy_cache", ".pytest_cache", "target", ".gradle"]);
/** Home folders never re-exposed whole, even when a PATH entry is under them: only that entry is. */
const HOME_SENSITIVE = new Set([".local", ".config", ".ssh", ".aws", ".gnupg", ".smsai", ".claude", ".codex", ".copilot", ".docker", ".kube", ".azure", ".gcloud"]);
/** Credential files inside tool folders that are re-exposed. */
const HOME_TOOL_SECRETS = [".cargo/credentials", ".cargo/credentials.toml"];
const WALK_LIMIT = 50_000;

const toRes = (globs: readonly string[]): RegExp[] => globs.map(pathGlobToRegExp);
const HIDDEN_RE = toRes(HIDDEN_NAMES);
const VISIBLE_RE = toRes(VISIBLE_NAMES);

/**
 * Walk the project once and list the protected paths that exist (`readOnlyGlobs`, relative globs such as `.git` and
 * `.git/**`) and the P1 files and policy read-denied paths (`hiddenGlobs`, relative globs) to hide.
 */
export function sandboxSpec(o: { root: string; home: string; readOnlyGlobs: readonly string[]; hiddenGlobs?: readonly string[]; network: boolean }): SandboxSpec {
  const root = realpathSync(o.root);
  const ro = toRes(o.readOnlyGlobs);
  const hid = toRes(o.hiddenGlobs ?? []);
  const readOnly: string[] = [];
  const hidden: string[] = [];
  let seen = 0;
  let incomplete = false;
  const walk = (dir: string, underRo: boolean): void => {
    let names: string[];
    try {
      names = readdirSync(dir).sort();
    } catch {
      return;
    }
    for (const name of names) {
      if (++seen > WALK_LIMIT) {
        incomplete = true;
        return;
      }
      const abs = join(dir, name);
      const rel = relative(root, abs).split(sep).join("/");
      let st;
      try {
        st = statSync(abs, { throwIfNoEntry: false });
      } catch {
        continue;
      }
      if (!st) continue;
      const isDir = st.isDirectory();
      const isHidden = hid.some((r) => r.test(rel)) || (!isDir && HIDDEN_RE.some((r) => r.test(name)) && !VISIBLE_RE.some((r) => r.test(name)));
      if (isHidden) {
        hidden.push(abs);
        continue;
      }
      const isRo = !underRo && ro.some((r) => r.test(rel));
      if (isRo) readOnly.push(abs);
      if (isDir && !SKIP_DIRS.has(name) && name !== ".git") walk(abs, underRo || isRo);
    }
  };
  walk(root, false);
  return { root, home: o.home, readOnly, hidden, network: o.network, ...(incomplete ? { incomplete: true } : {}) };
}

/** Home folders that hold credentials: never re-exposed, not even an install prefix a tool links into. */
const HOME_CREDENTIALS = new Set([...HOME_SENSITIVE].filter((d) => d !== ".local"));

/**
 * Install prefixes under the real home that executables in `binDirs` link into: a venv's `bin/python` made by uv is a
 * link to `~/.local/share/uv/python/<version>/bin/python3`, and without that prefix the interpreter cannot start in the
 * sandbox (pass-rate 2026-12-23: every Python check failed). A link to `<prefix>/bin/<tool>` exposes `<prefix>`, at least
 * two levels below the home and never inside a credentials folder.
 */
export function linkedPrefixes(realHome: string, binDirs: readonly string[]): string[] {
  const out = new Set<string>();
  for (const dir of binDirs) {
    let names: string[];
    try { names = readdirSync(dir).slice(0, 500); } catch { continue; }
    for (const name of names) {
      // Every hop of the link chain counts, not only the end: uv's `cpython-3.13-…` is itself a link to
      // `cpython-3.13.18-…`, and the process opens the path as linked, so both must exist in the sandbox.
      const hops: string[] = [];
      let cur = join(dir, name);
      try {
        for (let i = 0; i < 16 && lstatSync(cur).isSymbolicLink(); i++) { cur = resolve(dirname(cur), readlinkSync(cur)); hops.push(cur); }
        if (hops.length > 0) hops.push(realpathSync(cur));
      } catch { continue; }
      for (const target of hops) {
        const rel = relative(realHome, target);
        if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) continue;
        if (basename(dirname(target)) !== "bin") continue;
        const prefix = dirname(dirname(target));
        const parts = relative(realHome, prefix).split(sep);
        if (parts.length < 2 || parts[0] === "" || HOME_CREDENTIALS.has(parts[0]!)) continue;
        out.add(prefix);
      }
    }
  }
  return [...out].sort();
}

/** Home folders to re-expose read-only: the tool folders the PATH entries under the real home live in, and the install
 * prefixes that executables on PATH or in the project's own virtualenv (`.venv/bin`, `venv/bin`) link into. */
export function homeToolDirs(realHome: string, pathVar: string, projectRoot?: string): string[] {
  const out = new Set<string>();
  const binDirs = pathVar.split(":").filter((p) => p && isAbsolute(p));
  if (projectRoot) binDirs.push(join(projectRoot, ".venv", "bin"), join(projectRoot, "venv", "bin"));
  for (const d of linkedPrefixes(realHome, binDirs)) out.add(d);
  for (const p of pathVar.split(":")) {
    if (!p || !isAbsolute(p) || !existsSync(p)) continue;
    const rel = relative(realHome, p);
    if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) continue;
    const top = rel.split(sep)[0]!;
    // ~/.nvm/versions/node/v26/bin needs its lib folder too; ~/.local/bin and ~/bin are exposed alone.
    const parent = dirname(p);
    if (HOME_SENSITIVE.has(top) || basename(p) !== "bin" || parent === realHome) out.add(p);
    else out.add(join(realHome, top));
    if (top === ".cargo" && existsSync(join(realHome, ".rustup"))) out.add(join(realHome, ".rustup"));
    // `pip install --user` puts the scripts in ~/.local/bin and their packages in ~/.local/lib (full suite 2026-12-22:
    // pytest from ~/.local/bin failed with "No module named '_pytest'" until this was exposed). No credentials live there.
    if (top === ".local" && p === join(realHome, ".local", "bin") && existsSync(join(realHome, ".local", "lib"))) out.add(join(realHome, ".local", "lib"));
  }
  return [...out].sort();
}

export interface Probe { ok: boolean; reason?: string; /** The absolute path of bwrap. */ path?: string }

/** bwrap's absolute path on the runner's PATH, so the check's own PATH cannot pick another one. */
function findBwrap(): string | null {
  for (const d of (process.env["PATH"] ?? "/usr/bin:/bin").split(":")) {
    if (!d || !isAbsolute(d)) continue;
    const f = join(d, "bwrap");
    try {
      accessSync(f, constants.X_OK);
      return f;
    } catch {
      /* not here */
    }
  }
  return null;
}

let bwrapProbe: Probe | undefined;
function probeBwrap(): Probe {
  if (bwrapProbe) return bwrapProbe;
  const bin = findBwrap();
  if (!bin) return (bwrapProbe = { ok: false, reason: "bwrap is not installed (not found on PATH)" });
  const r = spawnSync(bin, ["--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--unshare-all", "--die-with-parent", "true"], { stdio: "ignore", timeout: 10_000 });
  bwrapProbe = r.error ? { ok: false, reason: `bwrap could not run (${(r.error as NodeJS.ErrnoException).code ?? r.error.message})` } : r.status === 0 ? { ok: true, path: bin } : { ok: false, reason: `bwrap could not start a sandbox here (exit ${r.status}); user namespaces may be disabled` };
  return bwrapProbe;
}

export interface WrapDeps {
  platform?: NodeJS.Platform;
  realHome?: string;
  pathVar?: string;
  probe?: () => Probe;
}

/** The argv that runs `argv` inside the sandbox, or `argv` itself with the reason it is not sandboxed. */
export function wrapCommand(argv: readonly string[], spec: SandboxSpec, deps: WrapDeps = {}): { argv: string[]; info: SandboxInfo } {
  const platform = deps.platform ?? process.platform;
  const realHome = deps.realHome ?? homedir();
  const pathVar = deps.pathVar ?? process.env["PATH"] ?? "";
  const extra = spec.incomplete ? { incomplete: true } : {};
  if (platform === "linux") {
    const p = (deps.probe ?? probeBwrap)();
    if (!p.ok) return { argv: [...argv], info: { level: "not sandboxed", reason: p.reason ?? "bwrap unavailable", ...extra } };
    return { argv: [p.path ?? "bwrap", ...bwrapArgs(spec, realHome, pathVar), "--", ...argv], info: { level: "sandboxed", tool: "bwrap", network: spec.network, ...extra } };
  }
  if (platform === "darwin") {
    return { argv: ["/usr/bin/sandbox-exec", "-p", seatbeltProfile(spec, realHome, pathVar), "--", ...argv], info: { level: "sandboxed", tool: "sandbox-exec", network: spec.network, ...extra } };
  }
  return { argv: [...argv], info: { level: "not sandboxed", reason: `no sandbox for checks on ${platform}`, ...extra } };
}

/** bwrap applies its options in order, so later mounts sit on top of earlier ones. */
export function bwrapArgs(spec: SandboxSpec, realHome: string, pathVar: string): string[] {
  const a = ["--die-with-parent", "--unshare-all", ...(spec.network ? ["--share-net"] : []), "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--tmpfs", "/tmp"];
  if (realHome && realHome !== "/" && existsSync(realHome)) {
    a.push("--tmpfs", realHome);
    for (const d of homeToolDirs(realHome, pathVar, spec.root)) a.push("--ro-bind", d, d);
    for (const s of HOME_TOOL_SECRETS) if (existsSync(join(realHome, s))) a.push("--ro-bind", "/dev/null", join(realHome, s));
  }
  // Tools on PATH stay runnable: a PATH folder under /tmp (the sandbox's own empty tmpfs) is bound back read-only; for a
  // `bin` folder, its parent too, as a virtualenv's packages live beside it in `lib`.
  for (const d of [...new Set(pathVar.split(":"))]) {
    if (!d.startsWith("/tmp/") || !existsSync(d)) continue;
    const b = basename(d) === "bin" && dirname(d) !== "/tmp" ? dirname(d) : d;
    a.push("--ro-bind", b, b);
  }
  a.push("--bind", spec.root, spec.root, "--bind", spec.home, spec.home);
  for (const p of spec.readOnly) a.push("--ro-bind", p, p);
  for (const p of spec.hidden) a.push(...(isDirSafe(p) ? ["--tmpfs", p] : ["--ro-bind", "/dev/null", p]));
  return a;
}

function isDirSafe(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

const q = (s: string): string => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

/** The macOS profile: later rules win in SBPL, so the denies come after the allows they narrow. NOT YET VERIFIED on a Mac. */
export function seatbeltProfile(spec: SandboxSpec, realHome: string, pathVar: string): string {
  const lines = ["(version 1)", "(allow default)"];
  if (!spec.network) lines.push("(deny network*)", '(allow network* (local unix))');
  lines.push("(deny file-write*)");
  lines.push(`(allow file-write* (subpath ${q(spec.root)}) (subpath ${q(spec.home)}) (subpath "/private/tmp") (subpath "/private/var/folders") (literal "/dev/null") (literal "/dev/tty"))`);
  if (realHome && realHome !== "/") {
    lines.push(`(deny file-read* (subpath ${q(realHome)}))`);
    const allow = [spec.root, spec.home, ...homeToolDirs(realHome, pathVar, spec.root)].filter((d) => d === realHome || d.startsWith(realHome + "/"));
    if (allow.length > 0) lines.push(`(allow file-read* ${allow.map((d) => `(subpath ${q(d)})`).join(" ")})`);
    // The folders above the project must stay listable for the process to reach its working folder.
    lines.push(`(allow file-read-metadata (subpath ${q(realHome)}))`);
    const secrets = HOME_TOOL_SECRETS.map((s) => join(realHome, s));
    lines.push(`(deny file-read* ${secrets.map((s) => `(literal ${q(s)})`).join(" ")})`);
  }
  if (spec.readOnly.length > 0) lines.push(`(deny file-write* ${spec.readOnly.map((p) => `(subpath ${q(p)})`).join(" ")})`);
  if (spec.hidden.length > 0) lines.push(`(deny file-read* file-write* ${spec.hidden.map((p) => `(subpath ${q(p)})`).join(" ")})`);
  return lines.join("\n");
}

/** For tests: forget the bwrap probe. */
export function resetSandboxProbe(): void {
  bwrapProbe = undefined;
}
