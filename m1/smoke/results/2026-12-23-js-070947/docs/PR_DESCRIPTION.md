# Add greet(name) returning hello name

## Ticket

n/a

## Summary

Adds greet(name) to src/index.js, returning the string hello followed by name. The existing hello export is unchanged. No input validation, as the user accepted. Unit test added in test/index.test.js.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run test: 2 pass, 0 fail (chk-004). npm run lint: passed (chk-005). Security review passed (SEC-000001). QA cleared (QA-000001).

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

- fc8331e Add greet(name) returning hello name

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
