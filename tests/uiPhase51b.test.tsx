import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createDefaultConfig, uiT,
  type EmailMeta, type ExtractedItem, type MailAdapter, type RawEmail, type Rule, type StoredEmail,
} from "../src/index";
import { AccountAiDateSection } from "../src/ui/components/AccountAiDateSection";
import { InboxListPane } from "../src/ui/components/InboxListPane";
import { runCopilotTurn } from "../src/ui/copilot/copilotTools";
import { ProjectsPage } from "../src/ui/pages/ProjectsPage";
import { ACCOUNT_AI_MIN_DATE_KEY, getAccountAiMinDates, getAccountAiMinTimestamps, setAccountAiMinDate } from "../src/ui/services/runtimeSupport";
import {
  EMPTY_INBOX_FILTERS, countActiveInboxFilters, filterAndRankEmails, fuzzyMatchEmail, runLocalEmailSearchTool,
} from "../src/ui/services/emailSearch";
import { queries, store } from "../src/ui/services/runtime";
import { WindowedAdapter } from "../src/ui/services/windowedAdapter";
import { chatActions, findSession } from "../src/ui/state/chatStore";
import { flushProjectPersistence, getProjectsSnapshot, hydrateProjectsFromDb, projectActions } from "../src/ui/state/projectStore";
import { readProjects } from "../src/ui/state/projectStore";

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

function makeEmail(overrides: Partial<StoredEmail> & { id: string }): StoredEmail {
  return {
    accountId: "acct_main", accountName: "Main Box", folderName: "Inbox", subject: "Subject", sender: "sender@test.local",
    receivedAt: Date.parse("2026-01-15T09:00:00"), cleanMarkdown: "Body text", rawPlainText: "Body text",
    linkMap: {}, attachments: [], inlineImageCount: 0, largeImages: [], specialType: "normal", status: "tier2_done",
    syncBatchId: "batch", isIgnored: false, ...overrides,
  };
}
function makeItem(overrides: Partial<ExtractedItem> & { id: string; emailId: string }): ExtractedItem {
  return {
    ruleId: null, syncBatchId: "batch", receivedAt: Date.parse("2026-01-15T09:00:00"), title: "Title",
    summary: "Summary", reason: "", importanceScore: 5, deadline: null, actionUrl: null, fields: {}, verifyMap: {},
    isIgnored: false, ext: {}, ...overrides,
  };
}
function makeRule(id: string, name: string, priority: Rule["priority"]): Rule {
  return { id, name, enabled: true, override_spam: false, priority, match_hint: "", display_mode: "table_row", custom_fields: [] };
}
function buildFixture(): { emails: StoredEmail[]; rules: Rule[]; itemsByEmail: Map<string, ExtractedItem[]> } {
  const invoiceEmail = makeEmail({
    id: "email_invoice", subject: "Quarterly Invoice", sender: "billing@acme.test",
    receivedAt: Date.parse("2026-02-10T10:00:00"), cleanMarkdown: "Please review the attached invoice for project alpha.",
    attachments: [{ name: "invoice-2026.pdf", contentType: "application/pdf", size: 1024 }],
  });
  const lunchEmail = makeEmail({ id: "email_lunch", subject: "Team lunch", sender: "hr@corp.test", receivedAt: Date.parse("2026-01-05T10:00:00"), cleanMarkdown: "Lunch menu for Friday." });
  const cjkEmail = makeEmail({ id: "email_cjk", subject: "发票 报销", sender: "finance@cn.test", receivedAt: Date.parse("2026-03-01T10:00:00"), rawPlainText: "请查收发票" });
  const rules = [makeRule("rule_invoice", "Invoices", "high"), makeRule("rule_low", "Low Priority", "low")];
  const invoiceItem = makeItem({
    id: "item_invoice", emailId: invoiceEmail.id, ruleId: "rule_invoice", title: "Invoice 42", summary: "Budget payment due",
    importanceScore: 9, fields: { amount: "1200", vendor: "Acme" }, ext: { extra_tags: ["budget"], user_locked: true },
  });
  const lunchItem = makeItem({ id: "item_lunch", emailId: lunchEmail.id, title: "Lunch", summary: "Menu choices", importanceScore: 4 });
  const cjkItem = makeItem({ id: "item_cjk", emailId: cjkEmail.id, ruleId: "rule_low", title: "发票", summary: "报销", importanceScore: 3 });
  const itemsByEmail = new Map<string, ExtractedItem[]>([
    [invoiceEmail.id, [invoiceItem]], [lunchEmail.id, [lunchItem]], [cjkEmail.id, [cjkItem]],
  ]);
  return { emails: [invoiceEmail, lunchEmail, cjkEmail], rules, itemsByEmail };
}

async function flush(): Promise<void> {
  for (let index = 0; index < 5; index += 1) {
    await act(async () => { await new Promise<void>((resolve) => setTimeout(() => resolve(), 20)); });
  }
}
async function render(element: ReactElement): Promise<View> {
  const container = document.createElement("div"); document.body.appendChild(container);
  const root = createRoot(container); await act(async () => { root.render(element); });
  return { container, root };
}
async function unmount(view: View): Promise<void> {
  await act(async () => { view.root.unmount(); }); view.container.remove();
}
function buttonByText(node: ParentNode, text: string): HTMLButtonElement | undefined {
  return Array.from(node.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.includes(text));
}
function checkboxByLabel(node: ParentNode, text: string): HTMLInputElement | undefined {
  const label = Array.from(node.querySelectorAll("label")).find((entry) => entry.textContent?.includes(text));
  return label?.querySelector<HTMLInputElement>('input[type="checkbox"]') ?? undefined;
}
function setInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

async function resetRuntime(): Promise<void> {
  await Promise.all([
    store.emails.clear(), store.items.clear(), store.reports.clear(), store.config.clear(), store.config_history.clear(),
    store.named_keys.clear(), store.named_secrets.clear(), store.slot_bindings.clear(), store.secrets.clear(),
  ]);
  await store.config.put({ key: "active", config: createDefaultConfig({ uiLocale: "en-US" }), updatedAt: Date.now() });
}
function clearProjects(): void {
  for (const project of [...getProjectsSnapshot()]) projectActions.deleteProject(project.id);
}

beforeEach(async () => {
  localStorage.clear();
  await resetRuntime();
  clearProjects();
});
afterEach(() => {
  setAccountAiMinDate("acct_ai", null);
});

describe("Phase 5.1B local fuzzy search and filters", () => {
  const locale = "en-US" as const;
  it("matches multi-word, fuzzy, CJK, fields, tags and rule names", () => {
    const { emails, rules, itemsByEmail } = buildFixture();
    const invoice = emails[0] as StoredEmail;
    const invoiceItems = itemsByEmail.get(invoice.id) ?? [];
    expect(fuzzyMatchEmail(invoice, invoiceItems, rules, "acme invoice")).toBeGreaterThan(0);
    expect(fuzzyMatchEmail(invoice, invoiceItems, rules, "invc")).toBeGreaterThan(0);
    expect(fuzzyMatchEmail(invoice, invoiceItems, rules, "budget")).toBeGreaterThan(0);
    expect(fuzzyMatchEmail(invoice, invoiceItems, rules, "1200")).toBeGreaterThan(0);
    expect(fuzzyMatchEmail(invoice, invoiceItems, rules, "Invoices")).toBeGreaterThan(0);
    expect(fuzzyMatchEmail(emails[2] as StoredEmail, itemsByEmail.get("email_cjk") ?? [], rules, "发票")).toBeGreaterThan(0);
    expect(fuzzyMatchEmail(invoice, invoiceItems, rules, "zzzz")).toBe(0);
  });
  it("applies multidim filters and exposes active counts", () => {
    const { emails, rules, itemsByEmail } = buildFixture();
    const base = { activeAccount: null, searchQuery: "" };
    const byRule = filterAndRankEmails(emails, itemsByEmail, rules, { ...base, filters: { ...EMPTY_INBOX_FILTERS, ruleIds: ["rule_invoice"] } });
    expect(byRule.map((email) => email.id)).toEqual(["email_invoice"]);
    const unmatched = filterAndRankEmails(emails, itemsByEmail, rules, { ...base, filters: { ...EMPTY_INBOX_FILTERS, ruleIds: ["__unmatched__"] } });
    expect(unmatched.map((email) => email.id)).toEqual(["email_lunch"]);
    const high = filterAndRankEmails(emails, itemsByEmail, rules, { ...base, filters: { ...EMPTY_INBOX_FILTERS, priorities: ["high"] } });
    expect(high.map((email) => email.id)).toEqual(["email_invoice"]);
    const dated = filterAndRankEmails(emails, itemsByEmail, rules, { ...base, filters: { ...EMPTY_INBOX_FILTERS, dateFrom: "2026-02-01", dateTo: "2026-02-28" } });
    expect(dated.map((email) => email.id)).toEqual(["email_invoice"]);
    const attached = filterAndRankEmails(emails, itemsByEmail, rules, { ...base, filters: { ...EMPTY_INBOX_FILTERS, hasAttachments: true } });
    expect(attached.map((email) => email.id)).toEqual(["email_invoice"]);
    const locked = filterAndRankEmails(emails, itemsByEmail, rules, { ...base, filters: { ...EMPTY_INBOX_FILTERS, onlyLocked: true } });
    expect(locked.map((email) => email.id)).toEqual(["email_invoice"]);
    expect(countActiveInboxFilters({ ...EMPTY_INBOX_FILTERS, ruleIds: ["rule_invoice"], hasAttachments: true })).toBe(2);
  });
  it("expands the filter drawer and filters the rendered list", async () => {
    const { emails, rules, itemsByEmail } = buildFixture();
    const view = await render(
      <InboxListPane
        emails={emails} itemsByEmail={itemsByEmail} rules={rules} selectedEmailId={null} activeAccount={null}
        onSelectAccount={() => undefined} onSelectEmail={() => undefined} onOpenClient={() => undefined} locale={locale}
      />,
    );
    await flush();
    expect(view.container.textContent).toContain("Invoice 42");
    expect(view.container.textContent).toContain("Lunch");
    await act(async () => { buttonByText(view.container, uiT(locale, "inbox.filters"))?.click(); });
    await flush();
    const attachments = checkboxByLabel(view.container, uiT(locale, "filter.hasAttachments"));
    expect(attachments).toBeDefined();
    await act(async () => { attachments?.click(); });
    await flush();
    expect(view.container.textContent).toContain("Invoice 42");
    expect(view.container.textContent).not.toContain("Menu choices");
    expect(buttonByText(view.container, uiT(locale, "inbox.filtersActive", { count: 1 }))).toBeDefined();
    await act(async () => { buttonByText(view.container, uiT(locale, "inbox.clearFilters"))?.click(); });
    await flush();
    expect(view.container.textContent).toContain("Menu choices");
    await unmount(view);
  });
});

describe("Phase 5.1B copilot local search tool", () => {
  it("runs the read-only tool directly and records a trace through the demo responder", async () => {
    const email = makeEmail({ id: "search-email", subject: "Budget Planning", sender: "planner@test.local", cleanMarkdown: "Budget Planning details for the quarter." });
    await store.emails.put(email);
    await store.items.put(makeItem({ id: "search-item", emailId: email.id, title: "Budget Planning", summary: "Budget Planning summary" }));
    const direct = await runLocalEmailSearchTool({ query: "budget" }, "en-US");
    expect(direct.count).toBe(1);
    expect(direct.content).toContain("Budget Planning");
    const session = chatActions.createSession();
    await runCopilotTurn({ sessionId: session.id, userPrompt: "Search mail for budget", locale: "en-US", signal: new AbortController().signal });
    const turns = findSession(session.id)?.turns ?? [];
    const trace = turns.flatMap((turn) => turn.traces ?? []).find((entry) => entry.tool === "search_local_emails");
    expect(trace).toBeDefined();
    expect(trace?.detail).toContain("1");
    const last = [...turns].reverse().find((turn) => turn.role === "assistant");
    expect(last?.content).toContain("Budget Planning");
  });
});

describe("Phase 5.1B project sets and ignored projects", () => {
  const locale = "en-US" as const;
  it("groups projects by set, folds ignored projects and persists restore fields", async () => {
    const work = projectActions.createProject({ name: "Work Project", setName: "Work" });
    const personal = projectActions.createProject({ name: "Personal Project" });
    const ignored = projectActions.createProject({ name: "Old Project", setName: "Work", isIgnored: true });
    const view = await render(<ProjectsPage locale={locale} />);
    await flush();
    expect(view.container.textContent).toContain("Work");
    expect(view.container.textContent).toContain("Work Project");
    expect(view.container.textContent).toContain("Personal Project");
    expect(view.container.textContent).not.toContain("Old Project");
    await act(async () => { buttonByText(view.container, uiT(locale, "projects.ignoredGroup", { count: 1 }))?.click(); });
    await flush();
    expect(view.container.textContent).toContain("Old Project");
    await flushProjectPersistence();
    const stored = await store.tracked_projects.toArray();
    expect(stored.find((entry) => entry.id === work.id)?.setName).toBe("Work");
    expect(stored.find((entry) => entry.id === ignored.id)?.isIgnored).toBe(true);
    localStorage.setItem("ci.projects", JSON.stringify([{ id: "legacy-project", name: "Legacy Project", updatedAt: Date.now() }]));
    expect(readProjects("ci.projects").find((entry) => entry.id === "legacy-project")?.name).toBe("Legacy Project");
    await hydrateProjectsFromDb(store);
    expect(localStorage.getItem("ci.projects")).toBeNull();
    expect((await store.tracked_projects.get("legacy-project"))?.name).toBe("Legacy Project");
    await act(async () => {
      projectActions.setProjectSet(personal.id, "Home");
      projectActions.setProjectIgnored(work.id, true);
    });
    const snapshot = getProjectsSnapshot();
    expect(snapshot.find((entry) => entry.id === personal.id)?.setName).toBe("Home");
    expect(snapshot.find((entry) => entry.id === work.id)?.isIgnored).toBe(true);
    await act(async () => { projectActions.setProjectIgnored(ignored.id, false); });
    await flush();
    expect(getProjectsSnapshot().find((entry) => entry.id === ignored.id)?.isIgnored).toBe(false);
    await unmount(view);
  });
});

describe("Phase 5.1B account AI earliest date", () => {
  const locale = "en-US" as const;
  it("sets and clears the per-account date and filters old mail in the windowed adapter", async () => {
    await store.emails.put(makeEmail({ id: "ai-email", accountId: "acct_ai", accountName: "AI Box", subject: "AI Box mail" }));
    const view = await render(<AccountAiDateSection locale={locale} />);
    await flush();
    expect(view.container.textContent).toContain("AI Box");
    const dateInput = Array.from(view.container.querySelectorAll<HTMLInputElement>('input[type="date"]'))
      .find((input) => input.getAttribute("aria-label")?.includes("AI Box"));
    expect(dateInput).toBeDefined();
    if (dateInput !== undefined) {
      await act(async () => { setInputValue(dateInput, "2025-01-01"); });
      await flush();
    }
    expect(getAccountAiMinDates()["acct_ai"]).toBe("2025-01-01");
    expect(localStorage.getItem(ACCOUNT_AI_MIN_DATE_KEY)).toContain("acct_ai");
    await act(async () => { setAccountAiMinDate("acct_ai", null); });
    await flush();
    expect(getAccountAiMinDates()["acct_ai"]).toBeUndefined();
    await act(async () => { setAccountAiMinDate("acct_ai", "2025-01-01"); });
    const metas: EmailMeta[] = [
      { id: "old-meta", accountId: "acct_ai", accountName: "AI Box", folderName: "Inbox", subject: "Old", sender: "old@test.local", receivedAt: Date.parse("2024-12-31T12:00:00") },
      { id: "new-meta", accountId: "acct_ai", accountName: "AI Box", folderName: "Inbox", subject: "New", sender: "new@test.local", receivedAt: Date.parse("2025-06-01T12:00:00") },
    ];
    const inner: MailAdapter = {
      listNew: async () => metas,
      getRaw: async () => null as unknown as RawEmail,
      openInClient: async () => undefined,
    };
    const adapter = new WindowedAdapter(inner);
    adapter.setAccountMinTimestamps(getAccountAiMinTimestamps());
    const listed = await adapter.listNew([{ accountId: "acct_ai", lastTimestamp: 0 }]);
    expect(listed.map((meta) => meta.id)).toEqual(["new-meta"]);
    await unmount(view);
  });
});