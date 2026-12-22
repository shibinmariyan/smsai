// The standard tier: requirements (BRD), tdd, lld, test-spec, implementation, security review, QA. The documents are the ones
// the agents would write from templates/docs, small enough to read in a review.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bootstrap, finish, type Sample } from "./flow.ts";
import { doc, must } from "./harness.ts";

const BRD = doc({ id: "BRD-000001", title: "Greeting" }, [
  "# Greeting", "",
  "## Business need", "", "Callers need a greeting for a named person. [Confirmed: request]", "",
  "## Features", "", "- FEAT-1: greet a person by name (priority: must) [Confirmed: request]", "",
  "## Requirements", "",
  "- BR-GREET-001: The system shall return a greeting for a name. [Confirmed: request]",
  "  - BR-GREET-001.AC1: greet('Ada') returns 'hello Ada' [Confirmed: request]", "",
  "## Scope", "", "### In scope", "", "- the greet function", "", "### Out of scope", "", "- localisation", "",
  "## Decisions", "", "- none", "", "## Risks", "", "- none", "", "## Open questions", "", "- none", "",
].join("\n"));

const TDD = doc({ id: "TDD-000001", title: "Greeting design", brd: "BRD-000001" }, [
  "# Greeting design", "",
  "## Scope", "", "### In scope", "", "- BR-GREET-001", "", "### Out of scope", "", "- localisation", "",
  "## Decisions", "", "| Decision | Options | Choice | Rationale | Requirement |", "|---|---|---|---|---|",
  "| Where greet lives | new module, existing module | existing module | smallest change | BR-GREET-001 |", "",
  "## Implementation tasks", "", "| Task | Owner (Developer 1, Developer 2 or Infra Engineer) | Files or areas | Independent of the others |", "|---|---|---|---|",
  "| Add greet | Developer 1 | the main source file | yes |", "",
  "## Risks", "", "- none", "", "## Open questions", "", "- none", "",
].join("\n"));

const LLD = doc({ id: "LLD-000001", title: "Add greet", brd: "BRD-000001", tdd: "TDD-000001", task: "Add greet", covers: ["BR-GREET-001.AC1"], implements: ["Decisions"] }, [
  "# Add greet", "",
  "## Scope", "", "### In scope", "", "- BR-GREET-001: greet(name)", "", "### Out of scope", "", "- localisation", "",
  "## Criteria", "", "- BR-GREET-001.AC1: greet('Ada') returns 'hello Ada'", "",
  "## Planned tests", "", "- BR-GREET-001.AC1: a unit test calls greet('Ada')", "",
  "## Decisions", "", "- none", "", "## Risks", "", "- none", "", "## Open questions", "", "- none", "",
].join("\n"));

const TS = doc({ id: "TS-000001", title: "Greeting tests", lld: "LLD-000001" }, [
  "# Greeting tests", "",
  "## Scope", "", "### In scope", "", "- BR-GREET-001.AC1", "", "### Out of scope", "", "- localisation", "",
  "## Test cases", "", "### BR-GREET-001.AC1", "", "- Positive: greet('Ada') is 'hello Ada'", "- Negative: greet() with no name", "- Edge: an empty name", "",
  "## Decisions", "", "- none", "", "## Risks", "", "- none", "", "## Open questions", "", "- none", "",
].join("\n"));

export async function standardTier(sample: Sample): Promise<{ commit: string }> {
  const stages = ["requirements", "tdd", "lld", "test-spec", "implementation", "security-review", "qa"];
  const ctx = await bootstrap(
    sample, "standard", stages,
    "# Plan\n- requirements (Analyst), tdd (Architect), lld (Architect), test-spec (QA), implementation (Developer 1), security-review, qa\n- skipped: db-assessment, db-design, db-alignment, infrastructure, db-review (no database, no infrastructure)\n",
    "add a greeting function with a documented design",
    { areas: ["api"], database: false, schema_changes: false, facts_stale: false },
  );
  const { fx, agents } = ctx;

  // an open question goes into the register, not into prose
  assert.match(must(await fx.cli("question", "add", "Should the greeting be localised?", "--priority", "normal")), /Q-001/);

  // requirements -> BRD, the user's approval, and only then tdd
  fx.write("docs/brd/BRD-000001.md", BRD);
  must((await agents.stage("requirements", { changed_paths: ["docs/brd/BRD-000001.md"], produced: [{ kind: "brd", path: "docs/brd/BRD-000001.md" }] })).handoff, "requirements");
  const noApproval = await fx.cli("stage", "start", "tdd");
  assert.equal(noApproval.code, 1, "tdd must not start before the BRD is approved");
  assert.match(noApproval.out, /BRD-000001/);
  await agents.approveDoc("BRD-000001");

  fx.write("docs/tdd/TDD-000001.md", TDD);
  must((await agents.stage("tdd", { changed_paths: ["docs/tdd/TDD-000001.md"], produced: [{ kind: "tdd", path: "docs/tdd/TDD-000001.md" }] })).handoff, "tdd");
  assert.equal((await fx.cli("stage", "start", "lld")).code, 1, "lld must not start before the TDD is approved");
  await agents.approveDoc("TDD-000001");

  fx.write("docs/lld/LLD-000001.md", LLD);
  must((await agents.stage("lld", { changed_paths: ["docs/lld/LLD-000001.md"], produced: [{ kind: "lld", path: "docs/lld/LLD-000001.md" }] })).handoff, "lld");
  // after the LLD stage each implementation task is a tracker row, owned as the TDD's table says
  const rows = (await fx.json<{ items: Array<{ name: string; status: string; agent?: string }> }>("run", "resume")).items;
  assert.deepEqual(rows.map((r) => `${r.name}:${r.status}`), ["requirements:done", "tdd:done", "lld:done", "test-spec:planned", "implementation:planned", "Add greet:planned", "security-review:planned", "qa:planned"]);
  assert.equal(rows.find((r) => r.name === "Add greet")?.agent, "dev-1");
  await agents.approveDoc("LLD-000001");

  fx.write("docs/tests/TS-000001.md", TS);
  must((await agents.stage("test-spec", { changed_paths: ["docs/tests/TS-000001.md"], produced: [{ kind: "test-spec", path: "docs/tests/TS-000001.md" }] })).handoff, "test-spec");
  assert.equal((await fx.cli("stage", "start", "implementation")).code, 1, "implementation must not start before the test spec is approved");
  await agents.approveDoc("TS-000001");

  const done = await finish(ctx, sample, {
    taskRow: "Add greet",
    prior: ["requirements:done", "tdd:done", "lld:done", "test-spec:done"],
    docs: ["docs/brd", "docs/tdd", "docs/lld", "docs/tests"],
    lld: "LLD-000001",
    committed: ["docs/brd/BRD-000001.md", "docs/tdd/TDD-000001.md", "docs/lld/LLD-000001.md", "docs/tests/TS-000001.md"],
    title: "Add a greeting function",
  });
  const report = readFileSync(join(fx.dir, ".smsai/reports/run-T-0001.md"), "utf8");
  for (const id of ["BRD-000001", "TDD-000001", "LLD-000001", "TS-000001"]) assert.match(report, new RegExp(id));
  assert.match(report, /db-design[^\n]*not needed|Skipped and why[\s\S]*db-design/);
  assert.match(must(await fx.cli("doctor", "--verify-approvals")), /./);
  return done;
}
