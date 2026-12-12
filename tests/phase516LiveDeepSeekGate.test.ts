// @vitest-environment node
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  createDefaultConfig,
  normalizeTopicKey,
  type EventChainRecord,
  type ExtractedItem,
  type RulesConfig,
  type StoredEmail,
} from "../src/index";
import { configureRateGovernorForTests, resetRateGovernor } from "../src/ui/services/llmRateGovernor";
import { store } from "../src/ui/services/runtime";
import { runCopilotTurn } from "../src/ui/copilot/copilotTools";
import { applyToolProposal, undoToolProposal } from "../src/ui/copilot/copilotApply";
import { selectActiveRadarCards } from "../src/ui/services/radarSelector";
import { reconcileEventChains } from "../src/ui/services/eventChainService";
import { chatActions, findSession, type ChatTurn, type ToolProposal } from "../src/ui/state/chatStore";
import {
  getProjectsSnapshot,
  projectActions,
  type TrackedProject,
} from "../src/ui/state/projectStore";
import { getDismissedRadarIds, replaceDismissedRadarIds } from "../src/ui/state/radarStore";
import { replaceAllOverrides } from "../src/ui/state/manualOverrideStore";
import { memoryActions } from "../src/ui/state/memoryStore";
import { uiActions } from "../src/ui/state/uiStore";

const ENABLED = process.env["CI_RUN_LIVE_COPILOT_516"] === "1";
const DAY = 86_400_000;
const ACCOUNT_ID = "acct-live-516";
const CLEARED_FILTERS: Record<string, string | boolean | null> = {
  searchQuery: "", ruleIds: "", priorities: "", sender: "", dateFrom: "", dateTo: "",
  hasAttachments: false, onlyLocked: false, keyword: "", category: "", selectedTag: "",
  includeIgnored: false, account: "", priority: "",
};

interface LlmLocalConfig { baseUrl: string; apiKey: string; model: string; }

const scenarioLog: Array<{ index: string; durationMs: number; outcome: string; tools: string[] }> = [];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function asRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}
function asArray(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}
function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}
function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function parseLlmConfig(raw: unknown): LlmLocalConfig {
  const record = asRecord(raw);
  const baseUrl = asString(record["baseUrl"]).trim();
  const apiKey = asString(record["apiKey"]).trim();
  const model = asString(record["model"]).trim();
  if (baseUrl.length === 0 || apiKey.length === 0 || model.length === 0) {
    throw new Error("Local LLM fixture is incomplete");
  }
  return { baseUrl, apiKey, model };
}

function makeEmail(id: string, overrides: Partial<StoredEmail> = {}): StoredEmail {
  return {
    id,
    accountId: ACCOUNT_ID,
    accountName: "Live Account 516",
    folderName: "Inbox",
    folderType: "inbox",
    subject: overrides.subject ?? `Subject ${id}`,
    sender: overrides.sender ?? "sender@example.test",
    receivedAt: overrides.receivedAt ?? Date.now() - DAY,
    cleanMarkdown: overrides.cleanMarkdown ?? `Body ${id}`,
    rawPlainText: overrides.rawPlainText ?? `Body ${id}`,
    linkMap: {},
    attachments: [],
    inlineImageCount: 0,
    largeImages: [],
    specialType: overrides.specialType ?? "normal",
    status: overrides.status ?? "tier2_done",
    syncBatchId: overrides.syncBatchId ?? "live-batch-516",
    isIgnored: overrides.isIgnored ?? false,
    ...overrides,
  };
}

function makeItem(id: string, emailId: string, overrides: Partial<ExtractedItem> = {}): ExtractedItem {
  return {
    id,
    emailId,
    ruleId: overrides.ruleId ?? null,
    syncBatchId: "live-batch-516",
    receivedAt: overrides.receivedAt ?? Date.now() - DAY,
    title: overrides.title ?? `Title ${emailId}`,
    summary: overrides.summary ?? `Summary ${emailId}`,
    reason: "",
    importanceScore: overrides.importanceScore ?? 5,
    deadline: overrides.deadline ?? null,
    actionUrl: null,
    fields: overrides.fields ?? {},
    verifyMap: overrides.verifyMap ?? {},
    isIgnored: overrides.isIgnored ?? false,
    ext: overrides.ext ?? {},
    ...overrides,
  };
}

function makeChain(id: string, overrides: Partial<EventChainRecord> = {}): EventChainRecord {
  return {
    id,
    topicKey: overrides.topicKey ?? normalizeTopicKey(id),
    title: overrides.title ?? id,
    projectId: overrides.projectId ?? null,
    canonicalStage: overrides.canonicalStage ?? "active",
    statusLabel: overrides.statusLabel ?? "In progress",
    manualRank: overrides.manualRank ?? 10,
    isManualChain: overrides.isManualChain ?? true,
    boundEmailIds: overrides.boundEmailIds ?? [],
    unboundEmailIds: overrides.unboundEmailIds ?? [],
    lastActivityAt: overrides.lastActivityAt ?? Date.now(),
    createdAt: overrides.createdAt ?? Date.now(),
    updatedAt: overrides.updatedAt ?? Date.now(),
    ...overrides,
  };
}

function makeRule(id: string, name: string, priority: "high" | "medium" | "low"): RulesConfig["rules"][number] {
  return {
    id,
    name,
    enabled: true,
    override_spam: false,
    priority,
    match_hint: "test rule",
    display_mode: "compact_list",
    custom_fields: [],
    color: "#2563EB",
  };
}

function makeProject(id: string, name: string, overrides: Partial<TrackedProject> = {}): TrackedProject {
  return {
    id,
    name,
    description: "",
    setName: "",
    isIgnored: false,
    linkedRuleIds: [],
    keywordFilters: [],
    includedEmailIds: [],
    excludedEmailIds: [],
    columns: [],
    rows: [],
    sortBy: null,
    manualRank: 10,
    manualStage: null,
    manualStatusLabel: "",
    updatedAt: Date.now(),
    ...overrides,
  };
}

async function resetRuntime(): Promise<void> {
  await Promise.all([
    store.emails.clear(), store.items.clear(), store.config.clear(), store.config_history.clear(),
    store.prompt_policies.clear(), store.checkpoints.clear(), store.chat_deltas.clear(),
    store.chat_delta_chunks.clear(), store.event_chains.clear(), store.event_nodes.clear(),
    store.event_chain_suppressions.clear(), store.tombstones.clear(), store.sync_rewinds.clear(),
    store.reports.clear(),
  ]);
  const config = createDefaultConfig({ uiLocale: "zh-CN" });
  config.global.output_language = "zh-CN";
  config.rules = [makeRule("r-bills", "Bills", "medium"), makeRule("r-shopping", "Shopping", "medium")];
  await store.config.put({ key: "active", config, updatedAt: Date.now() });
  uiActions.setActivePage("home");
  uiActions.setTheme("light");
  uiActions.setViewportContext({
    selected_email_id: null,
    active_account: null,
    active_project_id: null,
    active_filters: { ...CLEARED_FILTERS },
  });
  projectActions.replaceAllProjects([]);
  replaceAllOverrides({});
  replaceDismissedRadarIds([]);
  memoryActions.replaceAllNotes([]);
  chatActions.resetTransientState();
}

interface LiveRun {
  sessionId: string;
  turnId: string;
  proposals: ToolProposal[];
  traces: Array<{ tool: string; detail: string }>;
  toolChain: string[];
  reply: string;
  durationMs: number;
}

const FORBIDDEN_MARKERS = ["DSML", "<invoke", "<parameter", "<function_calls", "<tool_call", "{\"tool_calls\"", "<<<UNTRUSTED_EMAIL_", "\uFFFD"];

function assertCleanAssistantTurns(turns: readonly ChatTurn[], label: string): void {
  for (const turn of turns) {
    if (turn.role !== "assistant") continue;
    for (const marker of FORBIDDEN_MARKERS) {
      expect(turn.content.includes(marker), `${label} leaked marker ${marker}`).toBe(false);
    }
  }
}

async function runLiveScenario(input: {
  index: string;
  prompt: string;
  expectedTools: readonly string[];
}): Promise<LiveRun> {
  const session = chatActions.createSession(`Live 516 ${input.index}`);
  const controller = new AbortController();
  const startedAt = Date.now();
  await runCopilotTurn({
    sessionId: session.id,
    userPrompt: input.prompt,
    locale: "zh-CN",
    signal: controller.signal,
    watchdogMs: 180_000,
  });
  const durationMs = Date.now() - startedAt;
  const live = findSession(session.id);
  if (live === null) throw new Error(`${input.index}: chat session missing`);
  assertCleanAssistantTurns(live.turns, input.index);
  const assistantTurns = live.turns.filter((turn) => turn.role === "assistant");
  const reversedTurns = [...assistantTurns].reverse();
  const last = reversedTurns.find((turn) =>
    (turn.proposals?.length ?? 0) > 0 || (turn.traces?.length ?? 0) > 0 || turn.content.trim().length > 0) ?? reversedTurns[0];
  if (last === undefined) throw new Error(`${input.index}: no assistant turn (turns=${live.turns.length})`);
  if (last.error !== undefined) throw new Error(`${input.index}: assistant error ${last.error.summary}`);
  if (last.content.trim().length === 0 && (last.proposals?.length ?? 0) === 0 && (last.traces?.length ?? 0) === 0) {
    throw new Error(`${input.index}: empty assistant reply and no proposals`);
  }
  const proposals = last.proposals ?? [];
  const traces = last.traces ?? [];
  const toolChain = [...traces.map((trace) => trace.tool), ...proposals.map((proposal) => proposal.tool)];
  for (const tool of input.expectedTools) {
    expect(toolChain, `${input.index} routed to ${toolChain.join(",")}`).toContain(tool);
  }
  return { sessionId: session.id, turnId: last.id, proposals, traces, toolChain, reply: last.content, durationMs };
}

function operationsOf(proposals: readonly ToolProposal[], tool: string): Array<Record<string, unknown>> {
  const output: Array<Record<string, unknown>> = [];
  for (const proposal of proposals) {
    if (proposal.tool !== tool) continue;
    for (const entry of asArray(proposal.payload["operations"])) output.push(asRecord(entry));
  }
  return output;
}

async function applyRunProposals(run: LiveRun): Promise<void> {
  for (const proposal of run.proposals) {
    const current = findSession(run.sessionId)?.turns.find((turn) => turn.id === run.turnId)?.proposals?.find((entry) => entry.id === proposal.id);
    if (current !== undefined && current.status === "pending") {
      await applyToolProposal(run.sessionId, run.turnId, proposal.id, [], undefined, "zh-CN");
    }
  }
}

async function undoRunProposals(run: LiveRun): Promise<void> {
  const reversed = [...run.proposals].reverse();
  for (const proposal of reversed) {
    const current = findSession(run.sessionId)?.turns.find((turn) => turn.id === run.turnId)?.proposals?.find((entry) => entry.id === proposal.id);
    if (current !== undefined && current.status === "applied") {
      await undoToolProposal(run.sessionId, run.turnId, proposal.id);
    }
  }
}

function recordScenario(run: LiveRun, index: string, outcome: string): void {
  scenarioLog.push({ index, durationMs: run.durationMs, outcome, tools: run.toolChain });
}

const TEST_TIMEOUT = 300_000;

describe.runIf(ENABLED)("Phase 5.16 live deepseek-flash gate", () => {
  beforeAll(async () => {
    resetRateGovernor();
    configureRateGovernorForTests({ pacingMsOverride: 0, defaultBackoffScheduleMs: [1, 1] });
    const llm = parseLlmConfig(JSON.parse(readFileSync(join(process.cwd(), ".local-fixtures", "llm.local.json"), "utf8")));
    const summary = await store.saveNamedKey({ name: "live-deepseek-516", baseUrl: llm.baseUrl, apiKey: llm.apiKey });
    for (const slot of ["tier1", "tier2", "tier3", "chat"] as const) {
      await store.saveSlotBinding({ slot, keyId: summary.id, model: llm.model });
    }
  }, 120_000);

  beforeEach(async () => {
    await resetRuntime();
  }, 120_000);

  afterEach(() => {
    chatActions.resetTransientState();
  });

  afterAll(() => {
    resetRateGovernor();
    const lines = scenarioLog.map((entry) => `[${entry.index}] ${entry.durationMs}ms tools=${entry.tools.join(",")} :: ${entry.outcome}`);
    console.info(lines.join("\n"));
  });

  it("[S1] creates a free event chain with a null project id", async () => {
    projectActions.replaceAllProjects([makeProject("p-audit", "Q3 供应商审计")]);
    const run = await runLiveScenario({
      index: "S1",
      prompt: "创建一条不属于任何项目的自由事件链，标题为‘年度办公设备盘点’，当前阶段为进行中",
      expectedTools: ["propose_event_chain_update"],
    });
    const ops = operationsOf(run.proposals, "propose_event_chain_update");
    const createOp = ops.find((op) => asString(op["action"]) === "create_chain");
    expect(createOp, "S1 create_chain missing").toBeDefined();
    await applyRunProposals(run);
    const chains = await store.listEventChains({ includeArchived: true });
    const created = chains.find((chain) => chain.title.includes("年度办公设备盘点"));
    expect(created, "S1 chain not created").toBeDefined();
    expect(created?.projectId, "S1 must be a free chain").toBeNull();
    expect(chains.some((chain) => chain.projectId === "Free Event Chains")).toBe(false);
    expect(run.reply).not.toMatch(/\bJSON\b|Schema|Tier\s*[123]/);
    await undoRunProposals(run);
    expect((await store.listEventChains({ includeArchived: true })).length).toBe(0);
    recordScenario(run, "S1", "自由链 projectId=null，零幽灵外键，撤销后清空");
  }, TEST_TIMEOUT);

  it("[S2] deletes 115 stale free chains beyond the old limit with zero revival and full undo", async () => {
    const now = Date.now();
    projectActions.replaceAllProjects([makeProject("p-audit", "Q3 供应商审计")]);
    const stale: EventChainRecord[] = [];
    for (let index = 0; index < 115; index += 1) {
      stale.push(makeChain(`stale-${index}`, { title: `陈旧自由链 ${index}`, projectId: null, canonicalStage: "active", lastActivityAt: now - 20 * DAY }));
    }
    for (let index = 0; index < 10; index += 1) {
      stale.push(makeChain(`recent-${index}`, { title: `近期自由链 ${index}`, projectId: null, canonicalStage: "active", lastActivityAt: now - 1_000 }));
    }
    for (let index = 0; index < 5; index += 1) {
      stale.push(makeChain(`project-${index}`, { title: `项目内旧链 ${index}`, projectId: "p-audit", canonicalStage: "active", lastActivityAt: now - 20 * DAY }));
    }
    await store.event_chains.bulkPut(stale);

    const chainsClear = vi.spyOn(store.event_chains, "clear");
    const nodesClear = vi.spyOn(store.event_nodes, "clear");

    const run = await runLiveScenario({
      index: "S2",
      prompt: "把所有超过 14 天没有动静的自由事件链全部删除（用批量删除）",
      expectedTools: ["propose_event_chain_update"],
    });
    const ops = operationsOf(run.proposals, "propose_event_chain_update");
    expect(ops.some((op) => asString(op["action"]) === "delete_chains"), "S2 must use delete_chains").toBe(true);
    const resolvedCount = ops
      .filter((op) => asString(op["action"]) === "delete_chains")
      .reduce((sum, op) => sum + asArray(op["resolvedChainIds"]).length, 0);
    expect(resolvedCount, "S2 must cover all 115 stale chains").toBeGreaterThanOrEqual(115);

    await applyRunProposals(run);
    const remaining = await store.listEventChains({ includeArchived: true });
    expect(remaining).toHaveLength(15);
    expect(remaining.filter((chain) => chain.projectId === null)).toHaveLength(10);

    await reconcileEventChains(store, { projects: getProjectsSnapshot(), outputLanguage: "zh-CN", nowMs: Date.now() });
    expect((await store.listEventChains({ includeArchived: true }))).toHaveLength(15);

    await undoRunProposals(run);
    expect((await store.listEventChains({ includeArchived: true }))).toHaveLength(130);
    expect(chainsClear).not.toHaveBeenCalled();
    expect(nodesClear).not.toHaveBeenCalled();
    recordScenario(run, "S2", `删除 ${resolvedCount} 条，reconcile 零复活，撤销全恢复，零 clear()`);
  }, TEST_TIMEOUT);

  it("[S3] acknowledges all high-priority radar alerts except the urgent contract ones", async () => {
    const emails: StoredEmail[] = [];
    const items: ExtractedItem[] = [];
    for (let index = 0; index < 310; index += 1) {
      const keep = index < 10;
      const subject = keep ? `紧急合同续签提醒 ${index}` : `普通高优提醒 ${index}`;
      emails.push(makeEmail(`radar-${index}`, { subject }));
      items.push(makeItem(`radar-${index}::item`, `radar-${index}`, { title: subject, importanceScore: 9 }));
    }
    await store.emails.bulkPut(emails);
    await store.items.bulkPut(items);

    const run = await runLiveScenario({
      index: "S3",
      prompt: "把高优雷达里除了标题包含‘紧急合同’以外的所有未处理提醒全部标记为已知悉",
      expectedTools: ["propose_email_governance"],
    });
    const ops = operationsOf(run.proposals, "propose_email_governance");
    expect(ops.some((op) => asString(op["action"]) === "acknowledge_radar"), "S3 must acknowledge radar").toBe(true);
    const proposal = run.proposals.find((entry) => entry.tool === "propose_email_governance");
    expect(asNumber(proposal?.payload["affectedReminderCount"]) ?? 0, "S3 must break the old 50 blind spot").toBeGreaterThan(50);

    await applyRunProposals(run);
    const config = await store.getConfig();
    const activeAfter = selectActiveRadarCards({
      emails: await store.emails.toArray(),
      effectiveItems: await store.items.toArray(),
      rules: config.rules,
      dismissedIds: getDismissedRadarIds(),
    });
    expect(activeAfter).toHaveLength(10);
    expect(activeAfter.every((entry) => entry.title.includes("紧急合同"))).toBe(true);

    await undoRunProposals(run);
    expect((await store.emails.toArray()).length ? selectActiveRadarCards({
      emails: await store.emails.toArray(),
      effectiveItems: await store.items.toArray(),
      rules: config.rules,
      dismissedIds: getDismissedRadarIds(),
    }).length : 0).toBe(310);
    recordScenario(run, "S3", "精准排除紧急合同项，其余 300 项全消警，撤销全恢复");
  }, TEST_TIMEOUT);

  it("[S4] self-heals politely when the project and rule do not exist", async () => {
    await store.emails.bulkPut([makeEmail("e-1", { subject: "外卖收据" })]);
    await store.items.bulkPut([makeItem("e-1::item", "e-1", { title: "外卖收据", summary: "外卖收据" })]);
    projectActions.replaceAllProjects([makeProject("p-audit", "Q3 供应商审计")]);
    const beforeProjects = JSON.stringify(getProjectsSnapshot());

    const run = await runLiveScenario({
      index: "S4",
      prompt: "把邮件归入名为‘火星基地建设2099’的项目并绑定规则‘外星通讯协议’",
      expectedTools: [],
    });
    expect(run.reply.trim().length, "S4 must reply politely").toBeGreaterThan(0);
    const cleaned = run.reply;
    expect(cleaned).not.toMatch(/\bJSON\b|error_code|PROJECT_NOT_FOUND|RULE_NOT_FOUND|validCandidates/);
    const mentionsCandidate = /Q3 供应商审计|Bills|Shopping|没有找到|未找到|找不到|请选择|请提供|不存在|not found|clarif/i.test(cleaned);
    expect(mentionsCandidate, "S4 reply should list candidates or ask for clarification").toBe(true);
    expect(JSON.stringify(getProjectsSnapshot()), "S4 must not mutate projects").toBe(beforeProjects);
    const boundEmails = (await store.emails.get("e-1"));
    expect(boundEmails?.isIgnored).toBe(false);
    recordScenario(run, "S4", "外键拦截后礼貌列候选，零脏提案落库");
  }, TEST_TIMEOUT);
});