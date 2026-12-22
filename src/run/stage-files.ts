// `smsai add <paths>`: the agent's way to stage its own changes. In Claude Code's sandbox `.git` is read-only, so an agent's
// `git add` fails (m1/smoke 2026-12-20: EROFS on .git/index.lock), and letting `git add` out of the sandbox would open `.git`
// (hooks, config) to agent commands. The runner runs outside the sandbox: it stages only paths the open attempt's agent may
// write, never `.smsai/`, `.git/`, handoff files or a policy-protected path, and logs what it staged.
import { appendEvent } from "../core/audit-log.ts";
import { pathGlobToRegExp } from "../core/glob.ts";
import { git } from "../git/git.ts";
import { protectedPathProblems } from "../policy/kinds.ts";
import { projectLayout } from "./clearance.ts";
import { withRunner, type RunnerContext } from "./context.ts";
import { loadRun } from "./engine.ts";
import { resolveInside, safeRelative } from "./inputs.ts";
import { msg } from "./messages.ts";
import { refuse, type Ok, type Problem, type Refusal } from "./types.ts";

export type Staged = Ok<{ staged: string[] }>;

export function stageFiles(ctx: RunnerContext, run: string, paths: readonly string[]): Staged | Refusal {
  return withRunner(ctx, (rt) => {
    const loaded = loadRun(rt, run);
    if ("ok" in loaded) return loaded;
    const { ledger, task } = loaded;
    const attempt = [...ledger.attempts].reverse().find((a) => a.status === "open");
    if (!attempt) return refuse(msg("add.refused.no-attempt"));
    const def = ctx.config.agents.agents.find((a) => a.id === attempt.agent);
    const globs = (def?.writable_paths ?? []).map((g) => pathGlobToRegExp(g));
    const handoffs = `${projectLayout(ctx.projectDir).docs}handoffs/`;
    const problems: Problem[] = [];
    const ok: string[] = [];
    for (const raw of paths) {
      const p = safeRelative(raw);
      const why = !p ? "not a project-relative path"
        : p === ".smsai" || p.startsWith(".smsai/") || p === ".git" || p.startsWith(".git/") ? "runner and git files are never staged by an agent"
        : p.startsWith(handoffs) ? "handoff files are the runner's; it moves them when the handoff is accepted"
        : !globs.some((re) => re.test(p)) ? `${attempt.agent} may not write this path`
        : null;
      if (why) problems.push({ code: "path", at: raw, message: why });
      else ok.push(p!);
    }
    const prot = ctx.policyLayers ? protectedPathProblems(ctx.policyLayers(), ok) : [];
    for (const x of prot) problems.push({ code: "path-protected", at: x.path, message: `${x.pattern}: ${x.reason}` });
    if (problems.length > 0) return refuse(msg("add.refused.path", { first: `${problems[0]!.at}: ${problems[0]!.message}` }), problems);
    // A path that no longer exists stages its deletion (`-A`); one that never existed in the tree or the index is refused by git.
    for (const p of ok) if (!resolveInside(ctx.projectDir, p)) { try { git(ctx.projectDir, ["ls-files", "--error-unmatch", "--", p]); } catch { return refuse(msg("add.refused.path", { first: `${p}: no such file` }), [{ code: "path", at: p, message: "no such file" }]); } }
    git(ctx.projectDir, ["add", "-A", "--", ...ok]);
    appendEvent(rt.smsaiDir, rt.lock, { event: "agent.staged", run, stage: attempt.stage, agent: attempt.agent, task: task.id, detail: { attempt: attempt.id, paths: ok.slice(0, 50).join(" ").slice(0, 1000), count: ok.length } }, rt.now);
    return { ok: true, message: msg("add.staged", { count: String(ok.length), stage: attempt.stage }), staged: ok };
  });
}
