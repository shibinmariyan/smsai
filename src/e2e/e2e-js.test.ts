// M1 exit (plan section 11), JS/TS half: the section 2 flow on the small tier, on a sample project with node:test scripts.
import { test } from "node:test";
import { smallTier } from "./flow.ts";
import { JS_CHANGE, JS_SAMPLE } from "./samples.ts";

test("end to end, small tier, JS sample (package.json scripts, node:test)", async () => {
  await smallTier({
    label: "js",
    files: JS_SAMPLE,
    stack: "(JavaScript|TypeScript)",
    testCommand: ["npm", "run", "test"],
    securityCommand: ["npm", "run", "lint"],
    change: JS_CHANGE,
    folders: ["src/**", "test/**"],
  });
});
