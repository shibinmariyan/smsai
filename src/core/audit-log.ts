// The audit log: .smsai/logs/audit-<year>-<month>.jsonl, one complete line per entry,
// each carrying the hash of the previous entry. Written only by the runner, under its lock.
// It detects mistaken edits; it can't stop a process with write access rewriting it all
// (plan section 2, logs; section 8, items 4 and 18).
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import type { Lock } from "./lock.ts";

export const GENESIS = "0".repeat(64);
const FILE_RE = /^audit-(\d{4})-(\d{2})\.jsonl$/;
const EVENT_RE = /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$/;
const MAX_FIELD = 300;

export type DetailValue = string | number | boolean;

export interface AuditEvent {
  event: string;
  run?: string;
  stage?: string;
  task?: string;
  agent?: string;
  outcome?: string;
  tokens?: number;
  /** Short facts only: never file contents, command output, prompts, secrets or rows. */
  detail?: Record<string, DetailValue>;
}

export interface AuditEntry extends AuditEvent {
  seq: number;
  at: string;
  prev: string;
  hash: string;
}

export class AuditEventError extends Error {}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj).sort().filter((k) => obj[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonical(obj[k])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function entryHash(entry: Omit<AuditEntry, "hash">): string {
  return createHash("sha256").update(canonical(entry)).digest("hex");
}

function checkEvent(ev: AuditEvent): void {
  if (!EVENT_RE.test(ev.event)) throw new AuditEventError(`invalid event name: ${JSON.stringify(ev.event)}`);
  for (const key of ["run", "stage", "task", "agent", "outcome"] as const) {
    const v = ev[key];
    if (v !== undefined && (typeof v !== "string" || v.length > MAX_FIELD || v.includes("\n"))) {
      throw new AuditEventError(`field ${key} must be one short line`);
    }
  }
  if (ev.tokens !== undefined && !(Number.isInteger(ev.tokens) && ev.tokens >= 0)) {
    throw new AuditEventError("tokens must be a non-negative integer");
  }
  for (const [k, v] of Object.entries(ev.detail ?? {})) {
    if (!/^[a-z][a-z0-9_]*$/.test(k)) throw new AuditEventError(`invalid detail key: ${JSON.stringify(k)}`);
    if (typeof v === "string" && (v.length > MAX_FIELD || v.includes("\n"))) {
      throw new AuditEventError(`detail.${k} must be one short line (the log never holds contents or output)`);
    }
    if (!["string", "number", "boolean"].includes(typeof v)) throw new AuditEventError(`detail.${k} must be a string, number or boolean`);
  }
}

export function logDir(smsaiDir: string): string {
  return join(smsaiDir, "logs");
}

function logFiles(smsaiDir: string): string[] {
  const dir = logDir(smsaiDir);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => FILE_RE.test(f)).sort();
}

function fileFor(at: Date): string {
  return `audit-${at.getUTCFullYear()}-${String(at.getUTCMonth() + 1).padStart(2, "0")}.jsonl`;
}

/** Last complete line of a file, read from its tail so large logs aren't loaded whole. */
function lastLine(path: string): string | null {
  const size = statSync(path).size;
  if (size === 0) return null;
  const fd = openSync(path, "r");
  try {
    let chunk = 64 * 1024;
    for (;;) {
      const start = Math.max(0, size - chunk);
      const buf = Buffer.alloc(size - start);
      readSync(fd, buf, 0, buf.length, start);
      const lines = buf.toString("utf8").split("\n").filter((l) => l.length > 0);
      if (lines.length >= 2 || start === 0) return lines.at(-1) ?? null;
      chunk *= 4;
    }
  } finally {
    closeSync(fd);
  }
}

function lastEntry(smsaiDir: string): AuditEntry | null {
  const files = logFiles(smsaiDir);
  for (let i = files.length - 1; i >= 0; i--) {
    const line = lastLine(join(logDir(smsaiDir), files[i]!));
    if (line) return JSON.parse(line) as AuditEntry;
  }
  return null;
}

/** Append one entry. Needs the runner's lock, so two commands can't fork the chain. */
export function appendEvent(smsaiDir: string, lock: Lock, ev: AuditEvent, now: Date = new Date()): AuditEntry {
  if (!lock || !lock.info) throw new AuditEventError("appendEvent needs the runner lock");
  checkEvent(ev);
  const prevEntry = lastEntry(smsaiDir);
  const body: Omit<AuditEntry, "hash"> = {
    ...ev,
    seq: prevEntry ? prevEntry.seq + 1 : 1,
    at: now.toISOString(),
    prev: prevEntry ? prevEntry.hash : GENESIS,
  };
  const entry: AuditEntry = { ...body, hash: entryHash(body) };
  mkdirSync(logDir(smsaiDir), { recursive: true });
  appendFileSync(join(logDir(smsaiDir), fileFor(now)), canonical(entry) + "\n", { mode: 0o644 });
  return entry;
}

export interface LogProblem {
  file: string;
  line: number;
  problem: string;
}

export interface VerifyResult {
  ok: boolean;
  entries: number;
  head: string;
  problems: LogProblem[];
  /** Only when `anchorSeq` was given: the hash of entry `anchorSeq` (GENESIS for 0), or null if the log has no such entry. */
  anchorHash?: string | null;
}

/**
 * Check every file in order: each line parses, its hash is right, and it links to the one before.
 * With `anchorSeq`, also return the hash found at that sequence number, so a copy of the chain head kept
 * elsewhere can be compared: a deleted last line (fewer entries) or a rewritten one (another hash) shows.
 */
export function verifyLog(smsaiDir: string, anchorSeq?: number): VerifyResult {
  const problems: LogProblem[] = [];
  const hashAt = new Map<number, string>();
  let prev = GENESIS;
  let seq = 0;
  let entries = 0;
  for (const file of logFiles(smsaiDir)) {
    const text = readFileSync(join(logDir(smsaiDir), file), "utf8");
    const lines = text.split("\n");
    if (lines.at(-1) === "") lines.pop();
    else if (lines.length > 0) problems.push({ file, line: lines.length, problem: "last line is incomplete (a write was cut off)" });
    lines.forEach((raw, i) => {
      const line = i + 1;
      let entry: AuditEntry;
      try {
        entry = JSON.parse(raw) as AuditEntry;
      } catch {
        problems.push({ file, line, problem: "not valid JSON" });
        return;
      }
      entries++;
      const { hash, ...body } = entry;
      if (entryHash(body) !== hash) problems.push({ file, line, problem: "hash does not match the entry (edited)" });
      if (entry.prev !== prev) problems.push({ file, line, problem: "does not link to the previous entry (removed, reordered or inserted)" });
      if (entry.seq !== seq + 1) problems.push({ file, line, problem: `sequence ${entry.seq}, expected ${seq + 1}` });
      prev = typeof hash === "string" ? hash : prev;
      seq = typeof entry.seq === "number" ? entry.seq : seq + 1;
      if (anchorSeq !== undefined && seq === anchorSeq) hashAt.set(seq, prev);
    });
  }
  const result: VerifyResult = { ok: problems.length === 0, entries, head: prev, problems };
  if (anchorSeq !== undefined) result.anchorHash = anchorSeq === 0 ? GENESIS : (hashAt.get(anchorSeq) ?? null);
  return result;
}
