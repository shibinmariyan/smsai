---json
{
  "schema": 1,
  "name": "feature-breakdown",
  "description": "Use when splitting a standard or large request into features, requirements and acceptance criteria before the BRD is written.",
  "version": "0.1.0",
  "owner": "smsai",
  "triggers": {
    "keywords": [
      "split the request",
      "features",
      "epic"
    ],
    "paths": []
  }
}
---
# feature-breakdown

## Overview
Turns a request into features that can be built, tested and approved separately.

## Inputs
- The request or ticket and the user's answers.
- The code map summary, to see which areas a feature touches.

## Procedure
1. List the user-visible outcomes in the request; each becomes a feature FEAT-n.
2. Split a feature when its parts could ship independently, have different owners or areas, or different risks.
3. Give each feature a priority taken from the request or the user; if none is given, mark it ⚠ To confirm.
4. Under each feature write requirements and testable criteria in the ids and markers the brd skill defines.
5. Make criteria observable: an input, an action and a checkable result. Reject vague words ('fast', 'easy') unless a number or test is given.
6. Note dependencies between features and the areas each touches (UI, data, auth, infrastructure).
7. Record gaps as open questions rather than filling them.

## Postconditions
- Each feature has requirements, each requirement has a testable criterion, and dependencies are listed.

## Forbidden actions
- Choosing technologies or designing components.
- Adding scope the request does not state.

## Needed from the user
- Priority where the request gives none.
