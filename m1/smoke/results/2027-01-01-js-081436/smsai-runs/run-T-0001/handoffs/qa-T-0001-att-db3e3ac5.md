# QA handoff, T-0001, attempt att-db3e3ac5

Verdict: fail (round 1). No clearance issued.

## Done

- Read `src/index.js` and `test/index.test.js`; compared both with `main`.
- Unchanged checks: `src/index.js:1` (the `hello` export) and `test/index.test.js:5-7` (the `hello` test) are identical to `main`. The only edit to an existing line is the import at `test/index.test.js:3`, which the LLD asks for.
- Ran on staged tree 110df7db2b9f7f370d28576b528c72efa1ff16633d1c89e7b44bb8ef1b49aba0:
  - `smsai check -- npm run lint`: passed, chk-006.
  - `smsai check -- npm run test`: passed, chk-007, 2 tests, 2 pass, 0 fail.
- Type check: not in the project facts (recorded as a gap).

## Criteria

- T-0001.AC1 (greet returns `hello NAME`): passes, chk-007. Cited by the `greet` test.
- T-0001.AC2 (unit test exists and passes under `npm run test`): passes, chk-007.
- T-0001.AC3 (`hello` unchanged, its test still passes): behaviour passes (chk-007) and the diff shows it unchanged, but no passing test cites T-0001.AC3, so the traceability gate fails.

## Open item

- QA-R1-F1, owner dev-1. The citation needs a comment above the `hello` test, which the LLD keeps exactly as written. The Architect or the user decides: allow the comment above `test/index.test.js:5` (a change to lines the LLD says stay unchanged) or change the LLD. QA changes no test file on the small tier.

## Notes

- The developer's runs (chk-001, chk-002) and SEC-000001 cite tree e5418df2b2c093c322d83813d72fc2fedcb67e0cf344f01bda712adbef0db416. The current tree is 110df7db2b9f7f370d28576b528c72efa1ff16633d1c89e7b44bb8ef1b49aba0. The Security Reviewer must confirm on the current tree (unknown until then).
- Base-commit failures: none seen in chk-006 or chk-007; the runner's base list is not available to QA.
- Injection flags: none.
