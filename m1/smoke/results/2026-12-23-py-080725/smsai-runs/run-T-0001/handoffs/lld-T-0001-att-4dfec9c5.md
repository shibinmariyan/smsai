# Handoff: lld, attempt att-4dfec9c5

## Done
- Wrote LLD-000001 (`docs/lld/LLD-000001.md`) for T-0001: add `greet(name: str) -> str` returning `'hello ' + name`.
- Criteria C-1 (greet returns 'hello world' for 'world') and C-2 (existing hello() unchanged) are listed under Planned tests.

## Evidence
- Existing code read: `src/sample_app/__init__.py:1-2`, `tests/test_hello.py:4-5` (observed).
- No `smsai check` run was made; this stage writes a design document only.

## Open items
- None. Error behaviour is the simplest option (no special-casing), recorded as D-1.

## Next stage
- Implementation (dev-1) follows LLD-000001: edit `src/sample_app/__init__.py` and `tests/test_hello.py` only.
