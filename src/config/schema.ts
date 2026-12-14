// A tiny JSON schema validator: the subset SMSAI's own files need. Objects with required and optional
// typed fields and no unknown fields, enums, arrays, string patterns, integers, booleans and free maps.
// Errors carry a path such as `stages[3].inputs[0]` (plan section 6, "Hand edits fail clearly"; R4, R50).
import { JsonFileError, readJson } from "../core/json-file.ts";

export interface Issue {
  /** Field path, e.g. `stages[3].inputs[0]`; empty for the document itself. */
  path: string;
  message: string;
}

export type Schema =
  | { type: "string"; pattern?: RegExp; enum?: readonly string[]; minLength?: number }
  | { type: "integer"; min?: number; max?: number }
  | { type: "boolean" }
  | { type: "array"; items: Schema; minItems?: number; unique?: boolean }
  | { type: "object"; fields: Record<string, Schema & { optional?: boolean }> }
  /** An object with any keys whose values all match `values`; `any` accepts every value. */
  | { type: "map"; values: Schema | { type: "any" } }
  | { type: "any" };

const join = (path: string, key: string): string => (path === "" ? key : `${path}.${key}`);

function kind(value: unknown): string {
  return value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
}

/** All problems with `value` against `schema`; an empty list means it is valid. */
export function validate(schema: Schema, value: unknown, path = ""): Issue[] {
  const issues: Issue[] = [];
  const bad = (message: string, at = path): void => void issues.push({ path: at, message });
  switch (schema.type) {
    case "any":
      break;
    case "string":
      if (typeof value !== "string") bad(`expected a string, found ${kind(value)}`);
      else if (schema.enum && !schema.enum.includes(value)) bad(`must be one of ${schema.enum.map((e) => JSON.stringify(e)).join(", ")}, found ${JSON.stringify(value)}`);
      else if (schema.minLength !== undefined && value.length < schema.minLength) bad(`must not be empty`);
      else if (schema.pattern && !schema.pattern.test(value)) bad(`${JSON.stringify(value)} does not match ${schema.pattern}`);
      break;
    case "integer":
      if (typeof value !== "number" || !Number.isInteger(value)) bad(`expected an integer, found ${kind(value)}`);
      else if (schema.min !== undefined && value < schema.min) bad(`must be at least ${schema.min}`);
      else if (schema.max !== undefined && value > schema.max) bad(`must be at most ${schema.max}`);
      break;
    case "boolean":
      if (typeof value !== "boolean") bad(`expected true or false, found ${kind(value)}`);
      break;
    case "array": {
      if (!Array.isArray(value)) {
        bad(`expected an array, found ${kind(value)}`);
        break;
      }
      if (schema.minItems !== undefined && value.length < schema.minItems) bad(`needs at least ${schema.minItems} item(s)`);
      const seen = new Map<string, number>();
      value.forEach((item, i) => {
        issues.push(...validate(schema.items, item, `${path}[${i}]`));
        if (schema.unique) {
          const key = JSON.stringify(item);
          const first = seen.get(key);
          if (first !== undefined) bad(`duplicates [${first}]`, `${path}[${i}]`);
          else seen.set(key, i);
        }
      });
      break;
    }
    case "object": {
      if (value === null || typeof value !== "object" || Array.isArray(value)) {
        bad(`expected an object, found ${kind(value)}`);
        break;
      }
      const obj = value as Record<string, unknown>;
      for (const key of Object.keys(obj)) {
        if (!Object.hasOwn(schema.fields, key)) bad(`unknown field`, join(path, key));
      }
      for (const [key, field] of Object.entries(schema.fields)) {
        if (!Object.hasOwn(obj, key)) {
          if (!field.optional) bad(`required field is missing`, join(path, key));
        } else {
          issues.push(...validate(field, obj[key], join(path, key)));
        }
      }
      break;
    }
    case "map": {
      if (value === null || typeof value !== "object" || Array.isArray(value)) {
        bad(`expected an object, found ${kind(value)}`);
        break;
      }
      for (const [key, item] of Object.entries(value)) issues.push(...validate(schema.values, item, join(path, key)));
      break;
    }
  }
  return issues;
}

/** The one error every loader throws: the file and every field problem found in it. */
export class ConfigError extends Error {
  readonly file: string;
  readonly issues: readonly Issue[];
  constructor(file: string, issues: readonly Issue[], options?: { cause?: unknown }) {
    super(issues.map((i) => `${file}: ${i.path === "" ? "(file)" : i.path}: ${i.message}`).join("\n"), options);
    this.name = "ConfigError";
    this.file = file;
    this.issues = issues;
  }
}

/** Read and parse a JSON file; unreadable or unparseable files become a ConfigError (R4: never skipped). */
export function readConfigFile(file: string): unknown {
  try {
    return readJson(file);
  } catch (err) {
    if (err instanceof JsonFileError) {
      throw new ConfigError(file, [{ path: "", message: `line ${err.line}, column ${err.column}: ${err.message.replace(/^.*?:\d+:\d+: /, "")}` }], { cause: err });
    }
    const code = (err as NodeJS.ErrnoException).code;
    throw new ConfigError(file, [{ path: "", message: code === "ENOENT" ? "file not found" : `cannot read file: ${err instanceof Error ? err.message : String(err)}` }], { cause: err });
  }
}

/** Validate or throw one ConfigError naming `file`. */
export function assertValid(schema: Schema, value: unknown, file: string): void {
  const issues = validate(schema, value);
  if (issues.length > 0) throw new ConfigError(file, issues);
}

/** Read `file`, check it against `schema`, return it typed. The caller states the type the schema describes. */
export function loadValidated<T>(file: string, schema: Schema): T {
  const value = readConfigFile(file);
  assertValid(schema, value, file);
  return value as T;
}
