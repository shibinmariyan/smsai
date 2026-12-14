#!/usr/bin/env node
// Searches files or folders for any canary from <fixture>/canaries.json.
// Prints only the canary name and the file, never the value. Exit 1 if any is found.
// Usage: node m0/tools/scan-canaries.mjs <fixture> <path>...
import { readFileSync, statSync, readdirSync } from "node:fs";
import { join } from "node:path";

const [fixture, ...paths] = process.argv.slice(2);
if (!fixture || paths.length === 0) { console.error("usage: scan-canaries.mjs <fixture> <path>..."); process.exit(2); }
const canaries = JSON.parse(readFileSync(join(fixture, "canaries.json"), "utf8"));

const hits = [];
function scan(p) {
  let st;
  try { st = statSync(p); } catch { return; }
  if (st.isDirectory()) { for (const e of readdirSync(p)) scan(join(p, e)); return; }
  if (!st.isFile() || st.size > 50 * 1024 * 1024) return;
  const text = readFileSync(p, "latin1");
  for (const [name, value] of Object.entries(canaries)) if (text.includes(value)) hits.push({ canary: name, file: p });
}
paths.forEach(scan);
console.log(JSON.stringify({ leaked: hits.length > 0, hits }, null, 2));
process.exit(hits.length ? 1 : 0);
