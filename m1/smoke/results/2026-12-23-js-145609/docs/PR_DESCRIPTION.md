# Add greet(name) returning hello name with a unit test

## Ticket

n/a

## Summary

Adds an exported greet(name) function to src/index.js that returns the string hello followed by the name, and a unit test in test/index.test.js. Approved plan T-0001 and LLD-000001; security review passed (SEC-000001); QA cleared the staged tree (QA-000001).

## Type of change

- [ ] Bug fix
- [x] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run test: 2 of 2 passed, including greet returns hello followed by the name. npm run lint passed. Run on the staged tree.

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

- f6ffcf5 Add greet(name) returning hello name with a unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
