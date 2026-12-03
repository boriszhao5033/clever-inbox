import { afterEach, describe, expect, it } from "vitest";
import { CleverInboxStore } from "../src/core/store";

let dbCounter = 0;
const stores: CleverInboxStore[] = [];

function createStore(): CleverInboxStore {
  dbCounter += 1;
  const store = new CleverInboxStore(`NamedKeysTest-${dbCounter}`);
  stores.push(store);
  return store;
}

afterEach(async () => {
  for (const store of stores.splice(0)) await store.delete();
});

describe("named key registry", () => {
  it("stores secrets apart from metadata and never exposes the key", async () => {
    const store = createStore();
    const secret = "sk-NAMED-SECRET-CANARY-0001";
    const created = await store.saveNamedKey({
      name: "  Work  ",
      baseUrl: "  https://api.example.com/v1  ",
      apiKey: secret,
    });
    expect(created).toMatchObject({
      name: "Work",
      baseUrl: "https://api.example.com/v1",
      hasApiKey: true,
    });
    expect("apiKey" in created).toBe(false);
    const listed = await store.listNamedKeys();
    expect(listed).toHaveLength(1);
    expect(JSON.stringify(listed)).not.toContain(secret);

    await store.saveSlotBinding({ slot: "tier1", keyId: created.id, model: "  gpt-4o-mini  " });
    const masked = await store.listMaskedSlots();
    expect(JSON.stringify(masked)).not.toContain(secret);
    expect(masked.find((row) => row.slot === "tier1")).toMatchObject({
      keyId: created.id,
      keyName: "Work",
      hasApiKey: true,
      model: "gpt-4o-mini",
    });
    expect(masked.some((row) => "apiKey" in row)).toBe(false);

    const edited = await store.saveNamedKey({
      id: created.id,
      name: "Personal",
      baseUrl: "https://api.example.com/v1",
    });
    expect(edited.hasApiKey).toBe(true);
    const rotated = "sk-ROTATED-SECRET-0002";
    await store.saveNamedKey({
      id: created.id,
      name: "Personal",
      baseUrl: "https://api.example.com/v1",
      apiKey: rotated,
    });
    expect((await store.resolveSlotConfig("tier1"))?.apiKey).toBe(rotated);

    await store.deleteNamedKey(created.id);
    expect(await store.listNamedKeys()).toEqual([]);
    expect(await store.resolveSlotConfig("tier1")).toBeUndefined();
    expect(await store.listMaskedSlots()).toEqual([]);
  });

  it("inherits the primary key for usePrimarySlot bindings", async () => {
    const store = createStore();
    const primary = await store.saveNamedKey({
      name: "Primary",
      baseUrl: "https://primary.example/v1",
      apiKey: "sk-primary-123",
    });
    const secondary = await store.saveNamedKey({
      name: "Secondary",
      baseUrl: "https://secondary.example/v1",
      apiKey: "sk-secondary-456",
    });
    await store.saveSlotBinding({ slot: "tier1", keyId: primary.id, model: "gpt-4o" });
    await store.saveSlotBinding({
      slot: "tier2",
      keyId: secondary.id,
      model: "",
      usePrimarySlot: true,
    });

    expect(await store.resolveSlotConfig("tier2")).toEqual({
      slot: "tier2",
      baseUrl: "https://primary.example/v1",
      apiKey: "sk-primary-123",
      model: "gpt-4o",
      usePrimarySlot: true,
    });
    const masked = (await store.listMaskedSlots()).find((row) => row.slot === "tier2");
    expect(masked).toMatchObject({
      keyId: primary.id,
      keyName: "Primary",
      baseUrl: "https://primary.example/v1",
      hasApiKey: true,
      model: "gpt-4o",
      usePrimarySlot: true,
    });

    await store.deleteNamedKey(primary.id);
    expect(await store.slot_bindings.get("tier1")).toBeUndefined();
    expect(await store.resolveSlotConfig("tier2")).toBeUndefined();
    await store.deleteNamedKey(secondary.id);
    expect(await store.slot_bindings.get("tier2")).toBeUndefined();
  });

  it("validates input, allows empty secrets, and clears bindings on delete", async () => {
    const store = createStore();
    await expect(
      store.saveNamedKey({ name: "   ", baseUrl: "https://x.example" }),
    ).rejects.toThrow("Named key requires a name and base URL");
    await expect(
      store.saveNamedKey({ name: "X", baseUrl: "   " }),
    ).rejects.toThrow("Named key requires a name and base URL");
    await expect(
      store.saveSlotBinding({ slot: "tier1", keyId: "missing", model: "m" }),
    ).rejects.toThrow();

    const empty = await store.saveNamedKey({ name: "Empty", baseUrl: "https://empty.example" });
    expect(empty.hasApiKey).toBe(false);
    await store.saveSlotBinding({ slot: "tier1", keyId: empty.id, model: "m" });
    expect(await store.resolveSlotConfig("tier1")).toBeUndefined();

    const key = await store.saveNamedKey({
      name: "Bound",
      baseUrl: "https://bound.example",
      apiKey: "sk-bound-789",
    });
    await store.saveSlotBinding({ slot: "vision", keyId: key.id, model: "v" });
    await store.saveSlotBinding({ slot: "chat", keyId: key.id, model: "c" });
    await store.deleteNamedKey(key.id);
    expect(await store.slot_bindings.get("vision")).toBeUndefined();
    expect(await store.slot_bindings.get("chat")).toBeUndefined();
  });
});