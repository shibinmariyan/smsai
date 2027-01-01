# Add greet name function returning hello name with a unit test

## Ticket

n/a

## Summary

Adds greet(name) in src/index.js returning hello followed by the name, with two unit tests in test/index.test.js: one for T-0001.AC1 output and one for T-0001.AC2 suite evidence. Approved LLD LLD-000001 and plan T-0001; security review and QA cleared the staged tree.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run lint passed and npm run test passed 3 of 3, observed by QA (chk-013, chk-014) and Security Reviewer (chk-010, chk-011, secret scan chk-012).

## Notes for reviewer

Local trial merge into main: clean (a local check; the remote may have moved).

## File changes

7 file(s) changed:

- `docs/impl/IMPL-000001.md` (added)
- `docs/impl/IMPL-000002.md` (added)
- `docs/lld/LLD-000001.md` (added)
- `docs/qa/QA-000001.md` (added)
- `docs/security/SEC-000001.md` (added)
- `src/index.js` (modified)
- `test/index.test.js` (modified)

## Commits

- 9109178 Add greet name function returning hello name with a unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
