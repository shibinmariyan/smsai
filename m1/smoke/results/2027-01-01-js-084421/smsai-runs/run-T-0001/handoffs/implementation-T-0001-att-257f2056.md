# Implementation handoff, attempt att-257f2056 (T-0001)

## Done
- `src/index.js:2`: added `export const greet = (name) => 'hello ' + name;` after the unchanged `hello` export (`src/index.js:1`).
- `test/index.test.js:3`: import now `{ hello, greet }`, `hello` kept.
- `test/index.test.js:9-13`: one `test('greet', ...)` block with `covers: T-0001.AC1` and `covers: T-0001.AC2` above it. It asserts `greet('Ana')` is `'hello Ana'` and `greet('')` is `'hello '`.
- `docs/impl/IMPL-000001.md`: status per criterion, decisions, verification, limitations.

## Evidence
- `smsai check -- npm run lint`: passed, chk-002.
- `smsai check -- npm run test`: passed, chk-003. 2 tests, 2 pass, 0 fail (`hello` and `greet`).
- Changed paths are the three files above, all staged with `smsai add`. Nothing else was edited.

## Open items
- The input in the record is `docs/lld/LLD-000001.md` with sha256 `acf04ebc...746b28`. The first submit was rejected and named this pinned input; the record was corrected to it.
- Known limitation (LLD Error handling): a non-string `name` is not validated. `greet(undefined)` gives `"hello undefined"`. No test covers it.

## For the next stage
- Security review and QA run on the staged tree. The staged files are the three listed above.
