# Implementation handoff, att-a6b395a7 (round 2, QA findings F-1 and F-2)

Done:
- F-1: `test/index.test.js:14-19` cites T-0001.AC1 (`greet` is a function with one parameter; `hello` is still a function).
- F-2: `test/index.test.js:21-24` cites T-0001.AC3 (`greet('runner') === 'hello runner'`).
- `src/index.js` unchanged. The `hello` test and the existing `greet` test are unchanged. F-3 and the LLD are not touched.
- Round record: `docs/impl/IMPL-000002.md` (new file; `IMPL-000001.md` not changed).

Evidence:
- `smsai check -- npm run lint`: chk-009, passed.
- `smsai check -- npm run test`: chk-010, passed, 4 tests, 0 failures.

Changed paths: `test/index.test.js`, `docs/impl/IMPL-000002.md`.

Open items: none from this stage. F-3 (AC4 handling) is left to the Lead as asked.
