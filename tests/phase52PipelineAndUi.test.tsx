import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDefaultConfig, uiT,
  type CoreEngineAPI, type GenerateReportParams, type MailAdapter, type RawEmail, type StoredEmail, type StoredReport,
} from "../src/index";
import { DataCenterBackfillSection } from "../src/ui/components/DataCenterBackfillSection";
import { EmailDetailSplitPane } from "../src/ui/components/EmailDetailSplitPane";
import { EmailOriginalIframe } from "../src/ui/components/EmailOriginalIframe";
import { TodayBriefingPanel } from "../src/ui/components/TodayBriefingPanel";
import { CopilotSidebar } from "../src/ui/copilot/CopilotSidebar";
import { clearManualReprocessContext, buildIgnoreContext, finalizePipelineBatch, markManualReprocessContext, recentTier1Events } from "../src/ui/services/aiPipelineBridge";
import { bodyStore, getEmailBodyExt, saveEmailBodyExt, type StoredEmailBodyExt } from "../src/ui/services/emailBodyStore";
import type { CleaningTelemetry } from "../src/ui/services/emailContentCleaner";
import { createPipelineEngine } from "../src/ui/services/pipelineEngine";
import { evaluateIgnoreGate, filterBriefingCandidates, type IgnoreGateContext } from "../src/ui/services/ignoreGate";
import { setAccountAiMinDate } from "../src/ui/services/runtimeSupport";
import { getLlmSuccessCount } from "../src/ui/services/runtimeSupport";
import { createMicroSummaryItem } from "../src/ui/services/microSummaryService";
import { stopActiveJob, store } from "../src/ui/services/runtime";
import { chatActions, flushChatPersistence, getChatSnapshot } from "../src/ui/state/chatStore";
import { CHAT_STORAGE_KEY } from "../src/ui/state/chatStore";
import { getProjectsSnapshot, projectActions, type TrackedProject } from "../src/ui/state/projectStore";

const runtimeMocks = vi.hoisted(() => ({
  runReportSpy: vi.fn(async (_params: unknown): Promise<StoredReport | null> => null),
}));

vi.mock("../src/ui/services/runtime", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/ui/services/runtime")>();
  return { ...actual, runReportJob: runtimeMocks.runReportSpy };
});

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
if (typeof localStorage === "undefined") {
  const data = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string): string | null => data.get(key) ?? null,
      setItem: (key: string, value: string): void => { data.set(key, String(value)); },
      removeItem: (key: string): void => { data.delete(key); },
      clear: (): void => { data.clear(); },
      key: (index: number): string | null => Array.from(data.keys())[index] ?? null,
      get length(): number { return data.size; },
    },
  });
}

interface View { container: HTMLDivElement; root: Root; }
const views: View[] = [];

function makeTelemetry(overrides: Partial<CleaningTelemetry> = {}): CleaningTelemetry {
  return {
    rawHtmlChars: 0, cleanedChars: 0, strippedMarkupRatio: 0, collapsedQuoteChars: 0,
    tableCount: 0, imageCount: 0, attachmentCount: 0, fragmentedLineRatio: 0,
    nonEmptyLineCount: 0, usedSource: "html", ...overrides,
  };
}

function makeEmail(overrides: Partial<StoredEmail> & { id: string }): StoredEmail {
  return {
    accountId: "acct_main", accountName: "Main Box", folderName: "Inbox", subject: "Subject",
    sender: "sender@test.local", receivedAt: Date.parse("2026-03-01T00:00:00Z"),
    cleanMarkdown: "Body text", rawPlainText: "Body text", linkMap: {}, attachments: [],
    inlineImageCount: 0, largeImages: [], specialType: "normal", status: "tier2_done",
    syncBatchId: "batch", isIgnored: false, ...overrides,
  };
}

function makeExt(emailId: string, overrides: Partial<StoredEmailBodyExt> = {}): StoredEmailBodyExt {
  return {
    emailId, bodyHtml: "", bodyPlain: "", attachmentsMeta: [], calendarEvent: null,
    forwardedMessages: [], cidMap: {}, ingestionStatus: "ok", bodySchemaVersion: 2,
    cleanViewMarkdown: "", telemetry: makeTelemetry(), updatedAt: Date.now(), ...overrides,
  };
}

function makeProject(overrides: Partial<TrackedProject> & { id: string }): TrackedProject {
  return {
    name: "Project", description: "", setName: "", isIgnored: false, linkedRuleIds: [],
    keywordFilters: [], includedEmailIds: [], excludedEmailIds: [], columns: [], rows: [],
    sortBy: null, updatedAt: Date.now(), ...overrides,
  };
}

function makeReport(): StoredReport {
  return {
    id: "report-1", createdAt: Date.now(), markdown: "", coveredFromTs: 0,
    coveredToTs: Date.now(), itemIds: [], outputLanguage: "en-US",
  };
}

function makeRawEngine(): {
  engine: CoreEngineAPI;
  syncNew: ReturnType<typeof vi.fn>;
  rerunAI: ReturnType<typeof vi.fn>;
  generateReport: ReturnType<typeof vi.fn>;
} {
  const syncNew = vi.fn(async (_opts?: unknown) => ({ batchId: "sync", processedCount: 0, failedCount: 0 }));
  const rerunAI = vi.fn(async (ids: string[], _opts?: unknown) => ({ batchId: "rerun", processedCount: ids.length, failedCount: 0 }));
  const generateReport = vi.fn(async (_params: GenerateReportParams): Promise<StoredReport> => makeReport());
  const engine: CoreEngineAPI = {
    syncNew,
    rerunAI,
    generateReport,
    setIgnored: async () => undefined,
    exportData: async () => ({ filename: "x.md", mimeType: "text/markdown", content: "", recordCount: 0 }),
    applyPatch: async () => ({ appliedCount: 0, snapshotId: 1, newConfig: createDefaultConfig() }),
  };
  return { engine, syncNew, rerunAI, generateReport };
}

const fakeAdapter: MailAdapter = {
  listNew: async () => [],
  getRaw: async () => { throw new Error("unused in UI gate tests"); },
  openInClient: async () => undefined,
};

async function flush(): Promise<void> {
  for (let index = 0; index < 7; index += 1) {
    await act(async () => { await new Promise<void>((resolve) => setTimeout(() => resolve(), 25)); });
  }
}

async function render(element: ReactElement): Promise<View> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(element); });
  const view = { container, root };
  views.push(view);
  return view;
}

async function unmount(view: View): Promise<void> {
  await act(async () => { view.root.unmount(); });
  view.container.remove();
}

function buttonByText(node: ParentNode, text: string): HTMLButtonElement | undefined {
  return Array.from(node.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.includes(text));
}

function buttonByExact(node: ParentNode, text: string): HTMLButtonElement | undefined {
  return Array.from(node.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.trim() === text);
}

function DetailHarness({ email, locale = "zh-CN" }: { email: StoredEmail; locale?: "zh-CN" | "en-US" }) {
  return (
    <EmailDetailSplitPane
      email={email}
      allEmails={[email]}
      itemsByEmail={new Map()}
      rules={[]}
      locale={locale}
      onSelectEmail={() => undefined}
      onOpenClient={() => undefined}
    />
  );
}

async function resetRuntime(): Promise<void> {
  stopActiveJob();
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  await Promise.all([
    store.emails.clear(), store.items.clear(), store.reports.clear(), store.config.clear(),
    store.config_history.clear(), store.named_keys.clear(), store.named_secrets.clear(),
    store.slot_bindings.clear(), store.secrets.clear(), bodyStore.bodies.clear(),
  ]);
  await store.config.put({ key: "active", config: createDefaultConfig({ uiLocale: "en-US" }), updatedAt: Date.now() });
}

function clearProjects(): void {
  for (const project of [...getProjectsSnapshot()]) projectActions.deleteProject(project.id);
}

async function withNegativeFeedback(value: string): Promise<void> {
  const config = await store.getConfig("en-US");
  await store.config.put({
    key: "active",
    config: { ...config, global: { ...config.global, negative_feedback: [value] } },
    updatedAt: Date.now(),
  });
}

beforeEach(async () => {
  localStorage.clear();
  chatActions.resetTransientState();
  chatActions.hydrate();
  clearProjects();
  runtimeMocks.runReportSpy.mockClear();
  vi.stubGlobal("fetch", vi.fn());
  await resetRuntime();
});

afterEach(async () => {
  for (const view of views.splice(0)) {
    try { await unmount(view); } catch { /* already unmounted */ }
  }
  clearProjects();
  setAccountAiMinDate("acct_min", null);
  chatActions.resetTransientState();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Phase 5.2 legacy body self-healing", () => {
  it("backfills a v1 email opened in the detail pane into CleverInboxBodyDB without model calls", async () => {
    const email = makeEmail({
      id: "selfheal-v1", platformMessageId: "tb-uni-1001", status: "tier2_done",
      cleanMarkdown: "", rawPlainText: "",
    });
    await store.emails.put(email);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const before = getLlmSuccessCount();
    await render(<DetailHarness email={email} />);
    await flush();
    const ext = await getEmailBodyExt(email.id);
    expect(ext).toBeDefined();
    expect(ext?.bodySchemaVersion).toBe(2);
    expect((ext?.bodyHtml.length ?? 0) > 0).toBe(true);
    expect(getLlmSuccessCount()).toBe(before);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not redundantly overwrite an existing v2 body while the live query is loading", async () => {
    const email = makeEmail({ id: "selfheal-v2", platformMessageId: "tb-uni-1001" });
    await store.emails.put(email);
    await saveEmailBodyExt(makeExt(email.id, {
      bodyHtml: "ORIGINAL BODY", bodyPlain: "original plain", cleanViewMarkdown: "Original clean view",
      updatedAt: 111,
    }));
    await render(<DetailHarness email={email} />);
    await flush();
    const ext = await getEmailBodyExt(email.id);
    expect(ext?.bodyHtml).toBe("ORIGINAL BODY");
    expect(ext?.updatedAt).toBe(111);
  });

  it("repairs incomplete historical emails from the Data Center button with zero model traffic", async () => {
    const email = makeEmail({
      id: "datacenter-v1", platformMessageId: "tb-uni-1002", status: "tier2_done", cleanMarkdown: "", rawPlainText: "", receivedAt: Date.now(),
    });
    await store.emails.put(email);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const before = getLlmSuccessCount();
    const view = await render(<DataCenterBackfillSection locale="zh-CN" emails={[email]} />);
    await flush();
    const button = buttonByText(view.container, uiT("zh-CN", "data.backfillBtn"));
    expect(button).toBeDefined();
    expect(button?.disabled).toBe(false);
    await act(async () => { button?.click(); });
    await flush();
    const ext = await getEmailBodyExt(email.id);
    expect(ext?.bodySchemaVersion).toBe(2);
    expect((ext?.bodyHtml.length ?? 0) > 0).toBe(true);
    expect(getLlmSuccessCount()).toBe(before);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("Phase 5.2 sandboxed original HTML rendering", () => {
  it("switches layouts, blocks remote images by default, and rewrites cid references", async () => {
    const bodyHtml = `<table><tr><th>Name</th><th>Value</th></tr><tr><td>A</td><td>1</td></tr></table>
      <img src="https://cdn.example.com/logo.png" alt="Logo">
      <img src="cid:inline-logo" alt="Inline">`;
    const view = await render(
      <EmailOriginalIframe
        emailId="iframe-1"
        bodyHtml={bodyHtml}
        bodyPlain="Plain fallback body"
        cidMap={{ "inline-logo": "data:image/png;base64,aGVsbG8=" }}
        locale="zh-CN"
      />,
    );
    await flush();
    const iframe = view.container.querySelector("iframe");
    expect(iframe).not.toBeNull();
    expect(iframe?.getAttribute("sandbox")).toBe("");
    expect(iframe?.getAttribute("referrerpolicy")).toBe("no-referrer");
    const blockedDoc = iframe?.getAttribute("srcdoc") ?? "";
    expect(blockedDoc).toContain("img-src data: blob:");
    expect(blockedDoc).not.toContain("img-src data: blob: https:");
    expect(blockedDoc).not.toContain("cid:inline-logo");
    expect(blockedDoc).toMatch(/blob:|data:image\/png/);
    const remote = buttonByText(view.container, uiT("zh-CN", "detail.showRemoteImages"));
    expect(remote).toBeDefined();
    await act(async () => { remote?.click(); });
    await flush();
    const allowedDoc = view.container.querySelector("iframe")?.getAttribute("srcdoc") ?? "";
    expect(allowedDoc).toContain("img-src data: blob: https: http:");
    await act(async () => { buttonByText(view.container, uiT("zh-CN", "detail.plainLayout"))?.click(); });
    await flush();
    expect(view.container.querySelector("iframe")).toBeNull();
    expect(view.container.textContent).toContain("Plain fallback body");
  });

  it("switches between cleaned GFM/calendar/attachment view and the sandboxed original view", async () => {
    const email = makeEmail({ id: "detail-tabs", subject: "Calendar + table", isIgnored: false });
    await store.emails.put(email);
    await saveEmailBodyExt(makeExt(email.id, {
      bodyHtml: '<p>Original html body</p><img src="https://cdn.example.com/remote.png" alt="Remote">',
      bodyPlain: "Original plain body",
      cleanViewMarkdown: "| Name | Value |\n| --- | --- |\n| Alpha | 1 |",
      attachmentsMeta: [{ name: "agenda.pdf", contentType: "application/pdf", size: 1024 }],
      calendarEvent: { summary: "Project Sync", dtStart: "2026-03-15T09:00", dtEnd: "2026-03-15T10:00", location: "Room 101", organizer: "organizer@example.com" },
      telemetry: makeTelemetry({ rawHtmlChars: 500, cleanedChars: 120, tableCount: 1, attachmentCount: 1, strippedMarkupRatio: 0.76 }),
    }));
    const view = await render(<DetailHarness email={email} />);
    await flush();
    expect(view.container.querySelector("table")).not.toBeNull();
    expect(view.container.textContent).toContain("Project Sync");
    expect(view.container.textContent).toContain("agenda.pdf");
    expect(view.container.textContent).toContain("已精简排版");
    await act(async () => { buttonByExact(view.container, uiT("zh-CN", "detail.rawTab"))?.click(); });
    await flush();
    const iframe = view.container.querySelector("iframe");
    expect(iframe).not.toBeNull();
    expect(iframe?.getAttribute("sandbox")).toBe("");
    expect(iframe?.getAttribute("srcdoc") ?? "").toContain("img-src data: blob:");
    expect(buttonByText(view.container, uiT("zh-CN", "detail.showRemoteImages"))).toBeDefined();
    await act(async () => { buttonByExact(view.container, uiT("zh-CN", "detail.cleanedTab"))?.click(); });
    await flush();
    expect(view.container.querySelector("table")).not.toBeNull();
  });
});

describe("Phase 5.2 simple-email micro summaries", () => {
  it("persists a 1-2 sentence Chinese micro summary and category for a below-threshold simple email", () => {
    const email = makeEmail({
      id: "simple-mail", subject: "数据结构课程论坛第3周讨论", sender: "TA <ta@univ.edu>",
      cleanMarkdown: "论坛第3周讨论已经开放，同学们可以前往论坛参与讨论。本周没有需要提交的作业。",
    });
    const ext = makeExt(email.id, {
      cleanViewMarkdown: "论坛第3周讨论已经开放，同学们可以前往论坛参与讨论。本周没有需要提交的作业。",
    });
    expect(createDefaultConfig({ uiLocale: "zh-CN" }).global.tier2_threshold).toBe(6);
    const item = createMicroSummaryItem(email, "batch", {
      locale: "zh-CN", ext, rules: [],
      tier1Event: { temp_title: "课程论坛讨论", excerpt: "", importance_score: 3, matched_rule_id: null },
    });
    expect(item.summary.trim().length).toBeGreaterThan(0);
    expect(item.reason).toContain("课程论坛讨论 · 无待办事项");
    expect(item.importanceScore).toBe(3);
    expect(item.isIgnored).toBe(false);
  });

  it("persists the below-threshold micro summary item through the pipeline finalizer", async () => {
    const email = makeEmail({
      id: "simple-persist", subject: "数据结构课程论坛第3周讨论", sender: "TA <ta@univ.edu>",
      cleanMarkdown: "论坛第3周讨论已经开放，同学们可以前往论坛参与讨论。本周没有需要提交的作业。",
      status: "tier2_done", isIgnored: false,
    });
    await store.emails.put(email);
    await saveEmailBodyExt(makeExt(email.id, {
      cleanViewMarkdown: "论坛第3周讨论已经开放，同学们可以前往论坛参与讨论。本周没有需要提交的作业。",
    }));
    recentTier1Events.set(email.id, { temp_title: "课程论坛讨论", excerpt: "", importance_score: 3, matched_rule_id: null });
    await finalizePipelineBatch(store, "zh-CN", [email.id]);
    recentTier1Events.delete(email.id);
    const items = await store.items.where("emailId").equals(email.id).toArray();
    expect(items).toHaveLength(1);
    expect(items[0]?.summary.trim().length).toBeGreaterThan(0);
    expect(items[0]?.reason).toContain("课程论坛讨论 · 无待办事项");
    expect(items[0]?.importanceScore).toBe(3);
  });

  it("renders a non-empty summary and category in the detail pane summary section", async () => {
    const email = makeEmail({
      id: "simple-render", subject: "数据结构课程论坛第3周讨论", sender: "TA <ta@univ.edu>",
      cleanMarkdown: "论坛第3周讨论已经开放，同学们可以前往论坛参与讨论。本周没有需要提交的作业。",
    });
    await store.emails.put(email);
    await saveEmailBodyExt(makeExt(email.id, {
      cleanViewMarkdown: "论坛第3周讨论已经开放，同学们可以前往论坛参与讨论。本周没有需要提交的作业。",
    }));
    const view = await render(<DetailHarness email={email} />);
    await flush();
    const label = Array.from(view.container.querySelectorAll("p"))
      .find((node) => node.textContent === uiT("zh-CN", "detail.summaryTitle"));
    const summary = label?.nextElementSibling;
    expect(summary?.textContent?.trim().length ?? 0).toBeGreaterThan(0);
    expect(summary?.textContent).toContain("论坛第3周讨论已经开放");
    expect(view.container.textContent).toContain("课程论坛讨论 · 无待办事项");
  });
});

describe("Phase 5.2 unified ignoreGate dual interception", () => {
  it("reports every deterministic ignore reason and excludes ignored mail from briefing candidates", async () => {
    const ctx: IgnoreGateContext = {
      blockedSenders: [], negativeFeedback: [], rules: [], projects: [],
      accountMinTimestamps: { acct_min: Date.parse("2025-01-01T00:00:00Z") }, itemsByEmail: new Map(),
    };
    const manual = makeEmail({ id: "gate-manual", isIgnored: true });
    expect(evaluateIgnoreGate(manual, ctx)).toEqual({ ignored: true, reason: "manual_email" });
    const negative = makeEmail({ id: "gate-negative", sender: "Noise <noise@test.local>" });
    expect(evaluateIgnoreGate(negative, { ...ctx, negativeFeedback: ["sender:noise@test.local"] }))
      .toEqual({ ignored: true, reason: "deterministic_rule" });
    const project = makeEmail({ id: "gate-project", subject: "Budget review" });
    expect(evaluateIgnoreGate(project, { ...ctx, projects: [makeProject({ id: "p1", isIgnored: true, keywordFilters: ["budget"] })] }))
      .toEqual({ ignored: true, reason: "ignored_project" });
    expect(evaluateIgnoreGate(project, { ...ctx, projects: [makeProject({ id: "p2", isIgnored: true, setName: "Archive", keywordFilters: ["budget"] })] }))
      .toEqual({ ignored: true, reason: "ignored_project_set" });
    const old = makeEmail({ id: "gate-old", accountId: "acct_min", receivedAt: Date.parse("2024-12-31T12:00:00Z") });
    expect(evaluateIgnoreGate(old, ctx)).toEqual({ ignored: true, reason: "before_account_min_date" });
    const allowed = makeEmail({ id: "gate-allowed" });
    const filtered = filterBriefingCandidates([manual, allowed], [], { ...ctx, projects: [] });
    expect(filtered.excludedEmailIds).toEqual([manual.id]);
    expect(filtered.allowedEmails.map((email) => email.id)).toEqual([allowed.id]);
  });

  it("skips all ignored mail in sync and batch rerun while allowing one manual reprocess", async () => {
    await withNegativeFeedback("sender:noise@test.local");
    setAccountAiMinDate("acct_min", "2025-01-01");
    projectActions.createProject({ name: "Ignored project", isIgnored: true, keywordFilters: ["projectkey"] });
    const manual = makeEmail({ id: "pipe-manual", isIgnored: true, status: "fetched" });
    const negative = makeEmail({ id: "pipe-negative", sender: "Noise <noise@test.local>", status: "fetched" });
    const project = makeEmail({ id: "pipe-project", subject: "Projectkey weekly update", status: "fetched" });
    const old = makeEmail({ id: "pipe-old", accountId: "acct_min", receivedAt: Date.parse("2024-12-31T12:00:00Z"), status: "fetched" });
    const ids = [manual.id, negative.id, project.id, old.id];
    for (const email of [manual, negative, project, old]) await store.emails.put(email);
    const fetchMock = vi.mocked(fetch);
    const before = getLlmSuccessCount();
    const { engine, syncNew, rerunAI } = makeRawEngine();
    const pipeline = createPipelineEngine({ rawEngine: engine, store, adapter: fakeAdapter, locale: "en-US" });
    await pipeline.rerunAI(ids, {});
    expect(rerunAI).toHaveBeenCalledTimes(1);
    expect(rerunAI.mock.calls[0]?.[0]).toEqual([]);
    for (const id of ids) {
      const row = await store.emails.get(id);
      expect(row?.isIgnored).toBe(true);
      expect(row?.status).toBe("tier2_done");
    }
    markManualReprocessContext(manual.id, true);
    await pipeline.rerunAI([manual.id], {});
    expect(rerunAI.mock.calls[1]?.[0]).toEqual([manual.id]);
    clearManualReprocessContext(manual.id);
    for (const id of ids) {
      const row = await store.emails.get(id);
      if (row !== undefined) await store.emails.put({ ...row, status: "fetched" });
    }
    await pipeline.syncNew({});
    expect(syncNew).toHaveBeenCalledTimes(1);
    for (const id of ids) expect((await store.emails.get(id))?.status).toBe("tier2_done");
    expect(getLlmSuccessCount()).toBe(before);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("excludes ignored mail from custom reports and keeps Today's Briefing from starting one", async () => {
    const ignored = makeEmail({ id: "report-ignored", isIgnored: true, receivedAt: Date.now() });
    const normal = makeEmail({ id: "report-normal", receivedAt: Date.now() });
    await store.emails.put(ignored);
    await store.emails.put(normal);
    const ctx = await buildIgnoreContext(store);
    const filtered = filterBriefingCandidates([ignored, normal], [], ctx);
    expect(filtered.excludedEmailIds).toContain(ignored.id);
    expect(filtered.allowedEmails.map((email) => email.id)).toEqual([normal.id]);
    const { engine, generateReport } = makeRawEngine();
    const pipeline = createPipelineEngine({ rawEngine: engine, store, adapter: fakeAdapter, locale: "en-US" });
    const report = await pipeline.generateReport({ timeScope: { mode: "date_range", fromTs: 0, toTs: Date.now() } });
    expect(report.markdown).toBe("");
    const params = generateReport.mock.calls[0]?.[0];
    expect(params?.filters?.excludeIgnored).toBe(true);
    expect(params?.filters?.excludeEmailIds).toContain(ignored.id);

    await Promise.all([store.emails.clear(), store.items.clear()]);
    await store.emails.put(makeEmail({ id: "only-ignored", isIgnored: true, receivedAt: Date.now() }));
    runtimeMocks.runReportSpy.mockClear();
    const view = await render(
      <TodayBriefingPanel reports={[]} hasEmails={true} locale="en-US" autoReportOnStartup={false} />,
    );
    await flush();
    const generate = buttonByText(view.container, uiT("en-US", "briefing.generateFirst"));
    expect(generate).toBeDefined();
    await act(async () => { generate?.click(); });
    await flush();
    expect(runtimeMocks.runReportSpy).not.toHaveBeenCalled();
    expect(view.container.textContent).toContain(uiT("en-US", "briefing.noNewItems"));
  });
});

describe("Phase 5.2 copilot anti-lockup resilience", () => {
  it("never persists transient send flags and resets dirty hydration to idle", async () => {
    const session = chatActions.createSession();
    chatActions.setSending(true);
    chatActions.setCompacting(true);
    await flushChatPersistence();
    const storedRow = await store.chat_sessions.get(session.id);
    const raw = JSON.stringify(storedRow ?? {});
    expect(raw.length).toBeGreaterThan(0);
    expect(raw).not.toContain("isSending");
    expect(raw).not.toContain("isCompacting");
    expect(raw).not.toContain("copilotPhase");
    expect(raw).not.toContain("copilotStage");
    chatActions.resetTransientState();
    localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify({
      sessions: [{ id: "dirty-session", title: "Session 1", compressedSummary: "", turns: [], createdAt: 1 }],
      activeSessionId: "dirty-session",
      isSending: true,
      isCompacting: true,
      copilotPhase: "sending",
    }));
    chatActions.hydrate();
    const snapshot = getChatSnapshot();
    expect(snapshot.isSending).toBe(false);
    expect(snapshot.isCompacting).toBe(false);
    expect(snapshot.copilotPhase).toBe("idle");
  });

  it("enables Stop unconditionally and unlocks the composer immediately against a hung fetch", async () => {
    const key = await store.saveNamedKey({ name: "Copilot key", baseUrl: "https://copilot.invalid/v1", apiKey: "sk-copilot" });
    await store.saveSlotBinding({ slot: "chat", keyId: key.id, model: "copilot-model" });
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => undefined)));
    chatActions.createSession();
    const view = await render(<CopilotSidebar locale="en-US" />);
    await act(async () => {
      window.dispatchEvent(new CustomEvent("ci:copilot-prefill", { detail: { prompt: "please hang forever" } }));
    });
    for (let index = 0; index < 12 && buttonByExact(view.container, uiT("en-US", "copilot.stop")) === undefined; index += 1) {
      await flush();
    }
    const stop = buttonByExact(view.container, uiT("en-US", "copilot.stop"));
    expect(stop).toBeDefined();
    expect(stop?.disabled).toBe(false);
    await act(async () => { stop?.click(); });
    expect(buttonByExact(view.container, uiT("en-US", "copilot.stop"))).toBeUndefined();
    const send = buttonByExact(view.container, uiT("en-US", "copilot.send"));
    expect(send).toBeDefined();
    expect(send?.disabled).toBe(false);
    expect(view.container.querySelector("textarea")?.disabled).toBe(false);
    expect(view.container.textContent).toContain(uiT("en-US", "copilot.stoppedNote"));
  });
});

describe("Phase 5.2 user-facing copy hygiene", () => {
  it("keeps MIME, DOM and tier jargon out of every UI i18n file", () => {
    const dir = join(process.cwd(), "src", "i18n");
    const files = readdirSync(dir).filter((name) => /^ui.*\.ts$/.test(name));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const text = readFileSync(join(dir, file), "utf8");
      expect(text, file).not.toMatch(/\bMIME\b/);
      expect(text, file).not.toMatch(/\bDOM\b/);
      expect(text, file).not.toMatch(/Tier [123]/);
    }
  });
});
