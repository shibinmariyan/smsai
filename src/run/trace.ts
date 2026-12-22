// The traceability gate (R33) at stage ends (plan section 3, "Documents and traceability"; section 8 item 3): the runner
// calls `traceGate` when a stage hands off, with the phase the stage ends. lld and test-spec run their own phase, qa runs
// the passing-test phase, and every other stage that hands over a result runs the "any" phase (nothing cites an id that
// does not exist). No model is involved.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { traceGate, scanTestSource, type PassingTest, type TracePhase, type TestInfo } from "../documents/index.ts";
import { verifyCheckEvidence } from "../gates/check.ts";
import { confirmedFacts } from "./branch.ts";
import { projectLayout } from "./clearance.ts";
import type { Problem } from "./types.ts";

const PHASE_OF: Record<string, TracePhase> = { lld: "lld", "test-spec": "test-spec", qa: "qa" };
export const phaseFor = (stage: string): TracePhase => PHASE_OF[stage] ?? "any";

const SKIP_DIRS = new Set([".git", ".smsai", "node_modules", "dist", "build", "target", "venv", ".venv", "__pycache__", ".next", "coverage"]);
const TEST_FILE = /(?:\.(?:test|spec)\.[cm]?[jt]sx?$|(?:^|\/)test_[^/]*\.py$|_test\.(?:py|go)$|Tests?\.(?:java|kt)$)/;
const SKIPPED = /pytest\.mark\.(?:skip|xfail)|@Disabled|@Ignore|\.(?:skip|todo)\s*\(|\bx(?:it|test)\s*\(|\.(?:skip|todo)\b/;
const MAX_FILES = 5000;
const MAX_BYTES = 512 * 1024;

/** Tests found in the project's test files (see documents/test-scan.ts), with the ones marked skipped or todo set aside. */
export function projectTests(projectDir: string): TestInfo[] {
  const out: TestInfo[] = [];
  let seen = 0;
  const walk = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (seen >= MAX_FILES) return;
      const abs = join(dir, e.name);
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) walk(abs);
      } else if (e.isFile()) {
        const rel = relative(projectDir, abs).split("\\").join("/");
        if (!TEST_FILE.test(rel)) continue;
        seen++;
        if (statSync(abs).size > MAX_BYTES) continue;
        const text = readFileSync(abs, "utf8");
        const lines = text.split(/\r?\n/);
        for (const t of scanTestSource(rel, text)) {
          const around = lines.slice(Math.max(0, t.line - 4), t.line).join("\n");
          if (!SKIPPED.test(around)) out.push(t);
        }
      }
    }
  };
  walk(projectDir);
  return out;
}

/**
 * Tests that "ran and passed under `smsai check`": the attempt's own passing check run of a confirmed test command (the
 * full suite) means every test it ran passed, so every non-skipped test in the project's test files counts. Without such
 * a run nothing counts, and every criterion fails the gate. Choice: the runner does not parse framework output.
 */
export function passingTestsOf(projectDir: string, runDir: string, checkRuns: readonly string[], attempt: string, tests: readonly TestInfo[]): PassingTest[] {
  const suites = new Set(confirmedFacts(projectDir).commands.filter((c) => c.kind === "test").map((c) => c.command.trim()));
  const ran = checkRuns.some((id) => {
    const v = verifyCheckEvidence(runDir, id);
    const r = v.record;
    return v.ok && !!r && r.origin?.attempt === attempt && r.checkKind !== "secret-scan" && suites.has(r.argv.join(" "));
  });
  return ran ? tests.map((t) => ({ name: t.name, file: t.file })) : [];
}

export interface TraceCheckInput {
  projectDir: string;
  runDir: string;
  stage: string;
  attempt: string;
  checkRuns: readonly string[];
}

/** Findings of the gate for this stage end, as problems; empty when it passes (or the docs folder does not exist yet). */
export function traceProblems(i: TraceCheckInput): Problem[] {
  const docsDir = join(i.projectDir, projectLayout(i.projectDir).docs);
  const phase = phaseFor(i.stage);
  if (!existsSync(docsDir) && phase !== "qa") return [];
  const tests = projectTests(i.projectDir);
  const r = traceGate({ docsDir, phase, tests, ...(phase === "qa" ? { passing: passingTestsOf(i.projectDir, i.runDir, i.checkRuns, i.attempt, tests) } : {}) });
  return r.findings.map((f) => ({ code: f.code, message: f.message, at: f.where ?? f.id }));
}
