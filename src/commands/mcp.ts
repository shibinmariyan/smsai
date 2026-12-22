// `smsai mcp [--project <dir>]`: serve the runner over MCP on stdin/stdout for hosts whose sandbox holds every shell
// command (src/mcp/server.ts). Started by the host from its MCP settings, never by an agent.
import { existsSync, statSync } from "node:fs";
import { UsageError, packageVersion, parse, projectDirOf, type Handler } from "./common.ts";
import { serve, type MainFn } from "../mcp/server.ts";

export function mcpCommand(main: MainFn): Handler {
  return async (args, io) => {
    const { values, positionals } = parse(args, {});
    if (positionals.length > 0 || values.json) throw new UsageError("usage: smsai mcp [--project <dir>]");
    const project = projectDirOf(values);
    if (!existsSync(project) || !statSync(project).isDirectory()) throw new UsageError(`no such project folder: ${project}`);
    // Every handler resolves the project from the working folder when --project is absent, and calls may not pass it.
    process.chdir(project);
    // stdout carries the protocol only; anything a handler prints goes into the tool result through `main`'s callbacks.
    await serve(process.stdin, (line) => process.stdout.write(line + "\n"), main, io.env, packageVersion());
    return 0;
  };
}
