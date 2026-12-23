# Handoff: lld, attempt att-93dd6acb (T-0001)

## Done
- Wrote LLD-000001 at `docs/lld/LLD-000001.md`, covering scope, criteria AC-1 to AC-3, the file and signature for `greet(name: str) -> str`, error behaviour, what must not change, and planned tests.
- No application code or tests written.

## Evidence (observed)
- `src/sample_app/__init__.py:1-2`: only `hello()` exists; `greet` is new.
- `tests/test_hello.py:1-5`: sibling test pattern.
- `pyproject.toml:6-8`: pytest `testpaths` and `pythonpath = ["src"]`, confirmed.
- No `smsai check` run was made; this is a design stage. `check_runs` is empty.

## Assumptions (not evidence)
- A-001: no validation or escaping of `name` (from the approved plan).
- A-002: pytest is the runner; the exact check command is not in `.smsai/facts-confirmed.json`.
- A-003: Developer 1 owns T-0001; the Lead assigns it.

## Open items
- The request's printed input hash was not in my inputs, so the record lists only the plan input (`plan:T-0001`). The runner decides whether that is enough.
- The user must accept A-001 and A-002 when approving the LLD.

## Next stage needs
- Approval of LLD-000001 by the user.
- The owner of T-0001 (Lead).
- The check command for pytest, confirmed or corrected.
