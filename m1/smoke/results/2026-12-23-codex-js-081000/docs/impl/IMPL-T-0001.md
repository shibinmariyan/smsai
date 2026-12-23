---json
{"schema":1,"id":"IMPL-T-0001","task":"T-0001","status":"done"}
---
# Implementation status: T-0001

## Status

Done.

## Changes

- Added the exported `greet(name)` function, returning exactly `hello <name>`.
- Added a unit test covering a named greeting.

## Verification

- Lint: `node --check src/index.js` (observed via SMSAI check in the handoff).
- Test: `node --test test/*.test.js` (observed via SMSAI check in the handoff).

## Criteria

- The requested `greet(name)` behavior is implemented in `src/index.js`.
- The behavior is covered by `test/index.test.js`.

## Decisions and limitations

- Preserved the existing `hello` export for compatibility.
- No design changes or new dependencies were needed.
