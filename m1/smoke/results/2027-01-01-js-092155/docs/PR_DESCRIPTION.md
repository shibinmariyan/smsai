# Add greet(name) returning hello NAME with unit tests

## Ticket

n/a

## Summary

Adds an exported greet(name) function in src/index.js that returns hello followed by the name, with two node:test unit tests in test/index.test.js. Per LLD-000001.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run lint and npm run test pass on the staged tree, 3 of 3 tests. SEC-000001 and QA-000001 passed on the same tree.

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

- 8ac9ecb Add greet(name) returning hello NAME with unit tests

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
