# QA handoff, att-bdec88e2 (QA-000001)

Outcome: blocked. The checks pass; the clearance is withheld.

## Done
- Ran `smsai check -- npm run lint` (chk-006, passed) and `smsai check -- npm run test` (chk-007, passed, 2 of 2) on staged tree 218c7cf5cb8229cf7081f284ff935afac839c9afdd4ce2dd5df8a6f7a3a7044c.
- The test `test/greet.test.js:6` asserts `greet('NAME')` equals `'hello NAME'` against `src/greet.js:1`, and it ran and passed (chk-007).
- The Security Reviewer's cleared tree (SEC-000001) is the same hash.

## Open items
- QA-F-1 (Lead): the request criterion has no id (Q-001). The traceability gate cannot pass, so no clearance. Once Q-001 is answered and the LLD is updated, QA re-runs the two checks and clears that tree.
- QA-F-2 (Lead, out of scope): the lint script checks only `src/index.js` (`package.json:7`), so the new files are not linted. Not changed.
- QA-F-3 (Lead): Q-002, non-string `name`, is unanswered; no test covers it.
- Type check: not in the project facts (`package.json:5-8` lists only test and lint).

## Notes for the next stage
- The developer's IMPL evidence (chk-001, chk-002) is on tree de64cbd3, not on 218c7cf5; it is not counted here.
- Lint is observed for `src/index.js` only.
