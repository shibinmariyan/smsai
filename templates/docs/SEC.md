---json
{
  "branch": "<task branch>",
  "id": "SEC-nnnnnn",
  "lld": [
    "LLD-nnnnnn"
  ],
  "title": "<title>"
}
---
# <title>

Append-only: one section per review round. Never write a secret's value; report its file, line and kind.

## Round 1

### Files reviewed

| File | Hash reviewed |
|---|---|
| <path> | <hash> |

### Findings

| Id | File and line | Severity | Impact | Fix | Owner |
|---|---|---|---|---|---|
| <id> | <path:line> | <Low / Medium / High / Critical> | <impact> | <fix> | <agent id> |

### Verdict

<pass | fail | incomplete>

Cleared tree hash: <tree hash>
