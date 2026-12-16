---json
{
  "schema": 1,
  "name": "bug-report",
  "description": "Use when recording a defect or finding as a bug file: template, severity, reproduction steps and suggested owner.",
  "version": "0.1.0",
  "owner": "smsai",
  "triggers": {
    "keywords": [
      "bug",
      "defect",
      "reproduce"
    ],
    "paths": []
  }
}
---
# bug-report

## Overview
A bug file lets someone else reproduce and fix the problem without asking questions.

## Inputs
- The evidence: check-run ids, path:line, logs without secrets or personal data.
- The bug template (BUG-nnnnnn).

## Procedure
1. Write a title that states the failure, not the guess about the cause.
2. Write numbered reproduction steps that start from a clean state, with the exact command or input.
3. State expected and actual behaviour separately, and the environment (versions, platform, configuration keys by name only).
4. Set severity with the scale in security-review for security findings; for other bugs: critical (data loss, outage, no workaround), high (main flow broken), medium (workaround exists), low (cosmetic or rare). Priority is set by the user, not you.
5. Attach evidence with personal data removed; never include secret values.
6. Suggest an owner role (a developer, DB Engineer or Infra Engineer) with the reason; the runner routes the work.
7. Link the task branch, the failing test and the LLD when they exist.

## Postconditions
- A person can reproduce the bug from the file alone.
- Severity, suggested owner and evidence are present; priority is left to the user.

## Forbidden actions
- Setting priority.
- Fixing the bug in the same stage (QA and Security Reviewer).
- Pasting secrets, tokens or personal data.

## Needed from the user
- Priority, and the ticket id if the team uses a tracker.
