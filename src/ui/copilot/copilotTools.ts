import { extractDirtyJson, uiT } from "../../index";
import type {
  CopilotChatMessage, CopilotToolCallWire, EventChainRecord, EventNodeRecord, ExtractedItem, LocaleCode, RulesConfig, SlotName, StoredEmail,
} from "../../index";
import {
  COPILOT_WATCHDOG_MS, callSlotCopilot, callSlotText, classifyCopilotError, hasLiveSlotKey, summarizeCopilotError, withCopilotWatchdog,
} from "../services/copilotRuntime";
export { configureCopilotWatchdogForTests, CopilotWatchdogTimeoutError } from "../services/copilotRuntime";
import { queries, getAccountAiMinDates, store } from "../services/runtime";
import { chatActions, createTurn, findSession, type ChatTurn, type ReadToolTrace, type ToolName, type ToolProposal } from "../state/chatStore";
import { getMemorySnapshot, type MemoryNote } from "../state/memoryStore";
import { getEmailOverride, mergeEmailItemsWithOverride } from "../state/manualOverrideStore";
import { listPromptPolicies } from "../services/promptPolicyStore";
import { getProjectsSnapshot, type TrackedProject } from "../state/projectStore";
import { getUiSnapshot, type ViewportContext } from "../state/uiStore";
import { buildCopilotContext, buildLiveScreenDigest, type CopilotContextBundle, type CopilotFocusDiagnostics } from "./copilotContext";
import { buildDemoStep } from "./copilotDemoResponder";
import { COPILOT_TOOL_SPECS, buildCopilotOpenAiTools } from "./copilotToolSpecs";
import { executeToolCall, sanitizeCleanupToolArgs } from "./copilotToolRunner";
import { sanitizeCopilotDisplayReply } from "./copilotReplySanitizer";
export { sanitizeCopilotDisplayReply };

export interface PlannedToolCall {
  tool: ToolName;
  args: Record<string, unknown>;
}
export interface CopilotToolCall {
  id: string;
  tool: ToolName;
  args: Record<string, unknown>;
}
export interface ToolCallEnvelope {
  calls: PlannedToolCall[];
  reply: string | null;
}
export interface DemoInput {
  userPrompt: string;
  locale: LocaleCode;
  viewport: ViewportContext;
  context: CopilotContextBundle;
  config: RulesConfig;
  emails: readonly StoredEmail[];
  items: readonly ExtractedItem[];
  projects: readonly TrackedProject[];
  memory: readonly MemoryNote[];
  priorTraces: readonly ReadToolTrace[];
  proposalCount: number;
  lastResult: { tool: ToolName; content: string } | null;
}
export interface DemoStep {
  calls: PlannedToolCall[];
  reply: string | null;
}

export const MAX_TOOL_CALLS_PER_TURN = 6;
export const COPILOT_TIMEOUT_MS = 65_000;
export const TOOL_NAMES: readonly ToolName[] = COPILOT_TOOL_SPECS.map((spec) => spec.name);

const TOOL_ALIASES: Readonly<Record<string, string>> = {
  propose_purge: "propose_local_cleanup",
};

export function normalizeToolName(value: unknown): ToolName | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  const alias = TOOL_ALIASES[trimmed];
  const candidate = alias ?? trimmed;
  return (TOOL_NAMES as readonly string[]).includes(candidate) ? candidate as ToolName : null;
}

export function isRegisteredTool(value: unknown): boolean {
  return normalizeToolName(value) !== null;
}

interface TimedSignal { signal: AbortSignal; dispose: () => void; }
function createTimedSignal(signal: AbortSignal): TimedSignal {
  const controller = new AbortController();
  const onAbort = (): void => controller.abort();
  if (signal.aborted) controller.abort();
  else signal.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), COPILOT_TIMEOUT_MS);
  return { signal: controller.signal, dispose: () => { clearTimeout(timer); signal.removeEventListener("abort", onAbort); } };
}
function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? value as Record<string, unknown> : {};
}
function argsOf(value: unknown): Record<string, unknown> {
  if (typeof value !== "string") return recordOf(value);
  try { return recordOf(extractDirtyJson(value)); } catch { return {}; }
}
function buildValidatedCall(tool: ToolName, rawArgs: unknown): PlannedToolCall | null {
  if (tool === "propose_local_cleanup") {
    const sanitized = sanitizeCleanupToolArgs(rawArgs);
    if (sanitized === null) return null;
    const args: Record<string, unknown> = { ...sanitized };
    return { tool, args };
  }
  return { tool, args: argsOf(rawArgs) };
}

/* ------------------------------------------------------------------ */
/* Mixed DSML / XML / JSON fallback parser                            */
/* ------------------------------------------------------------------ */

let fallbackCallSerial = 0;
function nextFallbackId(): string {
  fallbackCallSerial += 1;
  return `ftc_${Date.now()}_${fallbackCallSerial}`;
}

function parseAttributes(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z_][\w-]*)\s*=\s*"([^"]*)"/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(attrText)) !== null) {
    attrs[match[1] ?? ""] = match[2] ?? "";
  }
  return attrs;
}

interface StructuredTag {
  kind: "open" | "close";
  tag: string;
  attrs: Record<string, string>;
  start: number;
  end: number;
}
const STRUCTURED_TAGS = new Set<string>(["calls", "invoke", "parameter", "function_calls", "tool_call", "tool_calls", "tool"]);

function tokenizeStructuredTags(text: string): StructuredTag[] {
  const tokens: StructuredTag[] = [];
  const re = /<[^>]*>/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const raw = match[0];
    const start = match.index;
    let inner = raw.slice(1, -1).replace(/｜/g, "|").trim();
    let kind: "open" | "close" = "open";
    if (inner.startsWith("/")) { kind = "close"; inner = inner.slice(1); }
    inner = inner.replace(/^[\s|]+/, "");
    if (/^DSML\b/i.test(inner)) inner = inner.slice(4).replace(/^[\s|]+/, "");
    const nameMatch = /^([a-zA-Z_][\w-]*)/.exec(inner);
    if (nameMatch === null) continue;
    const tag = (nameMatch[1] ?? "").toLowerCase();
    if (!STRUCTURED_TAGS.has(tag)) continue;
    tokens.push({ kind, tag, attrs: parseAttributes(inner.slice(nameMatch[0].length)), start, end: start + raw.length });
  }
  return tokens;
}

function parseJsonFromText(text: string): unknown {
  const trimmed = text.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try { return JSON.parse(trimmed) as unknown; } catch { /* fall through to balanced scan */ }
  }
  const startIndex = text.search(/[\{\[]/);
  if (startIndex < 0) return undefined;
  const opener = text[startIndex] ?? "{";
  const closer = opener === "[" ? "]" : "}";
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = startIndex; index < text.length; index += 1) {
    const ch = text[index] ?? "";
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; continue; }
    if (ch === opener) depth += 1;
    else if (ch === closer) {
      depth -= 1;
      if (depth === 0) {
        const slice = text.slice(startIndex, index + 1);
        try { return JSON.parse(slice) as unknown; } catch { try { return extractDirtyJson(slice); } catch { return undefined; } }
      }
    }
  }
  return undefined;
}

function smartValue(raw: string): unknown {
  const text = raw.trim();
  if (text.length === 0) return "";
  if (text.startsWith("{") || text.startsWith("[")) {
    const parsed = parseJsonFromText(text);
    return parsed === undefined ? text : parsed;
  }
  if (text === "true") return true;
  if (text === "false") return false;
  if (/^-?\d+(?:\.\d+)?$/.test(text)) return Number(text);
  return text;
}

function pushFallbackCall(entry: unknown, out: CopilotToolCall[]): void {
  const call = recordOf(entry);
  const nested = recordOf(call["function"]);
  const tool = normalizeToolName(call["tool"] ?? call["name"] ?? nested["name"]);
  if (tool === null) return;
  const built = buildValidatedCall(tool, call["args"] ?? call["arguments"] ?? call["input"] ?? nested["arguments"]);
  if (built === null) return;
  out.push({ id: nextFallbackId(), tool: built.tool, args: built.args });
}

function collectEnvelopeValue(parsed: unknown, calls: CopilotToolCall[], replyOut: { value: string | null }): void {
  if (typeof parsed !== "object" || parsed === null) return;
  const record = parsed as Record<string, unknown>;
  const rawCalls = Array.isArray(record["tool_calls"]) ? record["tool_calls"] : Array.isArray(record["calls"]) ? record["calls"] : null;
  if (rawCalls !== null) {
    for (const entry of rawCalls) pushFallbackCall(entry, calls);
  }
  const single = record["tool"] ?? record["name"];
  if (rawCalls === null && single !== undefined) {
    pushFallbackCall({ tool: single, args: record["args"] ?? record["arguments"] ?? record["input"] }, calls);
  }
  const reply = record["reply"];
  if (replyOut.value === null && typeof reply === "string" && reply.trim().length > 0) replyOut.value = reply.trim();
}

function collectCallsFromTags(text: string, calls: CopilotToolCall[], replyOut: { value: string | null }): void {
  const tokens = tokenizeStructuredTags(text);
  const invokeOpens = tokens.filter((token) => token.tag === "invoke" && token.kind === "open");
  for (let index = 0; index < invokeOpens.length; index += 1) {
    const invoke = invokeOpens[index];
    if (invoke === undefined) continue;
    const regionEnd = invokeOpens[index + 1]?.start ?? text.length;
    const invokeName = (invoke.attrs["name"] ?? "").trim();
    const params = tokens.filter((token) => token.tag === "parameter" && token.kind === "open" && token.start >= invoke.end && token.start < regionEnd);
    const collected: Record<string, unknown> = {};
    let invokeReply: string | null = null;
    let containerCalls: unknown[] | null = null;
    for (let p = 0; p < params.length; p += 1) {
      const param = params[p];
      if (param === undefined) continue;
      const limit = params[p + 1]?.start ?? regionEnd;
      let cut = limit;
      for (const token of tokens) {
        if (token.start >= param.end && token.start < cut) { cut = token.start; break; }
      }
      const rawValue = text.slice(param.end, cut).trim();
      const paramName = (param.attrs["name"] ?? "").trim();
      if (paramName === "reply") { invokeReply = rawValue; continue; }
      if (paramName === "tool_calls" || paramName === "calls") {
        try {
          const parsed = extractDirtyJson(rawValue);
          if (Array.isArray(parsed)) containerCalls = parsed;
        } catch { /* leave as text */ }
        continue;
      }
      const value = smartValue(rawValue);
      if (paramName === "args" || paramName === "arguments") {
        if (typeof value === "object" && value !== null && !Array.isArray(value)) {
          for (const [key, entry] of Object.entries(value as Record<string, unknown>)) collected[key] = entry;
        } else if (paramName.length > 0) {
          collected[paramName] = value;
        }
      } else if (paramName.length > 0) {
        collected[paramName] = value;
      }
    }
    if (invokeReply !== null && invokeReply.trim().length > 0 && replyOut.value === null) replyOut.value = invokeReply.trim();
    if (containerCalls === null && (invokeName === "tool_calls" || invokeName === "calls")) {
      const directEnd = params[0]?.start ?? regionEnd;
      const parsedDirect = parseJsonFromText(text.slice(invoke.end, directEnd));
      if (Array.isArray(parsedDirect)) containerCalls = parsedDirect;
    }
    if (containerCalls !== null) {
      for (const entry of containerCalls) pushFallbackCall(entry, calls);
      continue;
    }
    const normalized = normalizeToolName(invokeName);
    if (normalized !== null) calls.push({ id: nextFallbackId(), tool: normalized, args: collected });
  }
}

function findJsonSpans(text: string): { start: number; end: number; value: unknown }[] {
  const spans: { start: number; end: number; value: unknown }[] = [];
  let cursor = 0;
  while (cursor < text.length) {
    const start = text.indexOf("{", cursor);
    if (start < 0) break;
    let depth = 0;
    let inString = false;
    let escaped = false;
    let end = -1;
    for (let index = start; index < text.length; index += 1) {
      const ch = text[index] ?? "";
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') { inString = true; continue; }
      if (ch === "{") depth += 1;
      else if (ch === "}") {
        depth -= 1;
        if (depth === 0) { end = index; break; }
      }
    }
    if (end < 0) break;
    try {
      spans.push({ start, end: end + 1, value: extractDirtyJson(text.slice(start, end + 1)) as unknown });
    } catch { /* skip unparsable brace runs */ }
    cursor = end + 1;
  }
  return spans;
}

export function parseFallbackToolCallsFromContent(raw: string): { calls: CopilotToolCall[]; reply: string } {
  const text = typeof raw === "string" ? raw : "";
  const calls: CopilotToolCall[] = [];
  const replyOut: { value: string | null } = { value: null };
  collectCallsFromTags(text, calls, replyOut);
  if (calls.length === 0) {
    const blockRe = /<tool_call\b[^>]*>([\s\S]*?)<\/tool_call>/gi;
    let blockMatch: RegExpExecArray | null;
    while ((blockMatch = blockRe.exec(text)) !== null) {
      try { collectEnvelopeValue(extractDirtyJson(blockMatch[1] ?? ""), calls, replyOut); } catch { /* ignore block */ }
    }
  }
  if (calls.length === 0) {
    for (const span of findJsonSpans(text)) collectEnvelopeValue(span.value, calls, replyOut);
  }
  return { calls, reply: replyOut.value ?? "" };
}

/* ------------------------------------------------------------------ */
/* Locked edit scheduling                                             */
/* ------------------------------------------------------------------ */

export type LockedEditSchedule = "prerequisite_blocking" | "post_summary";

const LOCKED_EDIT_DOWNSTREAM_TOOLS: ReadonlySet<ToolName> = new Set<ToolName>([
  "propose_data_repair",
  "propose_rule_patch",
  "organize_project_table",
  "generate_custom_report",
  "propose_event_chain_update",
  "propose_email_governance",
  "propose_project_manage",
]);

function isLockedEditProposal(proposal: ToolProposal): boolean {
  return proposal.tool === "propose_locked_edits";
}

export function classifyLockedEditTurnSchedule(proposals: readonly ToolProposal[]): LockedEditSchedule | null {
  const locked = proposals.filter(isLockedEditProposal);
  if (locked.length === 0) return null;
  if (locked.some((proposal) => proposal.hasDownstreamDependency === true)) return "prerequisite_blocking";
  const hasDownstream = proposals.some((proposal) => !isLockedEditProposal(proposal) && LOCKED_EDIT_DOWNSTREAM_TOOLS.has(proposal.tool));
  return hasDownstream ? "prerequisite_blocking" : "post_summary";
}

function payloadArray(proposal: ToolProposal, key: string): unknown[] {
  const value = proposal.payload[key];
  return Array.isArray(value) ? value : [];
}

export function mergeLockedEditProposals(proposals: readonly ToolProposal[]): ToolProposal[] {
  const locked = proposals.filter(isLockedEditProposal);
  if (locked.length <= 1) return [...proposals];
  const primary = locked[0];
  if (primary === undefined) return [...proposals];
  const operations = locked.flatMap((proposal) => payloadArray(proposal, "operations"));
  const reviewRows = locked.flatMap((proposal) => payloadArray(proposal, "reviewRows"));
  const merged: ToolProposal = {
    ...primary,
    payload: { ...primary.payload, operations, reviewRows },
    rationale: primary.rationale ?? locked.find((proposal) => proposal.rationale !== undefined)?.rationale,
    ...(locked.some((proposal) => proposal.hasDownstreamDependency === true) ? { hasDownstreamDependency: true } : {}),
  };
  const mergedSet = new Set(locked);
  return proposals
    .filter((proposal) => !mergedSet.has(proposal) || proposal === primary)
    .map((proposal) => proposal === primary ? merged : proposal);
}

export interface ScheduledLockedEdits {
  proposals: ToolProposal[];
  schedule: LockedEditSchedule | null;
  lockedProposalId: string | null;
}

export function scheduleLockedEditProposals(proposals: readonly ToolProposal[]): ScheduledLockedEdits {
  const merged = mergeLockedEditProposals(proposals);
  const locked = merged.filter(isLockedEditProposal);
  if (locked.length === 0) return { proposals: merged, schedule: null, lockedProposalId: null };
  const schedule = classifyLockedEditTurnSchedule(merged) ?? "post_summary";
  const primary = locked[0];
  if (primary === undefined) return { proposals: merged, schedule: null, lockedProposalId: null };
  const taggedLocked: ToolProposal = { ...primary, lockedEditSchedule: schedule };
  if (schedule === "prerequisite_blocking") {
    const rest = merged
      .filter((proposal) => proposal !== primary)
      .map((proposal) => LOCKED_EDIT_DOWNSTREAM_TOOLS.has(proposal.tool)
        ? { ...proposal, dependsOnProposalId: primary.id, autoContinueOnPrerequisiteConfirm: true }
        : proposal);
    return { proposals: [taggedLocked, ...rest], schedule, lockedProposalId: primary.id };
  }
  const rest = merged.filter((proposal) => proposal !== primary);
  return { proposals: [...rest, taggedLocked], schedule, lockedProposalId: primary.id };
}

export async function autoApplyLockedEditProposals(
  proposals: readonly ToolProposal[],
  sessionId: string,
  turnId: string,
  locale: LocaleCode,
): Promise<void> {
  const pending = proposals.filter((proposal) => isLockedEditProposal(proposal) && proposal.status === "pending");
  if (pending.length === 0) return;
  const { applyProposal } = await import("./copilotApply");
  for (const proposal of pending) {
    await applyProposal(proposal, locale, { sessionId, turnId });
  }
}

function isReadOnlyTool(tool: ToolName): boolean {
  const spec = COPILOT_TOOL_SPECS.find((entry) => entry.name === tool);
  return spec !== undefined && spec.permission === "read-only";
}

function buildConversation(
  systemPrompt: string,
  session: ChatTurn[] | null,
  summary: string,
  liveDigest: string,
  local: readonly CopilotChatMessage[],
): CopilotChatMessage[] {
  const messages: CopilotChatMessage[] = [{ role: "system", content: systemPrompt }];
  if (summary.trim().length > 0) messages.push({ role: "system", content: `Earlier conversation summary:\n${summary}` });
  const digest = liveDigest.trim();
  const turns = session === null ? [] : session.slice(-10);
  for (let index = 0; index < turns.length; index += 1) {
    const turn = turns[index];
    if (turn === undefined) continue;
    if (index === turns.length - 1 && digest.length > 0) messages.push({ role: "system", content: digest });
    if (turn.error !== undefined && turn.content.trim().length === 0) continue;
    messages.push({ role: turn.role, content: turn.content });
  }
  if (turns.length === 0 && digest.length > 0) messages.push({ role: "system", content: digest });
  messages.push(...local);
  return messages;
}

function selectedEmail(emails: readonly StoredEmail[]): StoredEmail | null {
  const id = getUiSnapshot().viewportContext.selected_email_id;
  if (id === null) return null;
  return emails.find((email) => email.id === id) ?? null;
}
function assembleTurn(reply: string, traces: readonly ReadToolTrace[], proposals: readonly ToolProposal[], createdAt: number): ChatTurn {
  const turn = createTurn("assistant", reply, { createdAt });
  if (traces.length > 0) turn.traces = [...traces];
  if (proposals.length > 0) turn.proposals = [...proposals];
  return turn;
}
function appendStoppedTurn(sessionId: string, locale: LocaleCode, reply: string): void {
  const content = reply.trim().length > 0 ? reply : uiT(locale, "copilot.stoppedNote");
  const last = findSession(sessionId)?.turns.slice(-1)[0];
  if (last !== undefined && last.role === "assistant" && last.content === content) return;
  chatActions.appendTurn(sessionId, createTurn("assistant", content, { createdAt: Date.now() }));
}

export async function runCopilotTurn(params: {
  sessionId: string;
  userPrompt: string;
  locale: LocaleCode;
  signal: AbortSignal;
  isUserStop?: () => boolean;
  watchdogMs?: number;
}): Promise<void> {
  const { sessionId, userPrompt, locale, signal, isUserStop, watchdogMs } = params;
  const trimmedPrompt = userPrompt.trim();
  if (findSession(sessionId) === null || trimmedPrompt.length === 0) return;
  const userTurn = createTurn("user", trimmedPrompt, { createdAt: Date.now() });
  chatActions.appendTurn(sessionId, userTurn);
  const traces: ReadToolTrace[] = [];
  const proposals: ToolProposal[] = [];
  let reply = "";
  let breaker = false;
  let lastValidationFriendlyMessage = "";
  try {
    await withCopilotWatchdog(async () => {
      const [emails, items, config, promptPolicies] = await Promise.all([
        queries.listEmails({ filters: { excludeIgnored: false } }),
        queries.listItems({ filters: { excludeIgnored: false } }),
        queries.getConfig(),
        listPromptPolicies(),
      ]);
      const emailList: readonly StoredEmail[] = emails;
      const itemList: readonly ExtractedItem[] = items;
      const rulesConfig: RulesConfig = config;
      const selected = selectedEmail(emailList);
      const accountAiMinDates = getAccountAiMinDates();
      const diagnostics: CopilotFocusDiagnostics = {
        rules: config.rules,
        globalConfig: config.global,
        promptPolicies,
        accountAiMinDates,
      };
      if (selected !== null) {
        const override = getEmailOverride(selected.id);
        const ownItems = itemList.filter((item) => item.emailId === selected.id);
        diagnostics.selectedEmailItems = mergeEmailItemsWithOverride(selected, ownItems, override);
        diagnostics.selectedEmailLocked = override?.user_locked === true || ownItems.some((item) => item.ext["user_locked"] === true);
        diagnostics.selectedEmailExtraTags = override?.extraTags ?? [];
      }
      const [eventChains, eventNodes] = await Promise.all([store.event_chains.toArray(), store.event_nodes.toArray()]);
      const activeProjectId = getUiSnapshot().viewportContext.active_project_id;
      const relatedChains: EventChainRecord[] = [];
      for (const chain of eventChains) {
        const projectMatch = activeProjectId !== null && chain.projectId === activeProjectId;
        const emailMatch = selected !== null && eventNodes.some((node) => node.chainId === chain.id && node.emailId === selected.id);
        if (projectMatch || emailMatch) relatedChains.push(chain);
      }
      if (relatedChains.length > 0) {
        diagnostics.selectedEmailEventChains = relatedChains.slice(0, 8).map((chain) => ({
          chain,
          nodes: eventNodes
            .filter((node: EventNodeRecord) => node.chainId === chain.id)
            .sort((a, b) => a.occurredAt - b.occurredAt)
            .slice(-5),
        }));
      }
      const context = buildCopilotContext(locale, selected, diagnostics);
      const live = await hasLiveSlotKey("chat");
      const tools = buildCopilotOpenAiTools();
      const liveDigest = live ? await buildLiveScreenDigest(locale) : "";
      const local: CopilotChatMessage[] = [];
      let lastResult: { tool: ToolName; content: string } | null = null;
      let executed = 0;
      for (let step = 0; step <= MAX_TOOL_CALLS_PER_TURN; step += 1) {
        if (signal.aborted) return;
        let calls: CopilotToolCall[] = [];
        let stepReply = "";
        if (live) {
          const current = findSession(sessionId);
          const timed = createTimedSignal(signal);
          try {
            const conversation = buildConversation(
              context.systemPrompt, current?.turns ?? null, current?.compressedSummary ?? "", liveDigest, local,
            );
            chatActions.setCopilotStage("thinking");
            const result = await callSlotCopilot("chat", conversation, tools, timed.signal);
            stepReply = result.content ?? "";
            if (result.toolCalls.length > 0) {
              for (const nativeCall of result.toolCalls) {
                const toolName = normalizeToolName(nativeCall.name);
                if (toolName === null) continue;
                const built = buildValidatedCall(toolName, nativeCall.parsedArgs);
                if (built === null) continue;
                calls.push({ id: nativeCall.id, tool: built.tool, args: built.args });
              }
            } else if (result.content !== null && result.content.trim().length > 0) {
              const parsed = parseFallbackToolCallsFromContent(result.content);
              calls = parsed.calls;
              if (parsed.reply.trim().length > 0) stepReply = parsed.reply;
            }
          } finally {
            timed.dispose();
          }
        } else {
          const demo = buildDemoStep({
            userPrompt: trimmedPrompt, locale, viewport: context.viewport, context, config: rulesConfig,
            emails: emailList, items: itemList, projects: getProjectsSnapshot(), memory: getMemorySnapshot(),
            priorTraces: traces, proposalCount: proposals.length, lastResult,
          });
          calls = demo.calls.map((call, index) => ({ id: `demo_${step}_${index}`, tool: call.tool, args: call.args }));
          stepReply = demo.reply ?? "";
        }
        if (stepReply.trim().length > 0) reply = stepReply.trim();
        if (calls.length === 0) break;
        const wireCalls: CopilotToolCallWire[] = [];
        const executedCallMessages: { id: string; tool: ToolName; content: string }[] = [];
        let executedReadOnlyThisStep = false;
        let stepNeedsFollowUp = false;
        for (const call of calls) {
          if (executed >= MAX_TOOL_CALLS_PER_TURN || signal.aborted) { breaker = executed >= MAX_TOOL_CALLS_PER_TURN; break; }
          const readOnly = isReadOnlyTool(call.tool);
          chatActions.setCopilotStage(readOnly ? "searching" : "validating");
          const result = await executeToolCall({ tool: call.tool, args: call.args }, locale);
          executed += 1;
          if (result.trace !== undefined) traces.push(result.trace);
          if (result.proposal !== undefined) proposals.push(result.proposal);
          lastResult = { tool: call.tool, content: result.content };
          if (readOnly) executedReadOnlyThisStep = true;
          if (!readOnly && result.proposal === undefined) {
            stepNeedsFollowUp = true;
            const friendly = (result.userFriendlyMessage ?? "").trim();
            if (friendly.length > 0) lastValidationFriendlyMessage = friendly;
          }
          wireCalls.push({ id: call.id, type: "function", function: { name: call.tool, arguments: JSON.stringify(call.args) } });
          const toolMessageContent = readOnly
            ? result.content
            : result.proposal !== undefined
              ? `Proposal card queued for user confirmation: ${result.proposal.summary ?? call.tool}`
              : result.content;
          executedCallMessages.push({ id: call.id, tool: call.tool, content: toolMessageContent });
        }
        if (live && executedCallMessages.length > 0) {
          local.push({ role: "assistant", content: stepReply.trim().length > 0 ? stepReply : null, tool_calls: wireCalls });
          for (const message of executedCallMessages) {
            local.push({ role: "tool", tool_call_id: message.id, name: message.tool, content: message.content });
          }
        }
        if (breaker) break;
        if (live && !executedReadOnlyThisStep && !stepNeedsFollowUp) break;
        if (executed >= MAX_TOOL_CALLS_PER_TURN) { breaker = true; break; }
      }
    }, watchdogMs);
    if (signal.aborted && isUserStop?.() === true) {
      appendStoppedTurn(sessionId, locale, reply);
      return;
    }
    if (reply.trim().length === 0 && proposals.length === 0 && lastValidationFriendlyMessage.length > 0) reply = lastValidationFriendlyMessage;
    const sanitizedReply = sanitizeCopilotDisplayReply(reply, { locale, hasProposals: proposals.length > 0, hasTraces: traces.length > 0 });
    if (sanitizedReply.trim().length === 0 && proposals.length === 0 && traces.length === 0) {
      throw new Error(uiT(locale, "copilot.emptyReplyError"));
    }
    const scheduled = scheduleLockedEditProposals(proposals);
    proposals.length = 0;
    proposals.push(...scheduled.proposals);
    const assistantTurn = assembleTurn(sanitizedReply, traces, proposals, Date.now());
    chatActions.appendTurn(sessionId, assistantTurn);
    if (getUiSnapshot().autoApproveLockedEdits) {
      await autoApplyLockedEditProposals(scheduled.proposals, sessionId, assistantTurn.id, locale);
    }
    if (breaker) chatActions.appendTurn(sessionId, createTurn("assistant", uiT(locale, "copilot.circuitBreakerNotice"), { createdAt: Date.now() }));
  } catch (err) {
    if (signal.aborted && isUserStop?.() === true) {
      appendStoppedTurn(sessionId, locale, reply);
      return;
    }
    console.error("[CleverInbox Copilot]", err);
    const current = findSession(sessionId);
    const last = current?.turns[current.turns.length - 1];
    const alreadyReported = last !== undefined && last.error !== undefined && last.content.trim().length === 0
      && last.error.retryPrompt === trimmedPrompt && last.createdAt >= userTurn.createdAt;
    if (!alreadyReported) {
      const modelName = await resolveCopilotSlotModelName("chat");
      const classification = classifyCopilotError(err, locale, { slotName: "chat", ...(modelName === undefined ? {} : { modelName }) });
      chatActions.appendTurn(sessionId, createTurn("assistant", "", {
        createdAt: Date.now(),
        error: {
          summary: summarizeCopilotError(err, locale),
          retryPrompt: trimmedPrompt,
          code: classification.code,
          title: classification.title,
          suggestion: classification.suggestion,
          ...(classification.canOpenSettings === undefined ? {} : { canOpenSettings: classification.canOpenSettings }),
          ...(classification.retryable === undefined ? {} : { retryable: classification.retryable }),
          ...(classification.slotName === undefined ? {} : { slotName: classification.slotName }),
          ...(classification.slotLabel === undefined ? {} : { slotLabel: classification.slotLabel }),
          ...(classification.modelName === undefined ? {} : { modelName: classification.modelName }),
          ...(classification.status === undefined ? {} : { status: classification.status }),
        },
      }));
    }
  } finally {
    chatActions.setCopilotStage("idle");
  }
}


export async function resolveCopilotSlotModelName(slot: SlotName): Promise<string | undefined> {
  try {
    const rows = await store.listMaskedSlots();
    const row = rows.find((entry) => entry.slot === slot);
    if (row === undefined) return undefined;
    if (row.usePrimarySlot && slot !== "tier1") {
      const primaryModel = rows.find((entry) => entry.slot === "tier1")?.model.trim();
      return primaryModel !== undefined && primaryModel.length > 0 ? primaryModel : undefined;
    }
    const model = row.model.trim();
    return model.length > 0 ? model : undefined;
  } catch {
    return undefined;
  }
}

export async function compressCopilotSession(sessionId: string, locale: LocaleCode, signal: AbortSignal): Promise<void> {
  try {
    await withCopilotWatchdog(async () => {
      if (signal.aborted) return;
      const session = findSession(sessionId);
      if (session === null) return;
      const older = session.turns.slice(0, Math.max(0, session.turns.length - 2));
      if (older.length === 0 && session.compressedSummary.length === 0) return;
      const configureSlot = await hasLiveSlotKey("config_optimize") ? "config_optimize" : null;
      const chatSlot = configureSlot === null && await hasLiveSlotKey("chat") ? "chat" : null;
      const slot = configureSlot ?? chatSlot;
      const transcript = older.map((turn) => `${turn.role}: ${turn.content}`).join("\n").slice(0, 6_000);
      if (slot !== null) {
        const timed = createTimedSignal(signal);
        try {
          const summary = await callSlotText(slot, [
            { role: "system", content: "Summarize the earlier conversation into a compact context note. Keep names, decisions, and pending confirmations." },
            { role: "user", content: transcript },
          ], timed.signal);
          chatActions.applyCompression(sessionId, summary);
        } finally {
          timed.dispose();
        }
        return;
      }
      const fallback = `${uiT(locale, "copilot.compressedNote")}\n\n${older.map((turn) => `${turn.role}: ${turn.content}`).join("\n").slice(0, 600)}`;
      chatActions.applyCompression(sessionId, fallback);
    }, COPILOT_WATCHDOG_MS);
  } catch (err) {
    console.error("[CleverInbox Copilot]", err);
  }
}