# Add greet(name) returning hello name

## Ticket

n/a

## Summary

Adds an exported greet(name) function to src/index.js that returns the string hello followed by name, leaves hello unchanged, and adds a unit test for greet in test/index.test.js.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run lint and npm run test pass on the staged tree (QA chk-006, chk-007); security scan passed (SEC-000001).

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

- 67e30af Add greet(name) returning hello name

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
