// The runner is the only writer: one lock file in .smsai/, created only if absent.
// A lock whose process is gone is stale and is taken over (the caller logs it). Plan section 6.
import { openSync, writeSync, closeSync, readFileSync, renameSync, rmSync, statSync, mkdirSync } from "node:fs";
import { join } from "node:path";

export interface LockInfo {
  pid: number;
  started: string;
  command: string;
}

export interface Lock {
  readonly path: string;
  readonly info: LockInfo;
  /** Set when a stale lock was taken over; the caller writes it to the audit log. */
  readonly tookOver: LockInfo | null;
  release(): void;
}

export class LockBusyError extends Error {
  readonly holder: LockInfo | null;
  constructor(path: string, holder: LockInfo | null) {
    super(
      holder
        ? `another smsai command holds ${path} (pid ${holder.pid}, "${holder.command}", since ${holder.started}); wait for it to finish`
        : `${path} is held by another smsai command; wait for it to finish`,
    );
    this.name = "LockBusyError";
    this.holder = holder;
  }
}

export interface LockOptions {
  command: string;
  timeoutMs?: number;
  pollMs?: number;
  /** A lock file that can't be read and is older than this is stale (a writer died mid-write). */
  unreadableStaleMs?: number;
  isAlive?: (pid: number) => boolean;
}

export function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM: it exists but belongs to another user.
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

function readHolder(path: string): LockInfo | null {
  try {
    const v = JSON.parse(readFileSync(path, "utf8")) as Partial<LockInfo>;
    if (typeof v.pid === "number" && typeof v.started === "string") {
      return { pid: v.pid, started: v.started, command: String(v.command ?? "") };
    }
  } catch {
    // unreadable: handled by the caller
  }
  return null;
}

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

export function acquireLock(smsaiDir: string, opts: LockOptions): Lock {
  const path = join(smsaiDir, "lock");
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const pollMs = opts.pollMs ?? 100;
  const unreadableStaleMs = opts.unreadableStaleMs ?? 10_000;
  const isAlive = opts.isAlive ?? processIsAlive;
  const info: LockInfo = { pid: process.pid, started: new Date().toISOString(), command: opts.command };
  const deadline = Date.now() + timeoutMs;
  let tookOver: LockInfo | null = null;
  mkdirSync(smsaiDir, { recursive: true });

  for (;;) {
    try {
      const fd = openSync(path, "wx", 0o644);
      try {
        writeSync(fd, JSON.stringify(info) + "\n");
      } finally {
        closeSync(fd);
      }
      let released = false;
      return {
        path,
        info,
        tookOver,
        release() {
          if (released) return;
          released = true;
          const holder = readHolder(path);
          if (holder && holder.pid === info.pid && holder.started === info.started) rmSync(path, { force: true });
        },
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }

    const holder = readHolder(path);
    let stale = false;
    if (holder) {
      stale = !isAlive(holder.pid);
    } else {
      try {
        stale = Date.now() - statSync(path).mtimeMs > unreadableStaleMs;
      } catch {
        continue; // removed meanwhile: try again
      }
    }
    if (stale) {
      // Move it aside rather than delete it: only one taker succeeds, the others retry the create.
      try {
        const aside = `${path}.stale.${process.pid}`;
        renameSync(path, aside);
        rmSync(aside, { force: true });
        tookOver = holder ?? { pid: -1, started: "unknown", command: "unreadable lock file" };
      } catch {
        // someone else took it over first
      }
      continue;
    }
    if (Date.now() >= deadline) throw new LockBusyError(path, holder);
    sleepSync(pollMs);
  }
}

/** Run fn holding the lock; always release it. */
export function withLock<T>(smsaiDir: string, opts: LockOptions, fn: (lock: Lock) => T): T {
  const lock = acquireLock(smsaiDir, opts);
  try {
    return fn(lock);
  } finally {
    lock.release();
  }
}
