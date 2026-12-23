# Add greet(name) returning hello <name>

## Ticket

n/a

## Summary

Adds an exported greet(name) function in src/index.js that returns the string hello followed by the name, and a unit test for it in test/index.test.js. The existing hello export is unchanged.

## Type of change

- [ ] Bug fix
- [x] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run test: 2 of 2 tests pass (greet and hello). Lint check passes (node --check src/index.js). Security review passed with one informational note on non-string input, accepted in LLD-000001.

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

- 02cba84 Add greet(name) returning hello <name>

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
