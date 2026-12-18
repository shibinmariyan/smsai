# Add greet(name) returning hello <name>

## Ticket

n/a

## Summary

Add an exported greet(name) to src/index.js that returns the string "hello " followed by name. The existing hello export is unchanged. Non-string names are concatenated without validation, as the approved LLD-000001 states.

Co-Authored-By: Claude Haiku 5.5 <noreply@anthropic.com>

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run test: 2 pass, 0 fail (QA run chk-006). npm run lint: pass (chk-007). Covers C-1 for greet; hello test unchanged.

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

- aded7e6 Add greet(name) returning hello <name>

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
