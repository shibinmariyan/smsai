# Add greet function that returns hello name, with unit test

## Ticket

n/a

## Summary

Adds an exported greet function in src/index.js that returns hello followed by the name, and one unit test for it in test/index.test.js. Task T-0001. Security review SEC-000001 and QA clearance QA-000001 passed on the same tree.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run lint and npm run test pass on the staged tree. The new greet test asserts that greet Ann returns hello Ann.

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

- e8cb934 Add greet function that returns hello name, with unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
