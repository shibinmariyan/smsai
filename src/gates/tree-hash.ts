// The tree hash (plan section 3, QA clearance; R1, R35): over the content of every file the
// commit will include, except runner-generated paths. Deterministic: sorted by path, includes mode.
import { createHash } from "node:crypto";
import { pathGlobToRegExp } from "../core/glob.ts";
import { git, gitBuffer, GitError } from "../git/git.ts";
import { parseDocument, serializeDocument } from "../docs/frontmatter.ts";

/** Front matter keys that hold the user's approval records; the runner writes them after review, so they stay out of the hash (plan section 3, "What is cleared"; R32, E3). */
export const APPROVAL_RECORD_KEYS: readonly string[] = ["approved", "reapproved"];

/**
 * What of a file goes into the hash. A `---json` document is hashed as its front matter without the approval records
 * plus its body (always normalised the same way, so approving a document does not change its hash); anything else is
 * hashed as its bytes.
 */
export function clearedContent(path: string, content: Buffer): Buffer {
  if (!path.endsWith(".md") || content.subarray(0, 7).toString("utf8") !== "---json") return content;
  try {
    const doc = parseDocument(content.toString("utf8"), path);
    const meta = Object.fromEntries(Object.entries(doc.meta).filter(([k]) => !APPROVAL_RECORD_KEYS.includes(k)));
    return Buffer.from(serializeDocument(meta, doc.body), "utf8");
  } catch {
    return content; // broken front matter: hashed as written
  }
}

export interface TreeEntry {
  mode: string;
  sha: string;
  path: string;
}

export interface TreeHash {
  hash: string;
  files: number;
}

export function excluder(exclusions: readonly string[]): (path: string) => boolean {
  const res = exclusions.map((e) => (e.endsWith("/") ? new RegExp(`^${e.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`) : pathGlobToRegExp(e)));
  return (p) => res.some((re) => re.test(p));
}

/** Staged entries; a path with unresolved merge conflicts makes the tree undefined. */
export function stagedEntries(repo: string): TreeEntry[] {
  const out = git(repo, ["ls-files", "--stage", "-z"]);
  const entries: TreeEntry[] = [];
  for (const rec of out.split("\0")) {
    if (!rec) continue;
    const m = /^(\d+) ([0-9a-f]+) (\d)\t(.*)$/s.exec(rec);
    if (!m) throw new GitError(["ls-files"], null, "unexpected ls-files output");
    if (m[3] !== "0") throw new GitError(["ls-files"], null, `unresolved conflict at ${m[4]}`);
    entries.push({ mode: m[1]!, sha: m[2]!, path: m[4]! });
  }
  return entries;
}

export function commitEntries(repo: string, rev: string): TreeEntry[] {
  const out = git(repo, ["ls-tree", "-r", "-z", "--full-tree", rev]);
  const entries: TreeEntry[] = [];
  for (const rec of out.split("\0")) {
    if (!rec) continue;
    const m = /^(\d+) (\w+) ([0-9a-f]+)\t(.*)$/s.exec(rec);
    if (!m) throw new GitError(["ls-tree"], null, "unexpected ls-tree output");
    entries.push({ mode: m[1]!, sha: m[3]!, path: m[4]! });
  }
  return entries;
}

/** Contents of many blobs with one git process. */
function blobContents(repo: string, shas: string[]): Map<string, Buffer> {
  const result = new Map<string, Buffer>();
  if (shas.length === 0) return result;
  const out = gitBuffer(repo, ["cat-file", "--batch"], { input: shas.join("\n") + "\n" });
  let pos = 0;
  for (const sha of shas) {
    const nl = out.indexOf(10, pos);
    const header = out.subarray(pos, nl).toString("utf8").split(" ");
    if (header[1] === "missing" || nl < 0) throw new GitError(["cat-file"], null, `object ${sha} missing`);
    const size = Number(header[2]);
    result.set(sha, out.subarray(nl + 1, nl + 1 + size));
    pos = nl + 1 + size + 1;
  }
  return result;
}

export function hashEntries(repo: string, entries: readonly TreeEntry[], exclusions: readonly string[] = []): TreeHash {
  const skip = excluder(exclusions);
  const kept = entries.filter((e) => !skip(e.path)).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const blobs = kept.filter((e) => e.mode !== "160000").map((e) => e.sha);
  const contents = blobContents(repo, [...new Set(blobs)]);
  const h = createHash("sha256");
  for (const e of kept) {
    const content = e.mode === "160000" ? Buffer.from(e.sha) : contents.get(e.sha)!;
    const fileHash = createHash("sha256").update(e.mode === "160000" ? content : clearedContent(e.path, content)).digest("hex");
    h.update(`${e.mode}\0${e.path}\0${fileHash}\n`);
  }
  return { hash: h.digest("hex"), files: kept.length };
}

/** Hash of the staged tree (what the commit would contain), minus runner-generated paths. */
export function stagedTreeHash(repo: string, exclusions: readonly string[] = []): TreeHash {
  return hashEntries(repo, stagedEntries(repo), exclusions);
}

/** Same hash for an existing commit, so recovery can match it to a clearance. */
export function commitTreeHash(repo: string, rev: string, exclusions: readonly string[] = []): TreeHash {
  return hashEntries(repo, commitEntries(repo, rev), exclusions);
}
