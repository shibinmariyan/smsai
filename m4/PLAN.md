# M4 — Codex, GitHub Copilot, OpenCode: plan

Decision V5 (2026-12-22): one v2 release with every host, so M4 and M5 are on the release path. Exit (plan line 1007):
"Each host's capability row is verified ... before its adapter is built. The end-to-end test passes on each at the level
its probe proves; no host is listed as enforced without that proof."

Installed on the maintainer's machine (2026-12-22): codex-cli 0.175.0, opencode 1.18.34, GitHub Copilot CLI 1.0.124.
The M0 rows were probed on codex 0.175.0 and opencode 1.18.34 (same versions).

## Order

| # | Item | Needs | Status |
|---|---|---|---|
| 1 | Hands-on TUI checks: H-11 to H-13 on Codex and OpenCode, H-27 after compaction on OpenCode (`m0/HANDS-ON.md`) | The user, at a terminal (blocking, V5) | Open |
| 2 | Runner placement on Codex (below): probe whether an MCP server Codex starts runs outside its sandbox | A probe with a model (user's login) | Done 2026-12-22: H-09m yes (`m0/FINDINGS.md`) |
| 3 | GitHub Copilot CLI probe: the H-01 to H-29 rows (never probed; decision K4 put it in M1–M3) | A probe harness for Copilot and the user's Copilot login | Partly done 2026-12-22: 13 rows (`m0/FINDINGS.md`); H-01, H-04, H-16 to H-18, H-20, H-21, H-23 to H-27, H-29 open; H-11 to H-13 hands-on |
| 4 | Host-neutral parts the adapters share: generated-file plan per host, `doctor` and `sync` per host, settings check per host, usage reader per host (Codex session records, `opencode.db`) for budgets | — | Registry done 2026-12-22 (`src/hosts/registry.ts`: setup, doctor, run start, report, upgrade and usage go through it); per-host readers come with each adapter. `smsai mcp` built (`src/mcp/server.ts`) |
| 5 | OpenCode adapter: `opencode.json` (or `OPENCODE_CONFIG` in local mode) with `"*": "deny"`, per-agent `permission` (H-15 yes), `task: deny` for every agent but the Lead (H-20), `default_agent: "lead"`, `instructions` pointing at the rules, `skills.paths`, `.opencode/command/smsai.md`; body-only agent prompt files (H-23) | 4 | Built 2026-12-22 (`src/hosts/opencode/`): `opencode.json` (`permission` owned whole, agents, `default_agent` with consent), body-only prompts in `.opencode/smsai/agents/`, skills in `.opencode/skills/`, settings check on `opencode debug config` (level "partly enforced", V4 (a)), usage from `opencode.db`. OpenCode accepted the generated config with no key dropped. Smoke: `m1/smoke/opencode.mjs` |
| 6 | Codex adapter: `.codex/config.toml` permissions profile (P1 secrets by name, H-04 no; `.smsai/` and `AGENTS.md` read, H-10p), execpolicy rules in `$CODEX_HOME/rules` or the project equivalent, `[agents]` roles as TOML through `config_file` (D6; no per-role tool list or path scope: H-14 partial, H-15 no), skills generated into `.agents/skills` (H-23), rules written into `AGENTS.md` (H-22 no), `npm_config_update_notifier=false` through `shell_environment_policy.set` | 2, 4 | Open |
| 7 | Copilot adapter, at the level its probe proves | 3, 4 | Open |
| 8 | End-to-end smoke per host on both samples (`m1/smoke/<host>.mjs`), then the release rate runs after M5 (V5: 10 cheap + 10 stronger model per sample per host) | 5–7 | Open |

## Runner placement on Codex (blocks item 6)

M0 H-09 on Codex is "no": an execpolicy `allow` rule does not take a command out of the sandbox, and `.smsai/`, the home
folder and `CODEX_HOME` are read-only inside it. The Lead runs `smsai stage start` and the other runner commands as shell
commands, so on Codex the runner could not write `.smsai/` or the sealed copy under `~/.smsai/projects`.

| Option | Effect | Trade-off |
|---|---|---|
| (a) Make `.smsai/` and the seal folder writable in the profile | The runner works inside the sandbox | Agents can then write the runner's records and the seal that should catch it: P6 is lost, not merely detective. Rejected |
| (b) SMSAI starts Codex as its child (W1's runner-started agents) | The runner is outside by construction | Gives up the single chat in the user's own Codex session (W1 decided the Lead in the session); large change |
| (c) The runner as an MCP server (`smsai mcp`), which Codex starts itself | If Codex starts MCP servers outside the command sandbox, runner calls become MCP tool calls and the runner writes `.smsai/` with the user's rights, while the shell still cannot | To probe: where Codex runs MCP servers, whether the sandbox applies to them, and how Codex asks before a tool call (the ask-list commands, R29, need the host's dialog). Also a second runner interface to keep in step with the CLI |

Recommended: probe (c) first (item 2). If MCP servers are sandboxed too, the choice is between (b) and shipping Codex
with P6 detective only, recorded as such.

**Result 2026-12-22: (c).** H-09m yes: Codex runs the MCP server outside its sandbox; it needs `default_tools_approval_mode = "approve"` for the runner's own tools. Built as `smsai mcp` (item 4), a thin wrapper over the same command handlers, so the CLI and the MCP tools cannot drift.

## Open decisions that M4 meets

- V4: OpenCode has no OS sandbox. Recommended (a): partly enforced, with the report's first line saying so. **Built as (a)** (level "partly enforced" in doctor and the report) pending the user's decision.
- **C1 (found 2026-12-22): where Codex's profile lives.** Codex's permission profile accepts only absolute paths (M0: relative and `:project_roots/` entries had no effect), so a `.codex/config.toml` that names the secret files and `.smsai/` is different on every machine. Options: (a) generate `.codex/config.toml` untracked in both modes (excluded through `.git/info/exclude`) and have `sync` rewrite it per machine; teammates each run `smsai sync`; (b) write it into the user's `$CODEX_HOME` as a profile and start Codex with `-p smsai` (H-20: a profile is a config layer); setup then writes outside the project; (c) commit it with absolute paths: breaks on every other machine. Recommended: (a). Also needed from the user: the project must be trusted in the user's Codex config (`trust_level = "trusted"`, H-26c), which setup will not write.
- **C2 (found 2026-12-22): Copilot's MCP exemption is all or nothing.** The runner leaves Copilot's sandbox only with `sandbox.sandboxMcpServers: false`, which takes every MCP server out (the user's own and GitHub's). Options: (a) accept it, and say so in setup and the report; (b) keep MCP servers sandboxed and run the runner inside the sandbox (P6 detective, as Codex was before H-09m). Recommended: (a) when the user has no other MCP servers, otherwise ask at setup. Related (H-26r/ra/u): repository settings do not set Copilot's sandbox policy; only the user's `~/.copilot/settings.json` does, and paths relative to the session folder make one policy fit every project. So a Copilot setup must write the user's settings (the sandbox policy, `sandboxMcpServers: false`, `allowBypass: false`, the `smsai mcp` server) once, outside the project, with the user's consent; the hook (`.github/hooks/`) and the agents (`.github/agents/`) are committed.
- Kiro as an eighth host (added 2026-12-17): not installed here; its decisions are open.
- V3 (M5): Cursor without paid access, and its sandbox unavailable on Ubuntu 22.04 with AppArmor 3.
- Gemini CLI (M5) is not installed here.
- **S1 (found 2026-12-22, blocks 2.0.0): check commands do not run sandboxed.** Plan section 8 item 6 says a check command "runs inside the same sandbox as the agents". `runCheck` (`src/gates/check.ts`) starts it with a plain `spawn`, and the runner runs outside the host sandbox (Claude Code `excludedCommands`, Codex and Copilot through `smsai mcp`). So `smsai check -- npm test` runs test code an agent may have edited with the user's file and network access. The environment is cleared and the script file is pinned, but the code the script loads is not. Options: (a) the runner wraps each check in its own OS sandbox: `bwrap` on Linux, which every host sandbox here already needs, and `sandbox-exec` on macOS. Project writable except the protected paths; P1 paths hidden; network off unless the confirmed command allows it. Windows reports "not sandboxed". (b) Use `@anthropic-ai/sandbox-runtime`, the first runtime dependency, which also filters domains. (c) Keep the plain spawn and relabel checks as detective in the control table and the report. Recommended: (a).
