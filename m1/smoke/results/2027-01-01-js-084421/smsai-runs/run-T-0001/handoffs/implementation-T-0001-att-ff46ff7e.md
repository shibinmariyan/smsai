# Implementation handoff, att-ff46ff7e (LLD-000002)

## Done
- `src/index.js`: `greet(name)` exported (line 2), `hello` unchanged (line 1). Already present from the previous attempt; checked against LLD-000002, no change needed.
- `test/index.test.js`: import keeps `hello` and adds `greet` (line 3). The `greet` test covers AC1 and AC2 (lines 9-14). The AC3 test `greet export is a function` was missing and is added at lines 16-19 with `// covers: T-0001.AC3`.
- `docs/impl/IMPL-000001.md`: round 2 appended for LLD-000002; round 1 entries unchanged.

## Evidence
- `smsai check -- npm run lint`: chk-009 passed (staged tree eca46d1f).
- `smsai check -- npm run test`: chk-010 passed, 3 tests, 3 pass, 0 fail (staged tree eca46d1f).

## Open items
- None. No design-change request.
- Known limitation: a non-string `name` is not validated (LLD-000002, Error handling).
