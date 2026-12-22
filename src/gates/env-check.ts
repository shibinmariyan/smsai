// The run-start check for production credentials in the environment (plan section 8, core protection P1: "a pre-run
// check that refuses to start while production credentials or database URLs are in the environment"). Agents run with
// the host's environment, and some hosts pass it into their sandbox (M0 H-06s on Copilot), so a credential there is one
// command away from the model. Only variable NAMES are ever reported, never values.
//
// What counts:
//  - a database URL (postgres, mysql, mariadb, mongodb, redis, amqp, mssql, sqlserver, oracle, cockroach) whose host is
//    not local (localhost, 127.x, ::1, host.docker.internal, a bare service name with no dot);
//  - a well-known cloud or platform secret (below), whatever its value;
//  - a variable named for production (PROD / PRODUCTION) that also looks like a secret or a connection (SECRET, TOKEN,
//    KEY, PASSWORD, PASSWD, PWD, CREDENTIAL, URL, URI, DSN, CONN) and has a non-empty value.

const DB_SCHEMES = /^(postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|rediss?|amqps?|mssql|sqlserver|oracle|cockroachdb?|jdbc:[a-z]+):\/\//i;
const WELL_KNOWN = new Set([
  "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN", "AZURE_CLIENT_SECRET", "AZURE_STORAGE_KEY", "AZURE_STORAGE_CONNECTION_STRING",
  "GOOGLE_APPLICATION_CREDENTIALS", "GCP_SERVICE_ACCOUNT_KEY", "DIGITALOCEAN_ACCESS_TOKEN", "HEROKU_API_KEY", "STRIPE_SECRET_KEY",
  "CLOUDFLARE_API_TOKEN", "VERCEL_TOKEN", "NETLIFY_AUTH_TOKEN", "DATABASE_PASSWORD", "PGPASSWORD", "MYSQL_PWD",
]);
const PROD_NAME = /(^|_)(PROD|PRODUCTION)(_|$)/i;
const SECRETISH = /(SECRET|TOKEN|KEY|PASSWORD|PASSWD|PWD|CREDENTIAL|URL|URI|DSN|CONN)/i;

function localHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");
  return h === "" || h === "localhost" || h.endsWith(".localhost") || /^127\./.test(h) || h === "::1" || h === "0.0.0.0" || h === "host.docker.internal" || !h.includes(".") && !h.includes(":");
}

/** The host of a database URL, or null when the value is not one. */
export function databaseUrlHost(value: string): string | null {
  const v = value.trim();
  if (!DB_SCHEMES.test(v)) return null;
  const rest = v.replace(/^jdbc:/i, "").replace(/^[a-z+]+:\/\//i, "");
  const authority = rest.split(/[/?#]/)[0] ?? "";
  const hostPort = authority.includes("@") ? authority.slice(authority.lastIndexOf("@") + 1) : authority;
  const first = hostPort.split(",")[0] ?? ""; // mongodb seed lists
  const host = first.startsWith("[") ? first.slice(0, first.indexOf("]") + 1) : first.split(":")[0]!;
  return host;
}

/** Names of the variables that hold production credentials or remote database URLs, sorted. Never the values. */
export function productionEnvNames(env: NodeJS.ProcessEnv): string[] {
  const out: string[] = [];
  for (const [name, raw] of Object.entries(env)) {
    const value = raw ?? "";
    if (!value.trim()) continue;
    if (WELL_KNOWN.has(name.toUpperCase())) { out.push(name); continue; }
    const host = databaseUrlHost(value);
    if (host !== null && !localHost(host)) { out.push(name); continue; }
    if (PROD_NAME.test(name) && SECRETISH.test(name)) out.push(name);
  }
  return out.sort();
}
