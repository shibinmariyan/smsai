# Add greet(name) returning hello followed by name

## Ticket

n/a

## Summary

Adds greet(name) to src/sample_app/__init__.py, returning hello followed by name with one space. Adds tests/test_greet.py. Covers T-0001.AC1 and T-0001.AC2. LLD-000001, IMPL-000001, SEC-000001 and QA-000001 document the change.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

smsai check -- pytest: 3 collected, 3 passed, including the existing test_hello. Security secret scan clean. Lint and type check not in project facts.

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

- 88b0a98 Add greet(name) returning hello followed by name

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
