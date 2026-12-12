import { useSyncExternalStore } from "react";
import { SlotNameSchema } from "../../index";
import type { CleverInboxStore, PromptStageId, SlotName, StoredChatSessionRow } from "../../index";
import { sanitizeCopilotDisplayReply } from "../copilot/copilotReplySanitizer";

export type PromptStageUpdateMode = "replace_section" | "replace_all" | "append" | "reset_default";
export type PromptSuggestedFollowUp = "rerun_selected_email" | "open_data_repair" | "none";
export type DataRepairProposalMode = "smart_layered_audit" | "full_reclean" | "clean_tags_only" | "config_checkpoint_only" | "resume_paused";
export type DataRepairProposalRange = "7d" | "30d" | "90d" | "all" | "selected" | "filtered";

export interface PromptStageUpdatePreview {
  stage: PromptStageId;
  mode: PromptStageUpdateMode;
  currentVersion: number;
  beforeDirective: string;
  afterDirective: string;
  addedLines: number;
  removedLines: number;
  diffLines: Array<{ type: "same" | "add" | "remove"; text: string }>;
}

export type ToolName =
  | "propose_rule_patch"
  | "generate_custom_report"
  | "organize_project_table"
  | "write_memory"
  | "read_memory"
  | "read_manual"
  | "propose_local_cleanup"
  | "propose_locked_edits"
  | "propose_prompt_update"
  | "propose_data_repair"
  | "read_pipeline_prompts"
  | "read_event_chains"
  | "propose_event_chain_update"
  | "propose_email_governance"
  | "propose_project_manage"
  | "propose_workspace_preferences"
  | "read_workspace_maintenance"
  | "propose_workspace_maintenance"
  | "read_radar"
  | "search_local_emails";

export type StateChangingTool =
  | "propose_rule_patch"
  | "generate_custom_report"
  | "organize_project_table"
  | "write_memory"
  | "propose_local_cleanup"
  | "propose_locked_edits"
  | "propose_prompt_update"
  | "propose_data_repair"
  | "propose_event_chain_update"
  | "propose_email_governance"
  | "propose_project_manage"
  | "propose_workspace_preferences"
  | "propose_workspace_maintenance";
export interface ReadToolTrace {
  tool: "read_manual" | "read_memory" | "search_local_emails" | "read_pipeline_prompts" | "read_event_chains" | "read_radar" | "read_workspace_maintenance";
  detail: string;
}

export type ProposalStatus = "pending" | "applied" | "undone" | "dismissed" | "failed";

export interface ToolProposal {
  id: string;
  tool: StateChangingTool;
  status: ProposalStatus;
  summary: string;
  payload: Record<string, unknown>;
  undoData?: Record<string, unknown>;
  resultNote?: string;
  kind?: "prompt_update" | "data_repair" | "event_chain_update" | "locked_edits" | "email_governance" | "project_manage" | "workspace_preferences" | "workspace_maintenance";
  rationale?: string;
  updates?: PromptStageUpdatePreview[];
  bootstrapUpdate?: { beforeText: string; afterText: string };
  suggestedFollowUp?: PromptSuggestedFollowUp;
  targetEmailId?: string | null;
  mode?: DataRepairProposalMode;
  range?: DataRepairProposalRange;
  accountId?: string | null;
  explicitEmailIds?: string[];
  candidateCount?: number;
  excludedIgnoredCount?: number;
  excludedLockedCount?: number;
  includedLockedCount?: number;
  overwriteManualLocks?: boolean;
  createCheckpointNote?: string;
  accountMinDates?: Record<string, string>;
  lockedEditSchedule?: "prerequisite_blocking" | "post_summary";
  dependsOnProposalId?: string;
  autoContinueOnPrerequisiteConfirm?: boolean;
  hasDownstreamDependency?: boolean;
  noOpWarning?: boolean;
  errorDiagnostic?: CopilotTurnError;
  failedPhase?: "apply" | "undo";
}

export interface ChatTurnError {
  code?: string;
  title?: string;
  summary: string;
  suggestion?: string;
  retryPrompt: string;
  canOpenSettings?: boolean;
  retryable?: boolean;
  slotName?: SlotName;
  slotLabel?: string;
  modelName?: string;
  status?: number;
}

export type CopilotTurnError = ChatTurnError;

export interface ChatTurn {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: number;
  traces?: ReadToolTrace[];
  proposals?: ToolProposal[];
  error?: ChatTurnError;
}

export interface ChatSession {
  id: string;
  title: string;
  compressedSummary: string;
  turns: ChatTurn[];
  createdAt: number;
}

export type CopilotPhase = "idle" | "sending" | "compacting";
export type CopilotStage = "idle" | "thinking" | "searching" | "validating" | "compacting";

export interface ChatSnapshot {
  sessions: ChatSession[];
  activeSessionId: string;
  isSending: boolean;
  isCompacting: boolean;
  copilotPhase: CopilotPhase;
  copilotStage: CopilotStage;
  sessionCompactionError: CopilotTurnError | null;
}

export const CHAT_STORAGE_KEY = "ci.chatSessions";
const PROPOSAL_TOOLS: readonly StateChangingTool[] = [
  "propose_rule_patch", "generate_custom_report", "organize_project_table", "write_memory", "propose_local_cleanup",
  "propose_locked_edits", "propose_prompt_update", "propose_data_repair", "propose_event_chain_update",
  "propose_email_governance", "propose_project_manage", "propose_workspace_preferences", "propose_workspace_maintenance",
];
const PROMPT_STAGE_IDS: readonly PromptStageId[] = ["stage1_screening", "stage2_extraction", "stage3_briefing"];
const PROMPT_UPDATE_MODES: readonly PromptStageUpdateMode[] = ["replace_section", "replace_all", "append", "reset_default"];
let counter = 0;

export function nextId(prefix: string): string {
  counter += 1;
  return `${prefix}_${Date.now()}_${counter}`;
}
export function makeSession(index: number): ChatSession {
  return {
    id: nextId("session"),
    title: `Session ${index}`,
    compressedSummary: "",
    turns: [],
    createdAt: Date.now(),
  };
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}
function recordOf(value: unknown): Record<string, unknown> {
  return isRecord(value) ? { ...value } : {};
}
function normalizeTrace(value: unknown): ReadToolTrace | null {
  if (!isRecord(value)) return null;
  const tool = value["tool"];
  if (tool !== "read_manual" && tool !== "read_memory" && tool !== "search_local_emails" && tool !== "read_pipeline_prompts" && tool !== "read_event_chains" && tool !== "read_radar" && tool !== "read_workspace_maintenance") return null;
  return { tool, detail: asString(value["detail"]) };
}
function normalizeDiffLine(value: unknown): { type: "same" | "add" | "remove"; text: string } | null {
  if (!isRecord(value)) return null;
  const type = value["type"];
  if (type !== "same" && type !== "add" && type !== "remove") return null;
  return { type, text: asString(value["text"]) };
}
function normalizeStagePreview(value: unknown): PromptStageUpdatePreview | null {
  if (!isRecord(value)) return null;
  const stage = value["stage"];
  const mode = value["mode"];
  if (!PROMPT_STAGE_IDS.includes(stage as PromptStageId)) return null;
  if (!PROMPT_UPDATE_MODES.includes(mode as PromptStageUpdateMode)) return null;
  const diffLines = Array.isArray(value["diffLines"])
    ? value["diffLines"].map(normalizeDiffLine).filter((line): line is { type: "same" | "add" | "remove"; text: string } => line !== null)
    : [];
  return {
    stage: stage as PromptStageId,
    mode: mode as PromptStageUpdateMode,
    currentVersion: typeof value["currentVersion"] === "number" ? value["currentVersion"] : 0,
    beforeDirective: asString(value["beforeDirective"]),
    afterDirective: asString(value["afterDirective"]),
    addedLines: typeof value["addedLines"] === "number" ? value["addedLines"] : 0,
    removedLines: typeof value["removedLines"] === "number" ? value["removedLines"] : 0,
    diffLines,
  };
}
function stringRecord(value: unknown): Record<string, string> {
  const output: Record<string, string> = {};
  if (!isRecord(value)) return output;
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === "string") output[key] = entry;
  }
  return output;
}
function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
}
function normalizeTurnError(value: unknown): CopilotTurnError | null {
  if (!isRecord(value) || typeof value["summary"] !== "string" || typeof value["retryPrompt"] !== "string") return null;
  const error: CopilotTurnError = { summary: value["summary"], retryPrompt: value["retryPrompt"] };
  if (typeof value["code"] === "string") error.code = value["code"];
  if (typeof value["title"] === "string") error.title = value["title"];
  if (typeof value["suggestion"] === "string") error.suggestion = value["suggestion"];
  if (typeof value["canOpenSettings"] === "boolean") error.canOpenSettings = value["canOpenSettings"];
  if (typeof value["retryable"] === "boolean") error.retryable = value["retryable"];
  if (typeof value["slotLabel"] === "string") error.slotLabel = value["slotLabel"];
  if (typeof value["modelName"] === "string") error.modelName = value["modelName"];
  if (typeof value["status"] === "number" && Number.isFinite(value["status"])) error.status = value["status"];
  const slotName = SlotNameSchema.safeParse(value["slotName"]);
  if (slotName.success) error.slotName = slotName.data;
  return error;
}
function normalizeProposal(value: unknown): ToolProposal | null {
  if (!isRecord(value)) return null;
  const rawTool = value["tool"];
  const tool = rawTool === "propose_purge" ? "propose_local_cleanup" : rawTool;
  const status = value["status"];
  if (!PROPOSAL_TOOLS.includes(tool as StateChangingTool)) return null;
  if (status !== "pending" && status !== "applied" && status !== "undone" && status !== "dismissed" && status !== "failed") return null;
  const id = asString(value["id"]);
  if (id.length === 0) return null;
  const proposal: ToolProposal = {
    id,
    tool: tool as StateChangingTool,
    status,
    summary: asString(value["summary"]),
    payload: recordOf(value["payload"]),
  };
  if (isRecord(value["undoData"])) proposal.undoData = { ...value["undoData"] };
  if (typeof value["resultNote"] === "string") proposal.resultNote = value["resultNote"];
  const kind = value["kind"];
  if (kind === "prompt_update" || kind === "data_repair" || kind === "event_chain_update" || kind === "locked_edits" || kind === "email_governance" || kind === "project_manage" || kind === "workspace_preferences" || kind === "workspace_maintenance") proposal.kind = kind;
  if (typeof value["rationale"] === "string") proposal.rationale = value["rationale"];
  if (Array.isArray(value["updates"])) {
    const updates = value["updates"].map(normalizeStagePreview).filter((entry): entry is PromptStageUpdatePreview => entry !== null);
    if (updates.length > 0) proposal.updates = updates;
  }
  const rawBootstrapUpdate = value["bootstrapUpdate"];
  if (isRecord(rawBootstrapUpdate)) {
    const beforeText = rawBootstrapUpdate["beforeText"];
    const afterText = rawBootstrapUpdate["afterText"];
    if (typeof beforeText === "string" && typeof afterText === "string") {
      proposal.bootstrapUpdate = { beforeText, afterText };
    }
  }
  const followUp = value["suggestedFollowUp"];
  if (followUp === "rerun_selected_email" || followUp === "open_data_repair" || followUp === "none") {
    proposal.suggestedFollowUp = followUp;
  }
  if (typeof value["targetEmailId"] === "string" || value["targetEmailId"] === null) {
    proposal.targetEmailId = value["targetEmailId"] as string | null;
  }
  const mode = value["mode"];
  if (mode === "smart_layered_audit" || mode === "full_reclean" || mode === "clean_tags_only" || mode === "config_checkpoint_only" || mode === "resume_paused") {
    proposal.mode = mode;
  }
  const range = value["range"];
  if (range === "7d" || range === "30d" || range === "90d" || range === "all" || range === "selected" || range === "filtered") {
    proposal.range = range;
  }
  if (typeof value["accountId"] === "string" || value["accountId"] === null) {
    proposal.accountId = value["accountId"] as string | null;
  }
  if (Array.isArray(value["explicitEmailIds"])) proposal.explicitEmailIds = stringArray(value["explicitEmailIds"]);
  if (typeof value["candidateCount"] === "number") proposal.candidateCount = value["candidateCount"];
  if (typeof value["excludedIgnoredCount"] === "number") proposal.excludedIgnoredCount = value["excludedIgnoredCount"];
  if (typeof value["excludedLockedCount"] === "number") proposal.excludedLockedCount = value["excludedLockedCount"];
  if (typeof value["includedLockedCount"] === "number") proposal.includedLockedCount = value["includedLockedCount"];
  if (value["overwriteManualLocks"] === true) proposal.overwriteManualLocks = true;
  if (typeof value["createCheckpointNote"] === "string") proposal.createCheckpointNote = value["createCheckpointNote"];
  if (isRecord(value["accountMinDates"])) proposal.accountMinDates = stringRecord(value["accountMinDates"]);
  const schedule = value["lockedEditSchedule"];
  if (schedule === "prerequisite_blocking" || schedule === "post_summary") proposal.lockedEditSchedule = schedule;
  if (typeof value["dependsOnProposalId"] === "string" && value["dependsOnProposalId"].length > 0) proposal.dependsOnProposalId = value["dependsOnProposalId"];
  if (value["autoContinueOnPrerequisiteConfirm"] === true) proposal.autoContinueOnPrerequisiteConfirm = true;
  if (value["hasDownstreamDependency"] === true) proposal.hasDownstreamDependency = true;
  if (value["noOpWarning"] === true) proposal.noOpWarning = true;
  const errorDiagnostic = normalizeTurnError(value["errorDiagnostic"]);
  if (errorDiagnostic !== null) proposal.errorDiagnostic = errorDiagnostic;
  const failedPhase = value["failedPhase"];
  if (failedPhase === "apply" || failedPhase === "undo") proposal.failedPhase = failedPhase;
  return proposal;
}
function normalizeTurn(value: unknown): ChatTurn | null {
  if (!isRecord(value)) return null;
  const role = value["role"];
  const id = asString(value["id"]);
  if (id.length === 0 || (role !== "user" && role !== "assistant")) return null;
  const turn: ChatTurn = {
    id,
    role,
    content: asString(value["content"]),
    createdAt: typeof value["createdAt"] === "number" ? value["createdAt"] : Date.now(),
  };
  if (Array.isArray(value["traces"])) {
    const traces = value["traces"].map(normalizeTrace).filter((trace): trace is ReadToolTrace => trace !== null);
    if (traces.length > 0) turn.traces = traces;
  }
  if (Array.isArray(value["proposals"])) {
    const proposals = value["proposals"].map(normalizeProposal).filter((entry): entry is ToolProposal => entry !== null);
    if (proposals.length > 0) turn.proposals = proposals;
  }
  const error = normalizeTurnError(value["error"]);
  if (error !== null) turn.error = error;
  return sanitizeTurn(turn);
}
function normalizeSession(value: unknown): ChatSession | null {
  if (!isRecord(value)) return null;
  const id = asString(value["id"]);
  if (id.length === 0) return null;
  const turns = Array.isArray(value["turns"])
    ? value["turns"].map(normalizeTurn).filter((turn): turn is ChatTurn => turn !== null) : [];
  return {
    id,
    title: asString(value["title"], "Session"),
    compressedSummary: asString(value["compressedSummary"]),
    turns,
    createdAt: typeof value["createdAt"] === "number" ? value["createdAt"] : Date.now(),
  };
}
const ACTIVE_SESSION_KEY = "ci.activeChatSessionId";

function readStorage(key: string): string | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function removeStorage(key: string): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.removeItem(key);
  } catch {
    return;
  }
}

function parseRawSnapshot(raw: string): ChatSnapshot | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    const source = Array.isArray(parsed) ? parsed : isRecord(parsed) && Array.isArray(parsed["sessions"]) ? parsed["sessions"] : null;
    if (source === null) return null;
    const sessions = source.map(normalizeSession).filter((entry): entry is ChatSession => entry !== null);
    if (sessions.length === 0) return null;
    const active = isRecord(parsed) ? asString(parsed["activeSessionId"]) || asString(parsed["activeId"]) : "";
    const activeSessionId = sessions.some((entry) => entry.id === active) ? active : sessions[0]?.id ?? "";
    return { sessions, activeSessionId, isSending: false, isCompacting: false, copilotPhase: "idle", copilotStage: "idle", sessionCompactionError: null };
  } catch {
    return null;
  }
}

export function readInitialSnapshot(): ChatSnapshot | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(CHAT_STORAGE_KEY);
    if (raw === null) return null;
    return parseRawSnapshot(raw);
  } catch {
    return null;
  }
}

const SESSION_WINDOW_CHARS = 12_000;
type Listener = () => void;
const listeners = new Set<Listener>();
const stored = readInitialSnapshot();
let state: ChatSnapshot = stored ?? (() => {
  const session = makeSession(1);
  return {
    sessions: [session],
    activeSessionId: session.id,
    isSending: false,
    isCompacting: false,
    copilotPhase: "idle",
    copilotStage: "idle",
    sessionCompactionError: null,
  };
})();

let persistenceStore: CleverInboxStore | null = null;
let pendingTasks: Array<(store: CleverInboxStore) => Promise<void>> = [];
let drainPromise: Promise<void> = Promise.resolve();
let drainStarted = false;
let drainTimer: ReturnType<typeof setTimeout> | null = null;

function resolvePersistenceStore(): Promise<CleverInboxStore> {
  if (persistenceStore !== null) return Promise.resolve(persistenceStore);
  return import("../services/runtime").then((module) => {
    persistenceStore = module.store;
    return module.store;
  });
}

function scheduleDrain(): void {
  if (drainStarted || drainTimer !== null) return;
  drainTimer = setTimeout(() => {
    drainTimer = null;
    void startDrain();
  }, 0);
}
function startDrain(): Promise<void> {
  if (drainTimer !== null) {
    clearTimeout(drainTimer);
    drainTimer = null;
  }
  if (drainStarted) return drainPromise;
  drainStarted = true;
  drainPromise = (async () => {
    while (pendingTasks.length > 0) {
      const task = pendingTasks.shift();
      if (task === undefined) continue;
      try {
        const store = await resolvePersistenceStore();
        await task(store);
      } catch {
        /* persistence writes are best-effort */
      }
    }
    drainStarted = false;
    if (pendingTasks.length > 0) scheduleDrain();
  })();
  return drainPromise;
}
function enqueueWrite(task: (store: CleverInboxStore) => Promise<void>): void {
  pendingTasks.push(task);
  scheduleDrain();
}

export function flushChatPersistence(): Promise<void> {
  if (pendingTasks.length === 0 && !drainStarted) return Promise.resolve();
  return startDrain();
}

function toSessionRow(session: ChatSession, activeSessionId: string): StoredChatSessionRow {
  return {
    id: session.id,
    title: session.title,
    compressedSummary: session.compressedSummary,
    turns: session.turns,
    isActive: session.id === activeSessionId,
    createdAt: session.createdAt,
    updatedAt: Date.now(),
  };
}

function persistActiveSession(activeSessionId: string): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(ACTIVE_SESSION_KEY, activeSessionId);
  } catch {
    return;
  }
}

function diffSessions(previous: readonly ChatSession[], next: readonly ChatSession[], activeSessionId: string): void {
  const previousMap = new Map(previous.map((session) => [session.id, session] as const));
  const nextIds = new Set<string>();
  for (const session of next) {
    nextIds.add(session.id);
    const before = previousMap.get(session.id);
    if (before === session) continue;
    const row = toSessionRow(session, activeSessionId);
    enqueueWrite((store) => store.putChatSessionRow(row));
  }
  for (const session of previous) {
    if (nextIds.has(session.id)) continue;
    const sessionId = session.id;
    enqueueWrite((store) => store.deleteChatSessionRow(sessionId));
  }
}

function emit(): void {
  for (const listener of listeners) listener();
}
function commit(next: ChatSnapshot): void {
  const previous = state;
  state = next;
  persistActiveSession(next.activeSessionId);
  diffSessions(previous.sessions, next.sessions, next.activeSessionId);
  emit();
}
function commitTransient(next: ChatSnapshot): void {
  state = next;
  emit();
}
function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function updateSession(sessionId: string, mutator: (session: ChatSession) => ChatSession): void {
  commit({
    ...state,
    sessions: state.sessions.map((session) => (session.id === sessionId ? mutator(session) : session)),
  });
}
function createSession(title?: string): ChatSession {
  const session = makeSession(state.sessions.length + 1);
  if (title !== undefined && title.trim().length > 0) session.title = title.trim();
  commit({ ...state, sessions: [...state.sessions, session], activeSessionId: session.id });
  return session;
}
function switchSession(sessionId: string): void {
  if (state.activeSessionId === sessionId || !state.sessions.some((session) => session.id === sessionId)) return;
  commit({ ...state, activeSessionId: sessionId, sessionCompactionError: null });
}
function deleteSession(sessionId: string): void {
  const remaining = state.sessions.filter((session) => session.id !== sessionId);
  if (remaining.length === 0) {
    const session = makeSession(1);
    commit({ ...state, sessions: [session], activeSessionId: session.id });
    return;
  }
  const activeSessionId = state.activeSessionId === sessionId ? remaining[0]?.id ?? "" : state.activeSessionId;
  commit({ ...state, sessions: remaining, activeSessionId });
}
function sanitizeTurn(turn: ChatTurn): ChatTurn {
  if (turn.role !== "assistant") return turn;
  const hasProposals = turn.error === undefined && (turn.proposals?.length ?? 0) > 0;
  const hasTraces = turn.error === undefined && (turn.traces?.length ?? 0) > 0;
  if (turn.content.trim().length === 0 && !hasProposals && !hasTraces) return turn;
  const content = sanitizeCopilotDisplayReply(turn.content, { hasProposals, hasTraces });
  return content === turn.content ? turn : { ...turn, content };
}
function appendTurn(sessionId: string, turn: ChatTurn): void {
  updateSession(sessionId, (session) => {
    const autoTitle = /^Session \d+$/.test(session.title);
    const title = turn.role === "user" && session.turns.length === 0 && autoTitle
      ? turn.content.trim().slice(0, 42) || session.title
      : session.title;
    return { ...session, title, turns: [...session.turns, sanitizeTurn(turn)] };
  });
}
function updateProposal(sessionId: string, turnId: string, proposalId: string, patch: Partial<ToolProposal>): void {
  const nextStatus = patch.status;
  const clearsError = nextStatus === "applied" || nextStatus === "undone" || nextStatus === "pending" || nextStatus === "dismissed";
  const resolvedPatch: Partial<ToolProposal> = clearsError
    ? {
        ...patch,
        ...(Object.prototype.hasOwnProperty.call(patch, "errorDiagnostic") ? {} : { errorDiagnostic: undefined }),
        ...(Object.prototype.hasOwnProperty.call(patch, "failedPhase") ? {} : { failedPhase: undefined }),
      }
    : patch;
  updateSession(sessionId, (session) => ({
    ...session,
    turns: session.turns.map((turn) => turn.id !== turnId ? turn : {
      ...turn,
      proposals: (turn.proposals ?? []).map((proposal) => proposal.id === proposalId ? { ...proposal, ...resolvedPatch } : proposal),
    }),
  }));
}
function setProposalError(
  sessionId: string,
  turnId: string,
  proposalId: string,
  phase: "apply" | "undo",
  error: CopilotTurnError,
): void {
  updateProposal(sessionId, turnId, proposalId, { status: "failed", failedPhase: phase, errorDiagnostic: error });
}
function clearProposalError(sessionId: string, turnId: string, proposalId: string): void {
  const session = findSession(sessionId);
  const proposal = session?.turns.find((turn) => turn.id === turnId)?.proposals?.find((entry) => entry.id === proposalId);
  const restoreStatus: ProposalStatus = proposal?.failedPhase === "undo" ? "applied" : "pending";
  updateProposal(sessionId, turnId, proposalId, { status: restoreStatus, errorDiagnostic: undefined, failedPhase: undefined });
}
function setCompactionError(error: CopilotTurnError | null): void {
  if (state.sessionCompactionError === error) return;
  commitTransient({ ...state, sessionCompactionError: error });
}
function applyCompression(sessionId: string, summaryText: string): void {
  updateSession(sessionId, (session) => ({
    ...session,
    compressedSummary: summaryText.trim().length > 0 ? summaryText.trim() : session.compressedSummary,
    turns: session.turns.slice(-2),
  }));
}
function setSending(sending: boolean): void {
  commitTransient({
    ...state,
    isSending: sending,
    copilotPhase: sending ? "sending" : state.isCompacting ? "compacting" : "idle",
    copilotStage: sending ? state.copilotStage : "idle",
  });
}
function setCompacting(compacting: boolean): void {
  commitTransient({
    ...state,
    isCompacting: compacting,
    copilotPhase: compacting ? "compacting" : state.isSending ? "sending" : "idle",
    copilotStage: compacting ? "compacting" : state.isSending ? state.copilotStage : "idle",
  });
}
function setCopilotStage(stage: CopilotStage): void {
  if (state.copilotStage === stage) return;
  commitTransient({ ...state, copilotStage: stage });
}
function resetTransientState(): void {
  commitTransient({ ...state, isSending: false, isCompacting: false, copilotPhase: "idle", copilotStage: "idle", sessionCompactionError: null });
}
function enqueueLegacyMigration(): void {
  const raw = readStorage(CHAT_STORAGE_KEY);
  if (raw === null) return;
  const snapshot = parseRawSnapshot(raw);
  if (snapshot === null) return;
  enqueueWrite(async (store) => {
    await store.bulkPutChatSessionRows(snapshot.sessions.map((session) => toSessionRow(session, snapshot.activeSessionId)));
    removeStorage(CHAT_STORAGE_KEY);
  });
}
export function hydrateChatStore(): void {
  const next = readInitialSnapshot();
  if (next !== null) {
    state = next;
    emit();
    enqueueLegacyMigration();
    return;
  }
  state = { ...state, isSending: false, isCompacting: false, copilotPhase: "idle", copilotStage: "idle" };
  emit();
}
export async function hydrateChatStoreFromDb(
  targetStore?: Pick<CleverInboxStore, "listChatSessionRows" | "bulkPutChatSessionRows">,
): Promise<{ ok: boolean }> {
  const store = targetStore ?? await resolvePersistenceStore();
  const legacySnapshot = readInitialSnapshot();
  if (legacySnapshot !== null) {
    try {
      await store.bulkPutChatSessionRows(legacySnapshot.sessions.map((session) => toSessionRow(session, legacySnapshot.activeSessionId)));
      removeStorage(CHAT_STORAGE_KEY);
    } catch {
      /* legacy chat rows stay in local storage when the database write fails */
    }
  }
  let rows: StoredChatSessionRow[];
  try {
    rows = await store.listChatSessionRows();
  } catch (error) {
    console.warn("[CleverInbox] hydrateChatStoreFromDb failed:", error);
    return { ok: false };
  }
  if (rows.length === 0) return { ok: true };
  const sessions: ChatSession[] = [];
  for (const row of rows) {
    const session = normalizeSession(row);
    if (session !== null) sessions.push(session);
  }
  if (sessions.length === 0) return { ok: true };
  const rowActiveId = rows.find((row) => row.isActive === true)?.id ?? "";
  const storedActive = readStorage(ACTIVE_SESSION_KEY) ?? rowActiveId;
  const activeSessionId = sessions.some((session) => session.id === storedActive) ? storedActive : sessions[0]?.id ?? "";
  state = { sessions, activeSessionId, isSending: false, isCompacting: false, copilotPhase: "idle", copilotStage: "idle", sessionCompactionError: null };
  emit();
  return { ok: true };
}
export function computeSessionContextPercent(session: ChatSession, extraChars = 800): number {
  let chars = session.compressedSummary.length + Math.max(0, extraChars);
  for (const turn of session.turns) chars += turn.content.length;
  return Math.max(0, Math.min(100, Math.round((chars / SESSION_WINDOW_CHARS) * 100)));
}
export interface ContextBreakdown {
  basePercent: number;
  focusPercent: number;
  conversationPercent: number;
  totalPercent: number;
}
export function computeSessionContextBreakdown(
  session: ChatSession,
  opts?: { baselineChars?: number; focusChars?: number },
): ContextBreakdown {
  const baselineChars = Math.max(0, opts?.baselineChars ?? 800);
  const focusChars = Math.max(0, opts?.focusChars ?? 0);
  let conversationChars = session.compressedSummary.length;
  for (const turn of session.turns) conversationChars += turn.content.length;
  const toPercent = (chars: number): number => Math.round((chars / SESSION_WINDOW_CHARS) * 100);
  const basePercent = toPercent(baselineChars);
  const focusPercent = toPercent(focusChars);
  const conversationPercent = toPercent(conversationChars);
  const totalPercent = Math.max(0, Math.min(100, toPercent(baselineChars + focusChars + conversationChars)));
  return { basePercent, focusPercent, conversationPercent, totalPercent };
}
export function canCompressSession(session: ChatSession): boolean {
  if (session.turns.length === 0) return false;
  let chars = 0;
  for (const turn of session.turns) chars += turn.content.length;
  return chars >= 200;
}
export function createTurn(role: "user" | "assistant", content: string, opts?: { createdAt?: number; error?: ChatTurnError }): ChatTurn {
  const turn: ChatTurn = { id: nextId("turn"), role, content, createdAt: opts?.createdAt ?? Date.now() };
  if (opts?.error !== undefined) turn.error = opts.error;
  return turn;
}
export function formatChatTimestamp(ts: number): string {
  const date = new Date(ts);
  return String(date.getHours()).padStart(2, "0") + ":" + String(date.getMinutes()).padStart(2, "0");
}
export function getChatSnapshot(): ChatSnapshot {
  return state;
}
export function findSession(sessionId: string): ChatSession | null {
  return state.sessions.find((session) => session.id === sessionId) ?? null;
}
export function resolveRollbackCutIndex(turns: readonly ChatTurn[], targetTurnId: string): number {
  const idx = turns.findIndex((turn) => turn.id === targetTurnId);
  if (idx < 0) return -1;
  const target = turns[idx];
  const previous = idx > 0 ? turns[idx - 1] : undefined;
  if (target?.role === "assistant" && previous?.role === "user") return idx - 1;
  return idx;
}
function previewTruncateFromTurn(sessionId: string, targetTurnId: string): { cutIndex: number; removedTurnIds: string[] } {
  const session = findSession(sessionId);
  if (session === null) return { cutIndex: -1, removedTurnIds: [] };
  const cutIndex = resolveRollbackCutIndex(session.turns, targetTurnId);
  if (cutIndex < 0) return { cutIndex: -1, removedTurnIds: [] };
  return { cutIndex, removedTurnIds: session.turns.slice(cutIndex).map((turn) => turn.id) };
}
function truncateFromTurn(sessionId: string, targetTurnId: string): string[] {
  const session = findSession(sessionId);
  if (session === null) return [];
  const cutIndex = resolveRollbackCutIndex(session.turns, targetTurnId);
  if (cutIndex < 0) return [];
  const removedTurnIds = session.turns.slice(cutIndex).map((turn) => turn.id);
  updateSession(sessionId, (current) => ({
    ...current,
    turns: current.turns.slice(0, cutIndex),
    compressedSummary: cutIndex === 0 ? "" : current.compressedSummary,
  }));
  return removedTurnIds;
}
function updateTurn(sessionId: string, turnId: string, patch: Partial<ChatTurn>): void {
  updateSession(sessionId, (session) => ({
    ...session,
    turns: session.turns.map((turn) => (turn.id === turnId ? sanitizeTurn({ ...turn, ...patch }) : turn)),
  }));
}
function replaceTurn(sessionId: string, turnId: string, replacement: ChatTurn): void {
  updateSession(sessionId, (session) => ({
    ...session,
    turns: session.turns.map((turn) => (turn.id === turnId ? sanitizeTurn(replacement) : turn)),
  }));
}
export const chatActions = Object.freeze({
  createSession, switchSession, deleteSession, appendTurn, updateTurn, replaceTurn, updateProposal, applyCompression, applyCompaction: applyCompression,
  previewTruncateFromTurn, truncateFromTurn,
  setProposalError, clearProposalError, setCompactionError,
  setSending, setCompacting, setCopilotStage, resetTransientState, hydrate: hydrateChatStore, hydrateFromDb: hydrateChatStoreFromDb,
});
export function useChatState(): ChatSnapshot {
  return useSyncExternalStore(subscribe, getChatSnapshot, getChatSnapshot);
}
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("ci:workspace-imported", () => { hydrateChatStore(); });
}




