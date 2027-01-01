# LLD handoff

## What was done

Wrote `docs/lld/LLD-000001.md` for Implementation task 1, owned by Developer 1. The design places `greet_name(name: str) -> str` in the existing `sample_app` module and specifies the exact-result pytest unit test.

## Evidence

- `chk-001`: `pytest` passed with the existing test suite before implementation.
- Existing module and test conventions are cited in `docs/lld/LLD-000001.md:39-40`.

## Open items

Developer 1 must implement the function and unit test described by the LLD. No open architecture questions remain.

## Next stage needs

Use `docs/lld/LLD-000001.md` as the implementation contract. Preserve the existing `hello` behavior and pytest configuration.
