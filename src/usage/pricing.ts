// Pricing table and cost estimates (plan section 9, items 2 and 4). A model with no price makes
// the cost incomplete; a number is never guessed. Estimates assume no prompt-caching discount
// beyond the cache prices the table itself carries, and are always labelled as estimates.
import { readJson } from "../core/json-file.ts";
import type { Tokens } from "./claude-code.ts";

export interface ModelPrice {
  input: number | null;
  output: number | null;
  cache_read: number | null;
  cache_write: number | null;
  source: string;
  as_of: string | null;
  verified: boolean;
}

export interface PricingTable {
  version: number;
  currency: string;
  unit: "per_million_tokens";
  models: Record<string, ModelPrice>;
}

export const DEFAULT_PRICING_PATH = new URL("../../templates/pricing.json", import.meta.url);

export class PricingError extends Error {
  constructor(path: string, detail: string) {
    super(`${path}: ${detail}`);
    this.name = "PricingError";
  }
}

function priceOrNull(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
}

/** Load and validate a pricing table; an invalid file fails loudly (R4). */
export function loadPricing(path: string | URL = DEFAULT_PRICING_PATH): PricingTable {
  const label = typeof path === "string" ? path : path.pathname;
  const raw = readJson(typeof path === "string" ? path : path.pathname) as Record<string, unknown> | null;
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new PricingError(label, "pricing table must be an object");
  if (typeof raw["version"] !== "number") throw new PricingError(label, "version must be a number");
  if (typeof raw["currency"] !== "string") throw new PricingError(label, "currency must be a string");
  if (raw["unit"] !== "per_million_tokens") throw new PricingError(label, 'unit must be "per_million_tokens"');
  const models = raw["models"];
  if (models === null || typeof models !== "object" || Array.isArray(models)) throw new PricingError(label, "models must be an object");
  const out: Record<string, ModelPrice> = {};
  for (const [id, m] of Object.entries(models as Record<string, unknown>)) {
    if (m === null || typeof m !== "object" || Array.isArray(m)) throw new PricingError(label, `models.${id} must be an object`);
    const e = m as Record<string, unknown>;
    if (typeof e["source"] !== "string") throw new PricingError(label, `models.${id}.source must be a string`);
    if (typeof e["verified"] !== "boolean") throw new PricingError(label, `models.${id}.verified must be a boolean`);
    if (e["as_of"] !== null && typeof e["as_of"] !== "string") throw new PricingError(label, `models.${id}.as_of must be a date string or null`);
    for (const f of ["input", "output", "cache_read", "cache_write"]) {
      if (e[f] !== null && priceOrNull(e[f]) === null) throw new PricingError(label, `models.${id}.${f} must be a non-negative number or null`);
    }
    out[id] = {
      input: priceOrNull(e["input"]),
      output: priceOrNull(e["output"]),
      cache_read: priceOrNull(e["cache_read"]),
      cache_write: priceOrNull(e["cache_write"]),
      source: e["source"],
      as_of: (e["as_of"] as string | null) ?? null,
      verified: e["verified"],
    };
  }
  return { version: raw["version"], currency: raw["currency"], unit: "per_million_tokens", models: out };
}

/** Exact id first; else the longest table key the id extends with "-" and an 8-digit date (so a dated id matches its own entry, and "claude-x-5-6" never matches "claude-x-5"). */
export function findPrice(table: PricingTable, model: string): { key: string; price: ModelPrice } | null {
  const exact = table.models[model];
  if (exact) return { key: model, price: exact };
  let best: string | null = null;
  for (const key of Object.keys(table.models)) {
    if (model.startsWith(key + "-") && /^\d{8}(?:-.*)?$/.test(model.slice(key.length + 1)) && (best === null || key.length > best.length)) best = key;
  }
  const price = best ? table.models[best] : undefined;
  return best && price ? { key: best, price } : null;
}

export interface ModelCost {
  model: string;
  priceKey: string | null;
  cost: number | null;
  /** Why the cost is null or partial. */
  reason: string | null;
  verifiedPrice: boolean;
}

export interface CostEstimate {
  /** Always true: this is never a billed amount. */
  estimate: true;
  label: "estimate";
  currency: string;
  pricingVersion: number;
  /** Sum of the models that could be costed; null when none could. */
  total: number | null;
  /** False when any model, or any token category, is unpriced or unknown. */
  complete: boolean;
  /** True when any priced model uses an entry not marked verified. */
  usesUnverifiedPrices: boolean;
  models: ModelCost[];
}

export function estimateCost(byModel: Record<string, Tokens>, table: PricingTable): CostEstimate {
  const models: ModelCost[] = [];
  for (const [model, t] of Object.entries(byModel)) {
    const found = findPrice(table, model);
    if (!found) {
      models.push({ model, priceKey: null, cost: null, reason: "no price for this model", verifiedPrice: false });
      continue;
    }
    const p = found.price;
    const parts: [string, number | null, number | null][] = [
      ["input", t.input, p.input],
      ["output", t.output, p.output],
      ["cache read", t.cacheRead, p.cache_read],
      ["cache write", t.cacheWrite, p.cache_write],
    ];
    const missing: string[] = [];
    let cost = 0;
    for (const [name, count, price] of parts) {
      if (count === null) missing.push(`${name} tokens unknown`);
      else if (price === null) {
        if (count > 0) missing.push(`no ${name} price`);
      } else cost += (count * price) / 1_000_000;
    }
    models.push({
      model,
      priceKey: found.key,
      // A model with any unpriced or unknown category is not given a partial number.
      cost: missing.length === 0 ? cost : null,
      reason: missing.length === 0 ? null : missing.join("; "),
      verifiedPrice: p.verified,
    });
  }
  const costed = models.filter((m) => m.cost !== null);
  return {
    estimate: true,
    label: "estimate",
    currency: table.currency,
    pricingVersion: table.version,
    total: costed.length === 0 ? null : costed.reduce((s, m) => s + (m.cost ?? 0), 0),
    complete: models.length > 0 && costed.length === models.length,
    usesUnverifiedPrices: costed.some((m) => !m.verifiedPrice),
    models,
  };
}
