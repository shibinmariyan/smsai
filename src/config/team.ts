// Stage contracts, tiers and agent definitions: types, schemas and loaders (plan section 3; R4, R49).
import { loadValidated, type Schema } from "./schema.ts";

export const TEAM_SCHEMA_VERSION = 1;
export const TIER_NAMES = ["trivial", "small", "bug", "standard", "large"] as const;
export type TierName = (typeof TIER_NAMES)[number];
export const MODEL_TIERS = ["strong", "standard", "light"] as const;
export type ModelTier = (typeof MODEL_TIERS)[number];

/** Sources that need no earlier stage: the user's request, the bug report, the approved plan, and the project facts from `smsai init`. */
export const USER_SOURCES: readonly string[] = ["request", "bug-report", "plan", "project-facts"];
/** Stages no one can skip; every tier but trivial must contain them (plan, "Mandatory and skippable stages"). */
export const MANDATORY_STAGES: readonly string[] = ["security-review", "qa"];

export interface StageContract {
  id: string;
  /** Id of the agent that runs the stage. */
  agent: string;
  /** When the stage runs, in words (the Stage flow table). */
  runs_when: string;
  overview: string;
  /** Each entry names a document or fact; `a|b` means any one of them. Needs an earlier stage or a user source. */
  inputs: string[];
  procedure: string[];
  postconditions: string[];
  forbidden_actions: string[];
  needed_from_user: string[];
  /** Document or fact kinds the stage makes. */
  produces: string[];
}
export interface StagesFile { schema: 1; stages: StageContract[] }

export interface TierDefinition { stages: string[] }
export interface TiersFile { schema: 1; tiers: Record<TierName, TierDefinition> }

export interface AgentDefinition {
  id: string;
  name: string;
  model_tier: ModelTier;
  /** Stage ids, or ["*"] for the Lead, who coordinates all of them. */
  stages: string[];
  /** Path globs (project-relative) the agent may write. */
  writable_paths: string[];
  /** Host-neutral tool names; each adapter maps them to the host's. */
  tools: string[];
}
export interface AgentsFile { schema: 1; agents: AgentDefinition[] }

const ID = /^[a-z][a-z0-9-]*$/;
const idString: Schema = { type: "string", pattern: ID };
const text: Schema = { type: "string", minLength: 1 };
const version: Schema = { type: "integer", min: TEAM_SCHEMA_VERSION, max: TEAM_SCHEMA_VERSION };
const GLOB = /^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))(?!.*\\)\S+$/;
/** An input is alternatives (`a|b`), or one optional kind (`?a`): used when the run made it, never reported missing. */
export const INPUT_PATTERN = /^(?:[a-z][a-z0-9-]*(?:\|[a-z][a-z0-9-]*)*|\?[a-z][a-z0-9-]*)$/;
/** True for an optional input entry (`?kind`). */
export const isOptionalInput = (input: string): boolean => input.startsWith("?");
/** The kinds an input entry names (without the optional marker). */
export const inputAlternatives = (input: string): string[] => input.replace(/^\?/, "").split("|");

export const STAGES_SCHEMA: Schema = {
  type: "object",
  fields: {
    schema: version,
    stages: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        fields: {
          id: idString,
          agent: idString,
          runs_when: text,
          overview: text,
          inputs: { type: "array", items: { type: "string", pattern: INPUT_PATTERN }, unique: true },
          procedure: { type: "array", items: text, minItems: 1 },
          postconditions: { type: "array", items: text, minItems: 1 },
          forbidden_actions: { type: "array", items: text },
          needed_from_user: { type: "array", items: text },
          produces: { type: "array", items: idString, minItems: 1, unique: true },
        },
      },
    },
  },
};

const tierSchema: Schema = {
  type: "object",
  fields: { stages: { type: "array", items: idString, minItems: 1 } },
};
export const TIERS_SCHEMA: Schema = {
  type: "object",
  fields: {
    schema: version,
    tiers: { type: "object", fields: Object.fromEntries(TIER_NAMES.map((t) => [t, tierSchema])) },
  },
};

export const AGENTS_SCHEMA: Schema = {
  type: "object",
  fields: {
    schema: version,
    agents: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        fields: {
          id: idString,
          name: text,
          model_tier: { type: "string", enum: MODEL_TIERS },
          stages: { type: "array", items: { type: "string", pattern: /^(?:[a-z][a-z0-9-]*|\*)$/ }, minItems: 1, unique: true },
          writable_paths: { type: "array", items: { type: "string", pattern: GLOB }, unique: true },
          tools: { type: "array", items: idString, unique: true },
        },
      },
    },
  },
};

export const loadStages = (file: string): StagesFile => loadValidated<StagesFile>(file, STAGES_SCHEMA);
export const loadTiers = (file: string): TiersFile => loadValidated<TiersFile>(file, TIERS_SCHEMA);
export const loadAgents = (file: string): AgentsFile => loadValidated<AgentsFile>(file, AGENTS_SCHEMA);
