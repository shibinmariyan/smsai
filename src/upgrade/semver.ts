// Versions for upgrades (plan section 7, "Versioning and upgrades"): semantic versions, the `requires` range, and what kind
// of change one version to another is. No dependency; the range form is the plan's: comma-separated comparators, ">=2.3,<3".
export interface Version { major: number; minor: number; patch: number; pre: string | null }

const V = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?$/;

export function parseVersion(s: string): Version | null {
  const m = V.exec(s.trim());
  if (!m) return null;
  return { major: Number(m[1]), minor: Number(m[2] ?? 0), patch: Number(m[3] ?? 0), pre: m[4] ?? null };
}

function comparePre(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1; // a release is later than its pre-release
  if (b === null) return -1;
  const pa = a.split(".");
  const pb = b.split(".");
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i];
    const y = pb[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const nx = /^\d+$/.test(x);
    const ny = /^\d+$/.test(y);
    if (nx && ny) { if (Number(x) !== Number(y)) return Number(x) < Number(y) ? -1 : 1; }
    else if (nx !== ny) return nx ? -1 : 1;
    else if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

export function compareVersions(a: Version, b: Version): number {
  for (const k of ["major", "minor", "patch"] as const) if (a[k] !== b[k]) return a[k] < b[k] ? -1 : 1;
  return comparePre(a.pre, b.pre);
}

/** Does `version` satisfy a range such as ">=2.3,<3"? An unreadable range or version is false (refuse, never guess). */
export function satisfies(version: string, range: string): boolean {
  const v = parseVersion(version);
  if (!v) return false;
  const parts = range.split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return false;
  for (const p of parts) {
    const m = /^(>=|<=|>|<|=)?\s*(\S+)$/.exec(p);
    const bound = m ? parseVersion(m[2]!) : null;
    if (!m || !bound) return false;
    const c = compareVersions(v, bound);
    const op = m[1] ?? "=";
    if (!(op === ">=" ? c >= 0 : op === "<=" ? c <= 0 : op === ">" ? c > 0 : op === "<" ? c < 0 : c === 0)) return false;
  }
  return true;
}

export type ChangeKind = "same" | "patch" | "minor" | "major" | "downgrade";

/** Plan: patch = fixes only, minor = new optional fields, major = cannot be migrated automatically. */
export function changeKind(from: string, to: string): ChangeKind | null {
  const a = parseVersion(from);
  const b = parseVersion(to);
  if (!a || !b) return null;
  const c = compareVersions(a, b);
  if (c === 0) return "same";
  if (c > 0) return "downgrade";
  if (a.major !== b.major) return "major";
  if (a.minor !== b.minor) return "minor";
  return "patch";
}

/** The range an upgrade writes: from the installed version up to, not including, the next major (same form as `smsai setup`). */
export const rangeFor = (version: string): string => `>=${version},<${(parseVersion(version)?.major ?? 0) + 1}`;
