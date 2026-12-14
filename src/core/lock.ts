// The runner is the only writer: one lock file in .smsai/, created only if absent.
// A lock whose process is gone is stale and is taken over (the caller logs it). Plan section 6.
import { openSync, writeSync, closeSync, readFileSync, rmSync, statSync, mkdirSync } from "node:fs";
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
      // Take over through a second exclusive file, so only one process replaces a stale lock.
      // Then check the lock is still the same stale one before removing it: without this, a
      // slower taker could remove the fresh lock the first taker just created.
      const takeover = `${path}.takeover`;
      let fd: number | null = null;
      try {
        fd = openSync(takeover, "wx", 0o644);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
        // Someone else is taking over; a takeover file left by a crashed taker expires.
        try {
          if (Date.now() - statSync(takeover).mtimeMs > unreadableStaleMs) rmSync(takeover, { force: true });
        } catch {
          // gone meanwhile
        }
      }
      if (fd !== null) {
        closeSync(fd);
        try {
          const now = readHolder(path);
          const same = holder ? now !== null && now.pid === holder.pid && now.started === holder.started : now === null;
          if (same) {
            rmSync(path, { force: true });
            tookOver = holder ?? { pid: -1, started: "unknown", command: "unreadable lock file" };
          }
        } finally {
          rmSync(takeover, { force: true });
        }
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
