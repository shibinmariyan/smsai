# Add greet(name) returning hello <name>

## Ticket

n/a

## Summary

Adds greet(name) to src/sample_app/__init__.py, returning the string hello followed by the name. Adds tests/test_greet.py with a unit test. No validation, per LLD-000001.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

smsai check -- pytest: 2 collected, 2 passed on the staged tree (chk-005, chk-006). Security review SEC-000001 passed on the same tree. Lint and type check are not in the project facts and were not run.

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

- 2a5a131 Add greet(name) returning hello <name>

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
