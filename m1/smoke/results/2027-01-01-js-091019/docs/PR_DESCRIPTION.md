# Add greet(name) returning hello name

## Ticket

n/a

## Summary

Adds an exported greet function in src/index.js that returns the string hello followed by the name, with unit tests covering AC1 and AC2. hello is unchanged. Design LLD-000001, plan T-0001.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run lint passed (chk-028). npm run test passed, 3 of 3 tests (chk-029). Security review SEC-000001 passed; QA-000001 cleared tree 43dda8b0.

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

- f09357c Add greet(name) returning hello name

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
