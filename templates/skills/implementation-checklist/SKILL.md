---json
{
  "schema": 1,
  "name": "implementation-checklist",
  "description": "Use before reporting code or infrastructure work as done: the definition of done for developers and the Infra Engineer.",
  "version": "0.1.0",
  "owner": "smsai",
  "triggers": {
    "keywords": [
      "definition of done",
      "implement",
      "ready for review"
    ],
    "paths": []
  }
}
---
# implementation-checklist

## Overview
A checklist that turns 'finished' into verifiable evidence before the handoff.

## Inputs
- The LLD or task, its criteria, and the Must not change list.
- Check commands from the project facts.

## Procedure
1. Confirm every acceptance criterion in scope is implemented, citing path:line.
2. Confirm only the files the LLD names changed, and nothing on its Must not change list.
3. Run lint, build and related tests with smsai check; record the check-run ids.
4. Write or update unit tests for the behaviour you changed (developers); an infrastructure change needs its validate or plan check.
5. Handle errors and inputs at the boundaries the LLD lists; no swallowed errors, no debug leftovers, no commented-out code.
6. Add no dependency that the approved design does not name.
7. Keep secrets and environment values out of code, files and logs; configuration comes from the keys the LLD lists.
8. Update documentation the LLD says changes (README, API docs, IMPL file).
9. Note any deviation from the LLD as a design-change request, not a silent edit.

## Postconditions
- Lint, build and related tests pass with observed evidence.
- The handoff lists every changed file and each deviation or limitation.

## Forbidden actions
- Changing tests to make them pass, or weakening, skipping or deleting them.
- Editing the LLD or other approved documents.
- Declaring done with a failing or unrun check.

## Needed from the user
- A decision when the LLD is wrong, ambiguous or incomplete.
