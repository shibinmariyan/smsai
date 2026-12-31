# LLD handoff

## Done

Created `docs/lld/LLD-000001.md` for task T-0001. It specifies the `greet(name)` export in `src/index.js`, the unit test in `test/index.test.js`, the exact output contract, and preservation of the existing `hello` behavior.

## Evidence

- Existing implementation: `src/index.js:1`.
- Existing test conventions: `test/index.test.js:1-7`.
- Package format and confirmed lint/test scripts: `package.json:3-7`.

## Open items

The implementation stage should apply the LLD, then run the required confirmed checks `smsai check -- npm run lint` and `smsai check -- npm run test`.
