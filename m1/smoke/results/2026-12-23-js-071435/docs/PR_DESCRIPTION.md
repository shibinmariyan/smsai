# Add greet(name) returning hello followed by name

## Ticket

T-0001

## Summary

Adds an exported greet(name) function to src/index.js that returns hello followed by the name, with unit tests in test/index.test.js. The existing hello export and its test are unchanged.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run test: 2 of 2 pass (chk-004). npm run lint (node --check src/index.js): passed (chk-005). Secret scan clean (security review).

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

- 4d86bb4 Add greet(name) returning hello followed by name

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
