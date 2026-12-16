---json
{
  "assumptions": [
    {
      "affects": "<what in this document depends on it>",
      "confirm": "<how it can be confirmed: a path:line, a smsai check run, or the question to ask the user>",
      "id": "A-001",
      "status": "open",
      "text": "<the assumption, in one sentence>"
    }
  ],
  "brd": "BRD-nnnnnn",
  "id": "TDD-nnnnnn",
  "supersedes": [],
  "title": "<title>"
}
---
# <title>

Written from the approved BRD only. Every claim about the code or a library cites its source (`path:line`) or is marked `[ASSUMPTION]` or `[UNKNOWN]`. Each assumption is also listed in the `assumptions` front matter above (id A-nnn, text, what it affects, how to confirm it; the runner and the user settle each before later stages build on it); delete the example entry when there are none.

## Scope

### In scope

- <what this design covers>

### Out of scope

- <what it does not cover>

## Components, data flow and integration points

<Components, how data moves between them, and where they meet other systems.>

## Feature mapping

| Feature | Existing system | Reuse, extend or new |
|---|---|---|
| FEAT-1 | <module or file, with its source> | <reuse / extend / new> |

## Cross-cutting areas

<One entry per area the change touches, and one line for each that does not apply.>

## Decisions

| Decision | Options | Choice | Rationale | Requirement |
|---|---|---|---|---|
| <decision> | <options> | <choice> | <why> | BR-AREA-001 |

## New settings

| Name | Purpose | Required or optional |
|---|---|---|
| <SETTING_NAME> | <purpose> | <required / optional> |

Never write a value here.

## Implementation tasks

| Task | Owner (Developer 1, Developer 2 or Infra Engineer) | Files or areas | Independent of the others |
|---|---|---|---|
| <task name> | <owner> | <files or areas> | <yes / no> |

## Risks

- <risk and its impact>

## Open questions

- Q-nnn: <question, from the open-questions register>
