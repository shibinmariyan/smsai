# Launch post drafts (DRAFT, not posted)

For the maintainer to edit and post under their own name. Every claim below is in the README; nothing claims a
measured pass rate, speed or cost saving, because none has been measured yet (`COMPARISON.md`, Part 2).
Recommended timing: the beta posts (Reddit, dev.to) now, for feedback; Show HN at stable `1.0.0`, once.

## Reddit (r/ClaudeAI; adapt the first line for r/ChatGPTCoding and r/LocalLLaMA)

**Title:** A governed workflow for Claude Code: it plans, waits for my sign-off, security-reviews and tests before it commits (open source, beta)

I kept wanting the same discipline from coding agents on every project: a plan I approve, a review, tests that
really ran, and nothing pushed behind my back. So I built SMSAI.

You ask for a change in Claude Code (also Codex and OpenCode). A Lead agent plans it and proposes a size. You approve
the plan with a command in your own terminal, tied to a hash of the plan, so a "yes" typed in the chat by the model
or by text planted in a repo file does not count. Specialist agents then design, implement, review security and test.
A runner records every step, runs the test commands you confirmed in a cleared environment, and refuses what the
rules do not allow. You get one commit on a task branch plus a PR description. Agents never push.

- `npm i -g @smsai/cli@beta`, then `smsai setup --hosts claude-code`
- Local-first, Apache-2.0, no telemetry, no hooks or plugins; `smsai uninstall` removes exactly what it wrote
- Honest about limits: each host's enforcement level is stated (Claude Code enforced; Codex and OpenCode partly), and
  it is overkill for one-line fixes

It is a beta, and I would like feedback, especially where it gets in your way. Repo: https://github.com/shibinmariyan/smsai

*r/LocalLLaMA angle:* lead with OpenCode and free/local models; say plainly that small models fail more stages and
that SMSAI refuses rather than lets a stage pass unchecked.

## dev.to article outline

**Title:** Coding agents need a process, not just a prompt

1. The problem: an agent that can edit, run and commit will sometimes skip the plan, the review or the tests, and
   tell you it did not.
2. Rules in a prompt are requests; rules in a program are checks. What SMSAI moves out of the prompt and into the
   runner: plan approval by hash, allowed paths per stage, confirmed test commands, the commit gate.
3. A walk-through on a small sample project (screenshots or the terminal recording): request, plan, approval,
   stages, QA clearance, commit.
4. What it does not do: per-host enforcement levels; Windows has no sandbox for checks; cost of the extra stages
   not measured yet.
5. Try it, and what feedback helps.

## X / LinkedIn (short)

Coding agents are good at writing code and bad at stopping to ask. I built SMSAI, a governed workflow for them: in Claude Code, Codex or OpenCode,
it plans, waits for your approval (by hash, in your terminal), reviews security, runs your tests and leaves one local
commit. It never pushes. Open source beta: `npm i -g @smsai/cli@beta` https://github.com/shibinmariyan/smsai

## Show HN (hold for 1.0.0)

**Title:** Show HN: SMSAI – a governed software engineering workflow for coding agents

First comment (by the maintainer): why it exists, the enforcement table per host, what is measured (the pass-rate
runs and the with/without comparison, once they exist) and what is not, and what kind of feedback is wanted.
