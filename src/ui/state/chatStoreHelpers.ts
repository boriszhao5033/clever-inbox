import type {
  ChatSession, ChatSnapshot, ChatTurn, ReadToolTrace, StateChangingTool, ToolProposal,
} from "./chatStore";

export const CHAT_STORAGE_KEY = "ci.chatSessions";
const PROPOSAL_TOOLS: readonly StateChangingTool[] = [
  "propose_rule_patch", "generate_custom_report", "organize_project_table", "write_memory", "propose_purge",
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


