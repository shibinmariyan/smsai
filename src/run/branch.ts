// One branch per task (plan section 6, "Branches and pull requests"; section 1 item 7). At run start the runner
// creates the task branch from the confirmed base branch, named by the project's pattern, and only from a clean
// working tree. It never fetches (that needs the user's credentials): a local base behind its remote-tracking
// branch stops the start and asks the user to fetch. A run that starts with HEAD already on its branch does nothing.
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { appendEvent } from "../core/audit-log.ts";
import { createBranch, currentBranch, GitError, remoteAhead, statusPorcelain, tryRevParse } from "../git/git.ts";
import type { RunBranch } from "./attempts.ts";
import type { Runtime } from "./context.ts";
import { PROTECTED_AREAS } from "../policy/core-protections.ts";
import { branchProblems } from "../policy/kinds.ts";
import { msg } from "./messages.ts";
import type { Task } from "./tasks.ts";
import { refuse, type Refusal } from "./types.ts";

/** Used when the confirmed facts carry no branch pattern. Choice: the plan names a pattern from the project, but no fallback. */
export const DEFAULT_BRANCH_PATTERN = "smsai/{task}-{slug}";
export const SLUG_MAX = 40;

export interface ConfirmedFacts {
  base: string | null;
  pattern: string | null;
  migrations: string[];
  infrastructure: string[];
  envTemplates: string[];
  /** Confirmed project commands (the allowlist of `smsai check`). */
  commands: Array<{ kind: string; command: string }>;
}

const sha = (b: Buffer): string => createHash("sha256").update(b).digest("hex");

/**
 * The facts the user confirmed: they count only while `facts-confirmed.json` names the exact bytes of the current
 * `facts.json` (the same rule as the confirmed source folders). Empty when not confirmed.
 */
export function confirmedFacts(projectDir: string): ConfirmedFacts {
  const none: ConfirmedFacts = { base: null, pattern: null, migrations: [], infrastructure: [], envTemplates: [], commands: [] };
  try {
    const factsFile = join(projectDir, ".smsai", "facts.json");
    const recFile = join(projectDir, ".smsai", "facts-confirmed.json");
    if (!existsSync(factsFile) || !existsSync(recFile)) return none;
    const bytes = readFileSync(factsFile);
    if ((JSON.parse(readFileSync(recFile, "utf8")) as { facts_sha256?: unknown }).facts_sha256 !== sha(bytes)) return none;
    const f = JSON.parse(bytes.toString("utf8")) as {
      git?: { baseBranch?: { value?: unknown } | null; branchPattern?: { value?: unknown } | null };
      migrations?: Array<{ value?: unknown }>; infrastructure?: Array<{ value?: unknown }>; envTemplates?: Array<{ value?: unknown }>;
      commands?: Array<{ value?: { kind?: unknown; command?: unknown } }>;
    };
    const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
    const strs = (l: Array<{ value?: unknown }> | undefined): string[] => (l ?? []).flatMap((x) => str(x.value) ?? []);
    return {
      base: str(f.git?.baseBranch?.value), pattern: str(f.git?.branchPattern?.value),
      migrations: strs(f.migrations), infrastructure: strs(f.infrastructure), envTemplates: strs(f.envTemplates),
      commands: (f.commands ?? []).flatMap((c) => (typeof c.value?.kind === "string" && typeof c.value.command === "string" ? [{ kind: c.value.kind, command: c.value.command }] : [])),
    };
  } catch {
    return none;
  }
}

/** Lowercase ASCII words joined by "-", at most SLUG_MAX characters cut at a word boundary, no leading or trailing "-". A single word longer than SLUG_MAX is cut hard. */
export function slugOf(text: string): string {
  const first = text.split(/\r?\n/)[0] ?? "";
  const s = first.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+/, "");
  if (s.length <= SLUG_MAX) return s.replace(/-+$/, "");
  const cut = s.lastIndexOf("-", SLUG_MAX); // a word ending exactly at SLUG_MAX is kept whole
  return s.slice(0, cut > 0 ? cut : SLUG_MAX).replace(/-+$/, "");
}

/** Fill the pattern's `{task}` and `{slug}`; any other placeholder is an error. Returns the name or the problem. */
export function branchNameFor(pattern: string, task: string, request: string): { ok: true; name: string } | { ok: false; reason: string } {
  const unknown = [...pattern.matchAll(/\{([^}]*)\}/g)].map((m) => m[1]!).filter((k) => k !== "task" && k !== "slug");
  if (unknown.length > 0) return { ok: false, reason: `the branch pattern ${JSON.stringify(pattern)} has an unknown placeholder {${unknown[0]}}; only {task} and {slug} are filled` };
  const slug = slugOf(request) || "change";
  const name = pattern.replaceAll("{task}", task).replaceAll("{slug}", slug);
  return { ok: true, name };
}

const first = (list: string[], n = 3): string => (list.length > n ? `${list.slice(0, n).join(", ")} and ${list.length - n} more` : list.join(", "));

/**
 * An empty file a host's sandbox left as a mount point: Codex mounts every protected path read-only, and for a path
 * that does not exist yet (`.circleci`, `.claude`, or `.github` above `.github/workflows`) it creates an empty file
 * to mount over (smoke 2026-12-23-codex-js-165825: run start refused `.buildkite`, `.circleci`, `.claude`, `.cursor`).
 * Only an untracked, empty, regular file exactly at a protected path or a folder above one is ignored, so anything
 * with content, a link, or any other path still makes the tree dirty.
 */
export function isSandboxPlaceholder(repo: string, path: string): boolean {
  const at = path.replace(/\/+$/, "");
  if (!PROTECTED_AREAS.some((a) => a.path === at || a.path.startsWith(`${at}/`))) return false;
  try {
    const st = lstatSync(join(repo, at));
    return st.isFile() && st.size === 0;
  } catch {
    return false;
  }
}

/** Create the task branch, or find HEAD already on it. A refusal starts nothing. */
export function ensureTaskBranch(rt: Runtime, task: Task, run: string): { ok: true; branch: RunBranch } | Refusal {
  const repo = rt.ctx.projectDir;
  const { base, pattern } = confirmedFacts(repo);
  if (!base) return refuse(msg("run.refused.no-base-branch", { task: task.id }));
  const named = branchNameFor(pattern ?? DEFAULT_BRANCH_PATTERN, task.id, task.request);
  if (!named.ok) return refuse(msg("run.refused.branch", { detail: named.reason }));
  const name = named.name;
  // Branch rules of the policy layers (a prefix, a protected name) are checked on the name before anything is touched.
  const broken = rt.ctx.policyLayers ? branchProblems(rt.ctx.policyLayers(), name) : [];
  if (broken.length > 0) return refuse(msg("run.refused.branch-rule", { branch: name, first: broken[0]! }), broken.map((m) => ({ code: "branch-rule", at: name, message: m })));

  try {
    const baseSha = tryRevParse(repo, `refs/heads/${base}`);
    if (currentBranch(repo) === name) {
      appendEvent(rt.smsaiDir, rt.lock, { event: "branch.create", run, task: task.id, outcome: "already-on", detail: { branch: name, base } }, rt.now);
      return { ok: true, branch: { name, base, base_sha: baseSha ?? "", created: false } };
    }
    if (!baseSha) return refuse(msg("run.refused.branch", { detail: `the base branch ${base} does not exist locally` }));

    const dirty = statusPorcelain(repo).filter((e) => !e.path.startsWith(".smsai/") && !(e.untracked && isSandboxPlaceholder(repo, e.path)));
    if (dirty.length > 0) {
      const tracked = dirty.filter((e) => !e.untracked).map((e) => e.path);
      const untracked = dirty.filter((e) => e.untracked).map((e) => e.path);
      const named2 = [...(tracked.length ? [`changed: ${first(tracked)}`] : []), ...(untracked.length ? [`untracked: ${first(untracked)}`] : [])].join("; ");
      return refuse(msg("run.refused.dirty-tree", { count: dirty.length, files: named2 }), dirty.slice(0, 20).map((e) => ({ code: e.untracked ? "untracked" : "changed", at: e.path, message: e.untracked ? "untracked file" : "changed tracked file" })));
    }

    const ahead = remoteAhead(repo, base);
    if (ahead && ahead.behind > 0) return refuse(msg("run.refused.base-behind", { base, remote: ahead.remote, count: ahead.behind }));
    if (tryRevParse(repo, `refs/heads/${name}`)) return refuse(msg("run.refused.branch-exists", { branch: name }));

    const hooks = mkdtempSync(join(rt.smsaiDir, "hooks-"));
    try {
      const sha0 = createBranch(repo, name, base, hooks, { ignoreDirty: (p) => p.startsWith(".smsai/") || isSandboxPlaceholder(repo, p) });
      appendEvent(rt.smsaiDir, rt.lock, { event: "branch.create", run, task: task.id, outcome: "created", detail: { branch: name, base, sha: sha0.slice(0, 12) } }, rt.now);
      return { ok: true, branch: { name, base, base_sha: sha0, created: true } };
    } finally {
      rmSync(hooks, { recursive: true, force: true });
    }
  } catch (e) {
    if (e instanceof GitError) return refuse(msg("run.refused.branch", { detail: e.message.replace(/\s+/g, " ").slice(0, 200) }));
    throw e;
  }
}
