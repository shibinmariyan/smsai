// Stage-graph check per tier (R49): every stage exists, no duplicates or cycles, mandatory stages present
// (except trivial), and every required input is made by an earlier stage of the tier or comes from a user source.
import { type Issue } from "./schema.ts";
import { MANDATORY_STAGES, TIER_NAMES, inputAlternatives, isOptionalInput, USER_SOURCES, type AgentsFile, type StageContract, type StagesFile, type TiersFile } from "./team.ts";

/** Problems with one tier's stage order; paths read `tiers.<tier>.stages[<i>]`. */
export function checkTierGraph(tier: string, order: readonly string[], stages: readonly StageContract[]): Issue[] {
  const issues: Issue[] = [];
  const at = (i: number): string => `tiers.${tier}.stages[${i}]`;
  const byId = new Map(stages.map((s) => [s.id, s]));
  const position = new Map<string, number>();
  order.forEach((id, i) => {
    if (!byId.has(id)) issues.push({ path: at(i), message: `unknown stage "${id}"` });
    else if (position.has(id)) issues.push({ path: at(i), message: `duplicate stage "${id}" (first at [${position.get(id)}])` });
    else position.set(id, i);
  });
  if (tier !== "trivial") {
    for (const id of MANDATORY_STAGES) {
      if (!position.has(id)) issues.push({ path: `tiers.${tier}.stages`, message: `mandatory stage "${id}" is missing` });
    }
  }
  // Who makes what, within this tier only.
  const makers = new Map<string, number[]>();
  for (const [id, i] of position) for (const p of byId.get(id)!.produces) makers.set(p, [...(makers.get(p) ?? []), i]);
  const edges = new Map<number, Set<number>>(); // stage position -> positions it needs
  for (const [id, i] of position) {
    const stage = byId.get(id)!;
    stage.inputs.forEach((input, n) => {
      // Optional (`?kind`): no source is required, so it can neither be missing nor form a cycle.
      if (isOptionalInput(input)) return;
      const alternatives = inputAlternatives(input);
      if (alternatives.some((a) => USER_SOURCES.includes(a))) return;
      const producers = alternatives.flatMap((a) => makers.get(a) ?? []);
      for (const p of producers) if (p !== i) edges.set(i, (edges.get(i) ?? new Set()).add(p));
      if (producers.some((p) => p < i)) return;
      const later = producers.filter((p) => p > i);
      const where = `stage "${id}" inputs[${n}]`;
      issues.push({
        path: at(i),
        message:
          producers.length === 0
            ? `${where} "${input}" has no source: no stage of this tier makes it and it is not a user source`
            : `${where} "${input}" is made only by a later stage (${later.map((p) => `"${order[p]}"`).join(", ")})`,
      });
    });
  }
  // Stages that need each other's outputs in a loop (a -> b -> c -> a) are named as a cycle.
  const state = new Map<number, 1 | 2>();
  const stack: number[] = [];
  const visit = (n: number): void => {
    state.set(n, 1);
    stack.push(n);
    for (const m of edges.get(n) ?? []) {
      if (state.get(m) === 1) {
        const cycle = [...stack.slice(stack.indexOf(m)), m].map((p) => order[p]).join(" -> ");
        issues.push({ path: at(m), message: `cycle: ${cycle}` });
      } else if (!state.has(m)) visit(m);
    }
    stack.pop();
    state.set(n, 2);
  };
  for (const n of [...edges.keys()].sort((a, b) => a - b)) if (!state.has(n)) visit(n);
  return issues;
}

/** Every tier's graph; an empty list means all are valid. */
export function checkAllTierGraphs(tiers: TiersFile, stages: StagesFile): Issue[] {
  return TIER_NAMES.flatMap((t) => checkTierGraph(t, tiers.tiers[t].stages, stages.stages));
}

/** Ids unique; every stage's agent exists and lists the stage; every stage an agent names exists. */
export function checkTeamConsistency(stages: StagesFile, agents: AgentsFile): { stages: Issue[]; agents: Issue[] } {
  const out = { stages: [] as Issue[], agents: [] as Issue[] };
  const stageIds = new Set<string>();
  stages.stages.forEach((s, i) => {
    if (stageIds.has(s.id)) out.stages.push({ path: `stages[${i}].id`, message: `duplicate stage id "${s.id}"` });
    stageIds.add(s.id);
  });
  const agentIds = new Map<string, number>();
  agents.agents.forEach((a, i) => {
    if (agentIds.has(a.id)) out.agents.push({ path: `agents[${i}].id`, message: `duplicate agent id "${a.id}"` });
    agentIds.set(a.id, i);
    a.stages.forEach((id, n) => {
      if (id !== "*" && !stageIds.has(id)) out.agents.push({ path: `agents[${i}].stages[${n}]`, message: `unknown stage "${id}"` });
    });
  });
  stages.stages.forEach((s, i) => {
    const agent = agents.agents.find((a) => a.id === s.agent);
    if (!agent) out.stages.push({ path: `stages[${i}].agent`, message: `unknown agent "${s.agent}"` });
    else if (!agent.stages.includes("*") && !agent.stages.includes(s.id)) {
      out.stages.push({ path: `stages[${i}].agent`, message: `agent "${s.agent}" does not list stage "${s.id}"` });
    }
  });
  return out;
}

