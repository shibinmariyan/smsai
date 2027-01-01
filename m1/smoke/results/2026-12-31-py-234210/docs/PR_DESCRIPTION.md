# Add greet(name) returning hello NAME with a unit test

## Ticket

n/a

## Summary

Adds greet(name) in src/sample_app/__init__.py that returns hello NAME, and tests/test_greet.py with a unit test for it. Task T-0001.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

Unit test tests/test_greet.py run with pytest by the developer, the Security Reviewer and the QA Engineer.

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

- 8b3c2b3 Add greet(name) returning hello NAME with a unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
