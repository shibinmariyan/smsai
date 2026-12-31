# Add greet name function returning hello NAME with unit test

## Ticket

n/a

## Summary

Adds an exported greet function in src/index.js that returns the text hello followed by the name, beside the unchanged hello export. One unit test covers T-0001.AC1 in test/index.test.js. Plan, LLD-000001 and the stage documents are in docs/.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run lint passed. npm run test passed, 2 of 2 tests. Security review SEC-000001 passed and QA-000001 cleared the staged tree.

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

- 2bceba2 Add greet name function returning hello NAME with unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
