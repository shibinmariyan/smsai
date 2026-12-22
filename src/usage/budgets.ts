// Budgets and their fallback limits (plan section 9, items 3; R7). Soft caps: the runner checks them when it
// has control, a check can overshoot, and nothing here calls a budget a hard limit. Without usage records the
// token budgets cannot be enforced, so the limits the runner can count itself apply instead.
import type { AuditEvent } from "../core/audit-log.ts";
import type { Tokens } from "./claude-code.ts";

/** Absolute token counts. `warn_tokens` must not exceed `pause_tokens`. */
export interface BudgetLimit { warn_tokens?: number; pause_tokens?: number }
export interface FallbackLimits {
  agent_starts_per_stage?: number;
  fix_rounds_per_finding?: number;
  minutes_per_stage?: number;
}
/** The `budgets` key of `smsai.json`. Every part is optional; nothing is enforced that is not configured. */
export interface BudgetsConfig {
  run?: BudgetLimit;
  stages?: Record<string, BudgetLimit>;
  agents?: Record<string, BudgetLimit>;
  fallback?: FallbackLimits;
}

export class BudgetConfigError extends Error {}

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const posInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0;

function limit(v: unknown, at: string): BudgetLimit {
  if (!isObj(v)) throw new BudgetConfigError(`${at} must be an object`);
  for (const k of Object.keys(v)) if (k !== "warn_tokens" && k !== "pause_tokens") throw new BudgetConfigError(`${at}.${k} is not a budget field (warn_tokens, pause_tokens)`);
  const out: BudgetLimit = {};
  for (const k of ["warn_tokens", "pause_tokens"] as const) {
    if (v[k] === undefined) continue;
    if (!posInt(v[k])) throw new BudgetConfigError(`${at}.${k} must be a positive integer`);
    out[k] = v[k] as number;
  }
  if (out.warn_tokens === undefined && out.pause_tokens === undefined) throw new BudgetConfigError(`${at} needs warn_tokens or pause_tokens`);
  if (out.warn_tokens !== undefined && out.pause_tokens !== undefined && out.warn_tokens > out.pause_tokens) throw new BudgetConfigError(`${at}.warn_tokens must not exceed pause_tokens`);
  return out;
}

const lowest = (a: number | undefined, b: number | undefined): number | undefined => (a === undefined ? b : b === undefined ? a : Math.min(a, b));

function lowerLimit(a: BudgetLimit | undefined, b: BudgetLimit | undefined): BudgetLimit | undefined {
  if (!a && !b) return undefined;
  const pause = lowest(a?.pause_tokens, b?.pause_tokens);
  let warn = lowest(a?.warn_tokens, b?.warn_tokens);
  if (warn !== undefined && pause !== undefined && warn > pause) warn = pause; // a lowered pause cap pulls the warning down with it
  return { ...(warn !== undefined ? { warn_tokens: warn } : {}), ...(pause !== undefined ? { pause_tokens: pause } : {}) };
}

/**
 * Apply a policy's ceiling to the configured budgets (plan section 8 items 11 and 12, "lower budgets"): every figure becomes the
 * lower of the two, and a scope the config leaves unlimited takes the policy's. A policy can never raise a budget.
 */
export function lowerBudgets(config: BudgetsConfig, ceiling: BudgetsConfig): BudgetsConfig {
  const out: BudgetsConfig = { ...config };
  const run = lowerLimit(config.run, ceiling.run);
  if (run) out.run = run;
  for (const k of ["stages", "agents"] as const) {
    const ids = new Set([...Object.keys(config[k] ?? {}), ...Object.keys(ceiling[k] ?? {})]);
    if (ids.size === 0) continue;
    out[k] = Object.fromEntries([...ids].map((id) => [id, lowerLimit(config[k]?.[id], ceiling[k]?.[id])!]));
  }
  if (config.fallback || ceiling.fallback) {
    const f: FallbackLimits = {};
    for (const key of ["agent_starts_per_stage", "fix_rounds_per_finding", "minutes_per_stage"] as const) {
      const v = lowest(config.fallback?.[key], ceiling.fallback?.[key]);
      if (v !== undefined) f[key] = v;
    }
    out.fallback = f;
  }
  return out;
}

/**
 * Validate the `budgets` value of `smsai.json` (the config schema keeps it as `any`); a bad one fails loudly (R4).
 * `ceiling` is what the policy layers set: it can only lower what the config says.
 */
export function parseBudgets(raw: unknown, ceiling?: BudgetsConfig): BudgetsConfig {
  const parsed = parseConfigBudgets(raw);
  return ceiling ? lowerBudgets(parsed, ceiling) : parsed;
}

function parseConfigBudgets(raw: unknown): BudgetsConfig {
  if (raw === undefined) return {};
  if (!isObj(raw)) throw new BudgetConfigError("budgets must be an object");
  const out: BudgetsConfig = {};
  for (const [k, v] of Object.entries(raw)) {
    if (k === "run") out.run = limit(v, "budgets.run");
    else if (k === "stages" || k === "agents") {
      if (!isObj(v)) throw new BudgetConfigError(`budgets.${k} must be an object`);
      out[k] = Object.fromEntries(Object.entries(v).map(([id, l]) => [id, limit(l, `budgets.${k}.${id}`)]));
    } else if (k === "fallback") {
      if (!isObj(v)) throw new BudgetConfigError("budgets.fallback must be an object");
      const f: FallbackLimits = {};
      for (const [fk, fv] of Object.entries(v)) {
        if (fk !== "agent_starts_per_stage" && fk !== "fix_rounds_per_finding" && fk !== "minutes_per_stage") throw new BudgetConfigError(`budgets.fallback.${fk} is not a fallback limit`);
        if (!posInt(fv)) throw new BudgetConfigError(`budgets.fallback.${fk} must be a positive integer`);
        f[fk] = fv;
      }
      out.fallback = f;
    } else throw new BudgetConfigError(`budgets.${k} is not a budget scope (run, stages, agents, fallback)`);
  }
  return out;
}

/**
 * The weight of one cache-read token in a budget, against one input token (decision 2026-12-21: weight cache reads by
 * price). Cache reads are most of a run's tokens (94% in the M2/M3 smoke runs) but cost a fraction of input, so counting
 * them at par makes a budget track requests times context instead of spend. One fixed weight, not a per-model one: 0.1 is
 * the highest cache-read/input ratio in templates/pricing.json (0.025 to 0.1), so a budget never counts less than any
 * listed model charges; it works on models the table cannot price; and a budget figure does not move when prices change.
 */
export const CACHE_READ_WEIGHT = 0.1;

/**
 * Budget tokens: input, output and cache writes at par, cache reads at CACHE_READ_WEIGHT, rounded up (retried and refused
 * calls are in the records, so they count). `complete` is false if any category is unknown.
 */
export function budgetTokens(t: Tokens): { total: number; complete: boolean } {
  const parts = [t.input, t.output, t.cacheRead, t.cacheWrite];
  const total = (t.input ?? 0) + (t.output ?? 0) + (t.cacheWrite ?? 0) + Math.ceil((t.cacheRead ?? 0) * CACHE_READ_WEIGHT);
  return { total, complete: parts.every((p) => p !== null) };
}

export type BudgetStatus = "ok" | "warn" | "pause";
export interface BudgetCheck {
  scope: "run" | "stage" | "agent" | "agent-starts" | "fix-rounds" | "minutes";
  id: string;
  used: number;
  warn: number | null;
  /** The cap. */
  limit: number | null;
  status: BudgetStatus;
  /** How far past the cap the observed total is (a soft cap can overshoot); 0 when not past it. */
  overshoot: number;
  /** False when some token category of this total was unknown, so the real total may be higher. */
  complete: boolean;
  enforcedBy: "tokens" | "fallback limit";
}

export interface ObservedUsage {
  run: Tokens;
  stages: Record<string, Tokens>;
  agents: Record<string, Tokens>;
}
export interface RunCounts {
  /** Agent starts (attempts) per stage. */
  agentStarts: Record<string, number>;
  /** Fix rounds per finding, keyed "<review>:<finding>". */
  fixRounds: Record<string, number>;
  /** Wall-clock minutes of each stage that is in progress. */
  minutes: Record<string, number>;
}

function tokenCheck(scope: "run" | "stage" | "agent", id: string, l: BudgetLimit, t: Tokens): BudgetCheck {
  const { total, complete } = budgetTokens(t);
  const pause = l.pause_tokens ?? null;
  const warn = l.warn_tokens ?? null;
  const status: BudgetStatus = pause !== null && total >= pause ? "pause" : warn !== null && total >= warn ? "warn" : "ok";
  return { scope, id, used: total, warn, limit: pause, status, overshoot: pause !== null && total > pause ? total - pause : 0, complete, enforcedBy: "tokens" };
}

function countCheck(scope: "agent-starts" | "fix-rounds" | "minutes", id: string, used: number, cap: number): BudgetCheck {
  return { scope, id, used, warn: null, limit: cap, status: used > cap ? "pause" : "ok", overshoot: used > cap ? used - cap : 0, complete: true, enforcedBy: "fallback limit" };
}

export interface BudgetReport {
  /** "tokens" when usage records are available; "fallback" when they are not and the counted limits apply. */
  mode: "tokens" | "fallback";
  checks: BudgetCheck[];
  decision: BudgetStatus;
  /** Lines for the final report; they never call a budget a hard limit. */
  lines: string[];
  /** Entries for the audit log (the runner writes them under its lock). */
  events: AuditEvent[];
}

/**
 * Check the budgets after a step. `observed` is null when the host has no usage records: token budgets are then
 * not enforced and the fallback limits (agent starts per stage, fix rounds per finding, minutes per stage) apply.
 * A count check pauses when the count is past its limit, so pass the count including a start about to happen.
 */
export function checkBudgets(config: BudgetsConfig, observed: ObservedUsage | null, counts: RunCounts, runId?: string): BudgetReport {
  const checks: BudgetCheck[] = [];
  const mode = observed === null ? "fallback" : "tokens";
  if (observed !== null) {
    if (config.run) checks.push(tokenCheck("run", runId ?? "run", config.run, observed.run));
    for (const [id, l] of Object.entries(config.stages ?? {})) checks.push(tokenCheck("stage", id, l, observed.stages[id] ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }));
    for (const [id, l] of Object.entries(config.agents ?? {})) checks.push(tokenCheck("agent", id, l, observed.agents[id] ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }));
  } else {
    const f = config.fallback ?? {};
    if (f.agent_starts_per_stage !== undefined) for (const [id, n] of Object.entries(counts.agentStarts)) checks.push(countCheck("agent-starts", id, n, f.agent_starts_per_stage));
    if (f.fix_rounds_per_finding !== undefined) for (const [id, n] of Object.entries(counts.fixRounds)) checks.push(countCheck("fix-rounds", id, n, f.fix_rounds_per_finding));
    if (f.minutes_per_stage !== undefined) for (const [id, n] of Object.entries(counts.minutes)) checks.push(countCheck("minutes", id, Math.floor(n), f.minutes_per_stage));
  }
  const decision: BudgetStatus = checks.some((c) => c.status === "pause") ? "pause" : checks.some((c) => c.status === "warn") ? "warn" : "ok";
  const unit = (c: BudgetCheck): string => (c.enforcedBy === "tokens" ? "budget tokens (cache reads at 0.1)" : c.scope === "agent-starts" ? "agent starts" : c.scope === "fix-rounds" ? "fix rounds" : "minutes");
  const lines: string[] = [];
  if (mode === "fallback") {
    lines.push("token budgets could not be enforced: this host has no usage records; the counted limits below applied instead (agent starts per stage, fix rounds per finding, minutes per stage)");
    if (config.fallback === undefined) lines.push("no fallback limits are configured, so nothing was enforced");
  }
  for (const c of checks) {
    const cap = c.limit === null ? "no cap" : `cap ${c.limit}`;
    const over = c.overshoot > 0 ? `, over the cap by ${c.overshoot}` : "";
    const part = c.complete ? "" : " (at least; some token counts are unknown)";
    lines.push(`${c.scope} ${c.id}: ${c.used} ${unit(c)}${part}, ${cap}${over} (soft cap, ${c.status})`);
  }
  const events: AuditEvent[] = checks.filter((c) => c.status !== "ok").map((c) => ({
    event: c.status === "pause" ? "budget.pause" : "budget.warning",
    ...(runId !== undefined ? { run: runId } : {}),
    ...(c.scope === "stage" || c.scope === "agent-starts" || c.scope === "minutes" ? { stage: c.id } : {}),
    ...(c.scope === "agent" ? { agent: c.id } : {}),
    detail: { scope: c.scope, id: c.id, used: c.used, ...(c.limit !== null ? { limit: c.limit } : {}), overshoot: c.overshoot, enforced_by: c.enforcedBy },
  }));
  return { mode, checks, decision, lines, events };
}
