# Add greet function returning hello name with unit test

## Ticket

n/a

## Summary

Adds greet name to sample_app, returning the string hello followed by the name, and raises TypeError on non-string input as accepted in LLD-000001 assumption A-001. Adds tests/test_greet.py with two tests covering T-0001 AC1 and AC2.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

smsai check pytest passed with 3 tests in QA run chk-004. Security review SEC-000001 passed on the same staged tree. Lint and type check are not in the project facts and were not run.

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

- 155ebe3 Add greet function returning hello name with unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
