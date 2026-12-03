import { afterEach, describe, expect, it } from "vitest";
import { CleverInboxStore } from "../src/core/store";
import type { ModelSlotConfig, Rule, RulesConfig, SlotName } from "../src/types/config";
import type { ExtractedItem, StoredEmail } from "../src/types/email";
import { createDefaultConfig } from "../src/presets/defaultRules";

const DAY = 86_400_000;
const BASE = 1_700_000_000_000;
const PRIMARY_KEY = "sk-secret-primary-999";
const SECONDARY_KEY = "sk-secret-secondary-888";
let dbCounter = 0;
const openStores: CleverInboxStore[] = [];

function createStore(): CleverInboxStore {
  dbCounter += 1;
  const store = new CleverInboxStore(`CleverInboxTest-${dbCounter}`);
  openStores.push(store);
  return store;
}

afterEach(async () => {
  for (const store of openStores.splice(0)) {
    await store.delete();
  }
});

function makeEmail(id: string, receivedAt: number, isIgnored = false): StoredEmail {
  return {
    id, accountId: "acc-1", accountName: "Account", folderName: "Inbox",
    subject: id, sender: "sender@example.com", receivedAt, cleanMarkdown: "",
    rawPlainText: "", linkMap: {}, attachments: [], inlineImageCount: 0,
    largeImages: [], specialType: "normal", status: "tier2_done",
    syncBatchId: "batch-1", isIgnored,
  };
}

function makeItem(
  id: string, emailId: string, ruleId: string | null,
  receivedAt: number, isIgnored = false,
): ExtractedItem {
  return {
    id, emailId, ruleId, syncBatchId: "batch-1", receivedAt, title: id,
    summary: "", reason: "", importanceScore: 5, fields: {}, verifyMap: {},
    isIgnored, ext: {},
  };
}

async function seedCore(store: CleverInboxStore): Promise<void> {
  const rules: Rule[] = [
    { id: "rule_course_hw", name: "Course & Homework", enabled: true, override_spam: false, priority: "high", match_hint: "course", display_mode: "alert_card", custom_fields: [] },
    { id: "rule_rental", name: "Rental Listings", enabled: true, override_spam: true, priority: "medium", match_hint: "rental", display_mode: "table_row", custom_fields: [] },
  ];
  await store.config.put({ key: "active", config: { ...createDefaultConfig({ uiLocale: "en-US" }), rules }, updatedAt: Date.now() });
  await store.saveSecret({
    slot: "tier1", baseUrl: "https://api.openai.com/v1", apiKey: PRIMARY_KEY, model: "gpt-4o-mini",
  });
  await store.saveSecret({
    slot: "tier2", baseUrl: "https://secondary.example/v1", apiKey: SECONDARY_KEY, model: "gpt-4o",
  });
  const oldTs = BASE - 10 * DAY;
  const newTs = BASE - DAY;
  await store.emails.bulkPut([
    makeEmail("e-old", oldTs),
    makeEmail("e-news", newTs),
    makeEmail("e-rental", newTs),
    makeEmail("e-ignored", newTs, true),
  ]);
  await store.items.bulkPut([
    makeItem("i-old", "e-old", "rule_course_hw", oldTs),
    makeItem("i-high", "e-news", "rule_course_hw", newTs),
    makeItem("i-news-med", "e-news", "rule_rental", newTs),
    makeItem("i-rental", "e-rental", "rule_rental", newTs),
    makeItem("i-ignored", "e-ignored", "rule_course_hw", newTs, true),
  ]);
}

async function secretDigest(store: CleverInboxStore): Promise<string> {
  return JSON.stringify(await store.secrets.orderBy("slot").toArray());
}

describe("CleverInboxStore slots", () => {
  it("resolves all 8 secondary slot names from tier1 and never leaks keys", async () => {
    const store = createStore();
    await store.saveSecret({
      slot: "tier1", baseUrl: "https://api.openai.com/v1", apiKey: PRIMARY_KEY, model: "gpt-4o-mini",
    });
    const secondaries: SlotName[] = [
      "tier2", "tier3", "vision", "table_organize", "rule_plan", "config_optimize", "chat",
    ];
    for (const slot of secondaries) {
      const config: ModelSlotConfig = {
        slot, baseUrl: "https://secondary.example/v1", apiKey: PRIMARY_KEY,
        model: slot === "tier2" ? "gpt-4o" : "", usePrimarySlot: true,
      };
      await store.saveSecret(config);
    }
    for (const slot of secondaries) {
      const resolved = await store.resolveSlotConfig(slot);
      expect(resolved?.baseUrl).toBe("https://api.openai.com/v1");
      expect(resolved?.apiKey).toBe(PRIMARY_KEY);
      expect(resolved?.model).toBe(slot === "tier2" ? "gpt-4o" : "gpt-4o-mini");
      expect(resolved?.usePrimarySlot).toBe(true);
    }
    const masked = await store.listMaskedSlots();
    expect(masked).toHaveLength(8);
    for (const row of masked) {
      expect(row.hasApiKey).toBe(true);
      expect("apiKey" in row).toBe(false);
    }
    expect(JSON.stringify(masked)).not.toContain(PRIMARY_KEY);
  });
});

describe("CleverInboxStore config snapshots", () => {
  it("keeps a 10-snapshot ring buffer and rolls back to a retained snapshot", async () => {
    const store = createStore();
    const summaries: string[] = [];
    for (let i = 0; i < 14; i += 1) {
      const current = await store.getConfig();
      const next: RulesConfig = {
        ...current,
        global: { ...current.global, tier2_threshold: (i % 10) + 1 },
        rules: current.rules.map((rule, index) =>
          index === 0 ? { ...rule, color: `#00000${i}` } : rule),
      };
      const summary = `patch-${i + 1}`;
      summaries.push(summary);
      await store.saveConfigWithSnapshot(next, summary);
    }
    const snapshots = await store.listSnapshots();
    expect(snapshots).toHaveLength(10);
    expect(snapshots.map((snap) => snap.patchSummary)).toEqual(summaries.slice(4).reverse());
    const target = snapshots[3];
    if (!target || target.id === undefined) throw new Error("expected retained snapshot");
    const restored = await store.rollbackToSnapshot(target.id);
    expect(restored).toEqual(target.config);
    expect(await store.getConfig()).toEqual(target.config);
    await expect(store.rollbackToSnapshot(9999)).rejects.toThrow();
  });
});

describe("CleverInboxStore account + folder cursors", () => {
  it("keeps the newest timestamp per account folder", async () => {
    const store = createStore();
    await store.emails.bulkPut([
      { ...makeEmail("inbox-old", 100), folderId: "f-inbox", folderName: "Inbox" },
      { ...makeEmail("inbox-new", 300), folderId: "f-inbox", folderName: "Inbox" },
      { ...makeEmail("archive-new", 200), folderId: "f-archive", folderName: "Archive" },
      { ...makeEmail("legacy", 250), folderId: undefined, folderName: "Legacy" },
    ]);
    const cursors = await store.listAccountCursors();
    expect(cursors).toHaveLength(3);
    expect(cursors.find((cursor) => cursor.folderId === "f-archive")?.lastTimestamp).toBe(200);
    expect(cursors.find((cursor) => cursor.folderId === "f-inbox")?.lastTimestamp).toBe(300);
    expect(cursors.find((cursor) => cursor.folderName === "Legacy")?.lastTimestamp).toBe(250);
  });
});

describe("CleverInboxStore purgeByFilter", () => {
  it("returns zero without criteria and purges by timestamp without touching secrets", async () => {
    const store = createStore();
    await seedCore(store);
    const before = await secretDigest(store);
    expect(await store.purgeByFilter({})).toEqual({ deletedEmails: 0, deletedItems: 0 });
    expect(await store.emails.count()).toBe(4);
    expect(await store.items.count()).toBe(5);
    const result = await store.purgeByFilter({ beforeTs: BASE - 5 * DAY });
    expect(result).toEqual({ deletedEmails: 1, deletedItems: 1 });
    expect(await store.emails.get("e-old")).toBeUndefined();
    expect(await store.items.get("i-old")).toBeUndefined();
    expect(await store.emails.count()).toBe(3);
    expect(await store.items.count()).toBe(4);
    expect(await secretDigest(store)).toBe(before);
  });

  it("purges medium priorities without deleting a high-priority sibling or its parent", async () => {
    const store = createStore();
    await seedCore(store);
    const before = await secretDigest(store);
    const result = await store.purgeByFilter({ priorities: ["medium"] });
    expect(result).toEqual({ deletedEmails: 1, deletedItems: 2 });
    expect(await store.items.get("i-news-med")).toBeUndefined();
    expect(await store.items.get("i-rental")).toBeUndefined();
    expect(await store.items.get("i-high")).toBeDefined();
    expect(await store.emails.get("e-news")).toBeDefined();
    expect(await store.emails.get("e-rental")).toBeUndefined();
    expect(await secretDigest(store)).toBe(before);
  });

  it("purges by rule id and deletes orphan emails only", async () => {
    const store = createStore();
    await seedCore(store);
    const before = await secretDigest(store);
    const result = await store.purgeByFilter({ ruleIds: ["rule_course_hw"] });
    expect(result).toEqual({ deletedEmails: 2, deletedItems: 3 });
    expect(await store.emails.get("e-old")).toBeUndefined();
    expect(await store.emails.get("e-ignored")).toBeUndefined();
    expect(await store.emails.get("e-news")).toBeDefined();
    expect(await store.emails.get("e-rental")).toBeDefined();
    expect(await store.items.get("i-news-med")).toBeDefined();
    expect(await store.items.get("i-high")).toBeUndefined();
    expect(await secretDigest(store)).toBe(before);
  });

  it("applies setIgnored to emails and child items, then purges only ignored rows", async () => {
    const store = createStore();
    await seedCore(store);
    await store.setIgnored({ emailIds: ["e-rental"], itemIds: ["i-news-med"] }, true);
    expect((await store.emails.get("e-rental"))?.isIgnored).toBe(true);
    expect((await store.items.get("i-rental"))?.isIgnored).toBe(true);
    expect((await store.items.get("i-news-med"))?.isIgnored).toBe(true);
    expect((await store.items.get("i-high"))?.isIgnored).toBe(false);
    const before = await secretDigest(store);
    const result = await store.purgeByFilter({ onlyIgnored: true });
    expect(result).toEqual({ deletedEmails: 2, deletedItems: 3 });
    expect(await store.emails.get("e-rental")).toBeUndefined();
    expect(await store.emails.get("e-ignored")).toBeUndefined();
    expect(await store.emails.get("e-news")).toBeDefined();
    expect(await store.items.count()).toBe(2);
    expect(await secretDigest(store)).toBe(before);
  });
});
