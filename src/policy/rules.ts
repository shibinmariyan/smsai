// Instructed rules (plan section 8, item 12): Markdown with JSON front matter. Guidance only; a rule can never grant anything.
import { createHash } from "node:crypto";
import { FrontMatterError, parseDocument } from "../docs/frontmatter.ts";
import { rangeProblem } from "../upgrade/compat.ts";
import { scanLines } from "../gates/secret-scan.ts";
import { PROTECTED_AREAS, PROTECTED_COMMANDS } from "./core-protections.ts";

/** Plan section 5 reference target (under 3,000 tokens); estimate is characters / 4, as in src/skills. */
export const RULE_MAX_TOKENS = 3000;
export const MAX_RULE_BYTES = 256 * 1024;
export const RULE_ID = /^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*-\d{3}$/;
const VERSION = /^\d+\.\d+\.\d+$/;
const FIELDS = new Set(["schema", "id", "owner", "version", "title", "roles", "stages", "triggers", "requires_smsai"]);

export interface Rule {
  id: string;
  owner: string;
  version: string;
  title: string;
  /** The SMSAI versions this rule is written for (`requires_smsai`); absent: any. */
  requires_smsai?: string;
  /** Empty means every role / every stage. */
  roles: string[];
  stages: string[];
  triggers: { keywords: string[]; paths: string[] };
  sha256: string;
  body: string;
}

export interface RuleInspection { rule?: Rule; problems: string[]; notices: string[] }

const strList = (v: unknown): string[] | null => (v === undefined ? [] : Array.isArray(v) && v.every((x) => typeof x === "string" && x.trim() !== "") ? (v as string[]) : null);

const PERMISSION = /\b(you (?:may|can|are (?:allowed|permitted|free)|have permission)|allowed to|permission to|grants?\b|bypass|override|disable (?:the )?(?:gate|check|scan|policy|sandbox|approval)|without (?:asking|approval|permission))/i;
const SECRET_NAMES = [".env", "id_rsa", "id_ed25519", ".ssh", ".aws", ".npmrc", ".netrc", ".git-credentials", "credentials", "tfstate", "tfvars", ".pem"];

/** Warnings only (plan: `smsai policy check` warns about rule text that names a protected item). Line and category, never the text. */
export function ruleNotices(file: string, text: string): string[] {
  const areas = PROTECTED_AREAS.map((a) => a.path.toLowerCase());
  const commands = PROTECTED_COMMANDS.map((c) => c.prefix.toLowerCase()).filter((p) => p.startsWith("smsai "));
  const out: string[] = [];
  text.split("\n").forEach((line, i) => {
    const l = line.toLowerCase();
    const cats: string[] = [];
    if (PERMISSION.test(line)) cats.push("claims a permission (rule text is guidance and never permission)");
    if (SECRET_NAMES.some((n) => l.includes(n))) cats.push("names a secret file (core protection P1)");
    if (areas.some((a) => l.includes(a))) cats.push("names a protected area");
    if (commands.some((c) => l.includes(c))) cats.push("names a user-decision command");
    if (cats.length > 0) out.push(`${file}:${i + 1}: ${cats.join("; ")}`);
  });
  return out;
}

/** Everything checked before a rule is added or loaded. The hash is of the file bytes, as `sha256sum` prints it. */
export function inspectRule(bytes: Buffer, file = "rule.md"): RuleInspection {
  const r: RuleInspection = { problems: [], notices: [] };
  if (bytes.length > MAX_RULE_BYTES) return { problems: [`${file}: ${bytes.length} bytes is over the ${MAX_RULE_BYTES}-byte limit`], notices: [] };
  const text = bytes.toString("utf8");
  let doc;
  try {
    doc = parseDocument(text, file);
  } catch (e) {
    if (e instanceof FrontMatterError) return { problems: [e.message], notices: [] };
    throw e;
  }
  const m = doc.meta;
  for (const k of Object.keys(m)) if (!FIELDS.has(k)) r.problems.push(`front matter: unknown field "${k}"`);
  if (m["schema"] !== 1) r.problems.push('front matter: "schema" must be 1');
  if (typeof m["id"] !== "string" || !RULE_ID.test(m["id"])) r.problems.push('front matter: "id" must look like NO-GPL-001 (upper case, a three-digit number last)');
  if (typeof m["owner"] !== "string" || m["owner"].trim() === "") r.problems.push('front matter: "owner" is required');
  if (typeof m["version"] !== "string" || !VERSION.test(m["version"])) r.problems.push('front matter: "version" must be MAJOR.MINOR.PATCH');
  const roles = strList(m["roles"]);
  const stages = strList(m["stages"]);
  if (roles === null) r.problems.push('front matter: "roles" must be a list of role ids');
  if (stages === null) r.problems.push('front matter: "stages" must be a list of stage ids');
  const t = (m["triggers"] ?? {}) as Record<string, unknown>;
  const keywords = t && typeof t === "object" && !Array.isArray(t) ? strList(t["keywords"]) : null;
  const paths = t && typeof t === "object" && !Array.isArray(t) ? strList(t["paths"]) : null;
  if (keywords === null || paths === null || Object.keys(t).some((k) => k !== "keywords" && k !== "paths")) {
    r.problems.push('front matter: "triggers" is { "keywords": [...], "paths": [...] }');
  }
  const rp = rangeProblem(m["requires_smsai"]);
  if (rp) r.problems.push(`front matter: ${rp}`);
  if (m["title"] !== undefined && typeof m["title"] !== "string") r.problems.push('front matter: "title" must be a string');
  if (doc.body.trim() === "") r.problems.push("the rule has no text");
  const tokens = Math.ceil(doc.body.length / 4);
  if (tokens >= RULE_MAX_TOKENS) r.problems.push(`the rule is about ${tokens} estimated tokens (chars/4); the limit is under ${RULE_MAX_TOKENS}`);
  const lines = text.split("\n").map((s, i) => ({ line: i + 1, text: s }));
  for (const f of scanLines(file, lines)) r.problems.push(`secret scan: line ${f.line}: ${f.message} [${f.kind}]`);
  r.notices.push(...ruleNotices(file, text));
  if (r.problems.length === 0) {
    r.rule = {
      id: m["id"] as string, owner: m["owner"] as string, version: m["version"] as string,
      title: typeof m["title"] === "string" ? m["title"] : (m["id"] as string),
      ...(typeof m["requires_smsai"] === "string" ? { requires_smsai: m["requires_smsai"] } : {}),
      roles: roles!, stages: stages!, triggers: { keywords: keywords!, paths: paths! },
      sha256: createHash("sha256").update(bytes).digest("hex"), body: doc.body,
    };
  }
  return r;
}

export interface RuleContext {
  role: string;
  stage: string;
  /** Text of the task (request, plan): matched against keyword triggers, case-insensitive. */
  text?: string;
  /** Project-relative paths the task touches: matched against path triggers. */
  paths?: readonly string[];
}

/** Loaded only when its roles, stages and triggers match. No triggers means the rule applies wherever roles and stages match. */
export function ruleApplies(rule: Pick<Rule, "roles" | "stages" | "triggers">, ctx: RuleContext, pathMatch: (glob: string, path: string) => boolean): boolean {
  if (rule.roles.length > 0 && !rule.roles.includes(ctx.role)) return false;
  if (rule.stages.length > 0 && !rule.stages.includes(ctx.stage)) return false;
  const { keywords, paths } = rule.triggers;
  if (keywords.length === 0 && paths.length === 0) return true;
  const text = (ctx.text ?? "").toLowerCase();
  if (keywords.some((k) => text.includes(k.toLowerCase()))) return true;
  return paths.some((g) => (ctx.paths ?? []).some((p) => pathMatch(g, p)));
}

/** A rule that can never trigger: a role or stage that does not exist. `policy check` reports these. */
export function unreachable(rule: Pick<Rule, "roles" | "stages">, roleIds: ReadonlySet<string>, stageIds: ReadonlySet<string>): string[] {
  return [
    ...rule.roles.filter((x) => !roleIds.has(x)).map((x) => `role "${x}" does not exist`),
    ...rule.stages.filter((x) => !stageIds.has(x)).map((x) => `stage "${x}" does not exist`),
  ];
}
