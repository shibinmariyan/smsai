# Add greet(name) returning hello <name>

## Ticket

n/a

## Summary

Adds the named export greet(name) to src/index.js, returning 'hello ' + name, and unit tests for it in test/index.test.js. The existing hello export and its test are unchanged. Design: LLD-000001. Security review SEC-000001 passed; QA clearance QA-000001 on tree b4e05d57d321.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run test: 3 of 3 pass (check runs chk-006); npm run lint: pass (chk-007), both run by QA after the last edit.

## Notes for reviewer

Local trial merge into main: clean (a local check; the remote may have moved).

## File changes

2 file(s) changed:

- `src/index.js` (modified)
- `test/index.test.js` (modified)

## Commits

- 2c5b65e Add greet(name) returning hello <name>

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
