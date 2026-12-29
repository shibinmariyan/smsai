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
//   node tools/cut-release.mjs --version 1.0.0                    # main moves too when this is the newest stable version
//   node tools/cut-release.mjs --version 1.0.0 --dry-run          # list what the snapshot would hold, write nothing
// Options: --from <ref> (default dev)  --branch <name> (default release/<major>.x)  --no-main (never move main)
// main shows the newest release: it moves for a stable version higher than every stable tag, and for a pre-release
// only while no stable version exists (before 1.0.0). A fix on an older line (1.1.1 after 2.0.0) leaves it alone.
import { execFileSync } from "node:child_process";
import { parseArgs } from "node:util";

/** The product: what users get on a release branch. Everything else (plan, probes, smoke results, tools) stays on dev. */
export const PRODUCT = [
  /^src\//,
  /^templates\//,
  /^\.github\/(workflows|ISSUE_TEMPLATE)\//,   // issue templates show only from the default branch (main)
  /^docs\/demo\.gif$/,   // the README demo, served from main (not in the npm package: package.json "files")
  /^(README\.md|LICENSE|CHANGELOG\.md|SECURITY\.md|package\.json|package-lock\.json|tsconfig\.json|tsconfig\.build\.json|\.gitignore)$/,
];
const REPO_URL = "https://github.com/shibinmariyan/smsai";

const { values } = parseArgs({
  options: {
    version: { type: "string" }, from: { type: "string", default: "dev" }, branch: { type: "string" },
    "no-main": { type: "boolean", default: false }, "dry-run": { type: "boolean", default: false },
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
const parse = (v) => { const x = /^v?(\d+)\.(\d+)\.(\d+)(?:-(.+))?$/.exec(v); return x ? { n: [+x[1], +x[2], +x[3]], pre: x[4] ?? null } : null; };
const cmp = (a, b) => {
  for (let i = 0; i < 3; i++) if (a.n[i] !== b.n[i]) return a.n[i] - b.n[i];
  if (a.pre === b.pre) return 0;
  if (a.pre === null) return 1;
  if (b.pre === null) return -1;
  return a.pre.localeCompare(b.pre, "en", { numeric: true });
};
const me = parse(version);
// Only this project's releases count: tags on a release/* branch (a clone may carry unrelated older tags).
const lineRefs = git(["for-each-ref", "--format=%(refname)", "refs/heads/release/"]).split("\n").filter(Boolean);
const released = new Set(lineRefs.flatMap((ref) => git(["tag", "-l", "v*", "--merged", ref]).split("\n").filter(Boolean)));
const stableTags = [...released].filter((t) => t !== tag).map(parse).filter((x) => x && x.pre === null);
const newest = me.pre === null ? stableTags.every((t) => cmp(me, t) > 0) : stableTags.length === 0;
if (!values["no-main"] && newest) {
  const mainSha = tryGit(["rev-parse", "--verify", "refs/heads/main"]);
  let target = commit;
  // main only ever moves forward: when it changes line (2.0.0 after 1.x), a merge commit with this release's tree joins them.
  if (mainSha && tryGit(["merge-base", "--is-ancestor", mainSha, commit]) === null) {
    target = git(["commit-tree", tree, "-p", mainSha, "-p", commit, "-F", "-"], `main: ${tag}\n\nmain now shows ${branch} (${version}).\n`);
  }
  git(["update-ref", "refs/heads/main", target, ...(mainSha ? [mainSha] : [])]);
  moved.push("main");
} else if (!newest) {
  console.log(`main left alone: ${version} is not the newest release`);
}

console.log(`cut ${tag}: ${commit.slice(0, 12)} on ${moved.join(" and ")} (${kept.length} files; ${dropped} development files left out)`);
console.log(`nothing was pushed. Next:`);
console.log(`  1. git push origin ${moved.join(" ")} ${tag}`);
console.log(`  2. on GitHub, create a release from ${tag}${me.pre ? ' (tick "pre-release")' : ""} and click Publish:`);
console.log(`     that runs release.yml, which tests and publishes ${version} to npm (pushing the tag alone publishes nothing)`);
