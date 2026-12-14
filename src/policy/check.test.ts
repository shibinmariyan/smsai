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
    "**": "P1", ".env*": "P1", "**/*.pem": "P1", ".git/**": "P4", ".husky/*": "P4", ".smsai/**": "P6", "CLAUDE.md": "P6",
    ".claude/**": "P6", "*.md": "P6",
  };
  for (const [p, prot] of Object.entries(cases)) assert.ok(rules(checkPathAllow(p)).includes(`core-protection-${prot}`), `${p} -> ${prot}`);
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
