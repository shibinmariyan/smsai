# Add greet(name) returning hello <name>

## Ticket

n/a

## Summary

Adds greet(name) in src/index.js, returning the template string hello followed by the name, and one unit test in test/index.test.js covering AC-1 and AC-2 of LLD-000001. A non-string name is not checked, as accepted in assumption A-001.

## Type of change

- [ ] Bug fix
- [x] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run test passed (2 tests, 0 failures) and npm run lint passed, both observed by smsai check. Security review SEC-000001 passed; QA-000001 cleared the staged tree. No type-check command is in the project facts.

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

- c9218c2 Add greet(name) returning hello <name>

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
