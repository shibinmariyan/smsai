// What the policy kinds beyond allow and deny mean when they are enforced (plan section 8 items 11 and 12). Each function
// reads the layers in force (`activeEntries`: tightening entries apply at once, a removal this user approved is skipped, a
// check command applies only when approved) and returns plain data for the place that enforces it.
//   protected_paths   no agent writes the path (core write checks, the commit gate)        tightens
//   forbidden_paths   no agent reads or writes the path (same places)                      tightens
//   required_stages   the stage is always in the run and cannot be skipped                 tightens
//   budgets           a ceiling on the configured budgets: a policy only lowers            tightens
//   branch_rules      `prefix` for task branch names; `protected_branch` names no task branch or commit may use   tightens
//   check_commands    a command the runner runs at a stage gate; each is a request         loosens
import { pathGlobToRegExp } from "../core/glob.ts";
import type { BudgetLimit, BudgetsConfig, FallbackLimits } from "../usage/budgets.ts";
import { activeEntries, flatten, pathPolicyHit, patternCovers, type KindEntry, type Layer, type LayerName } from "./layers.ts";

export { patternCovers };

/** A path a policy keeps agents out of, with the reason the entry gives. */
export interface PathProblem { path: string; kind: "protected_paths" | "forbidden_paths"; layer: LayerName; pattern: string; reason: string }

/** Paths (project-relative) that policy does not let an agent change; `forbidden` also covers reads. */
export function protectedPathProblems(layers: readonly Layer[], paths: readonly string[], mode: "write" | "read" = "write"): PathProblem[] {
  const out: PathProblem[] = [];
  for (const path of paths) {
    const hit = pathPolicyHit(layers, path, mode);
    if (hit) out.push({ path, ...hit });
  }
  return out;
}

/**
 * Every protected and forbidden path pattern in the given policy files, for the host's settings (plan item 11: "generated
 * into host permission and sandbox settings"). No user's removal approval is consulted: the generated settings are shared,
 * so an entry that is in a file is in the settings until it leaves the file. The runner still applies removals per user.
 */
export function policyPathPatterns(layers: ReadonlyArray<Pick<Layer, "name" | "policy">>): { protected: string[]; forbidden: string[]; readDenied: string[] } {
  const bare: Layer[] = layers.map((l) => ({ name: l.name, policy: l.policy }));
  const values = (kind: "protected_paths" | "forbidden_paths"): string[] => activeEntries(bare, kind).map((e) => e.value);
  // `deny.write_paths` and `deny.read_paths` are path denies too (a deny only tightens, so every layer's entry counts).
  const denied = (list: "write_paths" | "read_paths"): string[] => layers.flatMap((l) => flatten(l.policy).filter((e) => e.section === "deny" && e.list === list).map((e) => e.value));
  return { protected: [...new Set([...values("protected_paths"), ...denied("write_paths")])], forbidden: [...new Set(values("forbidden_paths"))], readDenied: [...new Set(denied("read_paths"))] };
}

export interface RequiredStage { stage: string; reason: string; layer: LayerName }
export function requiredStages(layers: readonly Layer[]): RequiredStage[] {
  const seen = new Set<string>();
  return activeEntries(layers, "required_stages").filter((e) => !seen.has(e.value) && seen.add(e.value)).map((e) => ({ stage: e.value, reason: e.reason, layer: e.layer }));
}

/** The lowest figure each `budgets` entry sets, in the shape of the config's `budgets`. */
export function budgetCeiling(layers: readonly Layer[]): BudgetsConfig {
  const out: BudgetsConfig = {};
  const low = (a: number | undefined, b: number | undefined): number | undefined => (a === undefined ? b : b === undefined ? a : Math.min(a, b));
  const merge = (cur: BudgetLimit | undefined, e: Record<string, unknown>): BudgetLimit => {
    const warn = low(cur?.warn_tokens, e["warn_tokens"] as number | undefined);
    const pause = low(cur?.pause_tokens, e["pause_tokens"] as number | undefined);
    return { ...(warn !== undefined ? { warn_tokens: warn } : {}), ...(pause !== undefined ? { pause_tokens: pause } : {}) };
  };
  for (const entry of activeEntries(layers, "budgets")) {
    const e = entry.raw as Record<string, unknown>;
    const id = e["id"] as string | undefined;
    switch (e["scope"]) {
      case "run": out.run = merge(out.run, e); break;
      case "stage": (out.stages ??= {})[id!] = merge(out.stages[id!], e); break;
      case "agent": (out.agents ??= {})[id!] = merge(out.agents[id!], e); break;
      case "fallback": {
        const f: FallbackLimits = (out.fallback ??= {});
        const key = id as keyof FallbackLimits;
        const v = low(f[key], e["limit"] as number);
        if (v !== undefined) f[key] = v;
        break;
      }
    }
  }
  return out;
}

const branchGlob = (g: string): RegExp => pathGlobToRegExp(g);

/** Why a branch name breaks a branch rule; empty when it does not. Applies to the task branch the runner creates and the one a commit goes on. */
export function branchProblems(layers: readonly Layer[], name: string): string[] {
  const out: string[] = [];
  for (const e of activeEntries(layers, "branch_rules")) {
    const { rule, value } = e.raw as unknown as { rule: string; value: string };
    if (rule === "prefix") {
      if (!name.startsWith(value)) out.push(`the branch name must start with "${value}" (${e.layer} policy: ${e.reason})`);
    } else if (rule === "protected_branch" && branchGlob(value).test(name)) {
      out.push(`the branch ${name} matches the protected branch rule "${value}" (${e.layer} policy: ${e.reason})`);
    }
  }
  return out;
}

export interface CheckCommandEntry { name: string; command: string; gate: string; paths?: string[]; reason: string; layer: LayerName; id: string; hash: string }
/** Check commands in force for this user: the pack's and the organisation's, and the project's that this user approved. */
export function approvedCheckCommands(layers: readonly Layer[]): CheckCommandEntry[] {
  return activeEntries(layers, "check_commands").map((e: KindEntry) => {
    const r = e.raw as unknown as { name: string; command: string; gate: string; paths?: string[] };
    return { name: r.name, command: r.command, gate: r.gate, ...(r.paths ? { paths: r.paths } : {}), reason: e.reason, layer: e.layer, id: e.id, hash: e.hash };
  });
}
