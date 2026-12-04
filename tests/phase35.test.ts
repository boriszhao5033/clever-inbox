import { afterEach, describe, expect, it } from "vitest";
import { MockAdapter } from "../src/adapters/mock";
import {
  ThunderbirdAdapter,
  type TbMessageHeader,
  type TbMessagePage,
  type ThunderbirdMessenger,
} from "../src/adapters/thunderbird";
import { createCoreEngine, createCoreQueries } from "../src/core/engine";
import { CleverInboxStore } from "../src/core/store";
import type { EmailCursor } from "../src/types/adapter";
import type { ExtractedItem, StoredEmail, StoredReport } from "../src/types/email";

const DAY = 86_400_000;
const BASE = 1_700_000_000_000;
const stores: CleverInboxStore[] = [];
let counter = 0;
function createStore(): CleverInboxStore {
  counter += 1;
  const store = new CleverInboxStore(`Phase35-${counter}`);
  stores.push(store);
  return store;
}
afterEach(async () => { for (const store of stores.splice(0)) await store.delete(); });

function email(id: string, receivedAt: number, sender: string): StoredEmail {
  return { id, accountId: "acc1", accountName: "Primary", folderName: "Inbox", folderType: "inbox",
    subject: `Subject ${id}`, sender, receivedAt, cleanMarkdown: `Body ${id}`, rawPlainText: `Body ${id}`,
    linkMap: {}, attachments: [], inlineImageCount: 0, largeImages: [], specialType: "normal",
    status: "tier2_done", syncBatchId: "b1", isIgnored: false };
}
function item(id: string, emailId: string, receivedAt: number, importance: number): ExtractedItem {
  return { id, emailId, ruleId: null, syncBatchId: "b1", receivedAt, title: id, summary: id, reason: "reason",
    importanceScore: importance, fields: {}, verifyMap: {}, isIgnored: false, ext: {} };
}
function createFetch(): { fetchImpl: typeof fetch; bodies: string[] } {
  const bodies: string[] = [];
  const fetchImpl: typeof fetch = async (_input, init) => {
    if (typeof init?.body === "string") bodies.push(init.body);
    return { status: 200, ok: true, text: async () => JSON.stringify({ choices: [{ message: { content: "report" } }] }) } as Response;
  };
  return { fetchImpl, bodies };
}

describe("initial locale", () => {
  it("creates first-run presets in the requested locale through queries and engine", async () => {
    const queryStore = createStore();
    const queries = createCoreQueries(queryStore, "zh-CN");
    const queried = await queries.getConfig();
    expect(queried.global.ui_locale).toBe("zh-CN");
    expect(queried.rules).toEqual([]);
    const engineStore = createStore();
    const engine = createCoreEngine({ store: engineStore, adapter: new MockAdapter([]), initialLocale: "zh-CN" });
    const applied = await engine.applyPatch({ patch_version: 1, summary: "init", operations: [] });
    expect(applied.newConfig.global.ui_locale).toBe("zh-CN");
    expect(applied.newConfig.rules).toEqual([]);
  });
});

describe("report checkpoint isolation", () => {
  it("does not advance the global checkpoint for a filtered report", async () => {
    const store = createStore();
    await store.saveSecret({ slot: "tier1", baseUrl: "https://llm.test/v1", apiKey: "sk-test", model: "test-model" });
    await store.emails.bulkPut([
      email("e1", BASE, "alice@corp.com"),
      email("e3", BASE + 2 * DAY, "alice@corp.com"),
      email("e4", BASE + 3 * DAY, "carol@news.com"),
    ]);
    await store.items.bulkPut([
      item("i1", "e1", BASE, 4),
      item("i3", "e3", BASE + 2 * DAY, 7),
      item("i4", "e4", BASE + 3 * DAY, 8),
    ]);
    const seed: StoredReport = { id: "seed", createdAt: 1, markdown: "seed", coveredFromTs: BASE,
      coveredToTs: BASE + DAY, itemIds: [], outputLanguage: "en-US", checkpointEligible: true };
    await store.reports.put(seed);
    const llm = createFetch();
    const engine = createCoreEngine({ store, adapter: new MockAdapter([]), llmOptions: { fetchImpl: llm.fetchImpl, baseBackoffMs: 1 } });
    const filtered = await engine.generateReport({
      timeScope: { mode: "since_last_report" }, filters: { senderQueries: ["alice"] },
    });
    expect(filtered.itemIds).toEqual(["i3"]);
    expect(filtered.coveredToTs).toBe(BASE + 2 * DAY);
    expect(filtered.checkpointEligible).toBe(false);
    const afterFiltered = await engine.generateReport({ timeScope: { mode: "since_last_report" } });
    expect(afterFiltered.itemIds).toEqual(["i4", "i3"]);
    expect(afterFiltered.checkpointEligible).toBe(true);
  });
});

describe("Thunderbird folder cursors", () => {
  it("uses each folder cursor and includes messages at the exact cursor timestamp", async () => {
    const header = (id: number, hmid: string, date: string, folder: { id: string; name: string; type: string }): TbMessageHeader => ({
      id, headerMessageId: hmid, author: "sender@test.local", subject: `S${id}`, date, folder: { ...folder, accountId: "acc1" },
    });
    const inbox = { id: "f-inbox", name: "Inbox", type: "inbox" };
    const archive = { id: "f-archive", name: "Archive", type: "archive" };
    const pages = new Map<string, TbMessagePage>([
      ["f-inbox", { messages: [header(1, "a@test.local", "2024-01-03T00:00:00.000Z", inbox)] }],
      ["f-archive", { messages: [header(2, "b@test.local", "2024-01-02T00:00:00.000Z", archive)] }],
    ]);
    const messenger: ThunderbirdMessenger = {
      accounts: { list: async () => [{ id: "acc1", name: "Primary", folders: [inbox, archive] }] },
      messages: {
        list: async (folder) => { const id = typeof folder === "string" ? folder : folder.id ?? ""; return pages.get(id) ?? { messages: [] }; },
        continueList: async () => ({ messages: [] }),
        get: async () => header(1, "a@test.local", "2024-01-03T00:00:00.000Z", inbox),
        getFull: async () => ({ contentType: "text/plain", body: "body" }),
      },
      messageDisplay: { open: async () => true },
    };
    const adapter = new ThunderbirdAdapter({ messenger, getIncludedFolderTypes: () => ["inbox", "archive"] });
    const cursors: EmailCursor[] = [
      { accountId: "acc1", folderId: "f-inbox", lastTimestamp: Date.parse("2024-01-03T00:00:00.000Z") },
      { accountId: "acc1", folderName: "Archive", lastTimestamp: Date.parse("2024-01-01T00:00:00.000Z") },
    ];
    const metas = await adapter.listNew(cursors);
    expect(metas.map((meta) => meta.id)).toEqual(["acc1::b@test.local", "acc1::a@test.local"]);
    expect(metas.map((meta) => meta.folderId)).toEqual(["f-archive", "f-inbox"]);
  });
});
