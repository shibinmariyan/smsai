# Add greet(name) returning hello NAME with unit test

## Ticket

n/a

## Summary

Adds greet(name) to src/sample_app/__init__.py. It returns hello followed by the name, converted with str, with no validation (assumption A-001 of LLD-000001). Adds tests/test_greet.py. Covers T-0001.AC1 and T-0001.AC2.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

pytest: 2 of 2 passed on the staged tree (chk-005). Security review SEC-000001 passed. QA-000001 passed.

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

- 4a5d251 Add greet(name) returning hello NAME with unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
