# Add greet function returning hello NAME with unit test

## Ticket

n/a

## Summary

Adds greet(name) to src/sample_app returning hello followed by name, with tests/test_greet.py covering T-0001.AC1 and T-0001.AC2. Design LLD-000001, security review SEC-000001, QA QA-000001.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

smsai check -- pytest passed with 2 tests on the staged tree (QA clearance for tree e0ff61a5).

## Notes for reviewer

Local trial merge into main: clean (a local check; the remote may have moved).

## File changes

7 file(s) changed:

- `docs/impl/IMPL-000001.md` (added)
- `docs/impl/IMPL-000002.md` (added)
- `docs/lld/LLD-000001.md` (added)
- `docs/qa/QA-000001.md` (added)
- `docs/security/SEC-000001.md` (added)
- `src/sample_app/__init__.py` (modified)
- `tests/test_greet.py` (added)

## Commits

- 8e7e623 Add greet function returning hello NAME with unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
