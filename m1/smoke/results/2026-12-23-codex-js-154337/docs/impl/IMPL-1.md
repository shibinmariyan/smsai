---json
{
  "id": "IMPL-1",
  "lld": "docs/lld/LLD-000001.md",
  "task": "T-0001"
}
---

# IMPL-1 implementation status

## Status

Done.

## Implementation

- Added the named `greet(name)` export with direct template-literal interpolation in `src/index.js`.
- Added a unit test covering C-1 in `test/index.test.js`, while preserving the existing `hello` export and test.

## Verification

- `npm run test`: passed, observed check run `chk-001`.
- `npm run lint`: passed, observed check run `chk-002`.

## Criteria

- C-1: implemented in `src/index.js` and covered by the `greet` unit test.
- C-2: implemented by the added unit test in the existing Node test module.

## Decisions and limitations

- Followed approved LLD decisions A-001 and A-002: direct JavaScript interpolation, with no additional validation or custom errors.
