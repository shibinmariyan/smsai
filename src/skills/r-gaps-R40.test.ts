// R40: "Desktop and mobile targets get the right skills and references."
// Plan test: "Scan fixtures for Electron, WPF, a macOS and iOS Xcode project, Flutter with desktop folders and Compose Desktop: each
// target is recorded, `desktop-architecture` is offered for desktop targets, and an agent on a desktop task opens no mobile or
// web-only references."
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { detectPlatformTargets, loadCatalog, suggestSkills } from "./index.ts";

const SHIPPED = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "templates", "skills");
const catalog = loadCatalog(SHIPPED);

interface Fixture { files: string[]; content: Record<string, string>; desktop: string[]; mobile: string[] }
const FIXTURES: Record<string, Fixture> = {
  electron: { files: ["package.json"], content: { "package.json": '{"devDependencies":{"electron":"^30"}}' }, desktop: ["electron"], mobile: [] },
  wpf: { files: ["App.csproj"], content: { "App.csproj": "<Project><PropertyGroup><UseWPF>true</UseWPF></PropertyGroup></Project>" }, desktop: ["windows"], mobile: [] },
  "xcode macOS and iOS": { files: ["App.xcodeproj/project.pbxproj"], content: { "App.xcodeproj/project.pbxproj": "SDKROOT = macosx;\nSDKROOT = iphoneos;\n" }, desktop: ["macos"], mobile: ["ios"] },
  "flutter with desktop folders": { files: ["pubspec.yaml", "windows/runner.cpp", "ios/Runner.m", "android/app.kt"], content: {}, desktop: ["windows"], mobile: ["android", "ios"] },
  "compose desktop": { files: ["build.gradle.kts"], content: { "build.gradle.kts": 'plugins { id("org.jetbrains.compose") }\ncompose.desktop { }' }, desktop: ["compose-desktop"], mobile: [] },
};

for (const [name, f] of Object.entries(FIXTURES)) {
  test(`R40: ${name}: each target is recorded and desktop-architecture is offered`, () => {
    const read = (r: string): string | null => f.content[r] ?? null;
    const targets = detectPlatformTargets(f.files, read);
    assert.deepEqual(targets.filter((t) => t.kind === "desktop").map((t) => t.platform).sort(), [...f.desktop].sort());
    assert.deepEqual(targets.filter((t) => t.kind === "mobile").map((t) => t.platform).sort(), [...f.mobile].sort());
    const s = suggestSkills({ facts: {}, factsSha256: "f".repeat(64), files: f.files, read, skills: catalog });
    assert.ok(s.suggested.some((x) => x.skill === "desktop-architecture"), "desktop-architecture is not offered");
    if (f.mobile.length === 0) assert.ok(!s.suggested.some((x) => x.skill === "mobile-architecture" || x.skill.startsWith("web-")), `mobile or web skill offered: ${s.suggested.map((x) => x.skill)}`);
  });
}

test("R40: a desktop task is not given mobile or web-only references: desktop-architecture lists none and names no such skill", () => {
  const skill = catalog.find((s) => s.name === "desktop-architecture")!;
  assert.deepEqual(skill.references, []);
  const text = readFileSync(join(SHIPPED, "desktop-architecture", "SKILL.md"), "utf8");
  for (const other of catalog.map((s) => s.name).filter((n) => n === "mobile-architecture" || n.startsWith("web-"))) assert.ok(!text.includes(other), `names ${other}`);
});
