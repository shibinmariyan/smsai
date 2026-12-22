// Checks on the files a handoff names (R4, R34): every changed file can be read, every produced document parses, a
// non-QA agent does not touch the QA Engineer's test spec, and an IMPL file only grows (earlier rounds are not rewritten).
import { accessSync, constants, existsSync, lstatSync, mkdirSync, readFileSync, statSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { writeFileAtomic } from "../core/json-file.ts";
import { parseDocument } from "../docs/frontmatter.ts";
import { pathGlobToRegExp } from "../core/glob.ts";
import { resolveInside, safeRelative, sha256 } from "./inputs.ts";
import type { Problem } from "./types.ts";

export interface FileCheckInput {
  projectDir: string;
  changed: readonly string[];
  produced: ReadonlyArray<{ kind: string; path: string }>;
}

/** R4: a changed file that exists but cannot be read, or a produced document whose front matter does not parse, fails safe. */
export function unreadableProblems(i: FileCheckInput): Problem[] {
  const out: Problem[] = [];
  for (const p of i.changed) {
    const n = safeRelative(p);
    if (!n) continue;
    const abs = join(i.projectDir, n);
    try {
      if (!statSync(abs).isFile()) continue;
      accessSync(abs, constants.R_OK);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") continue; // deleted: nothing to read
      out.push({ code: "unreadable-file", at: n, message: `${n} cannot be read (${(e as NodeJS.ErrnoException).code ?? "error"})` });
    }
  }
  for (const d of i.produced) {
    const n = safeRelative(d.path);
    if (!n || out.some((o) => o.at === n)) continue;
    try {
      parseDocument(readFileSync(join(i.projectDir, n), "utf8"), n);
    } catch (e) {
      out.push({ code: "unparseable-document", at: n, message: `${n} cannot be parsed: ${(e as Error).message.split("\n")[0]}` });
    }
  }
  return out;
}

/** R34: a stage other than the QA Engineer's changes nothing under the docs `tests` folder or a path an earlier test-spec stage produced. */
export function qaOwnedProblems(changed: readonly string[], agent: string, docsDir: string, testSpecPaths: readonly string[]): Problem[] {
  if (agent === "qa") return [];
  const re = pathGlobToRegExp(`${docsDir.replace(/\/+$/, "")}/tests/**`);
  const out: Problem[] = [];
  for (const p of changed) {
    const n = safeRelative(p);
    if (n && (re.test(n) || testSpecPaths.includes(n))) out.push({ code: "not-owner", at: n, message: `${n} belongs to the QA Engineer (test specification); ${agent} may not change it` });
  }
  return out;
}

const snapshotPath = (runDir: string, rel: string): string => join(runDir, "impl-history", `${sha256(rel)}.md`);

/** R34: the body of an IMPL file keeps every earlier byte; a later round only appends. */
export function implRewriteProblems(projectDir: string, runDir: string, produced: ReadonlyArray<{ kind: string; path: string }>): Problem[] {
  const out: Problem[] = [];
  for (const d of produced) {
    if (d.kind !== "impl-status") continue;
    const n = safeRelative(d.path);
    const snap = n ? snapshotPath(runDir, n) : "";
    if (!n || !existsSync(snap) || !resolveInside(projectDir, n)) continue;
    try {
      const before = parseDocument(readFileSync(snap, "utf8"), n).body;
      const now = parseDocument(readFileSync(join(projectDir, n), "utf8"), n).body;
      if (!now.startsWith(before)) out.push({ code: "impl-rewritten", at: n, message: `${n}: an earlier round of the IMPL file was changed; a new round may only add to the end` });
    } catch {
      /* unparseable documents are reported by unreadableProblems */
    }
  }
  return out;
}

/** Keep the accepted text of each IMPL file, to compare the next round with. */
export function snapshotImpl(projectDir: string, runDir: string, produced: ReadonlyArray<{ kind: string; path: string }>): void {
  for (const d of produced) {
    const n = safeRelative(d.path);
    if (d.kind !== "impl-status" || !n || !existsSync(join(projectDir, n))) continue;
    mkdirSync(join(runDir, "impl-history"), { recursive: true });
    writeFileAtomic(snapshotPath(runDir, n), readFileSync(join(projectDir, n), "utf8"));
  }
}

/** Where agents write a handoff (control record `<stage>-<attempt>.json` and body `.md`), relative to the docs folder. */
export const HANDOFF_SUBDIR = "handoffs/";

/**
 * Plan section 8 item 7: an accepted handoff lives in the run folder (`handoffs/<stage>-<task>-<attempt>.json` and `.md`).
 * Agents cannot write `.smsai/`, so they write it under `<docs>/handoffs/`; once it is accepted the runner keeps the body
 * beside the record it already copied and removes both originals, so the tree stays clean. Only regular, untracked files
 * in that folder are moved; anything else is left where it is.
 */
export function moveHandoffFiles(projectDir: string, runDir: string, docsDir: string, rel: string, handoffFiles: readonly string[], isTracked: (path: string) => boolean): string[] {
  const moved: string[] = [];
  const prefix = docsDir.replace(/\/*$/, "/") + HANDOFF_SUBDIR;
  for (const f of handoffFiles) {
    const n = safeRelative(f);
    if (!n || !n.startsWith(prefix)) continue;
    // The path itself, not where it points: a symbolic link is never followed or removed.
    const real = join(projectDir, n);
    if (!resolveInside(projectDir, n) || !lstatSync(real).isFile() || isTracked(n)) continue;
    if (n.toLowerCase().endsWith(".md")) {
      const dest = join(runDir, rel.replace(/\.json$/i, ".md"));
      if (!existsSync(dest)) writeFileAtomic(dest, readFileSync(real, "utf8"));
    }
    unlinkSync(real);
    moved.push(n);
  }
  return moved;
}
