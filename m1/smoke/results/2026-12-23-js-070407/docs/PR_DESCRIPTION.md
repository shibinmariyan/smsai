# Add greet(name) returning hello followed by name

## Ticket

n/a

## Summary

Adds a named export greet(name) to src/index.js that returns the string hello followed by name, next to the existing hello. Adds a unit test for greet in test/index.test.js. hello and its test are unchanged.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run test: 2 of 2 tests pass (hello, greet). npm run lint: passes. Security review passed; QA passed on the staged tree.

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

- 1ca9669 Add greet(name) returning hello followed by name

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
