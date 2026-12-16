// Branch naming pattern from existing branch names (plan section 7, "smsai init", step 4).
//
// Detection rule (evidence only, nothing invented):
//  1. Candidates are the given names minus the base branch and long-lived names (main, master, develop, dev, trunk,
//     staging, production, HEAD) and names that carry no slug (a bare version such as `1.2.0`).
//  2. Each candidate is reduced to a shape. A name is `[<prefix>/]<rest>`, the prefix being everything before the last
//     `/`, kept literally (`feature/`, `bugfix/`). `<rest>` is either `<task><sep><slug>` or `<slug>`, where
//     task = `KEY-123` (upper-case key, digits) or digits only; sep = `-` or `_`; slug = a lower-case word list that
//     contains at least one letter. Lower-case keys (`proj-123`) are not read as tasks, because `fix-2-things` is a slug.
//     Anything else has no shape.
//  3. The pattern is the most common shape, written with the placeholders {task} and {slug}, for example
//     `feature/{task}-{slug}`. It is reported only when at least 2 branches have it and it covers at least two thirds of
//     the candidates. Otherwise the pattern is null: no consistent pattern is evident.
// A mix of prefixes (feature/ and bugfix/) with no dominant one gives null; the user states the pattern at `init --confirm`.

const LONG_LIVED = new Set(["main", "master", "develop", "dev", "trunk", "staging", "production", "head"]);
const TASK = /^(?:[A-Z][A-Z0-9]*-\d+|\d+)(?=[-_])/;
const SLUG = /^(?=[^A-Za-z]*[A-Za-z])[a-z0-9][a-z0-9._-]*$/;

export interface BranchPattern {
  pattern: string;
  matching: string[];
  candidates: number;
}

/** The shape of one branch name, or null when it has none. */
export function branchShape(name: string): string | null {
  const cut = name.lastIndexOf("/");
  const prefix = cut >= 0 ? name.slice(0, cut + 1) : "";
  if (cut >= 0 && /[{}\s]/.test(prefix)) return null;
  const rest = name.slice(cut + 1);
  const t = TASK.exec(rest);
  if (t) {
    const after = rest.slice(t[0].length + 1);
    if (SLUG.test(after)) return `${prefix}{task}${rest[t[0].length]}{slug}`;
    return null;
  }
  if (SLUG.test(rest) && !/^\d+(\.\d+)+$/.test(rest)) return `${prefix}{slug}`;
  return null;
}

export function detectBranchPattern(names: readonly string[], baseBranch?: string | null): BranchPattern | null {
  const base = baseBranch?.toLowerCase();
  const candidates = [...new Set(names)].filter((n) => n !== "" && !LONG_LIVED.has(n.toLowerCase()) && n.toLowerCase() !== base);
  if (candidates.length < 2) return null;
  const byShape = new Map<string, string[]>();
  for (const n of candidates) {
    const shape = branchShape(n);
    if (shape) (byShape.get(shape) ?? byShape.set(shape, []).get(shape)!).push(n);
  }
  let best: [string, string[]] | null = null;
  for (const e of [...byShape].sort((a, b) => (a[0] < b[0] ? -1 : 1))) if (!best || e[1].length > best[1].length) best = e;
  if (!best || best[1].length < 2 || best[1].length * 3 < candidates.length * 2) return null;
  // A bare `{slug}` (no prefix, no task) says nothing about a convention: every plain branch name has it.
  if (best[0] === "{slug}") return null;
  return { pattern: best[0], matching: best[1], candidates: candidates.length };
}
