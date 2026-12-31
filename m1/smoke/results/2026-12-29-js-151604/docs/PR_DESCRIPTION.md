# Add greet function returning hello name with a unit test

## Ticket

n/a

## Summary

Adds an exported greet function to src/index.js that returns hello followed by the name, and throws a TypeError for a missing, non-string or empty name. Adds unit tests in test/index.test.js.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run lint passed. npm run test passed 5 of 5. Security review passed with its own lint, test and secret-scan runs. QA passed on the staged tree.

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

- e92a469 Add greet function returning hello name with a unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
