# Add greet(name) function with unit test

## Ticket

n/a

## Summary

Adds greet(name) to src/index.js, returning 'hello <name>', with a unit test in test/index.test.js. A missing name is not handled specially (LLD-000001 assumption A-001).

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run test: 2 of 2 tests pass. npm run lint passes. Secret scan clean. Security review SEC-000001 passed; QA QA-000001 cleared.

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

- 2961f8a Add greet(name) function with unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
