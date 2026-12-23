# Add greet(name) function with unit test

## Ticket

n/a

## Summary

Adds greet(name) to src/index.js, returning "hello <name>", with no input validation as the LLD specifies. Adds a unit test in test/index.test.js. Includes LLD-000001, IMPL-000001, SEC-000001 and QA-000001.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run lint and npm run test pass (2 of 2 tests); secret scan clean; security review and QA passed.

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

- c89b06d Add greet(name) function with unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
