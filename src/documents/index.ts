export { DOC_TYPES, DOC_FOLDERS, formatId, parseId, docRelPath, listDocFiles, loadDocuments, type DocType, type DocInfo } from "./types.ts";
export { allocateId, detectCollisions, renumberDocument, COUNTER_FILE, type BaseEntry, type Collision, type RenumberResult, type AllocOptions } from "./ids.ts";
export { reindex, renderIndex, lifecycleOf, supersedesOf, type Lifecycle, type ReindexResult } from "./indexes.ts";
export { verifyApprovals, writeApproval, type VerifyResult, type ApprovalProblem } from "./approvals.ts";
export { approvalView, renderApprovalView, recordView, wasShown, lastShownBody, VIEWS_FILE, type ApprovalView, type ViewRecord } from "./view.ts";
export { addQuestion, answerQuestion, waiveQuestion, closeQuestion, isBlocked, readQuestions, QUESTIONS_FILE, type Question } from "./questions.ts";
export { scanTestSource, scanTestFiles, type TestInfo } from "./test-scan.ts";
export { traceGate, type TracePhase, type TraceResult, type TraceFinding, type PassingTest } from "./trace.ts";
export { downstreamOf, staleApprovals, gateDocument, checkDownstream, writeReapproval, hasValidApproval, DEPENDENCY_KEYS, REAPPROVAL_TYPES, WORK_TYPES, type StaleItem, type RepositoryCheck, type Reapproval } from "./downstream.ts";
