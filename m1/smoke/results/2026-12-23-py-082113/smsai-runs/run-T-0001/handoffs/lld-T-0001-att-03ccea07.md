# LLD handoff, attempt att-03ccea07 (task T-0001)

## Done
- Wrote `docs/lld/LLD-000001.md` for the small-tier task: add `greet(name)` to `src/sample_app/__init__.py`, returning `'hello <name>'`, with a unit test in `tests/test_greet.py` asserting `greet("world") == "hello world"`.
- The LLD states the signature, return shape, the no-special-handling rule for non-string names, the files to change, and what must not change (`hello()` at `src/sample_app/__init__.py:1-2` and `tests/test_hello.py:1-5`).

## Evidence
- Observed: `src/sample_app/__init__.py:1-2` defines `hello()` returning `'hello'`; `tests/test_hello.py:1-5` imports `hello` from `sample_app` and tests it. Both were read for this LLD.
- No `smsai check` run was made; this stage changes no code, so none is relied on.
- Assumption A-001: the request text is the full requirement, because the small tier has no BRD.

## Open items
- Input hash for `request:T-0001` was not available to me. The record carries `unknown` for it; the Lead needs to supply the value printed by `smsai stage start`.
- [UNKNOWN] whether the project's test runner discovers `tests/test_greet.py` automatically. The developer checks it with the confirmed test command.

## Next stage
- Developer 1 implements the LLD (implementation stage) and runs the confirmed check commands.
