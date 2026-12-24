# Add greet(name) function with unit test

## Ticket

n/a

## Summary

Adds greet(name) in src/index.js, returning "hello <name>". No input validation (accepted assumption A-001), so a missing name gives "hello undefined". Design: LLD-000001; security review SEC-000001 passed; QA-000001 cleared.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run test: 2 of 2 tests pass (QA run chk-006). npm run lint passes (chk-007). Unit test in test/index.test.js covers greet("world") === "hello world".

## Notes for reviewer

Local trial merge into main: clean (a local check; the remote may have moved).

## File changes

6 file(s) changed:

- `docs/impl/IMPL-000001.md` (added)
- `docs/lld/LLD-000001.md` (added)
- `docs/qa/QA-000001.md` (added)
- `docs/security/SEC-000001.md` (added)
- `src/index.js` (modified)
- `test/index.test.js` (modified)

## Commits

- d3a95c3 Add greet(name) function with unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
