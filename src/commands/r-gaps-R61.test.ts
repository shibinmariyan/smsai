// R61: "No assumption or second-hand claim counts as evidence."
// Plan test (the missing case): "a version claim with no lockfile or documentation source is listed as an assumption in the approval view."
import { test } from "node:test";
import assert from "node:assert/strict";
import { serializeDocument } from "../docs/frontmatter.ts";
import { must, stageAndHandoff, started } from "./g2-support.ts";

const PATH = "docs/lld/LLD-000001.md";

async function lldWith(body: string, files: Record<string, string> = {}): Promise<string> {
  const { fx } = await started("small");
  for (const [k, v] of Object.entries(files)) fx.write(k, v);
  fx.write(PATH, serializeDocument({ id: "LLD-000001" }, body));
  must(await stageAndHandoff(fx, "lld", { changed_paths: [PATH], produced: [{ kind: "lld", path: PATH }] }) as never);
  return must(await fx.cli("approval-view", "LLD-000001"));
}

test("R61: a version claim with no lockfile or documentation source is listed as an assumption in the approval view", { todo: "R61: the approval view lists only assumptions the author declared in front matter (`[declared open]`); a body claim 'uses React 19' with no lockfile or doc source is not detected or listed" }, async () => {
  const view = await lldWith("# LLD\n\n## Decisions\n\n- Uses React 19 and Express 5 for the new page.\n");
  assert.match(view, /Assumptions \(R61/);
  assert.match(view.slice(view.indexOf("Assumptions (R61")), /React 19/);
});

test("R61: the same claim next to a package.json declaring the version leaves the assumptions empty", async () => {
  const view = await lldWith("# LLD\n\n## Decisions\n\n- Uses React 19 for the new page.\n", { "package.json": JSON.stringify({ name: "x", dependencies: { react: "^19.0.0" } }) });
  assert.match(view.slice(view.indexOf("Assumptions (R61")), /\(none declared\)/);
});
