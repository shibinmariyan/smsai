---json
{
  "schema": 1,
  "name": "capability-mapping",
  "description": "Use when mapping each feature to the existing system as reuse, extend or new, from the code map.",
  "version": "0.1.0",
  "owner": "smsai",
  "triggers": {
    "keywords": [
      "reuse",
      "existing code",
      "feature mapping"
    ],
    "paths": []
  }
}
---
# capability-mapping

## Overview
Prevents duplicate code by checking what the project already has before designing something new.

## Inputs
- The BRD features and the code map summary and facts.

## Procedure
1. For each feature, search the code map and the repository for existing modules, functions, components or services that already do part of it.
2. Classify each feature: reuse (exists, use as is), extend (exists, needs a change; name it) or new (nothing suitable; say what you searched).
3. Cite each existing item with path:line; if you could not check, write [UNKNOWN].
4. Prefer reuse or extend when the fit is real; call out where extending would bend an existing module away from its purpose.
5. Record the result in the TDD feature mapping table.

## Postconditions
- Every feature has a classification with a source or an explicit unknown.

## Forbidden actions
- Marking 'new' without recording what was searched.
- Citing code you did not read.

## Needed from the user
- Nothing, unless the code map is missing or stale.
