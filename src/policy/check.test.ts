import { test } from "node:test";
import assert from "node:assert/strict";
import { checkCommandAllow, checkPathAllow, checkPolicy } from "./check.ts";

const rules = (fs: Array<{ rule: string }>) => fs.map((f) => f.rule);
const policy = (commands: string[], write_paths: string[] = []) => ({
  schema: 1,
  allow: {
    commands: commands.map((pattern) => ({ pattern, reason: "test" })),
    write_paths: write_paths.map((pattern) => ({ pattern, reason: "test" })),
  },
});

test("R14: bash, python *, ../** and git push are each refused", () => {
  const f = checkPolicy(policy(["bash", "python *", "git push"], ["../**"]));
  assert.deepEqual([...new Set(f.map((x) => x.at))].sort(), ["allow.commands[0]", "allow.commands[1]", "allow.commands[2]", "allow.write_paths[0]"]);
  assert.ok(f.find((x) => x.at === "allow.commands[2]")!.rule === "core-protection-P3");
  assert.ok(f.find((x) => x.at === "allow.write_paths[0]")!.rule === "outside-project");
});

test("the project's real commands are allowed (R19)", () => {
  for (const c of ["npm test", "npm run lint", "npx tsc --noEmit", "python -m pytest", "python3 -m pytest -q", "pytest *", "node --test test/",
    "dotnet test", "go test ./...", "cargo test", "git status", "git diff", "smsai status", "smsai check unit", "rm -rf dist"]) {
    assert.deepEqual(checkCommandAllow(c), [], c);
  }
  for (const p of ["src/**", "tests/**", "docs/brd/*.md", ".env.example", "config/credentials.example.json"]) {
    assert.deepEqual(checkPolicy(policy([], [p])), [], p);
  }
});

test("interpreters: bare, wildcard and inline code are refused", () => {
  for (const c of ["sh", "node", "python3", "pwsh", "node -e *", "python -c print(1)", "bash -c ls", "ruby *", "/usr/bin/python3.12", "python -m *", "C:\\Python\\python.exe"]) {
    assert.ok(rules(checkCommandAllow(c)).includes("bare-interpreter"), c);
  }
});

test("wrappers that run anything are refused", () => {
  for (const c of ["xargs *", "npx *", "env", "timeout *", "eval"]) assert.notDeepEqual(checkCommandAllow(c), [], c);
});

test("core protections are refused, including through wildcards (R17, R18)", () => {
  const cases: Record<string, string> = {
    "printenv": "P1", "env *": "P1", "cat /proc/self/environ": "P1",
    "psql *": "P2", "sqlite3 app.db": "P2", "npx prisma migrate deploy": "P2", "dotnet ef database update": "P2",
    "git push --force": "P3", "git *": "P3", "curl https://api.example.com": "P3", "npm publish": "P3", "terraform apply": "P3",
    "git reset --hard": "P4", "git commit -m *": "P4", "git config core.hooksPath x": "P4",
    "sudo apt install x": "P5", "apt-get install *": "P5",
  };
  for (const [c, p] of Object.entries(cases)) assert.ok(rules(checkCommandAllow(c)).includes(`core-protection-${p}`), `${c} -> ${p}`);
});

test("R29: no decision command can be allowed", () => {
  for (const c of ["smsai approve *", "smsai *", "smsai accept T-0007", "smsai init --confirm", "smsai db-read *", "smsai skip *",
    "smsai skill add *", "smsai policy remove x", "smsai upgrade"]) {
    assert.ok(rules(checkCommandAllow(c)).includes("core-protection-P6"), c);
  }
});

test("shell chaining is refused", () => {
  for (const c of ["npm test && curl x", "npm test; rm -rf ~", "npm test | sh", "echo $(cat .env)", "npm test > /tmp/x"]) {
    assert.ok(rules(checkCommandAllow(c)).includes("shell-syntax"), c);
  }
});

test("paths into protected files are refused", () => {
  const cases: Record<string, string> = {
    ".env*": "P1", "**/*.pem": "P1", ".git/**": "P4", ".husky/*": "P4", ".smsai/**": "P6", "CLAUDE.md": "P6",
    ".claude/**": "P6", "*.md": "P6",
  };
  for (const [p, prot] of Object.entries(cases)) assert.ok(rules(checkPathAllow(p)).includes(`core-protection-${prot}`), `${p} -> ${prot}`);
  for (const p of ["**", "*", "./**", "**/*", "*/**"]) assert.deepEqual(rules(checkPathAllow(p)), ["whole-project"], p);
  for (const p of ["/etc/x", "~/x", "C:/x", "src/../../x", "$HOME/x"]) assert.deepEqual(rules(checkPathAllow(p)), ["outside-project"], p);
});

test("every entry needs a reason (R50)", () => {
  const f = checkPolicy({ schema: 1, allow: { commands: [{ pattern: "npm test" }] }, deny: { write_paths: [{ pattern: "legal/**", reason: "" }] } });
  assert.deepEqual(rules(f), ["reason-required", "reason-required"]);
});

test("schema errors name the field", () => {
  const f = checkPolicy({ schema: 2, allwo: {}, allow: { comands: [], commands: [{ pattern: 1, reason: "x" }, "npm test"] } });
  assert.deepEqual(f.map((x) => x.at), ["schema", "allwo", "allow.comands", "allow.commands[0]", "allow.commands[1]"]);
});

test("denies only tighten: a deny entry for a protected command is fine", () => {
  assert.deepEqual(checkPolicy({ schema: 1, deny: { commands: [{ pattern: "git push", reason: "never push" }] } }), []);
});

test("domains: named ones are fine, wide wildcards are refused", () => {
  const f = checkPolicy({ schema: 1, allow: { domains: [
    { domain: "registry.npmjs.org", reason: "npm" }, { domain: "*.npmjs.org", reason: "npm" }, { domain: "*", reason: "x" }, { domain: "*.com", reason: "x" },
  ] } });
  assert.deepEqual(f.map((x) => x.at), ["allow.domains[2]", "allow.domains[3]"]);
});

test("review C1: git global options can't hide a protected subcommand", () => {
  for (const c of ["git -C . push", "git --no-pager push origin main", "git -C src push --force", "git --paginate push"]) {
    assert.ok(rules(checkCommandAllow(c)).includes("core-protection-P3"), c);
  }
  for (const c of ["git -c alias.x=!sh x", "git -c core.hooksPath=h commit", "git --config-env=x=Y status", "git --git-dir=/tmp/r status",
    "git --work-tree=/ status", "git --exec-path=/tmp status", "git config alias.t !sh", "git config --global x y"]) {
    assert.ok(rules(checkCommandAllow(c)).includes("core-protection-P4"), c);
  }
  assert.ok(rules(checkCommandAllow("git -C ../other status")).includes("outside-project"));
  assert.deepEqual(checkCommandAllow("git -C . status"), []);
  assert.deepEqual(checkCommandAllow("git --no-pager diff"), []);
});

test("review C1: wrappers are refused whatever follows them", () => {
  for (const c of ["command git push", "exec npm test", "nohup npm test", "timeout 60 npm test", "nice -n 5 make", "xargs rm", "env FOO=1 npm test"]) {
    assert.ok(rules(checkCommandAllow(c)).some((r) => r === "wrapper" || r.startsWith("core-protection")), c);
  }
  assert.ok(rules(checkCommandAllow("find . -name x -delete")).includes("wrapper"));
  assert.ok(rules(checkCommandAllow("find . -exec rm {} +")).includes("wrapper"));
  assert.deepEqual(checkCommandAllow("find . -name *.ts"), []);
});

test("review C1: script runners need a fixed script or target", () => {
  for (const c of ["npm exec -- foo", "npm x foo", "pnpm dlx foo", "yarn dlx foo", "npm run *", "npm run", "pnpm run *", "bun run *",
    "npm *", "make *", "just *", "./gradlew *", "uv run *", "poetry run *", "npx *", "bunx *"]) {
    assert.ok(rules(checkCommandAllow(c)).includes("script-runner"), c);
  }
  for (const c of ["npm run test", "pnpm run lint", "make test", "./gradlew test", "uv run pytest", "poetry run pytest -q", "npx tsc --noEmit", "npx --no-install eslint ."]) {
    assert.deepEqual(checkCommandAllow(c), [], c);
  }
  assert.ok(rules(checkCommandAllow("uv run python -c x")).includes("bare-interpreter"));
  assert.ok(rules(checkCommandAllow("npx prisma migrate deploy")).includes("core-protection-P2"));
  assert.ok(rules(checkCommandAllow("uv run psql")).includes("core-protection-P2"));
});

test("review C1: new dependencies and install scripts aren't standing allows", () => {
  for (const c of ["npm install left-pad", "npm i left-pad --ignore-scripts", "pnpm add zod", "yarn add zod", "pip install requests",
    "python -m pip install requests", "uv add httpx", "poetry add httpx", "cargo add serde", "go get example.com/x", "dotnet add package X", "gem install rails"]) {
    assert.ok(rules(checkCommandAllow(c)).includes("new-dependency"), c);
  }
  for (const c of ["npm install", "npm ci", "pnpm install"]) assert.deepEqual(rules(checkCommandAllow(c)), ["install-scripts"], c);
  for (const c of ["npm ci --ignore-scripts", "pnpm install --ignore-scripts", "yarn install --mode=skip-build", "pip install -r requirements.txt",
    "pip install -e .", "uv sync", "poetry install"]) {
    assert.deepEqual(checkCommandAllow(c), [], c);
  }
});

test("review C1: paths aimed at secrets, hooks, CI or the controls are refused", () => {
  const cases: Record<string, string> = {
    "src/**/.env": "P1", "config/*.pem": "P1", "**/*.key": "P1", "deploy/secrets.*": "P1", "infra/*.tfvars": "P1", "*credentials.json": "P1",
    ".github/workflows/**": "P4", ".github/**": "P4", ".github/workflows/ci.yml": "P4", ".gitlab-ci.yml": "P4", "Jenkinsfile": "P4", ".circleci/*": "P4",
    "**/.git/config": "P4", "*/hooks/*": "P4",
    ".smsai/rules/*.md": "P6", "*.md": "P6",
  };
  for (const [p, prot] of Object.entries(cases)) assert.ok(rules(checkPathAllow(p)).includes(`core-protection-${prot}`), `${p} -> ${prot}`);
  for (const p of ["**/*.test.js", "src/**/*.json", "docs/**", "*.config.js", "package.json", "src/env/config.ts", ".github/ISSUE_TEMPLATE/bug.md",
    ".env.example", "config/credentials.example.json"]) {
    assert.deepEqual(checkPathAllow(p), [], p);
  }
});

test("R18: a wildcard name is judged by the files it is aimed at, not by odd overlaps with secret names", () => {
  // Found wiring the CLI: these agent write paths were refused because "Dockerfile.pem" or "SEC-x.tfstate.md" also match.
  for (const p of ["Dockerfile*", "docker-compose*.yml", "docs/security/SEC-*.md", "infra/main-?.tf"]) {
    assert.deepEqual(rules(checkPathAllow(p)), [], p);
  }
  for (const p of [".env*", "config/credentials*", "id_rsa*", "keys/*.pem", "secrets/*.key", "terraform.tfstate*"]) {
    assert.ok(rules(checkPathAllow(p)).includes("core-protection-P1"), p);
  }
});
