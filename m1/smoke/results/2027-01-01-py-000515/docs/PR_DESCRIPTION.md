# Add greet(name) returning hello name with unit test

## Ticket

n/a

## Summary

Adds greet(name) to src/sample_app/__init__.py, returning hello followed by the name, and tests/test_greet.py with one unit test. Design LLD-000001 approved. Security review SEC-000001 passed. QA clearance QA-000001 passed.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

pytest on the staged tree: 2 passed, including test_greet. Check runs chk-004 and chk-005.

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

- 322f0c8 Add greet(name) returning hello name with unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
