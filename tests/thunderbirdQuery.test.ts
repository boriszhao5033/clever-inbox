import { describe, expect, it } from "vitest";
import type { StoredEmail } from "../src/index";
import { CleverInboxStore } from "../src/index";
import {
  ThunderbirdAdapter,
  type TbFolder,
  type TbMessageHeader,
  type TbMessagePage,
  type ThunderbirdMessenger,
} from "../src/adapters/thunderbird";

const T1 = Date.parse("2024-02-01T00:00:00.000Z");
const T2 = Date.parse("2024-03-01T00:00:00.000Z");

function inbox(id = "f-inbox"): TbFolder {
  return { id, name: "Inbox", type: "inbox" };
}
function header(id: number, headerMessageId: string, receivedAt = T2): TbMessageHeader {
  return {
    id,
    headerMessageId,
    author: "sender@test.local",
    subject: `S${id}`,
    date: receivedAt,
    folder: { id: "f-inbox", name: "Inbox", type: "inbox", accountId: "acc1" },
  };
}
function storedEmail(id: string, platformMessageId: string): StoredEmail {
  return {
    id,
    platformMessageId,
    headerMessageId: id.slice(id.indexOf("::") + 2),
    accountId: "acc1",
    accountName: "Primary",
    folderName: "Inbox",
    subject: "stored",
    sender: "sender@test.local",
    receivedAt: T2,
    cleanMarkdown: "body",
    rawPlainText: "body",
    linkMap: {},
    attachments: [],
    inlineImageCount: 0,
    largeImages: [],
    specialType: "normal",
    status: "tier2_done",
    syncBatchId: "batch-existing",
    isIgnored: false,
  };
}

describe("Thunderbird listNew query acceleration", () => {
  it("prefers messages.query fromDate and follows continueList pages", async () => {
    const queryCalls: Array<{ folderId?: string; fromDate?: Date }> = [];
    const listCalls: Array<string | TbFolder> = [];
    const pageMap = new Map<string, TbMessagePage>([
      ["p1", { id: "p2", messages: [header(1, "a@test.local")] }],
      ["p2", { messages: [header(2, "b@test.local")] }],
    ]);
    const messenger: ThunderbirdMessenger = {
      accounts: { list: async () => [{ id: "acc1", name: "Primary", folders: [inbox()] }] },
      messages: {
        query: async (query) => {
          queryCalls.push(query);
          return pageMap.get("p1") ?? null;
        },
        list: async (folder) => {
          listCalls.push(folder);
          return { messages: [] };
        },
        continueList: async (pageId) => pageMap.get(pageId) ?? null,
        get: async () => null,
        getFull: async () => null,
      },
      messageDisplay: { open: async () => true },
    };
    const adapter = new ThunderbirdAdapter({ messenger, getMinTimestampFloor: () => T1 });
    const metas = await adapter.listNew([]);
    expect(queryCalls).toHaveLength(1);
    expect(queryCalls[0]?.folderId).toBe("f-inbox");
    expect(queryCalls[0]?.fromDate?.getTime()).toBe(T1);
    expect(listCalls).toEqual([]);
    expect(metas.map((meta) => meta.id)).toEqual(["acc1::a@test.local", "acc1::b@test.local"]);
  });

  it("applies account-specific minimum timestamps to fromDate", async () => {
    const fromDates: number[] = [];
    const messenger: ThunderbirdMessenger = {
      accounts: { list: async () => [{ id: "acc1", name: "Primary", folders: [inbox()] }] },
      messages: {
        query: async (query) => {
          fromDates.push(query.fromDate?.getTime() ?? 0);
          return { messages: [] };
        },
        list: async () => ({ messages: [] }),
        continueList: async () => null,
        get: async () => null,
        getFull: async () => null,
      },
      messageDisplay: { open: async () => true },
    };
    await new ThunderbirdAdapter({ messenger, getAccountMinTimestamps: () => ({ acc1: T1 }) }).listNew([]);
    expect(fromDates).toEqual([T1]);
  });

  it("falls back to messages.list when query is missing", async () => {
    const listCalls: Array<string | TbFolder> = [];
    const messenger: ThunderbirdMessenger = {
      accounts: { list: async () => [{ id: "acc1", name: "Primary", folders: [inbox()] }] },
      messages: {
        list: async (folder) => {
          listCalls.push(folder);
          return { messages: [header(3, "fallback-missing@test.local")] };
        },
        continueList: async () => null,
        get: async () => null,
        getFull: async () => null,
      },
      messageDisplay: { open: async () => true },
    };
    const metas = await new ThunderbirdAdapter({ messenger, getMinTimestampFloor: () => T1 }).listNew([]);
    expect(listCalls).toEqual(["f-inbox"]);
    expect(metas.map((meta) => meta.id)).toEqual(["acc1::fallback-missing@test.local"]);
  });

  it("falls back to messages.list when query throws a non-AbortError", async () => {
    const listCalls: Array<string | TbFolder> = [];
    const messenger: ThunderbirdMessenger = {
      accounts: { list: async () => [{ id: "acc1", name: "Primary", folders: [inbox()] }] },
      messages: {
        query: async () => {
          throw new Error("query unsupported");
        },
        list: async (folder) => {
          listCalls.push(folder);
          return { messages: [header(4, "fallback-error@test.local")] };
        },
        continueList: async () => null,
        get: async () => null,
        getFull: async () => null,
      },
      messageDisplay: { open: async () => true },
    };
    const metas = await new ThunderbirdAdapter({ messenger, getMinTimestampFloor: () => T1 }).listNew([]);
    expect(listCalls).toEqual(["f-inbox"]);
    expect(metas.map((meta) => meta.id)).toEqual(["acc1::fallback-error@test.local"]);
  });
});

describe("Thunderbird listNew existing-id guard", () => {
  it("skips ids found by getExistingEmailIds or hasLocalEmail and never fetches their bodies", async () => {
    const store = new CleverInboxStore("TestThunderbirdQueryExisting");
    try {
      await store.emails.put(storedEmail("acc1::stored@test.local", "30"));
      const getFullCalls: number[] = [];
      const messenger: ThunderbirdMessenger = {
        accounts: { list: async () => [{ id: "acc1", name: "Primary", folders: [inbox()] }] },
        messages: {
          list: async () => ({
            messages: [
              header(30, "stored@test.local"),
              header(31, "local@test.local"),
              header(32, "fresh@test.local"),
            ],
          }),
          continueList: async () => null,
          get: async (messageId) => header(messageId, `h${messageId}@test.local`),
          getFull: async (messageId) => {
            getFullCalls.push(messageId);
            return null;
          },
        },
        messageDisplay: { open: async () => true },
      };
      const adapter = new ThunderbirdAdapter({
        messenger,
        getExistingEmailIds: async () => new Set((await store.emails.toCollection().primaryKeys()).map(String)),
        hasLocalEmail: (emailId) => emailId === "acc1::local@test.local",
      });
      const metas = await adapter.listNew([]);
      expect(metas.map((meta) => meta.id)).toEqual(["acc1::fresh@test.local"]);
      for (const meta of metas) await adapter.getRaw(meta.platformMessageId ?? meta.id);
      expect(getFullCalls).toEqual([32]);
      expect(getFullCalls).not.toContain(30);
      expect(getFullCalls).not.toContain(31);
    } finally {
      await store.delete();
    }
  });
});

describe("Thunderbird listNew account scoping", () => {
  function scopedMessenger(listCalls: Array<string | TbFolder>): ThunderbirdMessenger {
    return {
      accounts: {
        list: async () => [
          { id: "acc1", name: "One", folders: [inbox("f1")] },
          { id: "acc2", name: "Two", folders: [inbox("f2")] },
        ],
      },
      messages: {
        list: async (folder) => {
          listCalls.push(folder);
          const id = typeof folder === "string" ? folder : folder.id ?? "";
          const messageId = id === "f2" ? 2 : 1;
          return { messages: [header(messageId, `${id}@test.local`)] };
        },
        continueList: async () => null,
        get: async () => null,
        getFull: async () => null,
      },
      messageDisplay: { open: async () => true },
    };
  }

  it("scans no accounts and returns an empty list for an empty include set", async () => {
    const listCalls: Array<string | TbFolder> = [];
    const adapter = new ThunderbirdAdapter({
      messenger: scopedMessenger(listCalls),
      getIncludedAccountIds: () => [],
    });
    await expect(adapter.listNew([])).resolves.toEqual([]);
    expect(listCalls).toEqual([]);
  });

  it("scans only selected accounts", async () => {
    const listCalls: Array<string | TbFolder> = [];
    const adapter = new ThunderbirdAdapter({
      messenger: scopedMessenger(listCalls),
      getIncludedAccountIds: () => ["acc2"],
    });
    const metas = await adapter.listNew([]);
    expect(listCalls).toEqual(["f2"]);
    expect(metas.map((meta) => meta.accountId)).toEqual(["acc2"]);
  });
});

describe("Thunderbird listNew abort handling", () => {
  it("raises AbortError mid pagination and preserves already stored emails", async () => {
    const store = new CleverInboxStore("TestThunderbirdQueryAbort");
    try {
      await store.emails.put(storedEmail("acc1::kept@test.local", "40"));
      const controller = new AbortController();
      const messenger: ThunderbirdMessenger = {
        accounts: { list: async () => [{ id: "acc1", name: "Primary", folders: [inbox()] }] },
        messages: {
          list: async () => ({ id: "p2", messages: [header(1, "first@test.local")] }),
          continueList: async () => {
            controller.abort();
            return { messages: [header(2, "second@test.local")] };
          },
          get: async () => null,
          getFull: async () => null,
        },
        messageDisplay: { open: async () => true },
      };
      const adapter = new ThunderbirdAdapter({
        messenger,
        getAbortSignal: () => controller.signal,
      });
      await expect(adapter.listNew([])).rejects.toMatchObject({ name: "AbortError" });
      expect(await store.emails.get("acc1::kept@test.local")).toBeDefined();
    } finally {
      await store.delete();
    }
  });
});