# Add greet(name) returning hello <name>

## Ticket

n/a

## Summary

Adds an exported greet(name) to src/index.js that returns the string hello followed by the name, inserted as given with no validation. Covered by three unit tests in test/index.test.js (C-1 world, C-2 empty string, C-3 no argument). The existing hello export and its test are unchanged. Design: LLD-000001. Implementation: IMPL-000001. Security review: SEC-000001 (pass, one accepted low finding: no input validation). QA: QA-000001 (pass).

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run test: 4 tests, 4 passing, 0 failing (QA run chk-004). Lint: node --check src/index.js (chk-005). No type check exists in the project facts.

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

- 899be7f Add greet(name) returning hello <name>

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
