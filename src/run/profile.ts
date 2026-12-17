// Which optional stages a run includes. A stage's "runs when" column is words in the contract; this is the
// code that decides each one from the plan's profile (areas touched, database, schema change, facts).
import type { StageContract } from "../config/index.ts";
import { validate, type Issue, type Schema } from "../config/schema.ts";

export interface PlanProfile {
  /** Areas the Lead found from the code map, e.g. "ui", "data", "auth", "infrastructure". */
  areas: string[];
  /** A database exists in the project. */
  database: boolean;
  /** The change alters the schema. */
  schema_changes: boolean;
  /** Project facts are missing or stale. */
  facts_stale: boolean;
}

export const PROFILE_SCHEMA: Schema = {
  type: "object",
  fields: {
    areas: { type: "array", items: { type: "string", pattern: /^[a-z][a-z0-9-]*$/ }, unique: true },
    database: { type: "boolean" },
    schema_changes: { type: "boolean" },
    facts_stale: { type: "boolean" },
  },
};

export function checkProfile(p: unknown): Issue[] {
  return validate(PROFILE_SCHEMA, p);
}

/** Stages that are reviews: they finish with a verdict, not a plain handoff (their "Produces" column says verdict or report). */
export const REVIEW_STAGES: readonly string[] = ["db-alignment", "db-review", "security-review", "qa"];

type Condition = (p: PlanProfile, included: ReadonlySet<string>) => boolean;

/**
 * The optional stages of the Stage flow table and the condition of each. Every stage not listed here is
 * always part of the tiers that list it.
 */
export const OPTIONAL_STAGES: Readonly<Record<string, Condition>> = {
  onboarding: (p) => p.facts_stale,
  "db-assessment": (p) => p.database && p.areas.includes("data"),
  "db-design": (p) => p.schema_changes,
  "db-alignment": (_p, included) => included.has("db-design"),
  // In the bug tier db-design never runs, yet the tier lists db-review "if needed": a schema change decides.
  "db-review": (p, included) => included.has("db-design") || p.schema_changes,
  infrastructure: (p) => p.areas.includes("infrastructure"),
};

/** The tier's stages in order, minus optional stages whose condition does not hold (a stage the policy requires stays in). */
export function selectStages(order: readonly string[], profile: PlanProfile, contracts: readonly StageContract[], required: ReadonlySet<string> = new Set()): { stages: string[]; omitted: Array<{ stage: string; reason: string }> } {
  const stages: string[] = [];
  const omitted: Array<{ stage: string; reason: string }> = [];
  const included = new Set<string>();
  for (const id of order) {
    const cond = OPTIONAL_STAGES[id];
    if (cond && !required.has(id) && !cond(profile, included)) {
      const runsWhen = contracts.find((c) => c.id === id)?.runs_when ?? "its condition holds";
      omitted.push({ stage: id, reason: `not needed: runs when ${runsWhen.charAt(0).toLowerCase()}${runsWhen.slice(1)}` });
      continue;
    }
    stages.push(id);
    included.add(id);
  }
  return { stages, omitted };
}
