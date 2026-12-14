// Shared by the scan and the code map: what counts as a P1 path, which folders are never entered,
// a bounded project file index, and the one reader that opens project files.
// The reader refuses P1 paths by name before it touches the disk (plan section 8, item 14, P1).
import { closeSync, fstatSync, openSync, readSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { pathGlobToRegExp } from "../core/glob.ts";
import { SECRET_BASENAMES, SECRET_EXTENSIONS, TEMPLATE_PATH } from "../policy/core-protections.ts";

export interface DirEntry {
  name: string;
  type: "file" | "dir" | "symlink" | "other";
}

/** The only door to the disk and to git. Tests inject one to record what was opened. */
export interface ScanIO {
  readDir(absPath: string): DirEntry[];
  /** File text, or null when the file is larger than maxBytes. Throws on read errors. */
  readText(absPath: string, maxBytes: number): string | null;
  /** Output of a read-only git command, or null when git fails or is missing. */
  git(cwd: string, args: string[]): string | null;
}

export interface ScanLimits {
  /** Files in the index (folders walked). */
  maxIndexFiles: number;
  maxDepth: number;
  /** One file, in bytes. */
  maxFileBytes: number;
  /** All file reads in one scan, in bytes. */
  maxTotalBytes: number;
  /** Source files the code map reads. */
  maxSourceFiles: number;
}

export const DEFAULT_LIMITS: ScanLimits = {
  maxIndexFiles: 20000,
  maxDepth: 10,
  maxFileBytes: 1024 * 1024,
  maxTotalBytes: 16 * 1024 * 1024,
  maxSourceFiles: 5000,
};

// ---- P1 and skipped folders ----

const P1_BASENAMES = SECRET_BASENAMES.map((g) => pathGlobToRegExp(g.toLowerCase()));
const P1_DIRS = new Set([".ssh", ".aws", ".azure", ".gnupg", ".kube"]);

const posix = (p: string): string => p.replaceAll("\\", "/").replace(/^(\.\/)+/, "");

/** True when a project-relative path is P1 (sensitive data). Decided by the path alone, before any read. */
export function isP1Path(rel: string): boolean {
  const norm = posix(rel);
  if (TEMPLATE_PATH.test(norm)) return false;
  const segs = norm.split("/").filter(Boolean).map((s) => s.toLowerCase());
  const base = segs.at(-1) ?? "";
  const dirs = segs.slice(0, -1);
  if (dirs.some((d) => P1_DIRS.has(d))) return true;
  if (dirs.includes(".gnupg")) return true;
  if (dirs.at(-1) === ".docker" && base === "config.json") return true;
  for (let i = 0; i < dirs.length - 1; i++) {
    if (dirs[i] === ".config" && (dirs[i + 1] === "gcloud" || dirs[i + 1] === "gh")) return true;
  }
  const ext = base.includes(".") ? base.slice(base.lastIndexOf(".") + 1) : "";
  return P1_BASENAMES.some((re) => re.test(base)) || SECRET_EXTENSIONS.has(ext);
}

const SKIP_DIRS = new Set([
  "node_modules", ".git", ".smsai", ".hg", ".svn", "vendor", "bower_components", "jspm_packages",
  ".venv", "venv", "__pycache__", ".tox", ".nox", ".mypy_cache", ".pytest_cache", ".ruff_cache", ".eggs", "site-packages",
  "dist", "build", "out", "target", ".next", ".nuxt", ".svelte-kit", ".turbo", ".nx", ".parcel-cache", ".cache",
  "coverage", ".nyc_output", ".gradle", "obj", ".terraform", ".serverless", ".yarn", ".pnpm-store", ".idea", ".vscode",
  "__generated__", "generated",
]);

/** Vendored, generated, cache and P1 folders are never entered. */
export function isSkippedDir(name: string): boolean {
  const n = name.toLowerCase();
  return SKIP_DIRS.has(n) || n.endsWith(".egg-info") || P1_DIRS.has(n) || n === ".gnupg";
}

// ---- default IO ----

export const nodeIO: ScanIO = {
  readDir(abs) {
    return readdirSync(abs, { withFileTypes: true }).map((d) => ({
      name: d.name,
      type: d.isSymbolicLink() ? "symlink" : d.isDirectory() ? "dir" : d.isFile() ? "file" : "other",
    }));
  },
  readText(abs, maxBytes) {
    const fd = openSync(abs, "r");
    try {
      const size = fstatSync(fd).size;
      if (size > maxBytes) return null;
      const buf = Buffer.alloc(size);
      let off = 0;
      while (off < size) {
        const n = readSync(fd, buf, off, size - off, off);
        if (n === 0) break;
        off += n;
      }
      // Strict: a file that is not valid UTF-8 is reported as unreadable ("present, not read"), never decoded with
      // replacement characters, which would hide the damage (and is invalid TOML).
      try {
        return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(buf.subarray(0, off));
      } catch {
        throw new Error("not valid UTF-8");
      }
    } finally {
      closeSync(fd);
    }
  },
  git(cwd, args) {
    // Read-only commands only; the caller passes fixed arguments.
    return spawnGit(cwd, args);
  },
};

function spawnGit(cwd: string, args: string[]): string | null {
  const r = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    timeout: 5000,
    maxBuffer: 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" },
  });
  return r.status === 0 && typeof r.stdout === "string" ? r.stdout : null;
}

// ---- index ----

export interface ProjectIndex {
  /** Project-relative POSIX paths of files, sorted. P1 files, symlinks and skipped folders are not in it. */
  files: string[];
  truncated: boolean;
  /** Folders not entered because of the depth limit. */
  depthLimited: number;
}

export function indexProject(root: string, io: ScanIO = nodeIO, limits: ScanLimits = DEFAULT_LIMITS): ProjectIndex {
  const files: string[] = [];
  let truncated = false;
  let depthLimited = 0;
  const stack: Array<{ rel: string; depth: number }> = [{ rel: "", depth: 0 }];
  while (stack.length > 0) {
    const { rel, depth } = stack.pop()!;
    let entries: DirEntry[];
    try {
      entries = io.readDir(join(root, rel));
    } catch {
      continue;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const subdirs: string[] = [];
    for (const e of entries) {
      const childRel = rel === "" ? e.name : `${rel}/${e.name}`;
      if (e.type === "dir") {
        if (isSkippedDir(e.name)) continue;
        if (depth + 1 > limits.maxDepth) depthLimited++;
        else subdirs.push(childRel);
      } else if (e.type === "file") {
        if (isP1Path(childRel)) continue;
        if (files.length >= limits.maxIndexFiles) {
          truncated = true;
          continue;
        }
        files.push(childRel);
      }
    }
    for (const d of subdirs.reverse()) stack.push({ rel: d, depth: depth + 1 });
  }
  files.sort();
  return { files, truncated, depthLimited };
}

// ---- reader ----

export type ReadResult = { ok: true; text: string; hash: string } | { ok: false; reason: string };

export class GuardedReader {
  readonly hashes = new Map<string, string>();
  readonly paths: string[] = [];
  bytesRead = 0;
  budgetExhausted = false;
  private readonly root: string;
  private readonly io: ScanIO;
  private readonly limits: ScanLimits;

  constructor(root: string, io: ScanIO, limits: ScanLimits) {
    this.root = root;
    this.io = io;
    this.limits = limits;
  }

  read(rel: string, maxBytes = this.limits.maxFileBytes): ReadResult {
    const p = posix(rel);
    if (isP1Path(p)) return { ok: false, reason: "protected path (P1), never read" };
    if (this.bytesRead >= this.limits.maxTotalBytes) {
      this.budgetExhausted = true;
      return { ok: false, reason: "read budget for this scan used up" };
    }
    let text: string | null;
    try {
      text = this.io.readText(join(this.root, p), Math.min(maxBytes, this.limits.maxFileBytes));
    } catch (err) {
      return { ok: false, reason: `unreadable: ${err instanceof Error ? err.message : String(err)}` };
    }
    if (text === null) return { ok: false, reason: `larger than ${Math.min(maxBytes, this.limits.maxFileBytes)} bytes` };
    this.bytesRead += Buffer.byteLength(text);
    this.paths.push(p);
    if (text.includes("\u0000")) return { ok: false, reason: "binary content" };
    const hash = createHash("sha256").update(text).digest("hex");
    this.hashes.set(p, hash);
    return { ok: true, text, hash };
  }
}

// ---- shared path helpers ----

const TEST_FILE = /(^|\/)(test_[^/]+\.py|[^/]+_test\.(py|go)|[^/]+\.(test|spec)\.[cm]?[jt]sx?|[^/]+Tests?\.(java|cs)|[^/]+_spec\.rb|[^/]+Test\.php)$/;
const TEST_DIR = /(^|\/)(tests?|__tests__|specs?|e2e)\//;

export function isTestFile(rel: string): boolean {
  return TEST_FILE.test(rel) || (TEST_DIR.test(rel) && /\.([cm]?[jt]sx?|py)$/.test(rel));
}

export const dirOf = (rel: string): string => (rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "");
export const baseOf = (rel: string): string => rel.slice(rel.lastIndexOf("/") + 1);
