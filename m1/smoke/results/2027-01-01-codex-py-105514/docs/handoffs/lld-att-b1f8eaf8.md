# LLD stage handoff

## Done

Created `docs/lld/LLD-000001.md` for task T-0001. The design adds the smallest package-level `greet(name: str) -> str` implementation beside the existing `hello()` function and plans one focused pytest unit test for the exact output.

## Evidence

- Existing package function: `src/sample_app/__init__.py:1-2`.
- Existing pytest style: `tests/test_hello.py:1-5`.
- Pytest discovery and source path: `pyproject.toml:5-7`.

## Next stage

Developer should implement the two named symbols/test changes while preserving `hello()` and the existing pytest configuration.
