# Handoff: LLD supersede for T-0001 (att-1)

## Done
- Wrote `docs/lld/LLD-000002.md`, superseding `LLD-000001` (front matter `"supersedes": ["LLD-000001"]`). `docs/lld/LLD-000001.md` was not edited.
- Kept scope, criteria T-0001.AC1 to AC3, signatures, error handling and the non-string decision from LLD-000001.
- One change: the `hello` test may take one comment line `// covers: T-0001.AC3` directly above it. No other change to that test, to `src/index.js:1`, or to any other file.
- Recorded the change as a Decision in LLD-000002.

## Evidence
- `test/index.test.js:5-7` is the `hello` test; `test/index.test.js:9-12` is the `greet` test with its existing comment at line 9; `src/index.js:1` is the `hello` export. Read during this stage.
- No `smsai check` run was made in this stage. The LLD makes no claim that a test passes.

## Open items
- The attempt id `att-1` is taken from the file name the Lead gave. I did not receive the attempt id or the input hashes from `smsai stage start`, so `inputs` is empty. The runner decides whether that is acceptable.
- The Lead approves LLD-000002 in the host dialog. Then the implementation stage (dev-1) adds the comment line, and QA re-runs.

## Owners
- Implementation of the comment line: Developer 1 (the fix stage, QA-R1-F1).
