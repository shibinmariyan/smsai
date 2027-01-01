# Add greet(name) returning hello NAME

## Ticket

n/a

## Summary

Adds greet(name) in sample_app returning the string hello followed by the name. hello is unchanged. Adds tests/test_greet.py with two tests.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

pytest: 3 passed on the staged tree (QA run chk-004 and chk-005). Lint and type check not configured in project facts.

## Notes for reviewer

Local trial merge into main: clean (a local check; the remote may have moved).

## File changes

6 file(s) changed:

- `docs/impl/IMPL-000001.md` (added)
- `docs/lld/LLD-000001.md` (added)
- `docs/qa/QA-000001.md` (added)
- `docs/security/SEC-000001.md` (added)
- `src/sample_app/__init__.py` (modified)
- `tests/test_greet.py` (added)

## Commits

- 4dfc544 Add greet(name) returning hello NAME

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
