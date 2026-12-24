# Add greet(name) returning hello <name>

## Ticket

n/a

## Summary

Adds greet(name) to src/sample_app/__init__.py beside hello. It returns the string hello followed by name, and raises TypeError for non-string input (LLD-000001 D-2). Adds tests/test_greet.py with positive and negative cases. hello and its test are unchanged.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

pytest: 3 of 3 passed (chk-003), including 2 new tests in tests/test_greet.py. Security review SEC-000001 passed on the same tree; secret scan chk-002 clean. Lint and type-check commands are not in the project facts and were not run.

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

- d0279ac Add greet(name) returning hello <name>

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
