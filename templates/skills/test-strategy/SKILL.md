---json
{
  "schema": 1,
  "name": "test-strategy",
  "description": "Use when planning or writing tests from acceptance criteria, and when recording rerunnable test evidence.",
  "version": "0.1.0",
  "owner": "smsai",
  "triggers": {
    "keywords": [
      "test plan",
      "acceptance criteria",
      "regression"
    ],
    "paths": [
      "**/tests/**",
      "**/*.test.*",
      "**/test_*.py"
    ]
  }
}
---
# test-strategy

## Overview
Every acceptance criterion gets at least one test whose result can be rerun. Tests are traced to criteria.

## Inputs
- The BRD criteria, the LLD, and the test configuration and locations in the project facts.

## Procedure
1. List the criteria in scope by id. For each, choose the lowest test level that proves it: unit, integration, then acceptance.
2. Name each test case after its criterion id so the traceability gate can find it.
3. Cover the normal path, boundaries, invalid input and each listed error case; add regression cases for the areas the LLD says are touched.
4. Make tests deterministic: no network, clock or order dependence unless the test controls it; isolate data per test.
5. Record, for each test, the exact command that runs it; run it with smsai check and cite the check-run id.
6. Developers write unit tests for their own code. The QA Engineer writes integration, acceptance and reproduction tests and does not write or edit developers' unit tests.
7. Run the full suite before clearance, not only new tests.

## Postconditions
- Every criterion maps to at least one passing, rerunnable test with a check-run id.
- Gaps are listed with the reason.

## Forbidden actions
- Weakening, skipping or deleting a test to get a pass.
- Changing application code to make a test pass (QA).
- Changing test configuration after approval without the user's approval.

## Needed from the user
- Approval of the test spec; a decision where a criterion cannot be tested.
