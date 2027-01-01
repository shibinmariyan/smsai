---json
{
  "schema": 1,
  "name": "lld-design",
  "description": "Use when writing an LLD for one implementation task: files, signatures, data shapes, errors, configuration and what must not change.",
  "version": "0.1.0",
  "owner": "smsai",
  "triggers": {
    "keywords": [
      "LLD",
      "low-level design",
      "signatures"
    ],
    "paths": [
      "docs/lld/**"
    ]
  }
}
---
# lld-design

## Overview
An LLD gives a developer everything needed to implement one task from the approved TDD without guessing.

## Inputs
- The approved TDD and BRD, the task name, and the facts and code map.
- A bug-tier LLD also uses the failing reproduction test.

## Procedure
1. Set front matter: tdd, brd, task, the TDD sections it implements and the criteria it covers. Declare each assumption the design rests on in the front matter as `assumptions`, a list of objects: `{"id": "A-001", "text": "what is assumed", "affects": "what is wrong if it does not hold", "confirm": "how to confirm it"}`, and mark the claim in the body `[ASSUMPTION A-001]`. The next stage waits until each one is confirmed (`"status": "confirmed", "evidence": "<path:line or check-run id>"`), answered (`"status": "answered", "question": "<question id>"`) or accepted by the user in the approval view.
2. Write sections in order: Scope, Criteria, Root cause (bug tier only; delete otherwise), Files and symbols, Interfaces and signatures, Error handling, Configuration keys, Must not change, Planned tests, Decisions, Risks, Open questions.
3. Name each file and symbol to add or change, verified in the code (path:line) or marked as new.
4. Give signatures and data shapes precisely enough to implement. Describe how each failure is handled.
5. List configuration keys by name only.
6. State what must not change: files, behaviour, public contracts.
7. Under Planned tests cite each criterion id with the test that will check it and its level.
8. Edit an approved LLD only after a design-change request, and only with the user's approval again.

## Postconditions
- Each criterion the LLD covers appears under Planned tests. For small and bug tiers there is no BRD: number the criteria from the request and the user's answers `<task id>.AC1`, `<task id>.AC2`, ... (for example `T-0001.AC1`), list them in `covers` and under Criteria, and cite them in the tests section. Never leave a criterion without an id or open a question to get one.
- Every criterion is a behaviour a test can check, and its planned test cites it: the traceability gate needs a passing test for each. Lint, type check, formatting and "the suite passes" are never criteria.
- Every file and symbol is verified or marked new.

## Forbidden actions
- Writing application code or tests.
- Widening scope beyond the TDD task.
- Putting values in configuration keys.

## Needed from the user
- Approval of the LLD and of any change to it.
