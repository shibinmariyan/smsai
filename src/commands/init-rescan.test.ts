// A plain `init --scan` on confirmed facts is refused: it would rewrite facts.json and void the user's confirmation
// (OpenCode smoke 2026-12-22). `--refresh` keeps the confirmation while the facts are unchanged.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture, SAMPLE_PROJECT } from "./fixture.ts";
import { must } from "./g2-support.ts";

test("init --scan after init --confirm is refused and the facts stay confirmed; --refresh keeps them confirmed", async () => {
  const fx = fixture(SAMPLE_PROJECT);
  must(await fx.cli("setup"));
  must(await fx.cli("init", "--scan"));
  const hash = (await fx.json<{ sha256: string }>("init", "--scan")).sha256;
  must(await fx.cli("init", "--confirm", "--hash", hash));
  const again = await fx.cli("init", "--scan");
  assert.equal(again.code, 1);
  assert.match(again.out, /already confirmed; a new scan would discard them.*init --refresh/);
  assert.doesNotMatch(must(await fx.cli("status")), /not initialised/);
  must(await fx.cli("init", "--refresh"));
  assert.doesNotMatch(must(await fx.cli("status")), /not initialised/);
});
