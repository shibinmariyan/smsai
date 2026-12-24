---json
{
  "schema": 1,
  "name": "tdd-design",
  "description": "Use when writing a TDD: sections, grounding rules, the decisions table and traceability to BRD requirements.",
  "version": "0.1.0",
  "owner": "smsai",
  "triggers": {
    "keywords": [
      "TDD",
      "technical design",
      "architecture decision"
    ],
    "paths": [
      "docs/tdd/**"
    ]
  }
}
---
# tdd-design

## Overview
The TDD is the approved design of a request: components, feature mapping, decisions and implementation tasks, grounded in the real code.

## Inputs
- The approved BRD (hash pinned), project facts, the code map summary, and the DB Engineer's design if there is one.
- Installed architecture topic skills and stack conventions.

## Procedure
1. Read the BRD requirements and criteria; every one must be mapped by the end.
2. Write sections in order: Scope, Components data flow and integration points, Feature mapping, Cross-cutting areas, Decisions, New settings, Implementation tasks, Risks, Open questions.
3. Ground every claim about code or a library in a source (path:line or a document id). Otherwise mark it [ASSUMPTION] or [UNKNOWN]; do not guess. Declare each assumption the design rests on in the front matter as `assumptions`, a list of objects: `{"id": "A-001", "text": "what is assumed", "affects": "what is wrong if it does not hold", "confirm": "how to confirm it"}`, and mark the claim in the body `[ASSUMPTION A-001]`. The next stage waits until each one is confirmed (`"status": "confirmed", "evidence": "<path:line or check-run id>"`), answered (`"status": "answered", "question": "<question id>"`) or accepted by the user in the approval view.
4. Record each decision in the table: options, choice, rationale, the requirement it serves. State the trade-off, not only the choice.
5. List new settings by name and purpose only; never a value.
6. Split work into tasks with an owner (Developer 1, Developer 2 or the Infra Engineer), files or areas, and whether it is independent of the others.
7. Name any architecture topic skill the design needs that is not installed, so the Lead can ask the user to add it.
8. Do not fill a requirement gap: raise it with smsai question add. Supersede an approved TDD; never edit it.

## Postconditions
- Every requirement and criterion maps to an LLD item and a task; every task has an owner and criteria.
- Risks are listed and the traceability gate passes.

## Forbidden actions
- Writing application code, tests or infrastructure.
- Designing the schema.
- Changing the BRD.
- Putting a value in New settings.

## Needed from the user
- Approval of the TDD; answers to open questions that block design.
