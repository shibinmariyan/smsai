# QA handoff, T-0001 greet(name), attempt att-68aa8d0c

Outcome: fail. No clearance issued.

## Done

- Ran `smsai check -- npm run lint`: passed, chk-007 (staged tree 0a2c0dcc8425fc296ae4efadd68859fee9a5f084a400f649f84a5ee4d5580874).
- Ran `smsai check -- npm run test`: passed, chk-008 (same tree; 2 tests, 2 pass, 0 fail).
- Checked AC1 and AC2 against `test/index.test.js:11-14` (covers comments at lines 9-10).
- Checked that the Security Reviewer passed on the same tree (SEC-000001).
- Reviewed the developer's unit test: it has real assertions.
- Wrote the QA report `docs/qa/QA-000001.md`, round 1.

## Open item

- F-1 (owner: architect): AC3 has no passing cited test. The LLD's planned tests say no separate test (`docs/lld/LLD-000001.md:76`), but the small-tier gate needs one. The user decides: an LLD amendment with an approved check, or acceptance of the LLD as written.

## Not run

- Type check: not in the project facts for this stage. Recorded as such, not as passed.

## Next stage needs

- The architect's answer to F-1, then a new QA round on the same or a new tree.
