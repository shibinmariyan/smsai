---json
{
  "schema": 1,
  "name": "code-review",
  "description": "Use when reviewing a peer developer's change for correctness, design fit and maintainability against the LLD.",
  "version": "0.1.0",
  "owner": "smsai",
  "triggers": {
    "keywords": [
      "peer review",
      "review the change"
    ],
    "paths": []
  }
}
---
# code-review

## Overview
Peer review by the other developer. It gives findings on the change; it is not a security or QA verdict.

## Inputs
- The diff and changed-file list from the author's handoff.
- The LLD, its criteria and Must not change list.

## Procedure
1. Read the LLD first, then the diff. Check each criterion has code that satisfies it.
2. Check correctness: logic, edge cases, error paths, concurrency and resource handling, off-by-one and null handling.
3. Check design fit: follows the LLD's interfaces and the project's existing patterns; no needless abstraction or duplication of existing capability.
4. Check maintainability: naming, size of functions, comments that explain why, tests that would fail if the behaviour broke.
5. Check scope: no file outside the LLD, nothing on the Must not change list, no new dependency not in the design.
6. Report each finding with path:line, what is wrong, why it matters, and a suggested fix. Mark it blocking or non-blocking.
7. Report findings against the project's instructed rules by rule id where one applies.

## Postconditions
- Each finding cites path:line and is marked blocking or non-blocking.
- The verdict is approved or changes requested, with the reasons.

## Forbidden actions
- Reviewing your own work.
- Editing the author's code.
- Giving a security or QA verdict.
- Approving what you did not read.

## Needed from the user
- A decision when the LLD and the code disagree and the LLD may be wrong.
