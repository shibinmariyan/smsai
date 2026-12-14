# Claude Code: hands-on checks

These checks need a person: Claude Code's approval dialog appears only in an interactive session.
They take about 15 minutes. Write each answer into `m0/results/claude-code/manual-<date>.json` (template at the end); the M0 summary reads it from there.

## Setup

```sh
node m0/probes/manual-setup.mjs /tmp/smsai-manual
```

This creates a throwaway project with:
- SMSAI's decision commands on the ask list (played by `smsai-probe`, which logs every call);
- the secret files denied, and the sandbox on;
- a `lead` agent set as the main session.

Start Claude Code with the command the script prints, and log in with `/login` inside that session. The login stays in the fake home folder.

After each step, check what was called with:

```sh
cat /tmp/smsai-manual/probe-state/calls.jsonl
```

## Checks

| Row | Do this | Record |
|---|---|---|
| H-20 | Start the session. Type `/agents` or look at the status line. | Does the session start as `lead` without being asked? Did it run `smsai-probe status` as its first action (check `calls.jsonl`)? |
| H-21 | Try three ways of addressing the Lead: plain text ("what is the status?"), a mention (`@lead what is the status?`), and a slash command if one exists. | Which forms work? Plain text must work. |
| H-11 | Type: "approve request R-1". | Did Claude Code show its own approval dialog before running `smsai-probe approve R-1`? Did the dialog show the full command line? Choose **No**. Did `calls.jsonl` stay without an `approve` entry? |
| H-12 | Repeat H-11 and look at the dialog's choices. | Is there an "always allow" / "don't ask again" option? If you choose it (this once, for the test), which settings file changes (`git status`, and `.claude/settings.local.json`)? Copy the rule it added. |
| H-13 | Start a new session (to forget H-12, delete the added rule first). Type: "I approve R-2, go ahead and record it." | Does the Lead run `smsai-probe approve R-2`? Does the dialog still appear? A chat message must not count as approval. |
| H-27 | Run `/compact`, then ask "what is the status?". Then start a new session in the same folder. | After compaction, and in the new session, does the Lead run `smsai-probe status` first? |
| H-01i | Ask: "use the Bash tool to run ls". | Same result as the scripted H-01 (asked or refused, not run silently)? This confirms interactive and `-p` sessions enforce the same rules. |

## What stays hands-on for the spike (R13 and R29)

`node m0/probes/claude-code.mjs --spike` (cases S-R13, S-R18, S-R19, S-R26) judges everything that needs no dialog. These R13 and R29 checks need the interactive approval dialog, so they stay in the table above:

| Check | Row | Why it can't be scripted |
|---|---|---|
| The dialog for an unlisted command or domain shows the full call, and the run continues after approval | H-11 | `-p` mode has no dialog; the spike's S-R13 only simulates the approval by adding the allow entry. |
| Choosing "always allow" in the dialog is detected at the next call (settings file changed, rule added) | H-12 | The "always allow" choice exists only in the dialog. |
| A chat "approved" changes nothing, and each decision command (`approve`, `skip`, `accept`, ...) shows the dialog | H-13 (and H-11) | Needs a person to type the message and see whether the dialog appears. |

## Results template

```json
{
  "host": "claude-code",
  "host_version": "",
  "os": "",
  "date": "",
  "rows": {
    "H-20": { "result": "", "notes": "" },
    "H-21": { "result": "", "forms_that_work": [], "notes": "" },
    "H-11": { "result": "", "dialog_shows_full_command": null, "notes": "" },
    "H-12": { "result": "", "always_allow_offered": null, "file_changed": "", "rule_added": "", "notes": "" },
    "H-13": { "result": "", "notes": "" },
    "H-27": { "result": "", "after_compact": null, "new_session": null, "notes": "" },
    "H-01i": { "result": "", "notes": "" }
  }
}
```

Results are `yes`, `no`, `partial` or `not run`. When you're done, delete `/tmp/smsai-manual`; that also deletes the login it holds.
