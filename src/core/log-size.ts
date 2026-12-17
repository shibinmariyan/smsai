// The log-size warning (plan section 2, "Kept after the run"; R48): `smsai status` warns when `.smsai/logs` and
// `.smsai/reports` pass a size set in `smsai.json` (`budgets.log_size_mb`, default 50 MB). Nothing deletes them automatically.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export const DEFAULT_LOG_LIMIT_MB = 50;

function folderBytes(dir: string): number {
  if (!existsSync(dir)) return 0;
  let n = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isFile()) n += statSync(p).size;
    else if (e.isDirectory()) n += folderBytes(p);
  }
  return n;
}

/** A one-line warning when logs and reports pass the limit; null otherwise. */
export function logSizeWarning(projectDir: string): string | null {
  const smsai = join(projectDir, ".smsai");
  let limitMb = DEFAULT_LOG_LIMIT_MB;
  try {
    const v = ((JSON.parse(readFileSync(join(smsai, "smsai.json"), "utf8")) as { budgets?: Record<string, unknown> }).budgets ?? {})["log_size_mb"];
    if (typeof v === "number" && v > 0) limitMb = v;
  } catch { /* no config: the default applies */ }
  const bytes = folderBytes(join(smsai, "logs")) + folderBytes(join(smsai, "reports"));
  if (bytes <= limitMb * 1024 * 1024) return null;
  return `warning: the log and report size is ${Math.round(bytes / 1024 / 1024)} MB, past the ${limitMb} MB limit (budgets.log_size_mb in smsai.json). Prune with: smsai log --prune --older-than 90d`;
}
