---json
{
  "branch": "<task branch>",
  "id": "QA-nnnnnn",
  "lld": [
    "LLD-nnnnnn"
  ],
  "title": "<title>"
}
---
# <title>

One section per round. The last section is the clearance.

## Round 1

### Evidence

| Criterion | Test | Command and result (check-run id) |
|---|---|---|
| BR-AREA-001.AC1 | <test> | <command, result, check-run id> |

### Checks

- Lint: <result>
- Type check: <result>
- Full suite: <result, "not runnable" when it cannot run, never "passed" then>
- Unit tests reviewed: <every LLD item has one, with real assertions: yes / no, which>

### Findings

- <finding id>: <summary>, owner: <agent id>

### Verdict

<pass | fail>

## Clearance

Cleared tree hash: <tree hash>

- Every criterion passes with evidence: <yes / no>
- Full suite, lint and type check pass: <yes / no>
- Failures already present on the base commit: <list, never hidden>
- Security Reviewer passed on the same tree: <yes / no, SEC document id>
- Traceability gate passes: <yes / no>
- In-scope findings open: <none / list>
- Out-of-scope bugs: <BUG ids>
- Settings to add: <name, purpose, where to get it; never a value>
