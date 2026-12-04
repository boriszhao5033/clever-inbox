import { describe, expect, it } from "vitest";
import {
  ThunderbirdAdapter,
  type TbFolder,
  type TbMessageHeader,
  type TbMessagePage,
  type TbMimePart,
  type ThunderbirdMessenger,
} from "../src/adapters/thunderbird";

function header(id: number, hmid: string): TbMessageHeader {
  return {
    id, headerMessageId: hmid, author: "sender@test.local", subject: `S${id}`,
    date: "2024-01-02T03:04:05.000Z", folder: { id: "f-inbox", name: "Inbox" },
  };
}

function pages(entries: ReadonlyArray<readonly [string, TbMessagePage]>): Map<string, TbMessagePage> {
  return new Map(entries);
}

describe("Thunderbird 128+ MV3 folders", () => {
  it("discovers folders through folders.query, specialUse arrays, and folder ids", async () => {
    const queries: Array<{ accountId: string; specialUse?: readonly string[] }> = [];
    const listCalls: Array<string | TbFolder> = [];
    const inbox: TbFolder = { id: "f-inbox", name: "Inbox", specialUse: ["inbox"] };
    const sent: TbFolder = { id: "f-sent", name: "Sent", specialUse: ["sent"] };
    const pageMap = pages([
      ["f-inbox", { id: "page2", messages: [header(101, "m1@test.local")] }],
      ["page2", { messages: [header(102, "m2@test.local")] }],
      ["f-sent", { messages: [header(201, "s1@test.local")] }],
    ]);
    const messenger: ThunderbirdMessenger = {
      accounts: { list: async () => [{ id: "acc1", name: "Primary" }] },
      folders: {
        query: async (query) => { queries.push(query); return [inbox, sent]; },
      },
      messages: {
        list: async (folder) => {
          listCalls.push(folder);
          const id = typeof folder === "string" ? folder : folder.id ?? "";
          return pageMap.get(id) ?? { messages: [] };
        },
        continueList: async (pageId) => pageMap.get(pageId) ?? { messages: [] },
        get: async () => header(101, "m1@test.local"),
        getFull: async () => ({}),
      },
      messageDisplay: { open: async () => true },
    };
    const adapter = new ThunderbirdAdapter({ messenger });
    const metas = await adapter.listNew([]);
    expect(queries).toEqual([{ accountId: "acc1", specialUse: ["inbox"] }]);
    expect(listCalls).toEqual(["f-inbox"]);
    expect(metas.map((meta) => meta.id)).toEqual(["acc1::m1@test.local", "acc1::m2@test.local"]);
    expect(metas.map((meta) => meta.folderId)).toEqual(["f-inbox", "f-inbox"]);
    expect(metas.map((meta) => meta.folderType)).toEqual(["inbox", "inbox"]);
  });

  it("falls back to rootFolder.subFolders when folders.query is unavailable", async () => {
    const listCalls: Array<string | TbFolder> = [];
    const pageMap = pages([["f-inbox", { messages: [header(1, "root@test.local")] }]]);
    const messenger: ThunderbirdMessenger = {
      accounts: {
        list: async () => [{
          id: "acc1", name: "Primary",
          rootFolder: { id: "root", name: "Root", subFolders: [{ id: "f-inbox", name: "Inbox", specialUse: ["inbox"] }] },
        }],
      },
      messages: {
        list: async (folder) => {
          listCalls.push(folder);
          const id = typeof folder === "string" ? folder : folder.id ?? "";
          return pageMap.get(id) ?? { messages: [] };
        },
        continueList: async () => ({ messages: [] }),
        get: async () => header(1, "root@test.local"),
        getFull: async () => ({}),
      },
      messageDisplay: { open: async () => true },
    };
    const metas = await new ThunderbirdAdapter({ messenger }).listNew([]);
    expect(listCalls).toEqual(["f-inbox"]);
    expect(metas.map((meta) => meta.id)).toEqual(["acc1::root@test.local"]);
  });

  it("falls back to getSubFolders and passes the folder object when id is absent", async () => {
    const listCalls: Array<string | TbFolder> = [];
    const inbox: TbFolder = { name: "Inbox", specialUse: ["inbox"] };
    const pageMap = pages([["Inbox", { messages: [header(2, "object@test.local")] }]]);
    const messenger: ThunderbirdMessenger = {
      accounts: { list: async () => [{ id: "acc1", name: "Primary", rootFolder: { id: "root", name: "Root" } }] },
      folders: {
        getSubFolders: async (folderId, includeSubFolders) => {
          expect(folderId).toBe("root");
          expect(includeSubFolders).toBe(true);
          return [inbox];
        },
      },
      messages: {
        list: async (folder) => {
          listCalls.push(folder);
          return pageMap.get(typeof folder === "string" ? folder : folder.name ?? "") ?? { messages: [] };
        },
        continueList: async () => ({ messages: [] }),
        get: async () => header(2, "object@test.local"),
        getFull: async () => ({}),
      },
      messageDisplay: { open: async () => true },
    };
    const metas = await new ThunderbirdAdapter({ messenger }).listNew([]);
    expect(listCalls).toEqual([inbox]);
    expect(metas.map((meta) => meta.id)).toEqual(["acc1::object@test.local"]);
    expect(metas[0]?.folderId).toBeUndefined();
    expect(metas[0]?.folderType).toBe("inbox");
  });
});



describe("Thunderbird 128+ null safety", () => {
  it("tolerates messages.list resolving null", async () => {
    const messenger: ThunderbirdMessenger = {
      accounts: { list: async () => [{ id: "acc1", name: "Primary", folders: [{ id: "f-inbox", name: "Inbox", type: "inbox" }] }] },
      messages: {
        list: async () => null,
        continueList: async () => null,
        get: async () => null,
        getFull: async () => null,
      },
      messageDisplay: { open: async () => true },
    };
    await expect(new ThunderbirdAdapter({ messenger }).listNew([])).resolves.toEqual([]);
  });

  it("tolerates null page.messages, null page ids, and null message entries", async () => {
    let continued = false;
    const messenger: ThunderbirdMessenger = {
      accounts: { list: async () => [{ id: "acc1", name: "Primary", folders: [{ id: "f-inbox", name: "Inbox", type: "inbox" }] }] },
      messages: {
        list: async () => ({ id: null, messages: [null, header(1, "only@test.local")] }),
        continueList: async () => { continued = true; return { messages: null }; },
        get: async () => null,
        getFull: async () => null,
      },
      messageDisplay: { open: async () => true },
    };
    const metas = await new ThunderbirdAdapter({ messenger }).listNew([]);
    expect(metas.map((meta) => meta.id)).toEqual(["acc1::only@test.local"]);
    expect(continued).toBe(false);
  });

  it("tolerates continueList resolving null", async () => {
    const messenger: ThunderbirdMessenger = {
      accounts: { list: async () => [{ id: "acc1", name: "Primary", folders: [{ id: "f-inbox", name: "Inbox", type: "inbox" }] }] },
      messages: {
        list: async () => ({ id: "page2", messages: [header(1, "p1@test.local")] }),
        continueList: async () => null,
        get: async () => null,
        getFull: async () => null,
      },
      messageDisplay: { open: async () => true },
    };
    const metas = await new ThunderbirdAdapter({ messenger }).listNew([]);
    expect(metas.map((meta) => meta.id)).toEqual(["acc1::p1@test.local"]);
  });

  it("tolerates null folder queries, null subfolder results, null accounts, and null account folders", async () => {
    const messenger: ThunderbirdMessenger = {
      accounts: { list: async () => [null, { id: "acc1", name: "Primary", rootFolder: { id: "root", name: "Root" }, folders: null }] },
      folders: {
        query: async () => null,
        getSubFolders: async () => null,
      },
      messages: {
        list: async () => ({ messages: [] }),
        continueList: async () => null,
        get: async () => null,
        getFull: async () => null,
      },
      messageDisplay: { open: async () => true },
    };
    await expect(new ThunderbirdAdapter({ messenger }).listNew([])).resolves.toEqual([]);
  });

  it("treats a null MIME parts tree as empty bodies", async () => {
    const messenger: ThunderbirdMessenger = {
      accounts: { list: async () => [] },
      messages: {
        list: async () => ({ messages: [] }),
        continueList: async () => null,
        get: async () => header(1, "parts@test.local"),
        getFull: async () => ({ contentType: "multipart/mixed", parts: null }),
      },
      messageDisplay: { open: async () => true },
    };
    const raw = await new ThunderbirdAdapter({ messenger }).getRaw("1");
    expect(raw.htmlBody).toBe("");
    expect(raw.textBody).toBe("");
    expect(raw.attachments).toEqual([]);
  });

  it("skips null MIME children and tolerates null part fields", async () => {
    const part: TbMimePart = {
      contentType: "multipart/mixed",
      parts: [null, { body: null, headers: null, name: null, parts: null }],
    };
    const messenger: ThunderbirdMessenger = {
      accounts: { list: async () => [] },
      messages: {
        list: async () => ({ messages: [] }),
        continueList: async () => null,
        get: async () => header(1, "tree@test.local"),
        getFull: async () => part,
      },
      messageDisplay: { open: async () => true },
    };
    const raw = await new ThunderbirdAdapter({ messenger }).getRaw("1");
    expect(raw.htmlBody).toBe("");
    expect(raw.textBody).toBe("");
    expect(raw.attachments).toEqual([]);
  });

  it("tolerates listAttachments resolving null", async () => {
    const messenger: ThunderbirdMessenger = {
      accounts: { list: async () => [] },
      messages: {
        list: async () => ({ messages: [] }),
        continueList: async () => null,
        get: async () => header(1, "attach@test.local"),
        getFull: async () => ({ contentType: "text/plain", body: "hello" }),
        listAttachments: async () => null,
      },
      messageDisplay: { open: async () => true },
    };
    const raw = await new ThunderbirdAdapter({ messenger }).getRaw("1");
    expect(raw.textBody).toBe("hello");
    expect(raw.attachments).toEqual([]);
  });

  it("tolerates null header fields", async () => {
    const nullHeader: TbMessageHeader = {
      id: 1, headerMessageId: "null-fields@test.local",
      author: null, subject: null, date: null,
      folder: null,
    };
    const messenger: ThunderbirdMessenger = {
      accounts: { list: async () => [{ id: "acc1", name: "Primary", folders: [{ id: "f-inbox", name: "Inbox", type: "inbox" }] }] },
      messages: {
        list: async () => ({ messages: [nullHeader] }),
        continueList: async () => null,
        get: async () => nullHeader,
        getFull: async () => ({ contentType: "multipart/mixed", parts: null }),
      },
      messageDisplay: { open: async () => true },
    };
    const adapter = new ThunderbirdAdapter({ messenger });
    const metas = await adapter.listNew([]);
    expect(metas).toHaveLength(1);
    expect(metas[0]).toMatchObject({ headerMessageId: "null-fields@test.local", subject: "", sender: "", folderName: "Inbox", receivedAt: 0 });
    const raw = await adapter.getRaw("1");
    expect(raw.subject).toBe("");
    expect(raw.sender).toBe("");
    expect(raw.receivedAt).toBe(0);
    expect(raw.folderName).toBe("");
  });
});
