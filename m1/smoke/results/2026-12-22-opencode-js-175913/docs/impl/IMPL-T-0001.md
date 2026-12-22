---json
{
  "schema": 1,
  "kind": "impl-status",
  "id": "IMPL-T-0001",
  "task": "T-0001",
  "attempt": "att-b691b213"
}
---
# IMPL-T-0001 — greet(name)

## Status
- IT-1 (owner: dev-1): done — add `greet(name)` export and unit test.

## Scope and decisions
- Input: request T-0001; accepted assumption A-001 (user accepted the Lead's simplest behaviour).
- `src/index.js:2` exports `greet = (name) => \`hello ${name}\`` (equivalent to `"hello " + name` for strings).
- Existing `hello()` export kept intact at `src/index.js:1`.
- `test/index.test.js:10-13` adds a node:test unit test asserting `greet('World') === 'hello World'` and `greet('Alice') === 'hello Alice'`, with `covers: T-0001`.
- No new dependencies, no config, no schema or infrastructure changes.

## Verification (observed `smsai check` runs)
- `chk-003`: `npm run lint` — passed.
- `chk-004`: `npm run test` — passed (2 tests, 2 pass, 0 fail).

## Design-change requests
- None.

## Known limitations
- No input validation added; accepted assumption A-001 specifies the literal `"hello " + name` behaviour.
