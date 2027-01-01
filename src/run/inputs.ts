// Pinning a stage's inputs (plan section 3, stage contract and "Stage attempts and handoff records"):
// each input is resolved to documents or facts that exist now and pinned by SHA-256 (the body hash for
// documents with front matter). A required input with nothing behind it refuses the stage, at run time as
// well as in the static graph check (the static check cannot see a custom tier that drops a stage).
import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, isAbsolute, join, normalize, relative, sep } from "node:path";
import type { StageContract } from "../config/index.ts";
import { inputAlternatives, isOptionalInput } from "../config/team.ts";
import { pathGlobToRegExp } from "../core/glob.ts";
import { parseDocument } from "../docs/frontmatter.ts";
import { supersedesOf } from "../documents/indexes.ts";
import { FACTS_PATH } from "../init/facts.ts";
import { SECRET_BASENAMES, TEMPLATE_PATH } from "../policy/core-protections.ts";
import type { PinnedInput, RunLedger } from "./attempts.ts";
import type { RunnerContext } from "./context.ts";
import type { Task } from "./tasks.ts";

/** Document kinds the user approves; a later stage does not start until each one made so far is approved at its current hash. */
export const APPROVAL_KINDS: readonly string[] = ["brd", "tdd", "lld", "test-spec", "db-design"];

export const sha256 = (data: string | Buffer): string => createHash("sha256").update(data).digest("hex");

/** A project-relative path in forward-slash form, or null when it is absolute, empty or climbs out. */
export function safeRelative(p: string): string | null {
  if (typeof p !== "string" || p === "" || p.includes("\0") || isAbsolute(p) || /^[A-Za-z]:/.test(p) || p.includes("\\")) return null;
  const n = normalize(p).split(sep).join("/");
  if (n === "." || n === ".." || n.startsWith("../") || n.startsWith("/")) return null;
  return n;
}

const SECRET_RES = SECRET_BASENAMES.map((g) => pathGlobToRegExp(g));
/** P1: a secret file name (not a template). A citation of one would read it. */
export function isSecretPath(rel: string): boolean {
  if (TEMPLATE_PATH.test(rel)) return false;
  const base = basename(rel);
  return SECRET_RES.some((re) => re.test(base));
}

/** The real file for a project-relative path, only if it stays inside the project (symlinks included). */
export function resolveInside(projectDir: string, rel: string): string | null {
  const safe = safeRelative(rel);
  if (!safe) return null;
  const full = join(projectDir, safe);
  if (!existsSync(full)) return null;
  try {
    const root = realpathSync(projectDir);
    const real = realpathSync(full);
    const r = relative(root, real);
    if (r === "" || r.startsWith("..") || isAbsolute(r)) return null;
    return statSync(real).isFile() ? real : null;
  } catch {
    return null;
  }
}

/** Hash of a file as pinned: the body hash for a `---json` document, else the hash of its bytes. Null when unreadable. */
export function hashPinnedFile(projectDir: string, rel: string): string | null {
  const real = resolveInside(projectDir, rel);
  if (!real) return null;
  const buf = readFileSync(real);
  const head = buf.subarray(0, 8).toString("utf8");
  if (head.startsWith("---json")) {
    try {
      return parseDocument(buf.toString("utf8"), rel).bodyHash;
    } catch {
      return null; // a document with broken front matter is not an input
    }
  }
  return sha256(buf);
}

function filePin(ctx: RunnerContext, name: string, kind: string, rel: string): PinnedInput[] {
  const h = hashPinnedFile(ctx.projectDir, rel);
  return h ? [{ name, kind, ref: rel, sha256: h }] : [];
}

/**
 * Drop the documents another one of the same set supersedes whole: a stage builds on the design that replaced the old
 * one, never on both (gate 2027-01-01: pinning the superseded LLD too made every new implementation attempt "built on a
 * superseded document", so the runner reopened it again and again). A part-superseded document stays.
 */
function withoutSuperseded(projectDir: string, paths: readonly string[]): string[] {
  const meta = new Map<string, Record<string, unknown>>();
  for (const p of paths) {
    const real = resolveInside(projectDir, p);
    if (!real) continue;
    try {
      meta.set(p, parseDocument(readFileSync(real, "utf8"), p).meta);
    } catch {
      /* not a document with front matter: nothing it supersedes, nothing known about it */
    }
  }
  const replaced = new Set<string>();
  for (const m of meta.values()) for (const s of supersedesOf(m)) if (!s.partial) replaced.add(s.id);
  return paths.filter((p) => {
    const id = meta.get(p)?.id;
    return !(typeof id === "string" && replaced.has(id));
  });
}

function resolveAlternative(ctx: RunnerContext, ledger: RunLedger, task: Task, name: string, alt: string): PinnedInput[] {
  const requestPin = (kind: string): PinnedInput[] => [{ name, kind, ref: `request:${task.id}`, sha256: sha256(task.request) }];
  switch (alt) {
    case "request":
      return requestPin("request");
    case "plan":
      return [{ name, kind: "plan", ref: `plan:${task.id}`, sha256: ledger.plan_hash }];
    case "project-facts":
      return filePin(ctx, name, "project-facts", FACTS_PATH);
    default: {
      const found = ctx.documents
        ? ctx.documents.find(alt).map((d) => d.path)
        : [...new Set(ledger.produced.filter((d) => d.kind === alt).map((d) => d.path))];
      const pins = withoutSuperseded(ctx.projectDir, found).flatMap((p) => filePin(ctx, name, alt, p));
      // Choice: in the bug tier the request is the bug report when no bug document exists.
      if (alt === "bug-report" && pins.length === 0 && ledger.tier === "bug") return requestPin("bug-report");
      return pins;
    }
  }
}

export interface PinResult {
  pins: PinnedInput[];
  /** Contract input entries with nothing behind any alternative. */
  missing: string[];
}

/** Resolve every input of the contract; the first alternative with something behind it is pinned. */
export function pinInputs(ctx: RunnerContext, ledger: RunLedger, task: Task, contract: StageContract): PinResult {
  const pins: PinnedInput[] = [];
  const missing: string[] = [];
  const seen = new Set<string>();
  for (const name of contract.inputs) {
    let found: PinnedInput[] = [];
    if (isOptionalInput(name)) {
      // Choice: an optional input counts only when this run's own stage made it, not a document of the same kind from earlier work.
      const kind = inputAlternatives(name)[0]!;
      for (const p of new Set(ledger.produced.filter((d) => d.kind === kind).map((d) => d.path))) found.push(...filePin(ctx, name, kind, p));
    } else {
      for (const alt of inputAlternatives(name)) {
        found = resolveAlternative(ctx, ledger, task, name, alt);
        if (found.length > 0) break;
      }
      if (found.length === 0) missing.push(name);
    }
    for (const p of found) if (!seen.has(p.ref)) (seen.add(p.ref), pins.push(p));
  }
  return { pins, missing };
}

