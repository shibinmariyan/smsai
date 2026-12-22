// The hosts SMSAI supports, and what the host-neutral commands need from each (M4 item 4): the adapter `setup`, `sync` and
// `upgrade` generate files with; the settings check `doctor`, the run-start check and the final report run; the usage
// reader budgets and the usage report read; and the notes `doctor` adds. A command never names a host: it asks this
// registry for the hosts the project was set up for (the lock's list).
import type { TeamConfig } from "../config/index.ts";
import type { HostAdapter } from "../setup/index.ts";
import { readLock } from "../setup/lock.ts";
import type { GeneratedLock } from "../setup/types.ts";
import type { ReadOptions, UsageProblem, UsageReadResult, SessionUsage } from "../usage/claude-code.ts";
import { readClaudeCodeUsage } from "../usage/claude-code.ts";
import { claudeCodeAdapter, CLAUDE_CODE, developerWrites } from "./claude-code/adapter.ts";
import { claudeCodeSettings } from "./claude-code/settings.ts";
import { checkClaudeCodeSettings, type HostFinding, type SettingsCheckResult } from "./claude-code/settings-check.ts";
import { OPENCODE, openCodeAdapter, planOpenCode } from "./opencode/adapter.ts";
import { checkOpenCodeSettings } from "./opencode/settings-check.ts";
import { readOpenCodeUsage } from "./opencode/usage.ts";
import { CODEX, codexAdapter } from "./codex/adapter.ts";
import { checkCodexSettings } from "./codex/settings-check.ts";
import { readCodexUsage } from "./codex/usage.ts";
import { COPILOT, copilotAdapter, planCopilot } from "./copilot/adapter.ts";
import { checkCopilotSettings } from "./copilot/settings-check.ts";
import { readCopilotUsage } from "./copilot/usage.ts";

export type { HostFinding, SettingsCheckResult };

export interface DoctorNote { severity: "stop" | "warn" | "note"; source: string; message: string; file?: string }

export interface HostSupport {
  id: string;
  title: string;
  adapter: HostAdapter;
  /** The host's settings against what setup generated (the lock); `generatedAllow` overrides the lock's allow list (doctor --generated). */
  checkSettings(projectDir: string, lock: GeneratedLock | null, generatedAllow?: string[]): SettingsCheckResult;
  /** The host's local usage records for this project, in the common shape. */
  readUsage(projectDir: string, options?: ReadOptions): UsageReadResult;
  /** What doctor adds for this host beyond the settings check: write paths the settings could not express, the Lead's wiring. */
  doctorNotes(projectDir: string, lock: GeneratedLock | null, team: TeamConfig | null, read: (rel: string) => string | null): DoctorNote[];
}

const claudeCode: HostSupport = {
  id: CLAUDE_CODE,
  title: "Claude Code",
  adapter: claudeCodeAdapter,
  checkSettings(projectDir, lock, generatedAllow) {
    const allow = generatedAllow ?? lock?.entries.filter((e) => e.path.join(".") === "permissions.allow").map((e) => e.value as string);
    const userAllowAtSetup = lock?.jsonFiles.flatMap((j) => j.userAllow ?? []) ?? [];
    return checkClaudeCodeSettings({ projectDir, ...(allow ? { generatedAllow: allow } : {}), userAllowAtSetup });
  },
  readUsage: (projectDir, options) => readClaudeCodeUsage(projectDir, options),
  doctorNotes(_projectDir, lock, team, read) {
    const notes: DoctorNote[] = [];
    if (team) {
      const devWrites = developerWrites(read);
      const g = claudeCodeSettings({ writablePaths: team.agents.agents.flatMap((a) => a.writable_paths), developerPaths: devWrites.paths, mode: lock?.mode ?? "committed" });
      if (g.skippedWritable.some((s) => s.path === "**")) {
        notes.push(devWrites.state === "pending"
          ? { severity: "note", source: "writes", message: `developer writes come from the folders confirmed at init --confirm: ${devWrites.reason}; until then developers have no allowed write path` }
          : { severity: "note", source: "writes", message: `developer writes: ${devWrites.folders.length ? devWrites.folders.join(", ") : "no source folders were confirmed, so developers have no source write path"} (confirmed at init --confirm); IMPL folder ${devWrites.impl}` });
      }
      // Agent paths under `.smsai/` or the workflows folder never get an allow rule, by design (core protections P4 and P6), so
      // they are not reported on every run. Any other path that was skipped still is.
      for (const s of g.skippedWritable.filter((x) => x.path !== "**" && !/core protection P[46]\b/.test(x.reason))) notes.push({ severity: "note", source: "writes", message: `no allow rule for write path ${s.path}: ${s.reason}` });
    }
    if (lock && !lock.blocks.some((b) => b.id === "instructions")) notes.push({ severity: "note", source: "lead", message: `the Lead is not wired: no ${lock.mode === "local" ? "CLAUDE.local.md" : "CLAUDE.md"} block (rerun setup with --consent-instructions)` });
    return notes;
  },
};

const openCode: HostSupport = {
  id: OPENCODE,
  title: "OpenCode",
  adapter: openCodeAdapter,
  checkSettings: (projectDir) => checkOpenCodeSettings(projectDir),
  readUsage: (projectDir, options) => readOpenCodeUsage(projectDir, { ...(options?.opencodeDb ? { dbPath: options.opencodeDb } : {}), ...(options?.sessionId ? { sessionId: options.sessionId } : {}) }),
  doctorNotes(projectDir, lock, team, read) {
    if (!team) return [];
    const notes: DoctorNote[] = [];
    try {
      const plan = planOpenCode({ projectDir, mode: lock?.mode ?? "committed", read, consentInstructionFile: lock?.blocks.some((b) => b.id === "instructions") ?? false });
      for (const s of plan.skippedWritable.filter((x) => !/core protection P[46]\b/.test(x.reason))) notes.push({ severity: "note", source: "writes", message: `no edit rule for write path ${s.path}: ${s.reason}` });
    } catch (e) {
      notes.push({ severity: "warn", source: "setup", message: (e as Error).message });
    }
    notes.push({ severity: "note", source: "sandbox", message: "OpenCode has no sandbox: its rules decide which tool calls run, but an allowed command (tests, the runner) runs with your rights" });
    return notes;
  },
};

const codex: HostSupport = {
  id: CODEX,
  title: "Codex",
  adapter: codexAdapter,
  checkSettings: (projectDir) => checkCodexSettings(projectDir),
  readUsage: (projectDir, options) => readCodexUsage(projectDir, { ...(options?.codexHome ? { codexHome: options.codexHome } : {}), ...(options?.sessionId ? { sessionId: options.sessionId } : {}) }),
  doctorNotes(_projectDir, lock) {
    const notes: DoctorNote[] = [
      { severity: "note", source: "writes", message: "Codex gives every agent the session's sandbox profile (a role cannot narrow it), so per-agent write paths are checked by the runner at handoff and commit, not by Codex" },
      { severity: "note", source: "runner", message: "agents reach the runner through the `smsai` MCP server, which Codex starts outside its sandbox; `smsai` typed in Codex's shell can only read" },
    ];
    if (lock && !lock.blocks.some((b) => b.id === "instructions" && b.file === "AGENTS.md")) notes.push({ severity: "note", source: "lead", message: "the Lead is not wired: no AGENTS.md block (rerun setup with --consent-instructions)" });
    return notes;
  },
};

const copilot: HostSupport = {
  id: COPILOT,
  title: "GitHub Copilot",
  adapter: copilotAdapter,
  checkSettings: (projectDir) => checkCopilotSettings(projectDir),
  readUsage: (projectDir, options) => readCopilotUsage(projectDir, { ...(options?.copilotHome ? { copilotHome: options.copilotHome } : {}), ...(options?.sessionId ? { sessionId: options.sessionId } : {}) }),
  doctorNotes(projectDir, lock, team, read) {
    const notes: DoctorNote[] = [{ severity: "note", source: "runner", message: "agents reach the runner through the `smsai` MCP server; with sandbox.sandboxMcpServers false every MCP server you have runs outside Copilot's sandbox (decision C2)" }];
    if (team) {
      try {
        const plan = planCopilot({ projectDir, mode: lock?.mode ?? "committed", read, consentInstructionFile: false });
        for (const s of plan.skippedWritable.filter((x) => !/core protection P[46]\b/.test(x.reason))) notes.push({ severity: "note", source: "writes", message: `no hook rule allows write path ${s.path}: ${s.reason}` });
      } catch (e) {
        notes.push({ severity: "warn", source: "setup", message: (e as Error).message });
      }
    }
    if (lock && !lock.blocks.some((b) => b.id === "instructions-copilot")) notes.push({ severity: "note", source: "lead", message: "the Lead is not wired: no AGENTS.md block (rerun setup with --consent-instructions), or start Copilot with --agent smsai-lead" });
    return notes;
  },
};

/** Every supported host, in the order setup lists them. */
export const HOSTS: readonly HostSupport[] = [claudeCode, openCode, codex, copilot];
export const ADAPTERS: HostAdapter[] = HOSTS.map((h) => h.adapter);
export const DEFAULT_HOST = CLAUDE_CODE;
/**
 * Hosts built but not yet through their real-model end-to-end test (plan section 11: a host that has not passed is not
 * shipped as supported). `setup` adds one only with `--preview-host <id>`, and says so. Copilot: smoke not run yet.
 */
export const PREVIEW_HOSTS: readonly string[] = ["copilot"];

export function hostSupport(id: string): HostSupport | undefined {
  return HOSTS.find((h) => h.id === id);
}

/**
 * The hosts this project was set up for (the lock's list), or the default host before setup, so a project that was never
 * set up is checked against the host it would get (and refused for its missing settings). An id this SMSAI does not know
 * is returned in `unknown`, for the caller to report: it is never skipped silently.
 */
export function projectHosts(projectDir: string, lock: GeneratedLock | null = readLock(projectDir)): { hosts: HostSupport[]; unknown: string[] } {
  const ids = lock?.hosts.length ? lock.hosts : [DEFAULT_HOST];
  const hosts = ids.map(hostSupport).filter((h): h is HostSupport => h !== undefined);
  return { hosts, unknown: ids.filter((id) => !hostSupport(id)) };
}

/**
 * Usage across the project's hosts, in one result: a run happens in one host, and each host's reader returns only its own
 * records, so the union is that run's usage. Available when any host's records are; the problems and the reasons of hosts
 * without records are kept.
 */
export function readProjectUsage(projectDir: string, options?: ReadOptions): UsageReadResult {
  const results = projectHosts(projectDir).hosts.map((h) => ({ h, r: h.readUsage(projectDir, options) }));
  const ok = results.filter((x): x is { h: HostSupport; r: Extract<UsageReadResult, { available: true }> } => x.r.available);
  if (ok.length === 0) return { available: false, reason: results.map((x) => (x.r.available ? "" : `${x.h.title}: ${x.r.reason}`)).filter(Boolean).join("; ") || "no host is set up" };
  if (ok.length === 1) return ok[0]!.r;
  const sessions: SessionUsage[] = ok.flatMap((x) => x.r.sessions);
  const problems: UsageProblem[] = ok.flatMap((x) => x.r.problems);
  return { available: true, recordsDir: ok.map((x) => x.r.recordsDir).join("; "), sessions, problems };
}
