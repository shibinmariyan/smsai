// `smsai mcp`: the runner as an MCP server (stdio, JSON-RPC 2.0, one message per line). M4 decision (m4/PLAN.md, probe
// H-09m): on a host whose sandbox holds every command an agent runs (Codex), the runner cannot write `.smsai/` when the
// Lead calls `smsai` as a shell command; the host starts an MCP server outside its sandbox, so runner calls go here.
// One tool, `smsai`, takes the same arguments as the command line and runs the same handlers in this process (`main`),
// so the two interfaces cannot drift. The user's decisions (the P6 commands, on every host's ask list) are refused here:
// an approval must come from the user, never from a tool call the model can make.
import { PROTECTED_COMMANDS } from "../policy/core-protections.ts";

export type MainFn = (argv: string[], out: (s: string) => void, err: (s: string) => void, env: NodeJS.ProcessEnv, stdin: () => string) => Promise<number>;

/** The commands only the user may run: the P6 protected commands, plus allow and abort (the same set as the host ask lists). */
export const USER_DECISIONS: readonly string[] = [...new Set([...PROTECTED_COMMANDS.filter((c) => c.protection === "P6").map((c) => c.prefix), "smsai allow", "smsai abort"])];

/**
 * The decision these arguments make, or null. Conservative on purpose: the command word must match, and each further
 * word of the prefix may appear anywhere after it, because flags can come first (`skill --json confirm` is `skill
 * confirm` to the parser) and `init --hash h --confirm` is `init --confirm`. A rare harmless call may be refused too
 * (`skill list --name add`); the user can run it in a terminal.
 */
export function userDecision(args: readonly string[]): string | null {
  const [command, ...rest] = args;
  if (command === "init" && rest.length === 0) return "smsai init"; // bare init confirms the facts at a terminal prompt
  for (const p of USER_DECISIONS) {
    const [, word, ...more] = p.split(/\s+/); // drop "smsai"
    if (word !== command) continue;
    if (more.every((w) => rest.some((a) => a === w || (w.startsWith("--") && a.startsWith(w + "="))))) return p;
  }
  return null;
}

export const TOOL = {
  name: "smsai",
  description: "Run one SMSAI runner command, exactly as on the command line without the leading `smsai` (for example [\"stage\",\"start\",\"lld\"]). Returns its output and exit code. The user's decisions (approve, skip, accept, abort and the other ask-list commands) are refused here: tell the user to run them in their own terminal.",
  inputSchema: {
    type: "object",
    properties: {
      args: { type: "array", items: { type: "string" }, description: "The command's words, without `smsai`." },
      stdin: { type: "string", description: "Text for a command that reads standard input (optional)." },
    },
    required: ["args"],
    additionalProperties: false,
  },
};

interface Request { jsonrpc?: string; id?: number | string | null; method?: string; params?: Record<string, unknown> }
type Reply = Record<string, unknown> | null;

const result = (id: Request["id"], r: unknown): Reply => ({ jsonrpc: "2.0", id, result: r });
const error = (id: Request["id"], code: number, message: string): Reply => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

/** Answer one JSON-RPC message; null for a notification. */
export async function handleMessage(msg: Request, main: MainFn, env: NodeJS.ProcessEnv, version: string): Promise<Reply> {
  const id = msg.id;
  if (msg.method === undefined) return null;
  if (id === undefined) return null; // notifications (initialized, cancelled) need no answer
  if (msg.method === "initialize") {
    const asked = typeof msg.params?.["protocolVersion"] === "string" ? (msg.params["protocolVersion"] as string) : "2025-06-18";
    return result(id, { protocolVersion: asked, capabilities: { tools: {} }, serverInfo: { name: "smsai", version } });
  }
  if (msg.method === "ping") return result(id, {});
  if (msg.method === "tools/list") return result(id, { tools: [TOOL] });
  if (msg.method === "tools/call") {
    const p = msg.params ?? {};
    if (p["name"] !== TOOL.name) return error(id, -32602, `unknown tool ${String(p["name"])}`);
    const a = (p["arguments"] ?? {}) as { args?: unknown; stdin?: unknown };
    if (!Array.isArray(a.args) || a.args.length === 0 || a.args.some((x) => typeof x !== "string")) {
      return result(id, { content: [{ type: "text", text: "args must be a non-empty list of strings, e.g. [\"status\"]" }], isError: true });
    }
    const args = a.args as string[];
    const decision = userDecision(args);
    if (decision) {
      return result(id, { content: [{ type: "text", text: `refused: \`${decision}\` is the user's decision. Tell the user to run this in their own terminal: smsai ${args.join(" ")}` }], isError: true });
    }
    if (args[0] === "mcp") return result(id, { content: [{ type: "text", text: "refused: `mcp` cannot be called through itself" }], isError: true });
    // The server runs outside the host's sandbox, in the project it was started for; a call may not point it elsewhere.
    if (args.some((x) => x === "--project" || x.startsWith("--project="))) {
      return result(id, { content: [{ type: "text", text: "refused: --project is fixed when the server starts (smsai mcp --project <dir>); leave it out" }], isError: true });
    }
    const out: string[] = [];
    const err: string[] = [];
    const stdin = typeof a.stdin === "string" ? a.stdin : null;
    let code: number;
    try {
      code = await main(args, (s) => out.push(s), (s) => err.push(s), env, () => {
        if (stdin === null) throw new Error("this command reads standard input: pass it as `stdin`");
        return stdin;
      });
    } catch (e) {
      err.push(`error: ${(e as Error).message}`);
      code = 2;
    }
    const text = [out.join("\n"), err.length ? `stderr:\n${err.join("\n")}` : "", `exit: ${code}`].filter(Boolean).join("\n");
    return result(id, { content: [{ type: "text", text }], isError: code !== 0 });
  }
  return error(id, -32601, `no such method: ${msg.method}`);
}

/** Serve on a line stream until it ends. Messages are handled one at a time, in order. */
export function serve(input: NodeJS.ReadableStream, write: (line: string) => void, main: MainFn, env: NodeJS.ProcessEnv, version: string): Promise<void> {
  return new Promise((done) => {
    let buf = "";
    let chain = Promise.resolve();
    input.setEncoding?.("utf8");
    input.on("data", (chunk: string) => {
      buf += chunk;
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        chain = chain.then(async () => {
          let msg: Request;
          try {
            msg = JSON.parse(line) as Request;
          } catch {
            write(JSON.stringify(error(null, -32700, "parse error")));
            return;
          }
          const reply = await handleMessage(msg, main, env, version).catch((e: Error) => error(msg.id, -32603, e.message));
          if (reply) write(JSON.stringify(reply));
        });
      }
    });
    input.on("end", () => void chain.then(() => done()));
  });
}
