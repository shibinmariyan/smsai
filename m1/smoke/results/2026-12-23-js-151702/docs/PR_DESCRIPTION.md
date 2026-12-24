# Add greet(name) function with unit test

## Ticket

n/a

## Summary

Adds greet(name) in src/index.js, returning the string 'hello <name>', with no input validation. Adds one node:test unit test in test/index.test.js. Includes the LLD, implementation, security and QA documents for T-0001.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm test: 2 tests pass; lint passes; secret scan clean (runs by the developer, security reviewer and QA engineer).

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

- 13f5634 Add greet(name) function with unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
