---json
{
  "schema": 1,
  "name": "security-review",
  "description": "Use when reviewing a change for security: checklist, severity scale and evidence format for the Security Reviewer.",
  "version": "0.1.0",
  "owner": "smsai",
  "triggers": {
    "keywords": [
      "security review",
      "vulnerability",
      "threat"
    ],
    "paths": []
  }
}
---
# security-review

## Overview
An independent review of a change for vulnerabilities and unsafe practice. The review cites evidence; severity follows the scale below.

## Inputs
- The diff, the LLD, new dependencies named in the handoff, and the project's instructed security rules.

## Procedure
1. Review every changed file, plus callers and callees where a trust boundary is crossed.
2. Check: input validation and output encoding; injection (SQL, command, template, path); authentication and authorization on every entry point; session and token handling; secrets in code, config, logs and errors; cryptography choices; deserialization; file and network access; SSRF; dependency risk and look-alike package names; CI and infrastructure permissions; logging of personal data.
3. Review each new dependency: need, maintenance, licence, known issues.
4. Record each finding with path:line, the attack or failure it enables, severity, and a recommended fix.
5. Use this scale: critical (exploitable now, serious harm or exposure), high (exploitable with modest effort or impact), medium (needs conditions or limited impact), low (hardening, defence in depth), info (note only).
6. Give a verdict: pass only if no open finding is critical or high and each medium is fixed or accepted by the user. Never lower a severity to reach a pass.
7. File bugs with the bug-report skill for findings that need an owner.

## Postconditions
- Every file in the diff is listed as reviewed.
- Each finding has evidence, severity and an owner.
- The verdict states what the review covered and its limits.

## Forbidden actions
- Changing code, tests or infrastructure.
- Passing a change that was not fully reviewed.
- Lowering a severity.
- Reading or reproducing secret values; report where, not what.

## Needed from the user
- Acceptance or rejection of any medium finding the team wants to defer.
