// R39 support: the document files the base branch added since this branch forked, in the shape `detectCollisions` takes.
// Read-only git (merge-base, diff, show); nothing is fetched, so the base is the local branch the user confirmed.
import { hashBody } from "../docs/frontmatter.ts";
import type { BaseEntry } from "../documents/ids.ts";
import { git, tryRevParse } from "./git.ts";

/** Paths are relative to the docs folder (`docsRel` such as `docs/`), as `DocInfo.rel` is. Empty when the base is unknown or is HEAD itself. */
export function baseAddedDocs(repo: string, base: string, docsRel: string): BaseEntry[] {
  const baseSha = tryRevParse(repo, base);
  const head = tryRevParse(repo, "HEAD");
  if (!baseSha || !head || baseSha === head) return [];
  let mergeBase: string;
  try {
    mergeBase = git(repo, ["merge-base", baseSha, head]).trim();
  } catch {
    return []; // unrelated histories: nothing to compare
  }
  const prefix = docsRel.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/*$/, "/");
  const files = git(repo, ["diff", "--name-only", "--diff-filter=A", "-z", mergeBase, baseSha, "--", prefix]).split("\0").filter(Boolean);
  return files.filter((f) => f.startsWith(prefix) && f.endsWith(".md")).map((f) => ({ path: f.slice(prefix.length), hash: hashBody(git(repo, ["show", `${baseSha}:${f}`])) }));
}
