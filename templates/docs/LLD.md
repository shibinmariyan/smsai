---json
{
  "brd": "BRD-nnnnnn",
  "covers": [
    "BR-AREA-001.AC1"
  ],
  "id": "LLD-nnnnnn",
  "implements": [
    "<TDD section heading>"
  ],
  "supersedes": [],
  "task": "<implementation task name from the TDD task list>",
  "tdd": "TDD-nnnnnn",
  "title": "<title>"
}
---
# <title>

Every claim about the code or a library cites its source (`path:line`) or is marked `[ASSUMPTION]` or `[UNKNOWN]`.

## Scope

### In scope

- <what this task covers; for small and bug tiers, the scope from the ticket and the user's answers>

### Out of scope

- <what it does not cover>

## Criteria

- BR-AREA-001.AC1: <criterion; for small and bug tiers, from the ticket and the user's answers>

## Root cause

<Bug tier only: the root cause, from the QA Engineer's failing reproduction test. Delete this section otherwise.>

## Files and symbols

- `<path>`: <symbols to add or change>

## Interfaces and signatures

<Interfaces, signatures and data shapes.>

## Error handling

<How each failure is handled.>

## Configuration keys

- <KEY>: <purpose> (name only, never a value)

## Must not change

- <what stays exactly as it is>

## Planned tests

- BR-AREA-001.AC1: <the test that will check it, and at which level>

## Decisions

- <decision made within the TDD's design, with the reason>

## Risks

- <risk and its impact>

## Open questions

- Q-nnn: <question, from the open-questions register>
