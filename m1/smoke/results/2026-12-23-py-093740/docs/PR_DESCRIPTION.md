# Add greet(name) function with a unit test

## Ticket

n/a

## Summary

Adds greet(name: str) -> str in src/sample_app/__init__.py, returning hello followed by the name. Adds two unit tests in tests/test_greet.py. hello() and its test are unchanged.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

smsai check -- pytest: 3 passed (chk-003), 2 new tests for greet and the existing hello test. Security secret scan passed (chk-002). Lint and type check: none in project facts.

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

- a52a419 Add greet(name) function with a unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
