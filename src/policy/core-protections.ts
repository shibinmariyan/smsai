// Core protections (plan section 8, item 14) as data the checks test entries against.
// They live in code, not in any policy file, and no layer can change them.
// Each list holds sample commands or paths: an allow entry is refused when its glob
// could match any sample, so `git *` is caught by the sample `git push origin main`.

import { lstatSync } from "node:fs";
import { join } from "node:path";

export type Protection = "P1" | "P2" | "P3" | "P4" | "P5" | "P6";

export interface ProtectedCommand {
  protection: Protection;
  /** The words that name the action, e.g. "git push". */
  prefix: string;
  /** A full example command, e.g. "git push origin main". */
  sample: string;
  why: string;
}

const cmd = (protection: Protection, why: string, ...samples: string[]): ProtectedCommand[] =>
  samples.map((s) => {
    const [prefix, args = ""] = s.split("|").map((x) => x.trim());
    return { protection, prefix: prefix!, sample: args ? `${prefix} ${args}` : prefix!, why };
  });

/** Programs refused with any arguments. */
type ProgramInfo = { protection: Protection; why: string };
const prog = (protection: Protection, why: string, ...names: string[]): Array<[string, ProgramInfo]> =>
  names.map((n) => [n, { protection, why }]);

export const PROTECTED_PROGRAMS: ReadonlyMap<string, ProgramInfo> = new Map<string, ProgramInfo>([
  ...prog("P1", "reads secrets or the environment", "env", "printenv", "set", "cmdkey", "secret-tool"),
  ...prog("P2", "connects to or changes a database",
    "psql", "mysql", "mariadb", "mongosh", "mongo", "redis-cli", "sqlcmd", "sqlite3", "cqlsh", "flyway", "liquibase"),
  ...prog("P3", "sends something off the machine", "curl", "wget", "nc", "ncat", "socat", "ssh", "scp", "sftp", "ftp", "telnet"),
  ...prog("P5", "needs privilege", "sudo", "su", "doas", "runas"),
]);

/**
 * Protected subcommands. Each sample is written "<prefix> | <example arguments>": an allow
 * entry is refused when it starts with the prefix (`git push`, `smsai approve`), or when its
 * glob could match the whole example (`git *` matches `git push origin main`).
 */
export const PROTECTED_COMMANDS: readonly ProtectedCommand[] = [
  ...cmd("P1", "reads secrets", "cat /proc/self/environ |", "security find-generic-password | -s x", "security find-internet-password | -s x"),
  ...cmd("P2", "changes a database",
    "prisma migrate | deploy", "npx prisma migrate | deploy", "prisma db push |", "alembic upgrade | head", "knex migrate:latest |",
    "rails db:migrate |", "bin/rails db:migrate |", "dotnet ef database update |", "python manage.py migrate |"),
  ...cmd("P3", "sends something off the machine",
    "git push | origin main", "npm publish |", "pnpm publish |", "yarn npm publish |", "twine upload | dist/x",
    "cargo publish |", "gh release | create v1", "gh pr create |", "gh api | x", "docker push | x", "docker login |",
    "terraform apply |", "terraform destroy |", "kubectl apply | -f x", "kubectl delete | x", "helm install | x", "helm upgrade | x",
    "aws s3 | cp x y", "az group delete | -n x", "gcloud run deploy | x"),
  ...cmd("P4", "destroys the user's work or plants code that runs later",
    "git reset --hard |", "git clean | -fdx", "git rebase | main", "git merge | main", "git pull |", "git checkout --theirs | x",
    "git filter-branch |", "git commit | -m x", "git config | core.hooksPath x", "git update-ref | x y",
    "rm -rf / |", "rm -rf ~ |", "rm -rf .git |"),
  ...cmd("P5", "needs privilege",
    "chown root | x", "apt install | x", "apt-get install | x", "yum install | x", "dnf install | x",
    "brew install | x", "choco install | x", "winget install | x"),
  ...cmd("P6", "is the user's decision, or changes the controls",
    "smsai approve | R-1", "smsai skip | db-review --reason x", "smsai accept | T-1", "smsai init --confirm |", "smsai db-read | Q-1",
    "smsai upgrade |", "smsai skill confirm | --hash x", "smsai skill add | x", "smsai skill remove | x", "smsai rule add | x", "smsai rule remove | x",
    "smsai policy add | x", "smsai policy remove | x",
    "smsai bug event | BUG-000001 triage", "smsai bug set | BUG-000001 --priority high", "smsai bug adopt | BUG-000001"),
];

/** Interpreters and shells: allowed only with fixed arguments, never bare, with a wildcard, or with an inline-code flag. */
export const INTERPRETERS = new Set([
  "bash", "sh", "zsh", "fish", "dash", "ksh", "csh", "tcsh", "pwsh", "powershell", "cmd",
  "python", "python2", "python3", "py", "node", "nodejs", "deno", "bun", "ruby", "perl", "php", "lua", "rscript",
  "osascript", "java", "jshell",
]);

/** Commands that only run whatever follows them: never allowed; allow the command itself. */
export const WRAPPERS = new Set([
  "env", "xargs", "exec", "eval", "nohup", "timeout", "nice", "command", "builtin", "time", "stdbuf", "setsid",
  "chroot", "watch", "parallel", "script", "unbuffer", "flock", "su", "sudo", "doas",
]);

/** Fetch-and-run package runners: allowed only with a fixed command, which is then checked itself. */
export const PACKAGE_RUNNERS = new Set(["npx", "pnpx", "bunx", "uvx"]);

/** Script runners: `run` with a wildcard, or exec/dlx, run anything an agent can write into the manifest. */
export const NODE_PACKAGE_MANAGERS = new Set(["npm", "pnpm", "yarn", "bun"]);
export const TARGET_RUNNERS = new Set(["make", "just", "task", "rake", "gradle", "gradlew", "mvn", "mvnw", "ant", "invoke", "nox", "tox"]);
export const ENV_RUNNERS = new Set(["uv", "poetry", "pipenv", "pdm", "hatch", "rye"]);

export const INLINE_CODE_FLAGS = new Set(["-c", "-e", "-p", "--eval", "--print", "-Command", "-EncodedCommand", "/c", "/k"]);

/**
 * Areas at the project root that agents never write (P4: code that runs later outside the
 * sandbox, including CI; P6: the controls and the project's agent instructions).
 * `dir: true` covers everything under the path.
 */
export interface ProtectedArea {
  protection: Protection;
  path: string;
  dir: boolean;
}

const dirs = (protection: Protection, ...p: string[]): ProtectedArea[] => p.map((path) => ({ protection, path, dir: true }));
const files = (protection: Protection, ...p: string[]): ProtectedArea[] => p.map((path) => ({ protection, path, dir: false }));

export const PROTECTED_AREAS: readonly ProtectedArea[] = [
  ...dirs("P4", ".git", ".husky", ".github/workflows", ".github/actions", ".circleci", ".buildkite", ".gitlab"),
  ...files("P4", ".pre-commit-config.yaml", "lefthook.yml", "lefthook.yaml", ".lefthook.yml", ".gitlab-ci.yml", "Jenkinsfile",
    "azure-pipelines.yml", "bitbucket-pipelines.yml", ".travis.yml"),
  ...dirs("P6", ".smsai", ".claude", ".codex", ".cursor", ".gemini", ".opencode", ".windsurf"),
  ...files("P6", "AGENTS.md", "CLAUDE.md", "GEMINI.md", ".cursorrules", ".github/copilot-instructions.md", "opencode.json"),
];

/** P1 file names, anywhere in the project. */
export const SECRET_BASENAMES: readonly string[] = [
  ".env*", "*.pem", "*.key", "*.crt", "*.p12", "*.pfx", "*.jks", "*.keystore", "id_rsa*", "id_ed25519*",
  ".netrc", "_netrc", ".git-credentials", ".npmrc", ".pypirc", "credentials*.json", "secrets.*", "*.tfstate*", "*.tfvars",
];
export const SECRET_EXTENSIONS = new Set(["pem", "key", "crt", "p12", "pfx", "jks", "keystore", "tfstate", "tfvars"]);

/** P1 templates agents may write: placeholders only, checked by the secret scan. */
export const TEMPLATE_PATH = /(^|\/)(\.env\.(example|sample|template|dist)|[^/]+\.(example|sample)(\.[^/]+)?)$/;

/**
 * An empty file a host's sandbox left as a mount point: Codex mounts every protected path read-only, and for a path
 * that does not exist yet (`.circleci`, `.claude`, or `.github` above `.github/workflows`) it creates an empty file
 * to mount over (smoke 2026-12-23-codex-js-165825: run start refused `.buildkite`, `.circleci`, `.claude`, `.cursor`).
 * Only an untracked, empty, regular file exactly at a protected path or a folder above one is ignored, so anything
 * with content, a link, or any other path still makes the tree dirty.
 */
export function isSandboxPlaceholder(repo: string, path: string): boolean {
  const at = path.replace(/\/+$/, "");
  if (!PROTECTED_AREAS.some((a) => a.path === at || a.path.startsWith(`${at}/`))) return false;
  try {
    const st = lstatSync(join(repo, at));
    return st.isFile() && st.size === 0;
  } catch {
    return false;
  }
}
