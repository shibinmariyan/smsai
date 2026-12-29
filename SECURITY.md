# Security policy

## Supported versions

| Version | Security fixes |
|---|---|
| 1.x | For one year from the day 1.0.0 is released (the date in `CHANGELOG.md`) |
| 1.0.0-beta.* | None. Update to the newest 1.x version. |

Fixes are published as new 1.x versions on npm (`npm i -g @smsai/cli`). Upgrade to the newest 1.x version to get
them, then run `smsai sync` in each project so the generated host files match.

## Reporting a vulnerability

Report it privately through GitHub: on the repository's **Security** tab, choose **Report a vulnerability**. Please
do not open a public issue, pull request or discussion for it.

Include the SMSAI version (`smsai --version`), the host and its version, your operating system, and the steps that
show the problem. If the report involves a project, leave out its code and data and describe it instead.

## What counts

SMSAI's controls are listed in the README ("What the rules cover") and `smsai doctor` states each host's level for
your machine. A way around any of them is a vulnerability, for example:

- an agent writing outside its own paths, or committing, pushing or publishing;
- an approval being recorded without you, or for a plan different from the one you saw;
- the runner accepting a check result, document or handoff that it did not verify;
- the audit log being changed without `smsai log --verify` finding it;
- a secret reaching a document, a report or the audit log.

A limit that the README or `smsai doctor` already states for a host (such as OpenCode having no sandbox for what an
allowed command does) is not a vulnerability in SMSAI. A bug in a host itself should go to that host's maintainers.
