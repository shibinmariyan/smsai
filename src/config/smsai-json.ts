// `.smsai/smsai.json`: schema version, SMSAI version and accepted range, mode, hosts, docs location, budgets
// (plan section 7; R50: `smsai setup --add codex` rewrites it and keeps its other keys).
import { writeJsonAtomic } from "../core/json-file.ts";
import { assertValid, loadValidated, type Schema } from "./schema.ts";

export const SMSAI_JSON_SCHEMA_VERSION = 1;
export const DEFAULT_DOCS_DIR = "docs/";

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
  /** Placeholder for installed project skills (role and hash); kept as written. */
  skills: Record<string, unknown>;
}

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
    skills: { type: "map", values: { type: "any" }, optional: true },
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
