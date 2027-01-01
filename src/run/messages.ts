// The message catalog (plan section 2 and section 8, item 6; R2). Every message the runner prints has an id
// and a text here. The list is exported so the Lead's instruction for each id can be written from it
// (`MESSAGES`: id, kind, when, params). A test fails if source in src/run uses an id not listed, or a listed
// id nothing uses. Text templates use {param} placeholders.
export type MessageKind = "info" | "refusal" | "stop" | "question";

export interface MessageDef {
  id: string;
  kind: MessageKind;
  /** When the runner prints it; for the author of the Lead's instruction. */
  when: string;
  text: string;
  params: readonly string[];
}

const def = (id: string, kind: MessageKind, when: string, text: string, params: readonly string[] = []): MessageDef => ({ id, kind, when, text, params });

export const MESSAGES: readonly MessageDef[] = [
  def("runner.busy", "refusal", "Another smsai command holds the runner lock.", "Another smsai command is running ({holder}). Wait for it to finish, then repeat the call.", ["holder"]),

  def("task.created", "info", "A change request was saved as a task and planning can begin.", "Task {task} saved. Triage it and prepare the work plan.", ["task"]),
  def("task.created.waiting-init", "info", "A task was saved but the project is not initialised.", "Task {task} saved as waiting for init. The project must be initialised first.", ["task"]),
  def("task.created.queued", "info", "A task was saved while another run is active.", "Task {task} saved as queued: another run is active. Ask the user whether to continue that run or finish or abort it first.", ["task"]),
  def("task.refused.empty-request", "refusal", "The request text is empty.", "A task needs the request text."),
  def("task.refused.unknown", "refusal", "A task id was not found in the task list.", "There is no task {task}.", ["task"]),
  def("task.refused.transition", "refusal", "A task event is not allowed from the task's status.", "Task {task} is {status}; the event {event} does not apply.", ["task", "event", "status"]),
  def("task.status-changed", "info", "A task moved to a new status.", "Task {task} is now {status}.", ["task", "status"]),

  def("run.started", "info", "The run folder, tracker and first log entry were created.", "Run {run} started for {task} on the {tier} tier with {stages} stages.", ["run", "task", "tier", "stages"]),
  def("run.skills-skipped", "info", "At run start a user skill no longer matches its recorded hash, or its files are gone.", "User skill(s) not loaded for this run: {skills}. The user adds them again with smsai skill add; the final report names them.", ["skills"]),
  def("run.started.recovered", "info", "A run start that was cut off was completed.", "Run {run} for {task} ({tier} tier, {stages} stages) was already created; the task now shows it running.", ["run", "task", "tier", "stages"]),
  def("run.queued", "info", "Another run is active, so this task was queued.", "Task {task} is queued: run for {active} is active.", ["task", "active"]),
  def("run.none-active", "info", "Resume was asked but no run is active.", "No run is active."),
  def("run.refused.no-run", "refusal", "The run folder or its state is missing.", "There is no run {run}.", ["run"]),
  def("run.refused.already-started", "refusal", "The task already has a run.", "Task {task} already has run {run}.", ["task", "run"]),
  def("run.refused.task-status", "refusal", "The task is not waiting for approval of its plan.", "Task {task} is {status}; a run starts only after the plan is shown and approved.", ["task", "status"]),
  def("run.refused.plan-not-approved", "refusal", "No user approval exists for the plan hash.", "The plan of {task} is not approved at that hash. Nothing starts before approval.", ["task"]),
  def("run.refused.tier-unknown", "refusal", "The tier is not one of the defined tiers.", "{tier} is not a tier.", ["tier"]),
  def("run.refused.profile", "refusal", "The plan profile is malformed.", "The plan profile is not valid."),
  def("run.refused.host-not-enforced", "refusal", "At run start the host settings do not make the user's decision commands ask (R24, R9).", "The host settings do not enforce the user's approval dialogs ({count} finding(s)), first: {first}. Tell the user to run smsai sync (or smsai doctor); nothing was started.", ["count", "first"]),
  def("run.refused.production-env", "refusal", "At run start the environment holds production credentials or a remote database URL (plan section 8, P1); names only, never values.", "The environment holds production credentials or a remote database URL ({count} variable(s): {first}). Tell the user to start the host without them; nothing was started.", ["count", "first"]),
  def("run.refused.template-secret", "refusal", "At run start an environment template holds a real-looking value (plan section 8, P1): agents would send it to the model provider. File and line only, never the value.", "An environment template holds a real-looking value ({count} place(s)), first: {first}. Tell the user to replace it with a placeholder or mark it with the smsai approve secret line shown; nothing was started.", ["count", "first"]),
  def("run.refused.org-policy", "refusal", "At run start a policy layer (organisation) lowers a core protection or allows what the core denies (R17).", "The {layer} policy lowers a core protection ({count} finding(s)), first: {first}. Tell the user; nothing was started until it is fixed (smsai policy check --file).", ["layer", "count", "first"]),
  def("run.refused.tier-graph", "refusal", "The tier's stage graph is invalid.", "The {tier} tier's stage graph is invalid: {first}. Run smsai doctor.", ["tier", "first"]),
  def("run.refused.no-base-branch", "refusal", "No confirmed base branch exists, so the task branch cannot be created.", "No base branch is confirmed, so the branch for {task} cannot be created. Ask the user to run smsai init --confirm with the base branch; nothing was started.", ["task"]),
  def("run.refused.dirty-tree", "refusal", "The working tree is not clean at run start; the changed and untracked files are named.", "The working tree is not clean ({count} file(s): {files}), so the task branch is not created. Ask the user to commit, stash or remove them; nothing was started.", ["count", "files"]),
  def("run.refused.base-behind", "refusal", "The local base branch is behind its remote-tracking branch.", "Local {base} is {count} commit(s) behind {remote}. Ask the user to fetch and bring {base} up to date; fetching needs their credentials, so the runner never fetches. Nothing was started.", ["base", "remote", "count"]),
  def("run.refused.branch-exists", "refusal", "The task's branch name is taken by a branch HEAD is not on.", "The branch {branch} already exists and HEAD is not on it. Ask the user to switch to it to resume, or to rename or delete it; nothing was started.", ["branch"]),
  def("run.refused.branch", "refusal", "The branch name or a git step failed (bad pattern, missing base, git error).", "The task branch could not be created: {detail}. Tell the user; nothing was started.", ["detail"]),
  def("run.refused.branch-rule", "refusal", "The task branch name breaks a branch rule of a policy layer (prefix or protected branch).", "The task branch {branch} breaks a branch rule: {first}. Tell the user; nothing was started.", ["branch", "first"]),
  def("run.refused.required-stage", "refusal", "A policy requires a stage that the tier does not have, so the plan cannot meet it.", "The policy requires the {stage} stage ({reason}), but the {tier} tier has no such stage. Tell the user: move to a tier that has it, or remove the requirement (the user's decision).", ["stage", "reason", "tier"]),
  def("run.refused.secret-rules", "refusal", "The project's secret-scan rules file (.smsai/secret-rules.json) is not valid, at run start or at the commit.", "The project's secret rules are not valid ({count} problem(s)), first: {first}. Nothing proceeds with a scan that cannot run as the user configured it. Tell the user; the file is theirs to fix (smsai doctor lists every problem).", ["count", "first"]),
  def("run.resume.next", "info", "Resume: the next row to work on.", "Run {run}: next is {stage} ({status}).", ["run", "stage", "status"]),
  def("run.resume.attempt-open", "info", "Resume: the stage has an attempt that waits for its handoff.", "Run {run}: {stage} has attempt {attempt} open. Wait for its handoff, or start the stage again for a new attempt.", ["run", "stage", "attempt"]),
  def("run.resume.all-done", "info", "Resume: every row is done or skipped.", "Run {run}: every row is finished.", ["run"]),
  def("run.aborted", "info", "A task was stopped.", "Task {task} was aborted. The agents' changes stay in the working tree.", ["task"]),
  def("run.aborted.report", "info", "A task with a run was stopped; the final report was written and the run folder removed.", "Task {task} was aborted. The agents' changes, the task branch and any commit stay. Final report: {report}.", ["task", "report"]),
  def("run.aborted.discarded", "info", "A task was stopped with --discard: the files the run's ledger lists were put back as at the base commit.", "Task {task} was aborted. {restored} file(s) the run changed were restored from the base commit ({failed} could not be). Files the run did not list were left alone; the task branch and any commit stay.", ["task", "restored", "failed"]),
  def("run.refused.discard-no-base", "refusal", "`abort --discard` cannot find the base commit of the run.", "Task {task} has no recorded base commit, so --discard cannot restore files. Abort without --discard and restore them by hand.", ["task"]),
  def("accept.done", "info", "The user accepted the task; the final report was written and the run folder removed.", "Task {task} accepted; it is now PR open. Final report: {report}. The user pushes the branch and opens the pull request.", ["task", "report"]),

  def("stage.started", "info", "A stage attempt was issued.", "{stage} started by {agent}; attempt {attempt}.", ["stage", "agent", "attempt"]),
  def("stage.restarted", "info", "A stage was started again; the earlier attempt id is no longer valid.", "{stage} restarted by {agent}; attempt {attempt} replaces the earlier one.", ["stage", "agent", "attempt"]),
  def("stage.refused.unknown", "refusal", "The run has no such stage.", "Run {run} has no stage {stage}.", ["stage", "run"]),
  def("stage.refused.status", "refusal", "The row is in a status that does not allow the call.", "{stage}: {status}.", ["stage", "status"]),
  def("stage.refused.order", "refusal", "An earlier stage is not done or waived.", "{stage} cannot start: before it, {before}.", ["stage", "before"]),
  def("stage.refused.agent", "refusal", "The agent does not own the stage.", "{agent} does not run {stage}.", ["agent", "stage"]),
  def("stage.refused.inputs-missing", "refusal", "A required input has no document or fact behind it.", "{stage} cannot start: missing input {inputs}.", ["stage", "inputs"]),
  def("stage.refused.approval-missing", "refusal", "A document made earlier is not approved at its current hash.", "{stage} cannot start: waiting for the user's approval of {documents}.", ["stage", "documents"]),
  def("stage.refused.bug-not-reproduced", "refusal", "An implementation stage of a bug-tier task was started but the bug has no failing reproduction test on record.", "{stage} cannot start: bug {bug} is {status}, not reproduced. The QA Engineer's reproduction test must fail on the base first (test-spec, citing the failing smsai check run).", ["stage", "bug", "status"]),
  def("stage.refused.document-stale", "refusal", "A document the stage builds on is void or built on a superseded parent.", "{stage} cannot start: {first}. The document must be re-approved or replaced first.", ["stage", "first"]),
  def("stage.refused.assumption-open", "refusal", "An input document has an assumption that is not confirmed, answered or accepted.", "{stage} cannot start: {count} assumption(s) in its inputs are still open, first {first}. The user answers or accepts them; work that depends on an assumption waits.", ["stage", "count", "first"]),
  def("stage.refused.blocker-open", "refusal", "An open blocker question names the stage or one of its input documents.", "{stage} cannot start: blocker question {questions} is open. The user answers or waives it first.", ["stage", "questions"]),
  def("run.refused.stopped", "refusal", "The run was stopped at a stage end because the change needs stages the plan lacks.", "Run {run} is stopped: {first}. Nothing continues until the user re-plans.", ["run", "first"]),
  def("run.stopped.outgrew-plan", "stop", "At a stage end the changed files need stages the approved plan does not have (R49).", "Stopped at the end of {stage}: {first}. The plan lacks {missing}. The user must re-plan with those stages; they run and are approved first, and the reviews this change invalidates run again.", ["stage", "first", "missing"]),
  def("run.replanned", "info", "A re-plan was applied to a stopped run: stages added, finished work kept, invalidated work reopened, the stop cleared.", "Run {run} re-planned from the {from} tier to the {tier} tier (plan {plan}). Added: {added}. Run again: {reopened}. The added stages run first, in order, and the user approves their documents before anything after them starts.", ["run", "from", "tier", "plan", "added", "reopened"]),
  def("run.refused.replan-not-stopped", "refusal", "A re-plan was asked for a run that is not stopped.", "Run {run} is not stopped, so there is nothing to re-plan.", ["run"]),
  def("run.refused.replan-plan", "refusal", "The plan given for a re-plan is the current plan, an applied one, or was approved before the stop.", "Run {run} cannot re-plan on this plan: {reason}.", ["run", "reason"]),
  def("run.refused.replan-tier", "refusal", "The tier of a re-plan is not a move up from the run's tier, or drops a stage the run has.", "Run {run} cannot move from the {from} tier to the {to} tier: {reason}.", ["run", "from", "to", "reason"]),
  def("run.refused.replan-lacks", "refusal", "The new plan still lacks a stage the stop named, or a change in the working tree still needs one.", "Run {run} stays stopped: the new plan still lacks {missing}. Show a plan that has them, with the tier that includes them, and ask the user to approve it.", ["run", "missing"]),
  def("run.paused.budget", "stop", "A budget reached its pause level after a step, or before an attempt was issued; or the budgets in smsai.json are not valid.", "Run {run} is paused: {lines}. Budgets are soft caps, so a step can overshoot one. Nothing continues until the user decides to raise the budget (in .smsai/smsai.json) or to stop the task.", ["run", "lines"]),
  def("handoff.personal-data", "info", "A handoff, its body or a changed doc or fixture holds an e-mail address, phone number, card number or configured national id (R5).", "Personal data warning: {count} place(s), first {first}. This does not block the step. Tell the user; the places are file and line only, and the final report lists them.", ["count", "first"]),
  def("version.refused.requires", "refusal", "The project's `requires` range excludes the installed SMSAI, or the installed one is older than the one that wrote the project (R10).", "This project needs SMSAI {requires} (last written by {recorded}); you have {installed}. Tell the user to install a version in that range; nothing was changed.", ["requires", "recorded", "installed"]),
  def("version.refused.upgrade-needed", "refusal", "The installed SMSAI is a minor or major step ahead of the one that wrote the project, and `smsai upgrade` has not run (R10).", "SMSAI {installed} is installed but this project was last written by {recorded}. The user must run smsai upgrade first (it is their decision, so do not run it); nothing was changed.", ["recorded", "installed"]),
  def("version.refused.schema-newer", "refusal", "A file has a newer schema than this SMSAI reads (R10).", "{file} has schema {schema}, newer than the {supported} this SMSAI reads. Tell the user to install SMSAI {need} or later; nothing was changed.", ["file", "schema", "supported", "need"]),
  def("version.stopped.major-run", "stop", "The active run started on an older major version of SMSAI (R10).", "Run {run} started on SMSAI {started} and {installed} is a major change. Tell the user: finish the run on {started}, or abort it.", ["run", "started", "installed"]),
  def("run.budget-warning", "info", "A budget reached its warning level; the run continues.", "Budget warning for run {run}: {lines}. The run continues; tell the user.", ["run", "lines"]),
  def("stage.waiting-approval", "question", "A stage ended with a document the user must approve.", "{stage} done by {agent}; waiting for the user's approval of {documents}.", ["stage", "agent", "documents"]),
  def("stage.skipped", "info", "The user skipped a stage.", "{stage} skipped (waived): {reason}.", ["stage", "reason"]),
  def("stage.skip-refused.mandatory", "refusal", "Security review and QA cannot be skipped.", "{stage} is mandatory and cannot be skipped.", ["stage"]),
  def("stage.skip-refused.required", "refusal", "A policy requires this stage, so it cannot be skipped.", "{stage} is required by the {layer} policy ({reason}) and cannot be skipped. Removing the requirement is the user's decision (smsai policy remove).", ["stage", "layer", "reason"]),
  def("stage.skip-refused.reason", "refusal", "A skip needs the user's reason.", "Skipping {stage} needs a reason.", ["stage"]),
  def("stage.blocked", "question", "A blocker was recorded for a stage.", "{stage} is blocked: {reason}. The user must decide.", ["stage", "reason"]),
  def("stage.block-refused", "refusal", "The row cannot be blocked from its status.", "{stage} is {status} and cannot be blocked.", ["stage", "status"]),

  def("db-request.blocked", "question", "A database read request was stored and the stage ended blocked until the user decides (R21).", "{stage} is blocked: database read request {request} (profile {profile}) waits for the user. Stop work now. Show the user the request unchanged with smsai db-request show {request}; the user approves it by running smsai db-read {request} --query with the exact stored query, then start {stage} again and read only db-results/{request}.csv.", ["stage", "request", "profile"]),
  def("add.staged", "info", "The runner staged the open attempt's own changed files.", "Staged {count} file(s) for {stage}.", ["count", "stage"]),
  def("add.refused.no-attempt", "refusal", "smsai add came while no stage attempt is open.", "Staging belongs to a stage attempt, and none is open. Start the stage with smsai stage start first."),
  def("add.refused.path", "refusal", "smsai add refused a path: outside the agent's write scope, protected, a runner or handoff file, or missing.", "Nothing was staged. {first}. Stage only files you changed and may write; handoff files are moved by the runner.", ["first"]),
  def("db-request.refused.no-attempt", "refusal", "A database read request came while no stage attempt is open.", "A database read request belongs to a stage attempt, and none is open. Start the stage with smsai stage start first."),
  def("db-request.refused.unreadable", "refusal", "The draft is not a readable JSON file inside the project, or sits under .smsai/.", "Database read request rejected: {path} is not a readable JSON file inside the project, outside .smsai/.", ["path"]),
  def("db-request.refused.schema", "refusal", "The draft does not have the request shape (profile, query, columns, why, optional row_limit).", "Database read request rejected: {first}.", ["first"]),
  def("db-request.refused.rejected", "refusal", "The request failed the read policy: a write statement, two statements, a bad row limit, a missing reason or columns, or a profile that is missing, not read-only or production.", "Database read request rejected: {first}. Nothing was stored; fix the draft and send it again, or tell the Lead.", ["first"]),

  def("handoff.accepted", "info", "A stage handoff was accepted.", "{stage}: handoff accepted from {agent}.", ["stage", "agent"]),
  def("handoff.verdict-pass", "info", "A review passed with observed evidence.", "{stage}: passed ({agent}).", ["stage", "agent"]),
  def("handoff.verdict-fail", "info", "A review failed; work goes back to the owners.", "{stage}: failed. Back to {owners}; reviews run again: {reopened}.", ["stage", "owners", "reopened"]),
  def("handoff.rounds-exceeded", "stop", "A finding failed the configured number of rounds.", "{stage}: failed {rounds} rounds on the same finding. Stop and ask the user how to proceed.", ["stage", "rounds"]),
  def("handoff.cleared", "info", "A QA pass was accepted and the clearance was recorded for the staged tree.", "{stage}: passed ({agent}). Clearance recorded for tree {tree}. Run smsai commit now: the commit is your step, not the user's, and it is local only. The user's decision comes after it: accepting the task.", ["stage", "agent", "tree"]),
  def("handoff.gates-passed", "info", "On the trivial tier the developer's handoff passed the runner gates for the staged tree.", "{stage}: handoff accepted from {agent}. The runner gates passed for tree {tree}: this is not a security review or a QA clearance. Run smsai commit now: the commit is your step, not the user's, and it is local only. The user's decision comes after it: accepting the task.", ["stage", "agent", "tree"]),
  def("handoff.needs-design", "question", "A developer says the design is wrong or incomplete; the task stops at needs design (R34).", "{stage}: needs design. The request is in the IMPL file. The Architect must update the LLD and the user must approve it before work resumes.", ["stage"]),
  def("handoff.blocked", "question", "A handoff reported a blocker.", "{stage}: blocked ({reason}). The user must decide.", ["stage", "reason"]),
  def("handoff.rejected.unreadable", "refusal", "The control record is unreadable or outside the project.", "Handoff rejected: {path} is not a readable JSON file inside the project.", ["path"]),
  def("handoff.rejected.schema", "refusal", "The control record does not match the schema.", "Handoff rejected: {first}.", ["first"]),
  def("handoff.rejected.attempt-unknown", "refusal", "The attempt id was never issued.", "Handoff rejected: attempt {attempt} is unknown. Stages start only through the runner.", ["attempt"]),
  def("handoff.rejected.attempt-used", "refusal", "The attempt already has an accepted handoff.", "Handoff rejected: attempt {attempt} was already used.", ["attempt"]),
  def("handoff.rejected.attempt-stale", "refusal", "A newer attempt of the stage replaced this one.", "Handoff rejected: attempt {attempt} of {stage} is older than the current one.", ["attempt", "stage"]),
  def("handoff.rejected.stage-not-running", "refusal", "The row is not in progress.", "Handoff rejected: {stage} is not in progress ({status}).", ["stage", "status"]),
  def("handoff.rejected.outcome", "refusal", "The outcome does not fit the stage kind.", "Handoff rejected: {stage} cannot end with {outcome}; allowed: {allowed}.", ["stage", "outcome", "allowed"]),
  def("handoff.rejected.blockers", "refusal", "Blockers and outcome disagree.", "Handoff rejected: {stage} blockers and outcome do not agree.", ["stage"]),
  def("handoff.rejected.findings", "refusal", "A failed verdict's findings are incomplete or name a wrong owner.", "Handoff rejected: {stage} findings: {first}.", ["stage", "first"]),
  def("handoff.rejected.inputs-changed", "refusal", "Input hashes differ from the pinned ones.", "Handoff rejected: inputs of {stage} differ from the pinned ones ({first}).", ["stage", "first"]),
  def("handoff.rejected.path-not-writable", "refusal", "A changed or produced path is outside what the agent may write.", "Handoff rejected: {stage} paths: {first}.", ["stage", "first"]),
  def("handoff.rejected.path-protected", "refusal", "A changed path is protected or forbidden by a policy layer.", "Handoff rejected: {stage} changed {path}, which the {layer} policy keeps agents away from ({kind}: {reason}).", ["stage", "path", "layer", "kind", "reason"]),
  def("handoff.rejected.check-scripts", "refusal", "A script that a policy check command runs changed since it was pinned (run start) or approved, so the check did not run and the handoff is not accepted (plan item 10).", "Handoff rejected: the {layer} policy's check {name} did not run at the {stage} gate: {why} ({files}). Show the user what changed in those files and ask them to decide. You never accept it yourself. To accept the change for this run, the user runs: smsai approve check-scripts {ref} --hash {hash}.{again} Otherwise the change to the script is undone and the handoff sent again.", ["layer", "name", "stage", "files", "why", "ref", "hash", "again"]),
  def("handoff.rejected.check-command", "refusal", "A policy check command of this stage's gate failed (or was refused by the core protections), so the handoff is not accepted.", "Handoff rejected: the {layer} policy's check {name} {outcome} at the {stage} gate. Its output is in {log} (run folder); fix what it reports and hand off again.", ["layer", "name", "outcome", "stage", "log"]),
  def("handoff.rejected.citation", "refusal", "A citation, finding location or check-run id does not resolve.", "Handoff rejected: {count} citation(s) of {stage} do not resolve; first {first}.", ["stage", "count", "first"]),
  def("handoff.rejected.no-evidence", "refusal", "A pass has no observed evidence.", "Handoff rejected: the pass of {stage} has no passing smsai check run.", ["stage"]),
  def("handoff.rejected.evidence-not-own", "refusal", "A QA or security pass rests on check runs of another attempt (for example the developer's), or lacks the Security Reviewer's own secret-scan run.", "Handoff rejected: the pass of {stage} needs evidence of its own attempt: {reason}.", ["stage", "reason"]),
  def("handoff.rejected.lld-tasks", "refusal", "An LLD names no implementation task, or one the TDD's task table does not list with a known owner.", "Handoff rejected: {stage}: {first}.", ["stage", "first"]),
  def("handoff.accepted-reported", "info", "An implementation handoff was accepted with no smsai check run cited.", "{stage}: handoff accepted from {agent}. It cites no smsai check run, so anything it says about tests passing is reported, not observed.", ["stage", "agent"]),
  def("handoff.rejected.not-produced", "refusal", "A handoff left out a document that a later stage of the run takes as input.", "Handoff rejected: {stage} must list the {kind} document it made in produced (kind {kind}, its path among the changed paths); a later stage needs it.", ["stage", "kind"]),
  def("handoff.rejected.no-report", "refusal", "A security review or QA handoff has a verdict but produced no SEC or QA report.", "Handoff rejected: {stage} must produce its {kind} document (a produced entry of kind {kind}, among the changed paths).", ["stage", "kind"]),
  def("handoff.rejected.trace", "refusal", "The traceability gate (R33) found a problem at the end of the stage.", "Handoff rejected: the traceability gate failed at the end of {stage}: {count} finding(s), first: {first}.", ["stage", "count", "first"]),
  def("handoff.rejected.no-clearance", "refusal", "A QA pass cannot be a clearance: the staged tree is missing, unstaged changes exist, or it differs from the tree the security review passed on.", "Handoff rejected: {stage} cannot clear the change: {reason}.", ["stage", "reason"]),
  def("handoff.rejected.trivial-gates", "refusal", "A trivial-tier handoff failed a runner gate (evidence, scans, tree or the not-small limits).", "Handoff rejected: the runner gates for {stage} failed: {first}.", ["stage", "first"]),
  def("handoff.rejected.flags-unacknowledged", "question", "Injection flags wait for the user.", "Handoff of {stage} waits: {count} injection flag(s) need the user's acknowledgement (attempt {attempt}). Show them unchanged.", ["stage", "count", "attempt"]),
  def("handoff.rejected.unreadable-file", "refusal", "A changed file cannot be read, or a produced document cannot be parsed (R4).", "Handoff rejected: {stage} cannot be checked: {first}.", ["stage", "first"]),
  def("handoff.rejected.not-owner", "refusal", "A stage changed a file that belongs to the QA Engineer's tests (R34).", "Handoff rejected: {stage} changed a file it does not own: {first}.", ["stage", "first"]),
  def("handoff.rejected.impl-rewritten", "refusal", "A later round rewrote an earlier entry of an IMPL file (R34).", "Handoff rejected: {stage} rewrote earlier IMPL history: {first}.", ["stage", "first"]),
  def("handoff.rejected.bugs", "refusal", "A bug file differs from the runner's record at the end of a stage (an agent changed a status or the history, or a file is missing).", "Handoff rejected: {count} bug record problem(s) at the end of {stage}, first: {first}. Bug statuses change only through the runner.", ["stage", "count", "first"]),
  def("bug.event-refused", "info", "A runner event for the bug linked to the task could not be recorded (the bug is not in the status the event needs).", "Bug {bug}: the runner could not record {event}: {reason}. The step itself stands; tell the user.", ["bug", "event", "reason"]),
  def("bug.not-reproduced", "question", "A bug-tier test-spec handoff was accepted but cited no failing check run, so the bug is not marked reproduced.", "Bug {bug}: the test-spec was accepted, but no cited smsai check run failed, so the bug is not reproduced. Ask the user what to do.", ["bug"]),

  def("commit.made", "info", "The runner made the one local commit of the task on the cleared tree.", "Committed {sha} for {task}: the staged tree is the cleared tree. Nothing is pushed. PR description: {pr}. Give the final report; the user accepts the task with: smsai accept {task}", ["sha", "task", "pr"]),
  def("commit.recovered", "info", "A commit with the cleared tree already existed on the branch; it was recorded and no second commit was made.", "Commit {sha} for {task} already existed on {branch} with the cleared tree; it is now recorded. No second commit was made. Give the final report; the user accepts the task with: smsai accept {task}", ["sha", "task", "branch"]),
  def("commit.refused.state", "refusal", "There is no run in a state that allows the commit.", "There is nothing to commit: {reason}.", ["reason"]),
  def("commit.refused.no-clearance", "refusal", "The active run has no valid clearance.", "Run {run} has no valid clearance. The Security Reviewer and the QA Engineer must pass on the staged tree first.", ["run"]),
  def("commit.refused.no-gates", "refusal", "A trivial-tier run has no valid runner-gates record.", "Run {run} has no valid runner-gates record. The developer must hand off again, citing passing check runs for the confirmed lint, type-check and test commands on the staged tree.", ["run"]),
  def("commit.refused.branch", "refusal", "HEAD is not on the run's task branch, or is on the base branch.", "Commit refused: HEAD is on {current}, not the task branch {branch}. The runner never commits on another branch. Ask the user to switch to {branch}.", ["current", "branch"]),
  def("commit.refused.branch-rule", "refusal", "The task branch breaks a branch rule of a policy layer.", "Commit refused: the branch {branch} breaks a branch rule: {first}.", ["branch", "first"]),
  def("commit.refused.not-small", "refusal", "A trivial-tier change touches what makes a task not small, or has more files than the limit.", "Commit refused: the change is not small enough for the trivial tier: {first}. The user re-plans at a higher tier.", ["first"]),
  def("commit.refused.already", "refusal", "The run's commit exists already.", "Run {run} already made commit {sha}.", ["run", "sha"]),
  def("commit.refused.sequence", "refusal", "The run's recorded stage sequence is incomplete.", "Run {run} cannot commit: {first}.", ["run", "first"]),
  def("commit.refused.trace", "refusal", "The traceability gate (R33) failed on the project's documents and tests at the commit.", "Commit refused: the traceability gate failed ({count} finding(s)): {first}. The author fixes the document or test; the stage that owns it runs again.", ["count", "first"]),
  def("commit.refused.unlisted", "refusal", "Staged changes exist that no accepted handoff of the run lists.", "Commit refused: {count} staged path(s) are listed by no accepted handoff of this run: {paths}. The stage that changed them must list them in a handoff, or the user unstages them.", ["count", "paths"]),
  def("commit.refused.stale-documents", "refusal", "A document the run depends on is void or built on a superseded parent.", "Commit refused: {first}. The document must be re-approved or replaced, and the work that depends on it run again.", ["first"]),
  def("commit.refused.gate", "refusal", "A commit gate refused: forbidden path, secret, debug code or staging problem.", "Commit refused: {first}.", ["first"]),
  def("commit.refused.bugs", "refusal", "A bug file differs from the runner's record at the commit.", "Commit refused: {count} bug record problem(s), first: {first}. Bug statuses change only through the runner; the user looks (smsai bug check).", ["count", "first"]),
  def("commit.refused.id-collision", "refusal", "A document id of this branch is also a different document on the base branch (R39).", "Commit refused: {count} document id(s) collide with the base branch, first: {first}; {action}. Nothing is committed until the user decides (smsai doctor lists each).", ["count", "first", "action"]),
  def("commit.refused.voided", "refusal", "The staged tree differs from the cleared tree, so the clearance is void.", "Commit refused: the staged tree is not the cleared tree, so the clearance is void. The Security Reviewer and the QA Engineer run again on the new tree.", []),
  def("commit.refused.voided-gates", "refusal", "The staged tree differs from the tree the trivial runner gates passed on.", "Commit refused: the staged tree is not the tree the runner gates passed on, so that record is void. The developer hands off again after the checks run on the new tree.", []),
  def("commit.refused.git", "refusal", "git failed while committing or while reading the repository.", "Commit failed: {detail}. Tell the user.", ["detail"]),

  def("integrity.stopped.records", "stop", "A run record differs from the copy kept outside the project.", "Stopped: run records changed outside the runner: {files}. Tell the user; run smsai status.", ["files"]),
  def("integrity.stopped.log", "stop", "The audit log chain or its head differs from the copy kept outside the project.", "Stopped: the audit log was changed: {detail}. Tell the user.", ["detail"]),
  def("integrity.stopped.copy-missing", "stop", "An active run has no copy outside the project.", "Stopped: run {run} has no integrity copy to compare with. Tell the user.", ["run"]),
  def("integrity.stopped.host", "stop", "The project policy or the generated host settings changed since the last runner call during a run (R44).", "Stopped: the {what} changed during the run ({files}). Tell the user; run smsai status. Nothing continues until the user has looked and accepted it.", ["what", "files"]),
  def("integrity.stopped.approvals", "stop", "An approval exists that no recorded view backs, or that was made before its view (R58).", "Stopped: {count} approval(s) no view of that hash backs, first: {first}. Tell the user; an approval counts only for a view the runner printed.", ["count", "first"]),
  def("integrity.resealed", "info", "The user accepted the current records as the new baseline.", "Records of run {run} accepted as the new baseline (logged).", ["run"]),

  def("status.integrity-stop", "stop", "Status found records that differ from the copy outside the project.", "Stopped: {detail}. Nothing continues until the user looks.", ["detail"]),
  def("status.not-initialised", "info", "The project is not initialised.", "The project is not initialised."),
  def("status.active-run", "info", "A run is active.", "Run {run} for {task}: {done} of {total} rows finished.", ["run", "task", "done", "total"]),
  def("status.waiting", "info", "No run is active but tasks wait.", "No run is active; {count} task(s) wait.", ["count"]),
  def("status.idle", "info", "Nothing is running or waiting.", "Nothing is running or waiting."),
];

export type MessageId = string;
export interface RunnerMessage {
  id: MessageId;
  text: string;
  params: Record<string, string | number>;
}

const BY_ID = new Map(MESSAGES.map((m) => [m.id, m]));
export const isCatalogId = (id: string): boolean => BY_ID.has(id);

/** Build a message; throws on an id that is not in the catalog or a missing parameter. */
export function msg(id: string, params: Record<string, string | number> = {}): RunnerMessage {
  const d = BY_ID.get(id);
  if (!d) throw new Error(`message id ${id} is not in the catalog`);
  for (const p of d.params) if (!(p in params)) throw new Error(`message ${id} needs parameter ${p}`);
  const text = d.text.replace(/\{(\w+)\}/g, (_m, k: string) => String(params[k]));
  return { id, text, params };
}
