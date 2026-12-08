import { useSyncExternalStore } from "react";

export type ToolName =
  | "propose_rule_patch"
  | "generate_custom_report"
  | "organize_project_table"
  | "write_memory"
  | "read_memory"
  | "read_manual"
  | "propose_purge"
  | "propose_local_cleanup"
  | "search_local_emails";

export type StateChangingTool =
  | "propose_rule_patch"
  | "generate_custom_report"
  | "organize_project_table"
  | "write_memory"
  | "propose_purge"
  | "propose_local_cleanup";

export interface ReadToolTrace {
  tool: "read_manual" | "read_memory" | "search_local_emails";
  detail: string;
}

export interface ToolProposal {
  id: string;
  tool: StateChangingTool;
  status: "pending" | "applied" | "undone" | "dismissed";
  summary: string;
  payload: Record<string, unknown>;
  undoData?: Record<string, unknown>;
  resultNote?: string;
}

export interface ChatTurnError {
  summary: string;
  retryPrompt: string;
}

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

export interface ChatSnapshot {
  sessions: ChatSession[];
  activeSessionId: string;
  isSending: boolean;
  isCompacting: boolean;
  copilotPhase: CopilotPhase;
}

export const CHAT_STORAGE_KEY = "ci.chatSessions";
const PROPOSAL_TOOLS: readonly StateChangingTool[] = [
  "propose_rule_patch", "generate_custom_report", "organize_project_table", "write_memory", "propose_purge", "propose_local_cleanup",
];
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
  if (tool !== "read_manual" && tool !== "read_memory" && tool !== "search_local_emails") return null;
  return { tool, detail: asString(value["detail"]) };
}
function normalizeProposal(value: unknown): ToolProposal | null {
  if (!isRecord(value)) return null;
  const tool = value["tool"];
  const status = value["status"];
  if (!PROPOSAL_TOOLS.includes(tool as StateChangingTool)) return null;
  if (status !== "pending" && status !== "applied" && status !== "undone" && status !== "dismissed") return null;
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
  const rawError = value["error"];
  if (isRecord(rawError) && typeof rawError["summary"] === "string" && typeof rawError["retryPrompt"] === "string") {
    turn.error = { summary: rawError["summary"], retryPrompt: rawError["retryPrompt"] };
  }
  return turn;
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
export function readInitialSnapshot(): ChatSnapshot | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(CHAT_STORAGE_KEY);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    const source = Array.isArray(parsed) ? parsed : isRecord(parsed) && Array.isArray(parsed["sessions"]) ? parsed["sessions"] : null;
    if (source === null) return null;
    const sessions = source.map(normalizeSession).filter((entry): entry is ChatSession => entry !== null);
    if (sessions.length === 0) return null;
    const active = isRecord(parsed) ? asString(parsed["activeSessionId"]) || asString(parsed["activeId"]) : "";
    const activeSessionId = sessions.some((entry) => entry.id === active) ? active : sessions[0]?.id ?? "";
    return { sessions, activeSessionId, isSending: false, isCompacting: false, copilotPhase: "idle" };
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
  };
})();

function persist(): void {
  try {
    if (typeof localStorage === "undefined") return;
    const { sessions, activeSessionId } = state;
    localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify({ sessions, activeSessionId }));
  } catch {
    return;
  }
}
function emit(): void {
  for (const listener of listeners) listener();
}
function commit(next: ChatSnapshot): void {
  state = next;
  persist();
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
  commit({ ...state, activeSessionId: sessionId });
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
function appendTurn(sessionId: string, turn: ChatTurn): void {
  updateSession(sessionId, (session) => {
    const autoTitle = /^Session \d+$/.test(session.title);
    const title = turn.role === "user" && session.turns.length === 0 && autoTitle
      ? turn.content.trim().slice(0, 42) || session.title
      : session.title;
    return { ...session, title, turns: [...session.turns, turn] };
  });
}
function updateProposal(sessionId: string, turnId: string, proposalId: string, patch: Partial<ToolProposal>): void {
  updateSession(sessionId, (session) => ({
    ...session,
    turns: session.turns.map((turn) => turn.id !== turnId ? turn : {
      ...turn,
      proposals: (turn.proposals ?? []).map((proposal) => proposal.id === proposalId ? { ...proposal, ...patch } : proposal),
    }),
  }));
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
  });
}
function setCompacting(compacting: boolean): void {
  commitTransient({
    ...state,
    isCompacting: compacting,
    copilotPhase: compacting ? "compacting" : state.isSending ? "sending" : "idle",
  });
}
function resetTransientState(): void {
  commitTransient({ ...state, isSending: false, isCompacting: false, copilotPhase: "idle" });
}
export function hydrateChatStore(): void {
  const next = readInitialSnapshot();
  if (next !== null) {
    state = next;
  } else {
    state = { ...state, isSending: false, isCompacting: false, copilotPhase: "idle" };
  }
  emit();
}
export function computeSessionContextPercent(session: ChatSession, extraChars = 800): number {
  let chars = session.compressedSummary.length + Math.max(0, extraChars);
  for (const turn of session.turns) chars += turn.content.length;
  return Math.max(0, Math.min(100, Math.round((chars / SESSION_WINDOW_CHARS) * 100)));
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
export const chatActions = Object.freeze({
  createSession, switchSession, deleteSession, appendTurn, updateProposal, applyCompression,
  previewTruncateFromTurn, truncateFromTurn,
  setSending, setCompacting, resetTransientState, hydrate: hydrateChatStore,
});
export function useChatState(): ChatSnapshot {
  return useSyncExternalStore(subscribe, getChatSnapshot, getChatSnapshot);
}
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("ci:workspace-imported", () => { hydrateChatStore(); });
}
