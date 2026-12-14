// Core protections (plan section 8, item 14) as data the checks test entries against.
// They live in code, not in any policy file, and no layer can change them.
// Each list holds sample commands or paths: an allow entry is refused when its glob
// could match any sample, so `git *` is caught by the sample `git push origin main`.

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
    "git filter-branch |", "git commit | -m x", "git config core.hooksPath | x", "git update-ref | x y",
    "rm -rf / |", "rm -rf ~ |", "rm -rf .git |"),
  ...cmd("P5", "needs privilege",
    "chown root | x", "apt install | x", "apt-get install | x", "yum install | x", "dnf install | x",
    "brew install | x", "choco install | x", "winget install | x"),
  ...cmd("P6", "is the user's decision, or changes the controls",
    "smsai approve | R-1", "smsai skip | db-review --reason x", "smsai accept | T-1", "smsai init --confirm |", "smsai db-read | Q-1",
    "smsai upgrade |", "smsai skill add | x", "smsai skill remove | x", "smsai rule add | x", "smsai rule remove | x",
    "smsai policy add | x", "smsai policy remove | x"),
];

/** Interpreters and shells: allowed only with fixed arguments, never bare, with a wildcard, or with an inline-code flag. */
export const INTERPRETERS = new Set([
  "bash", "sh", "zsh", "fish", "dash", "ksh", "csh", "tcsh", "pwsh", "powershell", "cmd",
  "python", "python2", "python3", "py", "node", "nodejs", "deno", "bun", "ruby", "perl", "php", "lua", "rscript",
  "osascript", "java", "jshell",
]);

/** Commands that run whatever follows them. */
export const WRAPPERS = new Set(["env", "xargs", "exec", "eval", "nohup", "timeout", "nice", "command", "builtin", "time", "npx", "pnpx", "bunx", "uvx", "pipx"]);

export const INLINE_CODE_FLAGS = new Set(["-c", "-e", "-p", "--eval", "--print", "-Command", "-EncodedCommand", "/c", "/k"]);

export interface ProtectedPath {
  protection: Protection;
  sample: string;
}

const paths = (protection: Protection, ...samples: string[]): ProtectedPath[] => samples.map((sample) => ({ protection, sample }));

/** Project-relative samples: an allowed write path that could match one is refused. */
export const PROTECTED_PATHS: readonly ProtectedPath[] = [
  ...paths("P1", ".env", ".env.local", "config/.env.production", "server.pem", "certs/tls.key", "app.p12", "id_rsa", "deploy/id_ed25519",
    ".netrc", ".git-credentials", ".npmrc", ".pypirc", "credentials.json", "config/credentials-prod.json", "secrets.yaml",
    "infra/terraform.tfstate", "infra/prod.tfvars"),
  ...paths("P4", ".git/config", ".git/hooks/pre-commit", ".husky/pre-commit", ".pre-commit-config.yaml", "lefthook.yml"),
  ...paths("P6", ".smsai/policy.json", ".smsai/logs/audit-2026-12.jsonl", ".smsai/skills/x/SKILL.md", "AGENTS.md", "CLAUDE.md",
    "GEMINI.md", ".cursorrules", ".github/copilot-instructions.md", ".claude/settings.json", ".codex/config.toml",
    ".cursor/rules/x.mdc", ".gemini/settings.json", ".opencode/agent/x.md", "opencode.json"),
];

/** P1 templates agents may write: placeholders only, checked by the secret scan. */
export const TEMPLATE_PATH = /(^|\/)(\.env\.(example|sample|template|dist)|[^/]+\.(example|sample)(\.[^/]+)?)$/;
