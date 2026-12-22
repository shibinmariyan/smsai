// Thin, safe wrappers over `git`: execFile only (never a shell), arguments as arrays,
// commit messages from a file. Plan section 7 (branches, PR checks), section 3 (commit gate).
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";

export class GitError extends Error {
  readonly args: readonly string[];
  readonly status: number | null;
  readonly stderr: string;
  readonly stdout: string;
  constructor(args: readonly string[], status: number | null, stderr: string, stdout = "") {
    super(`git ${args.slice(0, 3).join(" ")} failed (${status ?? "signal"}): ${stderr.trim().split("\n")[0] ?? ""}`);
    this.name = "GitError";
    this.args = args;
    this.status = status;
    this.stderr = stderr;
    this.stdout = stdout;
  }
}

const GIT_ENV_DROP = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_COMMON_DIR"];

function gitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: "0", LC_ALL: "C", GIT_OPTIONAL_LOCKS: "0" };
  for (const k of GIT_ENV_DROP) delete env[k];
  return env;
}

export interface GitOptions {
  input?: string | Buffer;
  /** Exit codes treated as success (default [0]). */
  okCodes?: number[];
}

export function gitBuffer(repo: string, args: readonly string[], opts: GitOptions = {}): Buffer {
  try {
    return execFileSync("git", ["-C", repo, ...args], {
      env: gitEnv(),
      input: opts.input,
      maxBuffer: 512 * 1024 * 1024,
      stdio: ["pipe", "pipe", "pipe"],
    });
  } catch (err) {
    const e = err as { status?: number | null; stdout?: Buffer; stderr?: Buffer };
    if (typeof e.status === "number" && opts.okCodes?.includes(e.status)) return e.stdout ?? Buffer.alloc(0);
    throw new GitError(args, e.status ?? null, e.stderr?.toString("utf8") ?? String(err), e.stdout?.toString("utf8") ?? "");
  }
}

export function git(repo: string, args: readonly string[], opts: GitOptions = {}): string {
  return gitBuffer(repo, args, opts).toString("utf8");
}

export function revParse(repo: string, rev: string): string {
  if (rev.startsWith("-")) throw new GitError(["rev-parse", rev], null, "revision may not start with '-'");
  return git(repo, ["rev-parse", "--verify", "--end-of-options", `${rev}^{commit}`]).trim();
}

export function tryRevParse(repo: string, rev: string): string | null {
  try {
    return revParse(repo, rev);
  } catch {
    return null;
  }
}

export function currentBranch(repo: string): string | null {
  const out = git(repo, ["symbolic-ref", "--quiet", "--short", "HEAD"], { okCodes: [1] }).trim();
  return out || null;
}

export interface StatusEntry {
  path: string;
  /** Index (staged) and work-tree status letters from porcelain v1; "??" entries have both "?". */
  index: string;
  worktree: string;
  untracked: boolean;
}

/** Tracked files that changed plus untracked files that are not ignored. */
export function statusPorcelain(repo: string): StatusEntry[] {
  const out = git(repo, ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames"]);
  const entries: StatusEntry[] = [];
  for (const rec of out.split("\0")) {
    if (rec.length < 4) continue;
    const index = rec[0]!;
    const worktree = rec[1]!;
    entries.push({ path: rec.slice(3), index, worktree, untracked: index === "?" && worktree === "?" });
  }
  return entries;
}

export function isClean(repo: string): boolean {
  return statusPorcelain(repo).length === 0;
}

/** Paths staged for the next commit (added, copied, modified, deleted, type-changed). */
export function stagedFiles(repo: string, diffFilter = "ACMRTD"): string[] {
  const out = git(repo, ["diff", "--cached", "--name-only", "-z", "--no-renames", `--diff-filter=${diffFilter}`]);
  return out.split("\0").filter((p) => p.length > 0);
}

export interface AddedLine {
  file: string;
  /** 1-based line number in the new file. */
  line: number;
  text: string;
}

/** Parse `git diff -U0` output into added lines per file. */
export function parseAddedLines(diff: string): AddedLine[] {
  const out: AddedLine[] = [];
  let file: string | null = null;
  let line = 0;
  for (const raw of diff.split("\n")) {
    if (raw.startsWith("diff --git ")) {
      file = null;
    } else if (raw.startsWith("+++ ")) {
      const p = raw.slice(4);
      file = p === "/dev/null" ? null : p.startsWith("b/") ? p.slice(2) : p;
      if (file?.startsWith('"')) file = null; // quoted (unusual) names are rare; -z-free parse can't unquote safely
    } else if (raw.startsWith("@@")) {
      const m = /\+(\d+)(?:,(\d+))?/.exec(raw);
      line = m ? Number(m[1]) : 0;
    } else if (file !== null && raw.startsWith("+") && !raw.startsWith("+++")) {
      out.push({ file, line, text: raw.slice(1) });
      line++;
    }
  }
  return out;
}

/** Added lines of the staged change, per file. */
export function stagedAddedLines(repo: string): AddedLine[] {
  return parseAddedLines(
    git(repo, ["-c", "core.quotepath=off", "diff", "--cached", "-U0", "--no-color", "--no-ext-diff", "--no-renames", "--text"]),
  );
}

/** Added lines of `base...head` (what the branch adds), per file. */
export function branchAddedLines(repo: string, base: string, head = "HEAD"): AddedLine[] {
  return parseAddedLines(
    git(repo, ["-c", "core.quotepath=off", "diff", "-U0", "--no-color", "--no-ext-diff", "--no-renames", "--text", `${base}...${head}`, "--"]),
  );
}

const BRANCH_RE = /^[A-Za-z0-9][A-Za-z0-9._\-/]*$/;

function assertEmptyDir(dir: string): void {
  if (!existsSync(dir) || !statSync(dir).isDirectory() || readdirSync(dir).length > 0) {
    throw new GitError(["hooks"], null, `${dir} must be an existing empty folder`);
  }
}

/**
 * Create and switch to a branch from base, only on a clean tree. Switching runs with hooks
 * pointed at an empty folder, so no planted post-checkout hook runs.
 */
export function createBranch(repo: string, name: string, base: string, emptyHooksDir: string, opts: { ignoreDirty?: (path: string) => boolean } = {}): string {
  if (!BRANCH_RE.test(name) || name.endsWith("/") || name.endsWith(".lock") || name.includes("..")) {
    throw new GitError(["branch", name], null, `invalid branch name: ${JSON.stringify(name)}`);
  }
  git(repo, ["check-ref-format", "--branch", name]);
  const dirty = statusPorcelain(repo).filter((e) => !opts.ignoreDirty?.(e.path));
  if (dirty.length > 0) {
    throw new GitError(["branch", name], null, `working tree is not clean (${dirty.length} changed file(s)); branch not created`);
  }
  const baseSha = revParse(repo, base);
  assertEmptyDir(emptyHooksDir);
  git(repo, ["-c", `core.hooksPath=${emptyHooksDir}`, "switch", "--no-guess", "-c", name, baseSha]);
  return baseSha;
}

export interface TrialMerge {
  clean: boolean;
  conflicts: string[];
  /** Which git feature answered. */
  method: "merge-tree-write-tree" | "merge-tree-classic";
}

/** A merge that changes nothing: would merging head into base conflict? (A local check only.) */
export function trialMerge(repo: string, base: string, head: string): TrialMerge {
  const b = revParse(repo, base);
  const h = revParse(repo, head);
  // git >= 2.38: merge-tree --write-tree (exit 1 on conflict, 129 when unsupported).
  try {
    git(repo, ["merge-tree", "--write-tree", "--name-only", "--no-messages", b, h]);
    return { clean: true, conflicts: [], method: "merge-tree-write-tree" };
  } catch (err) {
    if (err instanceof GitError && err.status === 1) {
      const conflicts = err.stdout.split("\n").slice(1).filter((l) => l.length > 0 && !/^[0-9a-f]{40,64}$/.test(l));
      return { clean: false, conflicts: [...new Set(conflicts)], method: "merge-tree-write-tree" };
    }
    if (!(err instanceof GitError) || (err.status !== 129 && err.status !== 128)) throw err;
  }
  const mb = git(repo, ["merge-base", b, h], { okCodes: [1] }).trim();
  if (!mb) return { clean: false, conflicts: ["(no common ancestor)"], method: "merge-tree-classic" };
  const out = git(repo, ["merge-tree", mb, b, h]);
  const conflicts = new Set<string>();
  let lastPath = "";
  for (const l of out.split("\n")) {
    const m = /^\s+(?:our|their|base)\s+\d+ [0-9a-f]+ (.+)$/.exec(l);
    if (m) lastPath = m[1]!;
    if (l.startsWith("+<<<<<<<") && lastPath) conflicts.add(lastPath);
  }
  return { clean: conflicts.size === 0, conflicts: [...conflicts], method: "merge-tree-classic" };
}

/**
 * The only way SMSAI commits: hooks pointed at an empty folder and --no-verify, message from a
 * file. Code planted in a hook never runs (plan section 8, item 19; R55). Returns the new sha.
 */
export function commitWithHooksOff(repo: string, messageFile: string, emptyHooksDir: string): string {
  assertEmptyDir(emptyHooksDir);
  git(repo, ["-c", `core.hooksPath=${emptyHooksDir}`, "commit", "--no-verify", "-F", messageFile]);
  return revParse(repo, "HEAD");
}

/** Local commits of `base` that its remote-tracking branch does not have, compared without fetching; null when there is no remote-tracking branch. */
export function remoteAhead(repo: string, base: string): { remote: string; behind: number } | null {
  const candidates = [`refs/heads/${base}@{upstream}`, `refs/remotes/origin/${base}`];
  for (const c of candidates) {
    const sha = tryRevParse(repo, c);
    if (!sha) continue;
    const local = tryRevParse(repo, `refs/heads/${base}`);
    if (!local) return null;
    const behind = Number(git(repo, ["rev-list", "--count", `${local}..${sha}`]).trim());
    const name = git(repo, ["rev-parse", "--abbrev-ref", c], { okCodes: [0] }).trim() || c;
    return { remote: name, behind: Number.isFinite(behind) ? behind : 0 };
  }
  return null;
}
