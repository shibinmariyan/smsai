import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { PROTECTED_COMMANDS } from "../policy/core-protections.ts";
import { USER_DECISIONS, handleMessage, serve, userDecision, type MainFn } from "./server.ts";

const calls: string[][] = [];
const fakeMain: MainFn = async (argv, out, err, _env, stdin) => {
  calls.push(argv);
  if (argv[0] === "echo-stdin") out(stdin());
  else if (argv[0] === "fail") err("broken");
  else out(`ran ${argv.join(" ")}`);
  return argv[0] === "fail" ? 1 : 0;
};
const call = (args: unknown, stdin?: string) =>
  handleMessage({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "smsai", arguments: { args, ...(stdin === undefined ? {} : { stdin }) } } }, fakeMain, {}, "9.9.9");
const text = (r: unknown) => ((r as { result: { content: Array<{ text: string }> } }).result.content[0]!.text);
const isError = (r: unknown) => (r as { result: { isError: boolean } }).result.isError;

test("every P6 command and allow/abort are user decisions; the host ask list and this list agree", () => {
  for (const c of PROTECTED_COMMANDS.filter((x) => x.protection === "P6")) assert.ok(USER_DECISIONS.includes(c.prefix), c.prefix);
  assert.ok(USER_DECISIONS.includes("smsai allow") && USER_DECISIONS.includes("smsai abort"));
});

test("decisions are matched whatever the flag order; look-alikes are not", () => {
  assert.equal(userDecision(["approve", "R-2"]), "smsai approve");
  assert.equal(userDecision(["init", "--hash", "abc", "--confirm"]), "smsai init --confirm");
  assert.equal(userDecision(["init", "--confirm=yes"]), "smsai init --confirm");
  assert.equal(userDecision(["skill", "--json", "confirm", "--hash", "x"]), "smsai skill confirm");
  assert.equal(userDecision(["upgrade"]), "smsai upgrade");
  assert.equal(userDecision(["abort", "--json"]), "smsai abort");
  assert.equal(userDecision(["approval-view", "R-2"]), null);
  assert.equal(userDecision(["init", "--scan"]), null);
  assert.equal(userDecision(["skill", "list"]), null);
  assert.equal(userDecision(["status"]), null);
});

test("initialize, tools/list and notifications", async () => {
  const init = await handleMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } }, fakeMain, {}, "9.9.9");
  assert.deepEqual((init as { result: unknown }).result, { protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "smsai", version: "9.9.9" } });
  const list = (await handleMessage({ jsonrpc: "2.0", id: 2, method: "tools/list" }, fakeMain, {}, "9.9.9")) as { result: { tools: Array<{ name: string }> } };
  assert.deepEqual(list.result.tools.map((t) => t.name), ["smsai"]);
  assert.equal(await handleMessage({ jsonrpc: "2.0", method: "notifications/initialized" }, fakeMain, {}, "9.9.9"), null);
  const bad = (await handleMessage({ jsonrpc: "2.0", id: 3, method: "resources/list" }, fakeMain, {}, "9.9.9")) as { error: { code: number } };
  assert.equal(bad.error.code, -32601);
});

test("a call runs the command in process and returns its output and exit code", async () => {
  calls.length = 0;
  const ok = await call(["stage", "start", "lld"]);
  assert.deepEqual(calls, [["stage", "start", "lld"]]);
  assert.match(text(ok), /^ran stage start lld\nexit: 0$/);
  assert.equal(isError(ok), false);
  const failed = await call(["fail"]);
  assert.match(text(failed), /stderr:\nbroken\nexit: 1/);
  assert.equal(isError(failed), true);
  assert.match(text(await call(["echo-stdin"], "the plan")), /^the plan\n/);
  const noStdin = await call(["echo-stdin"]);
  assert.match(text(noStdin), /error: this command reads standard input: pass it as `stdin`\nexit: 2/);
  assert.equal(isError(noStdin), true);
});

test("user decisions, --project, mcp itself and malformed args are refused without running anything", async () => {
  calls.length = 0;
  for (const args of [["approve", "R-2"], ["init", "--hash", "h", "--confirm"], ["allow", "x"], ["mcp"], ["status", "--project", "/elsewhere"], ["status", "--project=/elsewhere"], [], [1], "status"]) {
    const r = await call(args);
    assert.equal(isError(r), true, JSON.stringify(args));
  }
  assert.deepEqual(calls, []);
  assert.match(text(await call(["approve", "R-2"])), /user's decision.*own terminal: smsai approve R-2/);
});

test("serve answers line by line, in order, and reports a parse error", async () => {
  const input = new PassThrough();
  const lines: string[] = [];
  const done = serve(input, (l) => lines.push(l), fakeMain, {}, "9.9.9");
  input.write('{"jsonrpc":"2.0","id":1,"method":"tools/list"}\nnot json\n');
  input.end('{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"smsai","arguments":{"args":["status"]}}}\n');
  await done;
  assert.equal(lines.length, 3);
  assert.equal(JSON.parse(lines[0]!).id, 1);
  assert.equal(JSON.parse(lines[1]!).error.code, -32700);
  assert.match(JSON.parse(lines[2]!).result.content[0].text, /ran status/);
});

test("smsai mcp over stdio: the real CLI answers a call with protocol-only stdout", async () => {
  const dir = mkdtempSync(join(tmpdir(), "smsai-mcp-"));
  try {
    const cli = fileURLToPath(new URL("../cli.ts", import.meta.url));
    const child = spawn(process.execPath, [cli, "mcp", "--project", dir], { stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, SMSAI_HOME: join(dir, "home") } });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stdin.write('{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}\n');
    child.stdin.end('{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"smsai","arguments":{"args":["--version"]}}}\n');
    const code = await new Promise((r) => child.on("close", r));
    assert.equal(code, 0);
    const replies = out.trim().split("\n").map((l) => JSON.parse(l));
    assert.equal(replies.length, 2);
    assert.equal(replies[0].result.serverInfo.name, "smsai");
    assert.match(replies[1].result.content[0].text, /^\d+\.\d+\.\d+.*\nexit: 0$/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
