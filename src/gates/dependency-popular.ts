// Seed of widely used package names for the look-alike check (plan section 8 item 19). A starting set, NOT a ranking and not
// complete: a project adds its own with `.smsai/popular-packages.json` (`{ "schema": 1, "npm": [...], "pypi": [...], ... }`),
// and the names already in the project are always compared too. Names are lowercase.
// UNSOURCED: written from general knowledge on 2026-12-16, not from registry download data. Replace with sourced data before
// relying on it; until then a missing look-alike flag proves nothing (the check is detective, never a pass).
import { existsSync } from "node:fs";
import { join } from "node:path";
import { readJson } from "../core/json-file.ts";

export type Ecosystem = "npm" | "pypi" | "cargo" | "nuget" | "go" | "composer" | "gem";
export const ECOSYSTEMS: readonly Ecosystem[] = ["npm", "pypi", "cargo", "nuget", "go", "composer", "gem"];

export const POPULAR_SEED: Readonly<Partial<Record<Ecosystem, readonly string[]>>> = {
  npm: ["react", "react-dom", "lodash", "express", "axios", "typescript", "webpack", "vite", "eslint", "prettier", "jest", "mocha", "chalk", "commander", "moment", "dayjs", "uuid", "dotenv", "jsonwebtoken", "bcrypt", "mongoose", "mysql2", "pg", "redis", "next", "vue", "angular", "rxjs", "zod", "yargs", "debug", "request", "colors", "cors", "body-parser", "socket.io", "tailwindcss", "babel-core", "ts-node", "nodemon", "semver", "glob", "minimist", "async", "underscore", "jquery", "bootstrap", "fastify", "winston"],
  pypi: ["requests", "numpy", "pandas", "scipy", "matplotlib", "flask", "django", "fastapi", "pytest", "pydantic", "sqlalchemy", "boto3", "urllib3", "setuptools", "pip", "wheel", "pyyaml", "jinja2", "click", "cryptography", "pillow", "beautifulsoup4", "lxml", "scikit-learn", "tensorflow", "torch", "httpx", "aiohttp", "uvicorn", "gunicorn", "celery", "redis", "psycopg2", "python-dateutil", "pytz", "certifi", "idna", "six", "attrs", "packaging", "black", "mypy", "openai", "anthropic"],
  cargo: ["serde", "serde_json", "tokio", "rand", "clap", "regex", "reqwest", "anyhow", "thiserror", "log", "chrono", "futures", "hyper", "syn", "quote", "itertools", "tracing", "bytes", "uuid", "once_cell"],
  nuget: ["newtonsoft.json", "serilog", "automapper", "dapper", "xunit", "nunit", "moq", "fluentvalidation", "polly", "mediatr", "swashbuckle.aspnetcore", "microsoft.entityframeworkcore", "npgsql", "stackexchange.redis", "castle.core"],
  go: ["github.com/gin-gonic/gin", "github.com/stretchr/testify", "github.com/spf13/cobra", "github.com/gorilla/mux", "github.com/sirupsen/logrus", "github.com/spf13/viper", "go.uber.org/zap", "github.com/google/uuid", "gorm.io/gorm"],
  composer: ["laravel/framework", "symfony/console", "guzzlehttp/guzzle", "monolog/monolog", "phpunit/phpunit", "doctrine/orm", "league/flysystem"],
  gem: ["rails", "rake", "rspec", "bundler", "nokogiri", "puma", "devise", "sidekiq", "rubocop", "activesupport"],
};

/** The seed plus the project's own list, per ecosystem. A bad project file is ignored here and reported by the caller through `problems`. */
export function loadPopular(projectDir: string): { popular: Partial<Record<Ecosystem, string[]>>; problems: string[] } {
  const popular: Partial<Record<Ecosystem, string[]>> = {};
  for (const e of ECOSYSTEMS) popular[e] = [...(POPULAR_SEED[e] ?? [])];
  const problems: string[] = [];
  const file = join(projectDir, ".smsai", "popular-packages.json");
  if (!existsSync(file)) return { popular, problems };
  try {
    const v = readJson(file) as Record<string, unknown>;
    if (v === null || typeof v !== "object" || Array.isArray(v) || v["schema"] !== 1) throw new Error('must be an object with "schema": 1');
    for (const [k, list] of Object.entries(v)) {
      if (k === "schema") continue;
      if (!(ECOSYSTEMS as readonly string[]).includes(k)) throw new Error(`unknown ecosystem ${k}`);
      if (!Array.isArray(list) || list.some((n) => typeof n !== "string")) throw new Error(`${k} must be a list of names`);
      popular[k as Ecosystem]!.push(...(list as string[]).map((n) => n.toLowerCase()));
    }
  } catch (err) {
    problems.push(`${file}: ${(err as Error).message}`);
  }
  return { popular, problems };
}
