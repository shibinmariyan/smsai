// `.smsai/smsai.json`: schema version, SMSAI version and accepted range, mode, hosts, docs location, budgets
// (plan section 7; R50: `smsai setup --add codex` rewrites it and keeps its other keys).
import { writeJsonAtomic } from "../core/json-file.ts";
import { assertValid, loadValidated, type Schema } from "./schema.ts";

export const SMSAI_JSON_SCHEMA_VERSION = 1;
export const DEFAULT_DOCS_DIR = "docs/";

/** One user skill (plan section 5 "Adding your own skills"): the roles that load it and the hash recorded when it was added. */
export interface UserSkillEntry { roles: string[]; sha256: string; version: string }
/** A platform target recorded at `skill confirm` (src/skills/detect.ts `PlatformTarget`). */
export interface SkillTarget { package: string; kind: "desktop" | "mobile"; platform: string; source: string }

/** `smsai.json` `skills`: every key optional, so `{}` (a project with no confirmed skills yet) stays valid. */
export interface SkillsConfig {
  /** Confirmed stack, infra and topic skills (the process skills are always installed and not listed). */
  installed?: string[];
  /** sha256 of the facts.json the confirmation was made against. */
  facts_sha256?: string;
  targets?: SkillTarget[];
  /** User skills by name. */
  user?: Record<string, UserSkillEntry>;
}

export interface SmsaiConfig {
  schema: 1;
  /** Version of SMSAI that last wrote the project. */
  smsai_version: string;
  /** Range of SMSAI versions the project accepts, e.g. ">=2.3,<3". Interpreting it is the doctor's job. */
  requires: string;
  mode: "committed" | "local";
  hosts: string[];
  /** Folder of the documents, relative to the project root; ends with "/". */
  docs: string;
  /** Placeholder until the budgets package defines them; kept as written. */
  budgets: Record<string, unknown>;
  skills: SkillsConfig;
}

const SKILL_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const SHA256 = /^[0-9a-f]{64}$/;

export const SKILLS_SCHEMA: Schema = {
  type: "object",
  fields: {
    installed: { type: "array", items: { type: "string", pattern: SKILL_NAME }, unique: true, optional: true },
    facts_sha256: { type: "string", pattern: SHA256, optional: true },
    targets: {
      type: "array",
      items: {
        type: "object",
        fields: {
          package: { type: "string", minLength: 1 },
          kind: { type: "string", enum: ["desktop", "mobile"] },
          platform: { type: "string", minLength: 1 },
          source: { type: "string", minLength: 1 },
        },
      },
      optional: true,
    },
    user: {
      type: "map",
      values: {
        type: "object",
        fields: {
          roles: { type: "array", items: { type: "string", pattern: /^[a-z][a-z0-9-]*$/ }, unique: true, minItems: 1 },
          sha256: { type: "string", pattern: SHA256 },
          version: { type: "string" },
        },
      },
      optional: true,
    },
  },
};

const DOCS_PATTERN = /^(?!\/)(?!.*\.\.)(?!.*\\)[^\s]+\/$/;

export const SMSAI_JSON_SCHEMA: Schema = {
  type: "object",
  fields: {
    schema: { type: "integer", min: SMSAI_JSON_SCHEMA_VERSION, max: SMSAI_JSON_SCHEMA_VERSION },
    smsai_version: { type: "string", pattern: /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/ },
    requires: { type: "string", minLength: 1 },
    mode: { type: "string", enum: ["committed", "local"] },
    hosts: { type: "array", items: { type: "string", pattern: /^[a-z][a-z0-9-]*$/ }, unique: true },
    docs: { type: "string", pattern: DOCS_PATTERN, optional: true },
    budgets: { type: "map", values: { type: "any" }, optional: true },
    skills: { ...SKILLS_SCHEMA, optional: true },
  },
};

export function loadSmsaiConfig(file: string): SmsaiConfig {
  const raw = loadValidated<Partial<SmsaiConfig> & Omit<SmsaiConfig, "docs" | "budgets" | "skills">>(file, SMSAI_JSON_SCHEMA);
  return { ...raw, docs: raw.docs ?? DEFAULT_DOCS_DIR, budgets: raw.budgets ?? {}, skills: raw.skills ?? {} };
}

/** Validate, then write atomically (sorted keys, 2-space indent). */
export function writeSmsaiConfig(file: string, config: SmsaiConfig): void {
  assertValid(SMSAI_JSON_SCHEMA, config, file);
  writeJsonAtomic(file, config);
}
