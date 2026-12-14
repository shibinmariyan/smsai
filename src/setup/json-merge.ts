// Add and remove SMSAI's own entries in a shared JSON file, keeping the user's keys, order and indentation.
import { isDeepStrictEqual } from "node:util";
import { parseJson } from "../core/json-file.ts";
import type { LockEntry } from "./types.ts";

export type Json = Record<string, unknown>;

export interface JsonFormat { indent: string; trailingNewline: boolean }

export function detectFormat(text: string): JsonFormat {
  const m = /\n([ \t]+)\S/.exec(text);
  return { indent: m ? m[1]! : "  ", trailingNewline: text.endsWith("\n") };
}

export function parseObject(text: string, file: string): Json {
  const v = parseJson(text, file);
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new Error(`${file}: expected a JSON object at the top level`);
  return v as Json;
}

export function serialize(data: Json, f: JsonFormat): string {
  return JSON.stringify(data, null, f.indent) + (f.trailingNewline ? "\n" : "");
}

const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

/** Walk `path` through objects; returns the value and how many keys exist. */
function lookup(data: Json, path: readonly string[]): { value: unknown; depth: number } {
  let cur: unknown = data;
  for (let i = 0; i < path.length; i++) {
    if (!isObj(cur) || !(path[i]! in cur)) return { value: undefined, depth: i };
    cur = cur[path[i]!];
  }
  return { value: cur, depth: path.length };
}

export type AddResult = { added: LockEntry } | { present: true } | { conflict: string };

/** Add one entry. Present entries (the user's own or ours) are left alone; a clash is reported, never changed. */
export function addEntry(data: Json, file: string, path: string[], op: "add" | "set", value: unknown): AddResult {
  const found = lookup(data, path);
  if (op === "set") {
    if (found.depth === path.length) {
      return isDeepStrictEqual(found.value, value) ? { present: true } : { conflict: `${path.join(".")} is ${JSON.stringify(found.value)}; SMSAI needs ${JSON.stringify(value)}` };
    }
    let cur: Json = data;
    for (let i = 0; i < path.length - 1; i++) {
      const k = path[i]!;
      if (!(k in cur)) cur[k] = {};
      if (!isObj(cur[k])) return { conflict: `${path.slice(0, i + 1).join(".")} is not an object` };
      cur = cur[k] as Json;
    }
    cur[path[path.length - 1]!] = value;
    return { added: { file, path, op, value, createdDepth: found.depth } };
  }
  if (found.depth === path.length) {
    if (!Array.isArray(found.value)) return { conflict: `${path.join(".")} is not a list` };
    if (found.value.some((x) => isDeepStrictEqual(x, value))) return { present: true };
    found.value.push(value);
    return { added: { file, path, op, value, createdDepth: -1 } };
  }
  let cur: Json = data;
  for (let i = 0; i < path.length - 1; i++) {
    const k = path[i]!;
    if (!(k in cur)) cur[k] = {};
    if (!isObj(cur[k])) return { conflict: `${path.slice(0, i + 1).join(".")} is not an object` };
    cur = cur[k] as Json;
  }
  cur[path[path.length - 1]!] = [value];
  return { added: { file, path, op, value, createdDepth: found.depth } };
}

/** Remove an entry SMSAI recorded, only if it is still exactly what SMSAI wrote; prune containers SMSAI created. */
export function removeEntry(data: Json, e: LockEntry): boolean {
  const found = lookup(data, e.path);
  if (found.depth !== e.path.length) return false;
  const parentPath = e.path.slice(0, -1);
  const parent = (parentPath.length ? lookup(data, parentPath).value : data) as Json;
  const leaf = e.path[e.path.length - 1]!;
  if (e.op === "set") {
    if (!isDeepStrictEqual(found.value, e.value)) return false;
    delete parent[leaf];
    return true;
  }
  if (!Array.isArray(found.value)) return false;
  const i = found.value.findIndex((x) => isDeepStrictEqual(x, e.value));
  if (i < 0) return false;
  found.value.splice(i, 1);
  return true;
}

/** The containers (object or list) an entry made when it was added: its path prefixes from `createdDepth` on. */
export function createdContainers(e: LockEntry): string[][] {
  if (e.createdDepth < 0) return [];
  const out: string[][] = [];
  for (let k = e.createdDepth; k < e.path.length; k++) out.push(e.path.slice(0, k + 1));
  return out;
}

/** Delete the containers SMSAI created once they are empty (deepest first); returns the ones that remain. */
export function pruneCreated(data: Json, created: string[][]): string[][] {
  const left: string[][] = [];
  for (const p of [...created].sort((a, b) => b.length - a.length)) {
    const found = lookup(data, p);
    if (found.depth !== p.length) continue;
    const empty = (isObj(found.value) && Object.keys(found.value).length === 0) || (Array.isArray(found.value) && found.value.length === 0);
    if (!empty) { left.push(p); continue; }
    const holder = (p.length > 1 ? lookup(data, p.slice(0, -1)).value : data) as Json;
    delete holder[p[p.length - 1]!];
  }
  return left;
}

export function hasEntry(data: Json, e: { path: string[]; op: "add" | "set"; value: unknown }): boolean {
  const found = lookup(data, e.path);
  if (found.depth !== e.path.length) return false;
  return e.op === "set" ? isDeepStrictEqual(found.value, e.value) : Array.isArray(found.value) && found.value.some((x) => isDeepStrictEqual(x, e.value));
}
