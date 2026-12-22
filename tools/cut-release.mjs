#!/usr/bin/env node
// Cut a release (plan decision V7, branch model "option 2"): take the committed tree of `dev`, keep only the product files
// (an allowlist, so a new development file never reaches a release by accident), set the version and the npm metadata
// in package.json, and commit the result as a snapshot on the release line's branch, with an annotated tag.
// The release branches share no history with `dev`; a fix made on a release branch is cherry-picked back to `dev`.
//
// It only writes local refs: it never pushes, publishes or touches the working tree. It prints the push command.
//
// Usage (from the repository root, on a clean tree):
//   node tools/cut-release.mjs --version 1.0.0-beta.1             # branch release/1.x, tag v1.0.0-beta.1
//   node tools/cut-release.mjs --version 1.0.0 --main             # also move main to this release (the newest line)
//   node tools/cut-release.mjs --version 1.0.0 --dry-run          # list what the snapshot would hold, write nothing
// Options: --from <ref> (default dev)  --branch <name> (default release/<major>.x)
import { execFileSync } from "node:child_process";
import { parseArgs } from "node:util";

/** The product: what users get on a release branch. Everything else (plan, probes, smoke results, tools) stays on dev. */
export const PRODUCT = [
  /^src\//,
  /^templates\//,
  /^\.github\/workflows\//,
  /^(README\.md|LICENSE|CHANGELOG\.md|package\.json|package-lock\.json|tsconfig\.json|tsconfig\.build\.json|\.gitignore)$/,
];
const REPO_URL = "https://github.com/shibinmariyan/smsai";

const { values } = parseArgs({
  options: {
    version: { type: "string" }, from: { type: "string", default: "dev" }, branch: { type: "string" },
    main: { type: "boolean", default: false }, "dry-run": { type: "boolean", default: false },
  },
});
const fail = (m) => { console.error(`cut-release: ${m}`); process.exit(1); };
const git = (args, input) => execFileSync("git", args, { encoding: "utf8", input, stdio: ["pipe", "pipe", "pipe"] }).trim();
const tryGit = (args) => { try { return git(args); } catch { return null; } };

const version = values.version ?? fail("--version is required (for example 1.0.0-beta.1)");
const m = /^(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?$/.exec(version) ?? fail(`"${version}" is not a semantic version`);
const major = m[1];
const branch = values.branch ?? `release/${major}.x`;
const tag = `v${version}`;
const from = values.from;

if (git(["status", "--porcelain", "--untracked-files=no"]) !== "") fail("the working tree has uncommitted changes to tracked files; commit them on dev first");
const fromSha = tryGit(["rev-parse", "--verify", `${from}^{commit}`]) ?? fail(`no branch or commit "${from}"`);
if (tryGit(["rev-parse", "--verify", `refs/tags/${tag}`])) fail(`tag ${tag} already exists: a version is never cut twice`);

// The snapshot's entries: the product files of `from`, as they are committed there.
const entries = git(["ls-tree", "-r", "--full-tree", fromSha]).split("\n").filter(Boolean).map((l) => {
  const [meta, path] = l.split("\t");
  const [mode, type, sha] = meta.split(" ");
  return { mode, type, sha, path };
});
const kept = entries.filter((e) => PRODUCT.some((re) => re.test(e.path)));
const dropped = entries.length - kept.length;
if (!kept.some((e) => e.path === "package.json")) fail(`${from} has no package.json`);

// package.json for the release: the version, publishable, and npm metadata that points at this line's branch.
const pkgEntry = kept.find((e) => e.path === "package.json");
const pkg = JSON.parse(git(["cat-file", "blob", pkgEntry.sha]));
delete pkg.private;
pkg.version = version;
pkg.repository = { type: "git", url: `git+${REPO_URL}.git` };
pkg.homepage = `${REPO_URL}/tree/${branch}#readme`;
pkg.bugs = { url: `${REPO_URL}/issues` };
const pkgText = JSON.stringify(pkg, null, 2) + "\n";

if (values["dry-run"]) {
  console.log(`snapshot of ${from} (${fromSha.slice(0, 12)}) for ${tag} on ${branch}: ${kept.length} files kept, ${dropped} development files left out`);
  const tops = [...new Set(kept.map((e) => e.path.split("/")[0]))].sort();
  console.log(`top level: ${tops.join(", ")}`);
  console.log(`package.json: version ${pkg.version}, homepage ${pkg.homepage}`);
  process.exit(0);
}

// Build the tree in a private index, so the working tree and the real index are never touched.
const env = { ...process.env, GIT_INDEX_FILE: `${git(["rev-parse", "--git-dir"])}/cut-release.index` };
const gitIdx = (args, input) => execFileSync("git", args, { encoding: "utf8", input, env, stdio: ["pipe", "pipe", "pipe"] }).trim();
gitIdx(["read-tree", "--empty"]);
const pkgSha = git(["hash-object", "-w", "--stdin"], pkgText);
const lines = kept.map((e) => `${e.mode} ${e.path === "package.json" ? pkgSha : e.sha}\t${e.path}`).join("\n") + "\n";
gitIdx(["update-index", "--index-info"], lines);
const tree = gitIdx(["write-tree"]);
execFileSync("rm", ["-f", env.GIT_INDEX_FILE]);

const parent = tryGit(["rev-parse", "--verify", `refs/heads/${branch}`]);
const message = `Release ${version}\n\nSnapshot of ${from} at ${fromSha} (product files only; the plan, probes and smoke results stay on ${from}).\n`;
const commit = git(["commit-tree", tree, ...(parent ? ["-p", parent] : []), "-F", "-"], message);
git(["update-ref", `refs/heads/${branch}`, commit, ...(parent ? [parent] : [])]);
git(["tag", "-a", tag, commit, "-m", `SMSAI ${version}`]);

const moved = [branch];
if (values.main) {
  const mainSha = tryGit(["rev-parse", "--verify", "refs/heads/main"]);
  // main follows the newest line; it is moved only to a commit that contains its current tip (or created).
  if (mainSha && tryGit(["merge-base", "--is-ancestor", mainSha, commit]) === null) {
    console.error(`cut-release: main (${mainSha.slice(0, 12)}) is not part of ${branch}'s history, so it was left alone; the release is cut.`);
  } else {
    git(["update-ref", "refs/heads/main", commit, ...(mainSha ? [mainSha] : [])]);
    moved.push("main");
  }
}

console.log(`cut ${tag}: ${commit.slice(0, 12)} on ${moved.join(" and ")} (${kept.length} files; ${dropped} development files left out)`);
console.log(`nothing was pushed. To publish (CI tests, publishes to npm and creates the GitHub release from the tag):`);
console.log(`  git push origin ${moved.map((b) => `${b}`).join(" ")} ${tag}`);
