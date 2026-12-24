# Add greet(name) with unit test

## Ticket

n/a

## Summary

Adds greet(name) to src/sample_app/__init__.py returning f'hello {name}', plus test_greet in tests/test_hello.py. Existing hello() and its test are unchanged.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

smsai check -- pytest passed (2 collected, 2 passed, chk-005); secret scan passed (chk-003); security review and QA passed on the staged tree.

## Notes for reviewer

Local trial merge into main: clean (a local check; the remote may have moved).

## File changes

6 file(s) changed:

- `docs/impl/IMPL-000001.md` (added)
- `docs/lld/LLD-000001.md` (added)
- `docs/qa/QA-000001.md` (added)
- `docs/security/SEC-000001.md` (added)
- `src/sample_app/__init__.py` (modified)
- `tests/test_hello.py` (modified)

## Commits

- 2120dcc Add greet(name) with unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
