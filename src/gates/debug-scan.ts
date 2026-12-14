// Debug code on ADDED lines only (plan section 7, checks before the PR description).
import { extname } from "node:path";

export type DebugKind = "console-log" | "debugger" | "python-print" | "python-debugger";

export interface DebugFinding {
  file: string;
  line: number;
  kind: DebugKind;
  message: string;
}

const JS_EXT = new Set([".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts", ".vue", ".svelte"]);
const PY_EXT = new Set([".py", ".pyi"]);

const JS_RULES: Array<[DebugKind, RegExp]> = [
  ["console-log", /(^|[^\w.])console\.(log|debug|trace|dir|table)\s*\(/],
  ["debugger", /^\s*debugger\s*;?\s*$|[;{]\s*debugger\s*;/],
];
const PY_RULES: Array<[DebugKind, RegExp]> = [
  ["python-print", /^\s*print\s*\(/],
  ["python-debugger", /\b(?:import\s+(?:i?pdb|pudb|ipdb)|(?:i?pdb|pudb)\.set_trace\s*\(|breakpoint\s*\()/],
];

export function scanDebugCode(added: ReadonlyArray<{ file: string; line: number; text: string }>): DebugFinding[] {
  const out: DebugFinding[] = [];
  for (const a of added) {
    const ext = extname(a.file).toLowerCase();
    const trimmed = a.text.trim();
    let rules: Array<[DebugKind, RegExp]> | null = null;
    let comment = false;
    if (JS_EXT.has(ext)) {
      rules = JS_RULES;
      comment = trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/*");
    } else if (PY_EXT.has(ext)) {
      rules = PY_RULES;
      comment = trimmed.startsWith("#");
    }
    if (!rules || comment) continue;
    for (const [kind, re] of rules) {
      if (re.test(a.text)) {
        out.push({ file: a.file, line: a.line, kind, message: `${a.file}:${a.line}: ${kind}` });
        break;
      }
    }
  }
  return out;
}
