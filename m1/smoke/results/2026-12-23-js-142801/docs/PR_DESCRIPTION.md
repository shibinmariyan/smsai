# Add greet(name) returning hello name, with a unit test

## Ticket

T-0001

## Summary

Adds export const greet = (name) => hello followed by name in src/index.js, leaves hello unchanged, and adds test/greet.test.js. Per LLD-000001; non-string input is unspecified and untested (Q-1, open).

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run lint and npm run test passed on the staged tree (QA clearance QA-000001; security pass SEC-000001).

## Notes for reviewer

Local trial merge into main: clean (a local check; the remote may have moved).

## File changes

6 file(s) changed:

- `docs/impl/IMPL-000001.md` (added)
- `docs/lld/LLD-000001.md` (added)
- `docs/qa/QA-000001.md` (added)
- `docs/security/SEC-000001.md` (added)
- `src/index.js` (modified)
- `test/greet.test.js` (added)

## Commits

- 167e598 Add greet(name) returning hello name, with a unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
