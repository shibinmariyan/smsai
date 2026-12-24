# Add greet(name) returning hello name, with a unit test

## Ticket

n/a

## Summary

Adds greet(name) in src/index.js, returning the string hello followed by the name. Adds a unit test in test/index.test.js. LLD-000001, IMPL-000001, SEC-000001 and QA-000001 document the change.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run lint and npm run test pass on the staged tree (test: 2 pass, 0 fail).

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

- 91b3133 Add greet(name) returning hello name, with a unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
