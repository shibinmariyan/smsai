# Add greet function with unit test

## Ticket

n/a

## Summary

Adds greet(name) in src/sample_app/__init__.py returning hello NAME, with one unit test in tests/test_greet.py. Covers T-0001 criteria AC1 and AC2. LLD-000001 approved with assumptions A-001 and A-002 accepted.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

pytest 2 of 2 passed on the staged tree (QA run chk-005). Security review SEC-000001 passed. Lint and type check are not in the project facts.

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

- 621726d Add greet function with unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
