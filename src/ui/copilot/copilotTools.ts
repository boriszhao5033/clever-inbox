import { extractDirtyJson, uiT } from "../../index";
import type { ChatMessage, EventChainRecord, EventNodeRecord, ExtractedItem, LocaleCode, RulesConfig, StoredEmail } from "../../index";
import {
  COPILOT_WATCHDOG_MS, callSlotText, hasLiveSlotKey, summarizeCopilotError, withCopilotWatchdog,
} from "../services/copilotRuntime";
import { queries, getAccountAiMinDates, store } from "../services/runtime";
import { chatActions, createTurn, findSession, type ChatTurn, type ReadToolTrace, type ToolName, type ToolProposal } from "../state/chatStore";
import { getMemorySnapshot, type MemoryNote } from "../state/memoryStore";
import { getEmailOverride, mergeEmailItemsWithOverride } from "../state/manualOverrideStore";
import { listPromptPolicies } from "../services/promptPolicyStore";
import { getProjectsSnapshot, type TrackedProject } from "../state/projectStore";
import { getUiSnapshot, type ViewportContext } from "../state/uiStore";
import { buildCopilotContext, type CopilotContextBundle, type CopilotFocusDiagnostics } from "./copilotContext";
import { buildDemoStep } from "./copilotDemoResponder";
import { COPILOT_TOOL_SPECS } from "./copilotToolSpecs";
import { executeToolCall, sanitizeCleanupToolArgs } from "./copilotToolRunner";

export interface PlannedToolCall {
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

export const MAX_TOOL_CALLS_PER_TURN = 5;
export const COPILOT_TIMEOUT_MS = 65_000;
export const TOOL_NAMES: readonly ToolName[] = COPILOT_TOOL_SPECS.map((spec) => spec.name);
interface TimedSignal { signal: AbortSignal; dispose: () => void; }
function createTimedSignal(signal: AbortSignal): TimedSignal {
  const controller = new AbortController();
  const onAbort = (): void => controller.abort();
  if (signal.aborted) controller.abort();
  else signal.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), COPILOT_TIMEOUT_MS);
  return { signal: controller.signal, dispose: () => { clearTimeout(timer); signal.removeEventListener("abort", onAbort); } };
}
function asToolName(value: unknown): ToolName | null {
  return typeof value === "string" && TOOL_NAMES.includes(value as ToolName) ? value as ToolName : null;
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
function parseEnvelope(text: string): ToolCallEnvelope {
  const trimmed = text.trim();
  if (!trimmed.includes("{")) return { calls: [], reply: trimmed };
  let parsed: unknown;
  try {
    parsed = extractDirtyJson(trimmed);
  } catch {
    return { calls: [], reply: trimmed };
  }
  if (typeof parsed !== "object" || parsed === null) return { calls: [], reply: trimmed };
  const record = parsed as Record<string, unknown>;
  const rawCalls = Array.isArray(record["tool_calls"]) ? record["tool_calls"] : [];
  const calls: PlannedToolCall[] = [];
  for (const entry of rawCalls) {
    const call = recordOf(entry);
    const nested = recordOf(call["function"]);
    const tool = asToolName(call["tool"] ?? call["name"] ?? nested["name"]);
    if (tool === null) continue;
    const built = buildValidatedCall(tool, call["args"] ?? call["arguments"] ?? call["input"] ?? nested["arguments"]);
    if (built !== null) calls.push(built);
  }
  const single = asToolName(record["tool"]);
  if (calls.length === 0 && single !== null) {
    const built = buildValidatedCall(single, record["args"]);
    if (built !== null) calls.push(built);
  }
  const reply = typeof record["reply"] === "string" ? record["reply"] : null;
  return { calls, reply: reply ?? (calls.length === 0 ? trimmed : null) };
}
function buildLiveMessages(systemPrompt: string, session: ChatTurn[] | null, summary: string, local: readonly ChatMessage[]): ChatMessage[] {
  const messages: ChatMessage[] = [{ role: "system", content: systemPrompt }];
  if (summary.trim().length > 0) messages.push({ role: "system", content: `Earlier conversation summary:\n${summary}` });
  for (const turn of session === null ? [] : session.slice(-10)) {
    if (turn.error !== undefined && turn.content.trim().length === 0) continue;
    messages.push({ role: turn.role, content: turn.content });
  }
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
}export async function runCopilotTurn(params: {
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
      const local: ChatMessage[] = [];
      let lastResult: { tool: ToolName; content: string } | null = null;
      let executed = 0;
      for (let step = 0; step <= MAX_TOOL_CALLS_PER_TURN; step += 1) {
        if (signal.aborted) return;
        let envelope: ToolCallEnvelope;
        if (live) {
          const current = findSession(sessionId);
          const timed = createTimedSignal(signal);
          try {
            const text = await callSlotText("chat", buildLiveMessages(context.systemPrompt, current?.turns ?? null, current?.compressedSummary ?? "", local), timed.signal);
            envelope = parseEnvelope(text);
          } finally {
            timed.dispose();
          }
        } else {
          const demo = buildDemoStep({
            userPrompt: trimmedPrompt, locale, viewport: context.viewport, context, config: rulesConfig,
            emails: emailList, items: itemList, projects: getProjectsSnapshot(), memory: getMemorySnapshot(),
            priorTraces: traces, proposalCount: proposals.length, lastResult,
          });
          envelope = { calls: demo.calls, reply: demo.reply };
        }
        if (envelope.reply !== null && envelope.reply.trim().length > 0) reply = envelope.reply.trim();
        if (envelope.calls.length === 0) break;
        for (const call of envelope.calls) {
          if (executed >= MAX_TOOL_CALLS_PER_TURN || signal.aborted) { breaker = executed >= MAX_TOOL_CALLS_PER_TURN; break; }
          const result = await executeToolCall(call, locale);
          executed += 1;
          if (result.trace !== undefined) traces.push(result.trace);
          if (result.proposal !== undefined) proposals.push(result.proposal);
          lastResult = { tool: call.tool, content: result.content };
          local.push({ role: "assistant", content: JSON.stringify({ tool_call: { tool: call.tool, args: call.args } }) });
          local.push({ role: "user", content: `Tool result (${call.tool}):\n${result.content}` });
        }
        if (breaker) break;
        if (executed >= MAX_TOOL_CALLS_PER_TURN) { breaker = true; break; }
      }
    }, watchdogMs);
    if (signal.aborted && isUserStop?.() === true) {
      appendStoppedTurn(sessionId, locale, reply);
      return;
    }
    if (reply.trim().length === 0 && proposals.length === 0 && traces.length === 0) {
      throw new Error(uiT(locale, "copilot.emptyReplyError"));
    }
    const scheduled = scheduleLockedEditProposals(proposals);
    proposals.length = 0;
    proposals.push(...scheduled.proposals);
    const assistantTurn = assembleTurn(reply, traces, proposals, Date.now());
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
      chatActions.appendTurn(sessionId, createTurn("assistant", "", {
        createdAt: Date.now(),
        error: { summary: summarizeCopilotError(err, locale), retryPrompt: trimmedPrompt },
      }));
    }
  } finally {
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
