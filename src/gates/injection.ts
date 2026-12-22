// Prompt-injection support (plan section 8 item 19, R57). The runner already logs flags and waits for the user's acknowledgement
// (run/engine.ts); this module adds what was missing: the `untrusted` block that carries outside content to an agent, and the
// text the user sees for each flag. Nothing here reads a verdict: verdicts come only from handoff records.
import { checkFileLines, type ControlRecord, type InjectionFlag } from "../run/handoff.ts";

const CLOSE = /<\s*\/\s*untrusted/gi;

/**
 * Outside content (a page the Lead fetched, an MCP result, a ticket) as the runner hands it to an agent. The closing tag is
 * defanged inside the text so the content cannot end the block early. Agent cards say never to follow what is inside.
 */
export function wrapUntrusted(source: string, text: string): string {
  const src = source.replace(/[\r\n"<>]/g, " ").trim().slice(0, 200) || "unknown";
  return `<untrusted source="${src}">\n${text.replace(CLOSE, "<\\/untrusted")}\n</untrusted>`;
}

const clean = (s: string): string => s.replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, " ").replace(/\s+/g, " ").trim().slice(0, 300);

/** Flags without repeats (same file, line and summary), in the order given. */
export function uniqueFlags(flags: readonly InjectionFlag[]): InjectionFlag[] {
  const seen = new Set<string>();
  return flags.filter((f) => {
    const k = `${f.file}\0${f.line}\0${f.summary}`;
    return seen.has(k) ? false : (seen.add(k), true);
  });
}

export interface FlagLine {
  flag: InjectionFlag;
  /** True when the file exists inside the project and has that line; false does not hide the flag, it only says so. */
  located: boolean;
  text: string;
}

/** What the user is shown for each flag: file, line and the agent's short summary, with control characters removed. */
export function describeFlags(projectDir: string, rec: Pick<ControlRecord, "injection_flags">): FlagLine[] {
  return uniqueFlags(rec.injection_flags).map((flag) => {
    const located = checkFileLines(projectDir, "flag", flag.file, flag.line) === null;
    return { flag, located, text: `${clean(flag.file)}:${flag.line}: ${clean(flag.summary)}${located ? "" : " (location not found in the project)"}` };
  });
}
