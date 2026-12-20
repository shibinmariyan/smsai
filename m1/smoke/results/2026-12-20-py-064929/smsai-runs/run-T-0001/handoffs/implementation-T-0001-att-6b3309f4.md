# Handoff: implementation, att-6b3309f4 (T-0001, LLD-000001)

## Done

- `greet(name: str) -> str` added after `hello` in `src/sample_app/__init__.py:5-6`, returning `'hello ' + name`. `hello()` is unchanged (`:1-2`).
- `tests/test_hello.py`: import gains `greet` (`:1`); `test_greet` with `# covers: AC-1` asserts `greet('world') == 'hello world'` (`:8-10`). The existing `test_hello` is unchanged (`:4-5`).
- IMPL file: `docs/impl/IMPL-000001.md`.

## Evidence

- `smsai check --run run-T-0001 -- pytest`: check run `chk-001` passed, 2 tests collected and passed.
- AC-1 is covered by `test_greet`; AC-2 by the existing `test_hello`. Both ran in `chk-001`.

## Open items

- Lint and type check: no command is confirmed in `.smsai/facts.json`, so they were not run.
- AC-2 has no `covers:` marker because the existing test was not edited.
- `greet` does not reject non-`str` input, as the LLD's Risks state.

## Deviations

None. No design-change request.

## Next stage

Security review and QA read the staged tree; the design says nothing further for this developer.
