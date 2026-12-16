// Source folders for developer write rules (decision M1-3). The scan proposes them from the files it found; the user
// confirms them with the rest of the facts at `init --confirm`; the host adapter turns the confirmed ones into allow rules.
// Nothing here guesses: a folder is proposed only because source files of a detected kind sit in it.
import { createHash } from "node:crypto";
import { checkPathAllow } from "../policy/check.ts";
import { dirOf, isP1Path, isTestFile } from "./files.ts";
import type { Fact } from "./scan.ts";

const SOURCE_EXT = /\.(?:[cm]?[jt]sx?|py)$/;
/** Folder names that belong to other roles or are protected: never proposed, and a folder holding one is split. */
const EXCLUDED_NAMES = new Set([
  "migrations", "migration", "alembic", "infra", "infrastructure", "terraform", "k8s", "helm",
  ".github", ".gitlab", ".circleci", ".buildkite", ".husky", ".git", ".claude", ".smsai", ".codex", ".cursor", ".gemini", ".opencode", ".windsurf",
]);

export interface SourceFolderResult {
  folders: Array<Fact<string>>;
  /** Source files directly in the project root: no rule is proposed for them. */
  rootSource: Fact<string> | null;
}

/** `excludedDirs`: project-relative folders other facts assign to other roles (migrations, infrastructure, CI). */
export function proposeSourceFolders(files: string[], excludedDirs: string[], hashOf: (path: string) => string | undefined): SourceFolderResult {
  const excluded = new Set(excludedDirs.filter((d) => d !== ""));
  const isExcluded = (dir: string): boolean => {
    const segs = dir.split("/");
    return segs.some((s, i) => EXCLUDED_NAMES.has(s.toLowerCase()) || excluded.has(segs.slice(0, i + 1).join("/")));
  };
  const source = files.filter((f) => SOURCE_EXT.test(f) && !isP1Path(f)).sort();
  const root = source.filter((f) => !f.includes("/"));
  const out: Array<Fact<string>> = [];
  const describe = (list: string[]): string => {
    const tests = list.filter(isTestFile).length;
    return `${list.length} JS/TS/Python source file(s), ${tests} of them tests`;
  };
  const emit = (dir: string, list: string[]): void => {
    if (checkPathAllow(`${dir}/**`).length > 0) return;
    const first = list[0]!;
    const h = hashOf(first);
    out.push({ value: `${dir}/**`, status: "detected", source: first, ...(h ? { hash: h } : {}), note: describe(list) });
  };
  const walk = (prefix: string, list: string[]): void => {
    const rest = (f: string): string[] => f.slice(prefix.length + 1).split("/");
    const hasExcludedBelow = list.some((f) => isExcluded(dirOf(f)));
    if (!hasExcludedBelow) return emit(prefix, list);
    // An excluded folder sits below: propose the other child folders one by one; files directly here are left out.
    const kids = new Map<string, string[]>();
    for (const f of list) {
      const r = rest(f);
      if (r.length === 1) continue;
      const k = `${prefix}/${r[0]}`;
      (kids.get(k) ?? kids.set(k, []).get(k)!).push(f);
    }
    for (const [k, l] of [...kids].sort((a, b) => (a[0] < b[0] ? -1 : 1))) if (!isExcluded(k)) walk(k, l);
  };
  const tops = new Map<string, string[]>();
  for (const f of source) {
    if (!f.includes("/")) continue;
    const top = f.slice(0, f.indexOf("/"));
    (tops.get(top) ?? tops.set(top, []).get(top)!).push(f);
  }
  for (const [top, list] of [...tops].sort((a, b) => (a[0] < b[0] ? -1 : 1))) if (!isExcluded(top)) walk(top, list);

  let rootSource: Fact<string> | null = null;
  if (root.length > 0) {
    const h = hashOf(root[0]!);
    rootSource = {
      value: `${root.length} source file(s) at the project root, e.g. ${root.slice(0, 3).join(", ")}`,
      status: "detected",
      source: root[0]!,
      ...(h ? { hash: h } : {}),
      note: "no write rule is proposed for root files (they include tool configs and setup scripts that run code); add a folder or pattern to sourceFolders by hand before confirming if developers should write them",
    };
  }
  return { folders: out, rootSource };
}

export type ConfirmedFolders =
  | { state: "confirmed"; folders: string[] }
  | { state: "pending"; reason: string };

const sha = (text: string): string => createHash("sha256").update(Buffer.from(text, "utf8")).digest("hex");

/** Source-folder patterns that fail the policy check (a hand edit of facts.json before confirming). */
export function invalidSourceFolders(facts: unknown): Array<{ pattern: string; reason: string }> {
  const list = sourceFolderPatterns(facts);
  return list.flatMap((p) => {
    const issues = checkPathAllow(p);
    return issues.length > 0 ? [{ pattern: p, reason: issues[0]!.message }] : [];
  });
}

export function sourceFolderPatterns(facts: unknown): string[] {
  const sf = (facts as { sourceFolders?: unknown } | null)?.sourceFolders;
  if (!Array.isArray(sf)) return [];
  return sf.flatMap((f) => (f && typeof (f as { value?: unknown }).value === "string" ? [(f as { value: string }).value] : []));
}

/** The folders the user confirmed: only when `facts-confirmed.json` names the exact bytes of the current `facts.json`. */
export function confirmedSourceFolders(read: (rel: string) => string | null): ConfirmedFolders {
  const facts = read(".smsai/facts.json");
  if (facts === null) return { state: "pending", reason: "no facts yet: run `smsai init --scan`" };
  const rec = read(".smsai/facts-confirmed.json");
  if (rec === null) return { state: "pending", reason: "facts not confirmed: run `smsai init --confirm`" };
  try {
    const confirmed = (JSON.parse(rec) as { facts_sha256?: unknown }).facts_sha256;
    if (confirmed !== sha(facts)) return { state: "pending", reason: "facts changed since they were confirmed: run `smsai init --confirm` again" };
    const parsed: unknown = JSON.parse(facts);
    const folders = sourceFolderPatterns(parsed).filter((p) => checkPathAllow(p).length === 0);
    return { state: "confirmed", folders: [...new Set(folders)] };
  } catch {
    return { state: "pending", reason: "facts or their confirmation could not be read" };
  }
}
