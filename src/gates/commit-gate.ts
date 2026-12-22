// The commit gate (plan section 3 QA clearance, section 7 local mode, section 8 items 16 and 19).
// Recomputes the staged tree hash, refuses on mismatch or on forbidden paths and secrets,
// then commits with hooks off. Refusals never contain a secret value.
import { pathGlobToRegExp } from "../core/glob.ts";
import { commitWithHooksOff, git, revParse, stagedAddedLines, stagedFiles, tryRevParse } from "../git/git.ts";
import { scanDebugCode } from "./debug-scan.ts";
import { isSecretFilePath, scanAddedLines, secretFileFinding, type FalsePositiveMark, type SecretFinding, type UserSecretRule } from "./secret-scan.ts";
import { commitTreeHash, stagedTreeHash } from "./tree-hash.ts";

export type RefusalCode =
  | "nothing-staged"
  | "tree-hash-mismatch"
  | "smsai-path"
  | "generated-lock-path"
  | "local-docs-path"
  | "pr-description"
  | "policy-path"
  | "secret-found"
  | "debug-code";

export interface Refusal {
  code: RefusalCode;
  detail: string;
  paths?: string[];
}

export interface CommitGateInput {
  repo: string;
  /** The tree hash named by the Security Reviewer's pass and the QA clearance. */
  clearedTreeHash: string;
  /** Runner-generated paths left out of the hash (globs, or a trailing "/" for a folder). */
  exclusions: readonly string[];
  mode: "committed" | "local";
  /** Paths listed in generated.lock (relative to repo). */
  generatedLockPaths: readonly string[];
  /** Local-mode docs folder (relative to repo); refused in local mode. */
  localDocsDir?: string;
  messageFile: string;
  /** An existing empty folder; git hooks are pointed at it. */
  emptyHooksDir: string;
  falsePositives?: readonly FalsePositiveMark[];
  userRules?: readonly UserSecretRule[];
  prDescriptionPath?: string;
  /** The reason a policy keeps agents away from this path (a protected or forbidden path), or null. A staged path with a reason is refused. */
  policyPathHit?: (path: string) => string | null;
}

export type CommitGateResult =
  | { ok: true; sha: string; treeHash: string }
  | { ok: false; refusals: Refusal[]; findings: SecretFinding[] };

const norm = (p: string): string => p.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");

function under(path: string, dir: string): boolean {
  const d = norm(dir);
  return path === d || path.startsWith(`${d}/`);
}

export function commitGate(input: CommitGateInput): CommitGateResult {
  const refusals: Refusal[] = [];
  const paths = stagedFiles(input.repo);
  if (paths.length === 0) refusals.push({ code: "nothing-staged", detail: "nothing is staged" });

  const smsai = paths.filter((p) => under(p, ".smsai"));
  if (smsai.length) refusals.push({ code: "smsai-path", detail: "staged paths under .smsai/", paths: smsai });

  const lock = new Set(input.generatedLockPaths.map(norm));
  const locked = paths.filter((p) => lock.has(p));
  if (locked.length) refusals.push({ code: "generated-lock-path", detail: "staged paths listed in generated.lock", paths: locked });

  if (input.mode === "local" && input.localDocsDir) {
    const docs = paths.filter((p) => under(p, input.localDocsDir!));
    if (docs.length) refusals.push({ code: "local-docs-path", detail: "staged paths in the local-mode docs folder", paths: docs });
  }

  const prRe = pathGlobToRegExp(input.prDescriptionPath ?? "docs/PR_DESCRIPTION.md");
  const pr = paths.filter((p) => prRe.test(p));
  if (pr.length) refusals.push({ code: "pr-description", detail: "the PR description is never committed", paths: pr });

  // Protected and forbidden paths of the policy layers: nothing staged there is committed.
  if (input.policyPathHit) {
    const hit = paths.filter((p) => input.policyPathHit!(p) !== null);
    if (hit.length) refusals.push({ code: "policy-path", detail: `staged paths that policy protects: ${input.policyPathHit(hit[0]!)}`, paths: hit });
  }

  // Secrets: P1 files are refused by name (never read); everything else by its added lines.
  const live = stagedFiles(input.repo, "ACMRT");
  const findings: SecretFinding[] = live.filter((p) => isSecretFilePath(p)).map((p) => secretFileFinding(p));
  const added = stagedAddedLines(input.repo).filter((a) => !isSecretFilePath(a.file));
  findings.push(...scanAddedLines(added, { falsePositives: input.falsePositives, ...(input.userRules ? { userRules: input.userRules } : {}) }));
  if (findings.length) {
    refusals.push({ code: "secret-found", detail: `${findings.length} secret finding(s); see findings (file, line, kind only)`, paths: [...new Set(findings.map((f) => f.file))] });
  }

  // Debug code on added lines only (plan section 7, checks before the PR description; section 8 item 3).
  const debug = scanDebugCode(added);
  if (debug.length) {
    refusals.push({ code: "debug-code", detail: `${debug.length} debug-code finding(s): ${debug.slice(0, 5).map((d) => d.message).join("; ")}`, paths: [...new Set(debug.map((d) => d.file))] });
  }

  let treeHash = "";
  try {
    treeHash = stagedTreeHash(input.repo, input.exclusions).hash;
    if (treeHash !== input.clearedTreeHash) {
      refusals.push({ code: "tree-hash-mismatch", detail: "the staged tree is not the cleared tree; the clearance is void (R1, R35)" });
    }
  } catch (e) {
    refusals.push({ code: "tree-hash-mismatch", detail: `staged tree cannot be hashed: ${(e as Error).message}` });
  }

  if (refusals.length) return { ok: false, refusals, findings };
  const sha = commitWithHooksOff(input.repo, input.messageFile, input.emptyHooksDir);
  return { ok: true, sha, treeHash };
}

/**
 * Recovery: the runner stopped after committing but before recording it. Find a commit on the
 * branch (above base, when given) whose tree hash equals the cleared one, so no second commit is made.
 */
export function findCommitForClearance(opts: {
  repo: string;
  branch: string;
  base?: string;
  clearedTreeHash: string;
  exclusions: readonly string[];
  maxCommits?: number;
}): string | null {
  if (!tryRevParse(opts.repo, opts.branch)) return null;
  const range = opts.base ? `${revParse(opts.repo, opts.base)}..${opts.branch}` : opts.branch;
  const list = git(opts.repo, ["rev-list", `--max-count=${opts.maxCommits ?? 50}`, range, "--"]).split("\n").filter(Boolean);
  for (const sha of list) {
    if (commitTreeHash(opts.repo, sha, opts.exclusions).hash === opts.clearedTreeHash) return sha;
  }
  return null;
}
