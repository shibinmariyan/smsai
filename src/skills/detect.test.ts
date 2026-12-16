import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "../test-support/tmp.ts";
import { indexProject } from "../init/files.ts";
import { scanProject } from "../init/scan.ts";
import { SAMPLE_PROJECT } from "../commands/fixture.ts";
import {
  PROCESS_SKILLS, detectPlatformTargets, loadCatalog, parseMajor, suggestSkills, versionFlagsFor, writtenForMajors, readDependencyVersions,
  type Suggestions,
} from "./index.ts";

const SHIPPED = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "templates", "skills");
const catalog = loadCatalog(SHIPPED);

function project(files: Record<string, string>): string {
  const dir = tempDir();
  for (const [k, v] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, k)), { recursive: true });
    writeFileSync(join(dir, k), v);
  }
  return dir;
}
const suggest = (files: Record<string, string>): Suggestions => {
  const dir = project(files);
  const index = indexProject(dir);
  const facts = scanProject({ root: dir, index });
  return suggestSkills({ facts, factsSha256: "f".repeat(64), files: index.files, read: (r) => { try { return readFileSync(join(dir, r), "utf8"); } catch { return null; } }, skills: catalog });
};
const names = (s: Suggestions): string[] => s.suggested.map((x) => x.skill);

const PY = {
  "pyproject.toml": '[project]\nname = "api"\nversion = "1.0.0"\ndependencies = ["fastapi==0.115.0", "sqlalchemy>=2.0"]\n',
  "app/main.py": "print('x')\n",
  "Dockerfile": "FROM python:3.12\n",
  ".github/workflows/ci.yml": "on: push\n",
};
const JS = {
  ...SAMPLE_PROJECT,
  "tsconfig.json": "{}\n",
  "package.json": JSON.stringify({ name: "web", dependencies: { react: "^18.2.0", electron: "^30.0.0", express: "workspace:*" } }),
};

test("process skills in the constant exist in the catalog and are never suggested", () => {
  for (const p of PROCESS_SKILLS) assert.ok(catalog.some((s) => s.name === p), p);
  const s = suggest(JS);
  for (const p of PROCESS_SKILLS) assert.ok(!names(s).includes(p), p);
});

test("S3: a Python project suggests stack-python, infra-containers and infra-ci-cd, and no JS/TS skill", () => {
  const s = suggest(PY);
  assert.deepEqual(names(s), ["infra-ci-cd", "infra-containers", "stack-python"]);
  assert.deepEqual(s.noStackSkill, []);
  assert.match(s.suggested.find((x) => x.skill === "stack-python")!.reason, /pyproject\.toml|Python/);
  assert.match(s.hash, /^[0-9a-f]{64}$/);
});

test("S3: a JS/TS project suggests stack-js-ts and desktop-architecture for an Electron target", () => {
  const s = suggest(JS);
  assert.ok(names(s).includes("stack-js-ts"));
  assert.ok(!names(s).includes("stack-python"));
  assert.deepEqual(s.targets.map((t) => [t.package, t.kind, t.platform]), [[".", "desktop", "electron"]]);
  assert.ok(names(s).includes("desktop-architecture"));
});

test("R42: a Go project reports 'no stack skill for Go' and suggests no stack skill", () => {
  const s = suggest({ "go.mod": "module x\n", "main.go": "package main\n" });
  assert.deepEqual(s.noStackSkill.map((n) => n.message), ["no stack skill for Go"]);
  assert.ok(!names(s).some((n) => n.startsWith("stack-")));
});

test("repo-strategy is suggested from a workspace tool fact; topics with no signal are listed as not detectable", () => {
  const s = suggest({ "package.json": '{"name":"m","workspaces":["a"]}', "pnpm-workspace.yaml": "packages: []\n" });
  assert.ok(names(s).includes("repo-strategy"));
  assert.ok(s.notDetectable.includes("architecture-styles"));
  assert.ok(!s.notDetectable.includes("repo-strategy"));
});

test("R40: desktop and mobile targets from the signals the plan names, one target per platform", () => {
  const files = [
    "app/package.json", "tauri-app/src-tauri/tauri.conf.json", "wpf/App.csproj", "maui/App.csproj", "pkg/Package.swift", "x/App.xcodeproj/project.pbxproj",
    "fl/pubspec.yaml", "fl/windows/runner.cpp", "fl/ios/Runner.m", "fl/android/app.kt", "jfx/build.gradle", "cd/build.gradle.kts",
  ];
  const content: Record<string, string> = {
    "app/package.json": '{"devDependencies":{"electron":"^30"}}',
    "wpf/App.csproj": "<Project><PropertyGroup><UseWPF>true</UseWPF></PropertyGroup></Project>",
    "maui/App.csproj": "<Project><PropertyGroup><UseMaui>true</UseMaui><TargetFrameworks>net8.0-android;net8.0-windows10.0.19041.0</TargetFrameworks></PropertyGroup></Project>",
    "pkg/Package.swift": "let p = Package(platforms: [.macOS(.v13), .iOS(.v16)])",
    "x/App.xcodeproj/project.pbxproj": "SDKROOT = macosx;\nSDKROOT = iphoneos;\n",
    "jfx/build.gradle": "plugins { id 'org.openjfx.javafxplugin' }",
    "cd/build.gradle.kts": 'plugins { id("org.jetbrains.compose") }\ncompose.desktop { }',
  };
  const t = detectPlatformTargets(files, (r) => content[r] ?? null).map((x) => `${x.package}:${x.kind}:${x.platform}`).sort();
  assert.deepEqual(t, [
    "app:desktop:electron", "cd:desktop:compose-desktop", "fl:mobile:android", "fl:mobile:ios", "fl:desktop:windows", "jfx:desktop:javafx",
    "maui:desktop:windows", "pkg:desktop:macos", "pkg:mobile:ios", "tauri-app:desktop:tauri", "wpf:desktop:windows", "x:desktop:macos", "x:mobile:ios",
  ].sort());
  // a web-only project has no target and no desktop skill
  assert.deepEqual(detectPlatformTargets(["package.json"], () => '{"dependencies":{"react":"18"}}'), []);
});

test("parseMajor reads pins and caret/tilde ranges only", () => {
  const cases: Array<[string | null, number | null]> = [["^18.2.0", 18], ["~5.1", 5], ["18", 18], ["==0.115.0", 0], ["~=3.2", 3], ["v2.x", 2], [">=2.0", null], ["^18 || ^19", null], ["*", null], ["latest", null], ["workspace:*", null], [null, null]];
  for (const [input, want] of cases) assert.equal(parseMajor(input), want, String(input));
});

test("writtenForMajors reads the majors the reference names", () => {
  assert.deepEqual(writtenForMajors("React 18/19; reviewed", "React"), [18, 19]);
  assert.deepEqual(writtenForMajors("Angular 17-19 (standalone)", "Angular"), [17, 18, 19]);
  assert.deepEqual(writtenForMajors("Node 20/22 LTS, Express 4 and 5; reviewed", "Express"), [4, 5]);
  assert.deepEqual(writtenForMajors("Django 5.x (5.2 LTS)", "Django"), [5]);
  assert.equal(writtenForMajors("Electron current stable", "Electron"), null);
});

test("rule 6: a reference for an older major is flagged; unreadable versions say unknown; a current or older project is silent", () => {
  const flags = (deps: Record<string, string>, extra: Record<string, string> = {}): ReturnType<typeof versionFlagsFor> => {
    const files = ["package.json", ...(extra["requirements.txt"] ? ["requirements.txt"] : [])];
    const v = readDependencyVersions(files, (r) => (r === "package.json" ? JSON.stringify({ dependencies: deps }) : extra[r] ?? null));
    return versionFlagsFor(catalog.filter((s) => s.name === "stack-js-ts" || s.name === "stack-python"), v);
  };
  const react = (f: ReturnType<typeof flags>) => f.filter((x) => x.reference === "react");
  assert.equal(react(flags({ react: "^20.0.0" }))[0]?.status, "reference-older");
  assert.match(react(flags({ react: "^20.0.0" }))[0]!.message, /written for React 18\/19; the project declares 20/);
  assert.deepEqual(react(flags({ react: "^19.0.0" })), []);
  assert.deepEqual(react(flags({ react: "^17.0.0" })), []);
  assert.equal(react(flags({ react: ">=18" }))[0]?.status, "unknown");
  assert.deepEqual(flags({ lodash: "4" }), [], "a framework the project does not use is not mentioned");
  // electron's written_for names no major: unknown when the project uses it
  assert.equal(flags({ electron: "^30" }).find((x) => x.reference === "electron")?.status, "unknown");
  // Python: a pin counts, a lower bound does not
  assert.equal(flags({}, { "requirements.txt": "django==6.0\n" }).find((x) => x.reference === "django")?.status, "reference-older");
  assert.equal(flags({}, { "requirements.txt": "django>=5\n" }).find((x) => x.reference === "django")?.status, "unknown");
});
