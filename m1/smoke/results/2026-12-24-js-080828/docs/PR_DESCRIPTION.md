# Add greet(name) function with unit test

## Ticket

n/a

## Summary

Adds greet(name) to src/index.js, returning hello NAME, and a unit test in test/index.test.js. Throws TypeError for a non-string name. Security review SEC-000001 and QA-000001 passed on the same tree.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run lint and npm run test pass on the staged tree (chk-007, chk-008). Security secret scan clean (chk-005).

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

- 187a8fb Add greet(name) function with unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
