// Secret scan (R22). Reports file, line and kind, NEVER the value. A false-positive mark is
// file + line + hash of the match, so it stops applying when that line changes.
// Known gap: heuristics; a lowercase word-like password ("correcthorsebattery") is not flagged.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { pathGlobToRegExp } from "../core/glob.ts";
import { SECRET_BASENAMES, TEMPLATE_PATH } from "../policy/core-protections.ts";

export type SecretKind =
  | "private-key"
  | "aws-access-key"
  | "github-token"
  | "npm-token"
  | "slack-token"
  | "stripe-key"
  | "anthropic-key"
  | "openai-key"
  | "url-credentials"
  | "connection-string-password"
  | "secret-assignment"
  | "template-real-value"
  | "user-rule"
  | "secret-file";

export interface SecretFinding {
  file: string;
  /** 1-based; 0 for a whole-file finding (secret-file). */
  line: number;
  kind: SecretKind;
  /** Short hash of kind + matched value; identifies the match without revealing it. */
  hash: string;
  inTemplate: boolean;
  message: string;
  /** Id of the user rule that matched (kind "user-rule" only). */
  rule?: string;
}

export interface FalsePositiveMark {
  file: string;
  line: number;
  hash: string;
}

export interface LineInput {
  line: number;
  text: string;
}

/** A user pattern that adds to the built-in ones (plan section 8 item 16: "a user rule can add patterns, never remove them"). Built by `secret-rules.ts`. */
export interface UserSecretRule {
  id: string;
  re: RegExp;
}

export interface ScanOptions {
  falsePositives?: readonly FalsePositiveMark[];
  /** Extra patterns; they only add findings. */
  userRules?: readonly UserSecretRule[];
}

/** Longest line a user rule is run on: bounds the cost of a slow pattern. */
export const USER_RULE_MAX_LINE = 2000;

const SECRET_NAME_RES = SECRET_BASENAMES.map((g) => pathGlobToRegExp(g));

export function isTemplatePath(path: string): boolean {
  return TEMPLATE_PATH.test(path);
}

/** A P1 file (not a template): never read, its presence in a commit is the finding. */
export function isSecretFilePath(path: string): boolean {
  if (isTemplatePath(path)) return false;
  const base = basename(path);
  return SECRET_NAME_RES.some((re) => re.test(base));
}

function hashOf(kind: string, value: string): string {
  return createHash("sha256").update(`${kind}\0${value}`).digest("hex").slice(0, 16);
}

const PLACEHOLDER =
  /^(?:|\*+|x{3,}|\.{3,}|…|-+|null|none|nil|true|false|undefined|changeme|change[-_]?me|replace[-_]?me|todo|tbd|secret|password|passwd|token|dummy|test|example)$|<[^>]*>|\{\{.*\}\}|\$\{.*\}|^\$[A-Za-z_{]|%[A-Za-z_]+%|your[-_ ]|my[-_ ]|example|placeholder|replace|redacted|xxxx|0000|insert[-_ ]|\.\.\.|changeme|<your|dummy|fake[-_]?|sample/i;

const LOOKUP = /process\.env|os\.environ|os\.getenv|getenv\(|System\.getenv|ENV\[|env\(|config\.|settings\.|secrets\.|vault|\(\)|->|=>/i;

function entropy(s: string): number {
  const counts = new Map<string, number>();
  for (const ch of s) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let h = 0;
  for (const n of counts.values()) {
    const p = n / s.length;
    h -= p * Math.log2(p);
  }
  return h;
}

function isPlaceholder(v: string): boolean {
  return PLACEHOLDER.test(v.trim());
}

const TOKEN_PATTERNS: Array<{ kind: SecretKind; re: RegExp }> = [
  { kind: "private-key", re: /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/g },
  { kind: "aws-access-key", re: /\b(?:AKIA|ASIA|AGPA|AIDA|AROA|ANPA|ANVA|AIPA)[0-9A-Z]{16}\b/g },
  { kind: "github-token", re: /\b(?:gh[pousr]_[A-Za-z0-9]{30,255}|github_pat_[A-Za-z0-9_]{22,255})\b/g },
  { kind: "npm-token", re: /\bnpm_[A-Za-z0-9]{30,}\b/g },
  { kind: "slack-token", re: /\bxox[abeoprs]-[A-Za-z0-9-]{10,}\b/g },
  { kind: "stripe-key", re: /\b(?:[sr]k|whsec)_(?:live_|test_)?[A-Za-z0-9]{16,}\b/g },
  { kind: "anthropic-key", re: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g },
  { kind: "openai-key", re: /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{32,}\b/g },
];

const URL_CRED = /\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/'"<>]+:([^\s@/'"<>]+)@[^\s'"<>]+/gi;
const CONN_PASSWORD = /\b(?:password|pwd)\s*=\s*([^;\s'"]+)/gi;
const SECRET_NAME = /([A-Za-z0-9_.-]*(?:secret|passw(?:or)?d|passwd|pwd|token|api[_-]?key|apikey|private[_-]?key|access[_-]?key|credential|auth[_-]?key)[A-Za-z0-9_.-]*)["']?\s*(?::=|[:=])\s*(["'`]?)([^\s"'`#,;)}\]]+)/gi;

interface Match {
  kind: SecretKind;
  value: string;
  index: number;
  rule?: string;
}

function realisticLiteral(value: string, quoted: boolean, strict: boolean): boolean {
  if (value.length < 8) return false;
  if (isPlaceholder(value) || LOOKUP.test(value)) return false;
  const hasDigit = /\d/.test(value);
  const hasLetter = /[A-Za-z]/.test(value);
  const mixedCase = /[a-z]/.test(value) && /[A-Z]/.test(value);
  if (strict) return hasDigit || mixedCase || value.length >= 20 || /[^A-Za-z0-9._-]/.test(value);
  if (!quoted && !(hasDigit && hasLetter)) return false;
  if (/^[A-Za-z][A-Za-z_.\-]*$/.test(value)) return false; // identifier-like
  if (/^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)+$/.test(value)) return false; // a.b.c reference
  return entropy(value) >= 2.5 && (hasDigit || mixedCase || /[^A-Za-z0-9]/.test(value));
}

function findInLine(text: string, template: boolean, userRules: readonly UserSecretRule[] = []): Match[] {
  const found: Match[] = [];
  const taken: Array<[number, number]> = [];
  const overlaps = (s: number, e: number): boolean => taken.some(([a, b]) => s < b && e > a);
  const add = (kind: SecretKind, value: string, index: number, rule?: string): void => {
    found.push({ kind, value, index, ...(rule ? { rule } : {}) });
    taken.push([index, index + value.length]);
  };
  for (const { kind, re } of TOKEN_PATTERNS) {
    for (const m of text.matchAll(re)) {
      const v = m[0];
      if (/EXAMPLE|XXXX|0000000/.test(v)) continue;
      if (!overlaps(m.index, m.index + v.length)) add(kind, v, m.index);
    }
  }
  for (const m of text.matchAll(URL_CRED)) {
    const pw = m[1]!;
    if (isPlaceholder(pw) || /^\$/.test(pw) || pw.length < 3) continue;
    if (!overlaps(m.index, m.index + m[0].length)) add("url-credentials", pw, m.index + m[0].indexOf(pw));
  }
  for (const m of text.matchAll(CONN_PASSWORD)) {
    const pw = m[1]!;
    if (isPlaceholder(pw) || LOOKUP.test(pw) || pw.length < 4) continue;
    const idx = m.index + m[0].indexOf(pw);
    if (!overlaps(idx, idx + pw.length)) add("connection-string-password", pw, idx);
  }
  for (const m of text.matchAll(SECRET_NAME)) {
    const quote = m[2]!;
    const value = m[3]!;
    const idx = m.index + m[0].lastIndexOf(value);
    if (overlaps(idx, idx + value.length)) continue;
    if (template) {
      if (isPlaceholder(value) || LOOKUP.test(value)) continue;
      if (realisticLiteral(value, quote !== "", true)) add("template-real-value", value, idx);
    } else if (realisticLiteral(value, quote !== "", false)) {
      add("secret-assignment", value, idx);
    }
  }
  if (userRules.length > 0 && text.length <= USER_RULE_MAX_LINE) {
    for (const rule of userRules) {
      for (const m of text.matchAll(rule.re)) {
        // The first capture group is the secret when the rule has one; otherwise the whole match.
        const value = m[1] ?? m[0];
        if (value.length === 0) continue;
        const idx = m.index + (m[1] !== undefined ? m[0].indexOf(m[1]) : 0);
        if (!overlaps(idx, idx + value.length)) add("user-rule", value, idx, rule.id);
      }
    }
  }
  return found;
}

const MESSAGES: Record<SecretKind, string> = {
  "private-key": "private key block",
  "aws-access-key": "AWS access key id",
  "github-token": "GitHub token",
  "npm-token": "npm token",
  "slack-token": "Slack token",
  "stripe-key": "Stripe key",
  "anthropic-key": "Anthropic API key",
  "openai-key": "OpenAI-style API key",
  "url-credentials": "URL with embedded credentials",
  "connection-string-password": "password in a connection string",
  "secret-assignment": "secret-like name assigned a literal value",
  "template-real-value": "template holds a real-looking value (placeholders only)",
  "user-rule": "matches a secret pattern the project added",
  "secret-file": "file the project protects as secret (P1) is part of the change",
};

export function isMarkedFalsePositive(f: SecretFinding, marks: readonly FalsePositiveMark[] | undefined): boolean {
  return !!marks?.some((m) => m.file === f.file && m.line === f.line && m.hash === f.hash);
}

/** Scan given lines of one file. */
export function scanLines(file: string, lines: readonly LineInput[], opts: ScanOptions = {}): SecretFinding[] {
  const template = isTemplatePath(file);
  const out: SecretFinding[] = [];
  for (const { line, text } of lines) {
    for (const m of findInLine(text, template, opts.userRules)) {
      const f: SecretFinding = {
        file,
        line,
        kind: m.kind,
        hash: hashOf(m.rule ? `user-rule:${m.rule}` : m.kind, m.value),
        inTemplate: template,
        message: `${file}:${line}: ${MESSAGES[m.kind]}${m.rule ? ` (rule ${m.rule})` : ""}`,
        ...(m.rule ? { rule: m.rule } : {}),
      };
      if (!isMarkedFalsePositive(f, opts.falsePositives)) out.push(f);
    }
  }
  return out;
}

/** Scan added lines (from git) of any number of files. */
export function scanAddedLines(added: ReadonlyArray<{ file: string; line: number; text: string }>, opts: ScanOptions = {}): SecretFinding[] {
  const byFile = new Map<string, LineInput[]>();
  for (const a of added) {
    const list = byFile.get(a.file) ?? [];
    list.push({ line: a.line, text: a.text });
    byFile.set(a.file, list);
  }
  return [...byFile].flatMap(([file, lines]) => scanLines(file, lines, opts));
}

export function secretFileFinding(file: string): SecretFinding {
  return { file, line: 0, kind: "secret-file", hash: hashOf("secret-file", file), inTemplate: false, message: `${file}: ${MESSAGES["secret-file"]}` };
}

const MAX_SCAN_BYTES = 2 * 1024 * 1024;

/** Scan whole files under root. P1 files that are not templates are reported without being read. */
export function scanFiles(root: string, files: readonly string[], opts: ScanOptions = {}): { findings: SecretFinding[]; skipped: string[] } {
  const findings: SecretFinding[] = [];
  const skipped: string[] = [];
  for (const file of files) {
    if (isSecretFilePath(file)) {
      findings.push(secretFileFinding(file));
      continue;
    }
    const abs = join(root, file);
    if (!existsSync(abs) || !statSync(abs).isFile() || statSync(abs).size > MAX_SCAN_BYTES) {
      skipped.push(file);
      continue;
    }
    const buf = readFileSync(abs);
    if (buf.includes(0)) {
      skipped.push(file);
      continue;
    }
    const lines = buf.toString("utf8").split("\n").map((text, i) => ({ line: i + 1, text }));
    findings.push(...scanLines(file, lines, opts));
  }
  return { findings, skipped };
}

/** One line per finding: file, line, kind. Never the value. */
export function formatFindings(findings: readonly SecretFinding[]): string[] {
  return findings.map((f) => `${f.file}:${f.line} ${f.kind}${f.rule ? ` ${f.rule}` : ""} [${f.hash}]`);
}
