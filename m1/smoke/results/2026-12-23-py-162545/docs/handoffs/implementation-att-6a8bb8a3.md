# Implementation handoff, T-0001, att-6a8bb8a3

Outcome: done.

## Done
- `greet(name)` in `src/sample_app/__init__.py:5-6`, returning `f'hello {name}'` as LLD-000001 specifies. `hello()` is unchanged.
- Unit test `tests/test_greet.py:3-5`, marked `covers: AC-1`.
- IMPL document `docs/impl/IMPL-000001.md` (impl-status), written as the runner named it.

## Evidence
- Check run chk-001: `smsai check -- pytest` passed, 2 tests collected and passed.
- Code and test files are staged by name with `smsai add`; they were not changed in this round.

## Open items
- None.

## Deviations from the LLD
- None.

## Injection flags
- None observed.
