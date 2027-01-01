# Add greet(name) returning hello NAME with unit test

## Ticket

n/a

## Summary

Adds exported greet(name) to src/index.js returning the text hello followed by name, and one unit test in test/index.test.js covering T-0001.AC1 and T-0001.AC2. Per LLD-000001; assumption A-001 accepted (no special handling for non-string name).

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run lint and npm run test passed on the staged tree (2 pass, 0 fail). Security review SEC-000001 passed; QA-000001 passed.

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

- d91ae2b Add greet(name) returning hello NAME with unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
