// "After the LLD stage, each implementation task is added with its owner" (plan section 3, Tracker; item 1.3).
// Source of the list, from the templates: one LLD per task, its front matter `task` is the task's name from the TDD's
// "Implementation tasks" table, and that table's Owner column says who builds it. With no TDD (small and bug tiers) the
// LLD's `task` is the whole change and its owner is the implementation stage's agent.
import { readFileSync } from "node:fs";
import { parseDocument } from "../docs/frontmatter.ts";
import type { TeamConfig } from "../config/index.ts";
import type { RunLedger } from "./attempts.ts";
import { resolveInside } from "./inputs.ts";

export interface LldTask {
  /** Row name in the tracker, e.g. "T1 payment API". */
  name: string;
  /** Agent id (dev-1, dev-2, infra). */
  agent: string;
  lld: string;
}

const OWNER_AGENT: ReadonlyArray<[RegExp, string]> = [
  [/^(developer|dev)[\s-]*1$/i, "dev-1"],
  [/^(developer|dev)[\s-]*2$/i, "dev-2"],
  [/^infra(structure)?(\s+engineer)?$/i, "infra"],
];

/** `| Task | Owner | ... |` rows under the heading "Implementation tasks" of a TDD body: name to owner text. */
export function tddTaskTable(body: string): Map<string, string> {
  const out = new Map<string, string>();
  const lines = body.split("\n");
  const start = lines.findIndex((l) => /^#{1,6}\s+implementation tasks\s*$/i.test(l.trim()));
  if (start < 0) return out;
  for (let i = start + 1; i < lines.length; i++) {
    const l = lines[i]!.trim();
    if (/^#{1,6}\s/.test(l)) break;
    if (!l.startsWith("|")) continue;
    const cells = l.replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
    if (cells.length < 2 || /^:?-{2,}:?$/.test(cells[0]!) || cells[0]!.toLowerCase() === "task") continue;
    if (cells[0]) out.set(cells[0].toLowerCase(), cells[1]!);
  }
  return out;
}

export type LldTasks = { ok: true; tasks: LldTask[] } | { ok: false; problems: string[] };

/**
 * The tasks of the LLDs the run produced. An LLD with no `task` is skipped when the run has no TDD and is a problem
 * on a tier with TDDs (the template requires it); a task the TDD's table does not list with a known owner is a problem.
 * `implementationAgent` is the owner when there is no TDD.
 */
export function lldTasks(projectDir: string, ledger: RunLedger, config: TeamConfig, implementationAgent: string): LldTasks {
  const llds = [...new Set(ledger.produced.filter((d) => d.kind === "lld" && d.stage === "lld").map((d) => d.path))];
  const tddPath = ledger.produced.filter((d) => d.kind === "tdd").map((d) => d.path)[0];
  let table: Map<string, string> | null = null;
  if (tddPath) {
    const real = resolveInside(projectDir, tddPath);
    if (real) {
      try {
        table = tddTaskTable(parseDocument(readFileSync(real, "utf8"), tddPath).body);
      } catch {
        table = null;
      }
    }
  }
  const needsTask = ["standard", "large"].includes(ledger.tier);
  const tasks: LldTask[] = [];
  const problems: string[] = [];
  for (const lld of llds) {
    const real = resolveInside(projectDir, lld);
    if (!real) continue;
    let name: unknown;
    try {
      name = parseDocument(readFileSync(real, "utf8"), lld).meta.task;
    } catch {
      continue;
    }
    if (typeof name !== "string" || name.trim() === "") {
      if (needsTask) problems.push(`${lld} has no \`task\` in its front matter (the name of its row in the TDD's Implementation tasks table)`);
      continue;
    }
    let agent = implementationAgent;
    if (table) {
      const owner = table.get(name.trim().toLowerCase());
      const found = owner === undefined ? undefined : OWNER_AGENT.find(([re]) => re.test(owner.trim()))?.[1];
      if (!found || !config.agents.agents.some((a) => a.id === found)) {
        problems.push(`${lld}: task "${name.trim()}" is not in the TDD's Implementation tasks table with an owner of Developer 1, Developer 2 or Infra Engineer`);
        continue;
      }
      agent = found;
    } else if (needsTask) {
      problems.push(`${lld}: the run has no TDD to take the owner of task "${name.trim()}" from`);
      continue;
    }
    tasks.push({ name: name.trim(), agent, lld });
  }
  return problems.length > 0 ? { ok: false, problems } : { ok: true, tasks };
}
