// Links between bugs and tasks. Task ids are local to one machine and no committed file may contain one (plan section 3,
// "Ids"), so the link lives in `.smsai/bug-tasks.json`, not in the bug file. "Fix BUG-x" creates a task of tier bug and
// records it here; a reopened bug gets a new link. The runner finds the bug of a task here to set bug statuses.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { readJson, writeJsonAtomic } from "../core/json-file.ts";

export const BUG_TASKS_FILE = "bug-tasks.json";

export interface BugTaskLink {
  bug: string;
  task: string;
  at: string;
}
interface LinksFile {
  schema: 1;
  links: BugTaskLink[];
}

export function readBugTasks(smsaiDir: string): BugTaskLink[] {
  const f = join(smsaiDir, BUG_TASKS_FILE);
  if (!existsSync(f)) return [];
  const v = readJson(f) as LinksFile;
  if (!v || v.schema !== 1 || !Array.isArray(v.links)) throw new Error(`${f}: not a schema 1 bug-task list`);
  return v.links;
}

/** Call with the runner's lock held (or from a command that took it). */
export function addBugTask(smsaiDir: string, link: BugTaskLink): void {
  writeJsonAtomic(join(smsaiDir, BUG_TASKS_FILE), { schema: 1, links: [...readBugTasks(smsaiDir), link] } satisfies LinksFile);
}

/** The bug a task fixes, or null when the task is not a bug fix. */
export function bugOfTask(smsaiDir: string, task: string): string | null {
  return readBugTasks(smsaiDir).find((l) => l.task === task)?.bug ?? null;
}

/** Tasks linked to a bug, oldest first. */
export function tasksOfBug(smsaiDir: string, bug: string): string[] {
  return readBugTasks(smsaiDir).filter((l) => l.bug === bug).map((l) => l.task);
}
