// The standard tier through the real CLI on the JS sample: BRD, TDD (implementation tasks), LLD, test spec, each approved by the user.
import { test } from "node:test";
import { JS_COVERED_CHANGE, JS_SAMPLE } from "./samples.ts";
import { standardTier } from "./standard-flow.ts";

test("end to end, standard tier, JS sample (BRD, TDD, LLD task rows, test spec)", async () => {
  await standardTier({
    label: "js",
    files: JS_SAMPLE,
    stack: "(JavaScript|TypeScript)",
    testCommand: ["npm", "run", "test"],
    securityCommand: ["npm", "run", "lint"],
    change: JS_COVERED_CHANGE,
    folders: ["src/**", "test/**"],
  });
});
