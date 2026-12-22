---json
{
  "schema": 1,
  "name": "brd",
  "description": "Use when writing or revising a BRD: layout, requirement ids, source markers, the open-questions register and the drafting gate.",
  "version": "0.1.0",
  "owner": "smsai",
  "triggers": {
    "keywords": [
      "BRD",
      "requirements",
      "acceptance criteria"
    ],
    "paths": [
      "docs/brd/**"
    ]
  }
}
---
# brd

## Overview
One BRD per request (standard and large tiers) states the business need, features, requirements and acceptance criteria, each with a source marker. It does not design the solution.

## Inputs
- The user's request or normalised ticket or epic, and the user's answers.
- The BRD template and the open-questions register.

## Procedure
1. Drafting gate: if the problem, the users or the scope has no source, stop and ask through the Lead before drafting.
2. Write the business need in one paragraph.
3. List features as FEAT-n with priority (must, should or could).
4. Write requirements as BR-<AREA>-nnn: 'The system shall ...'. Give each at least one testable criterion BR-<AREA>-nnn.ACn.
5. Mark every statement: [Confirmed: source], [Team proposed], [Assumption] or ⚠ To confirm. Cite a real source for Confirmed.
6. State in scope and out of scope; out of scope is never empty.
7. Add non-functional needs that apply: security, performance, accessibility, SEO, languages, data handling.
8. Put every gap, assumption and contradiction in the open-questions register with smsai question add; list their ids under Open questions.
9. Reuse an existing ticket or epic by normalising it, keeping its source.
10. A change after approval is a new BRD with supersedes; never edit an approved BRD.

## Postconditions
- Every requirement has a testable criterion and a source marker.
- Every gap is in the register; every blocker question is answered or waived by the user.

## Forbidden actions
- Designing the solution or choosing technologies unless the user made it a business decision.
- Writing code, tests or database designs.
- Inventing scope, users or metrics.
- Turning 'should' into 'shall' without a source.

## Needed from the user
- Answers to blocker questions; approval of the BRD.
