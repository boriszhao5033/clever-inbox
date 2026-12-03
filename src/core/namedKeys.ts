import type {
  ModelSlotConfig, NamedKeyMeta, NamedKeySummary, SlotBinding, SlotName,
} from "../types/config";
import type { CleverInboxStore, MaskedSlotSummary } from "./store";

export interface SaveNamedKeyInput {
  id?: string;
  name: string;
  baseUrl: string;
  apiKey?: string;
}

function newKeyId(): string {
  return `key_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
}

function hasSecret(secret: { apiKey: string } | undefined): boolean {
  return (secret?.apiKey.trim().length ?? 0) > 0;
}

export async function listNamedKeysImpl(store: CleverInboxStore): Promise<NamedKeySummary[]> {
  const metas = await store.named_keys.toArray();
  const secrets = new Map(
    (await store.named_secrets.toArray()).map((row) => [row.id, row] as const),
  );
  return metas
    .sort((left, right) => left.createdAt - right.createdAt || left.id.localeCompare(right.id))
    .map((meta) => ({
      id: meta.id,
      name: meta.name,
      baseUrl: meta.baseUrl,
      hasApiKey: hasSecret(secrets.get(meta.id)),
    }));
}

export async function saveNamedKeyImpl(
  store: CleverInboxStore,
  input: SaveNamedKeyInput,
): Promise<NamedKeySummary> {
  const name = input.name.trim();
  const baseUrl = input.baseUrl.trim();
  if (name.length === 0 || baseUrl.length === 0) {
    throw new Error("Named key requires a name and base URL");
  }
  return store.transaction("rw", store.named_keys, store.named_secrets, async () => {
    const id = input.id ?? newKeyId();
    const existing = await store.named_keys.get(id);
    const meta: NamedKeyMeta = { id, name, baseUrl, createdAt: existing?.createdAt ?? Date.now() };
    await store.named_keys.put(meta);
    const apiKey = input.apiKey?.trim() ?? "";
    if (apiKey.length > 0) await store.named_secrets.put({ id, apiKey });
    const secret = await store.named_secrets.get(id);
    return { id, name, baseUrl, hasApiKey: hasSecret(secret) };
  });
}

export async function deleteNamedKeyImpl(store: CleverInboxStore, id: string): Promise<void> {
  await store.transaction("rw", store.named_keys, store.named_secrets, store.slot_bindings, async () => {
    await store.named_keys.delete(id);
    await store.named_secrets.delete(id);
    await store.slot_bindings.where("keyId").equals(id).delete();
  });
}

export async function saveSlotBindingImpl(
  store: CleverInboxStore,
  binding: SlotBinding,
): Promise<void> {
  if ((await store.named_keys.get(binding.keyId)) === undefined) {
    throw new Error(`Named key ${binding.keyId} not found`);
  }
  const row: SlotBinding = {
    slot: binding.slot,
    keyId: binding.keyId,
    model: binding.model.trim(),
  };
  if (binding.usePrimarySlot === true) row.usePrimarySlot = true;
  await store.slot_bindings.put(row);
}

export async function deleteSlotBindingImpl(store: CleverInboxStore, slot: SlotName): Promise<void> {
  await store.slot_bindings.delete(slot);
}

async function legacySlotConfig(
  store: CleverInboxStore,
  slot: SlotName,
): Promise<ModelSlotConfig | undefined> {
  if (slot === "tier1") return store.secrets.get("tier1");
  const record = await store.secrets.get(slot);
  if (!record) return undefined;
  if (!record.usePrimarySlot) return record;
  const primary = await store.secrets.get("tier1");
  if (!primary) return undefined;
  return {
    slot,
    baseUrl: primary.baseUrl,
    apiKey: primary.apiKey,
    model: record.model.trim() || primary.model,
    usePrimarySlot: true,
  };
}

async function namedConfig(
  store: CleverInboxStore,
  slot: SlotName,
  keyId: string,
  model: string,
  usePrimarySlot: boolean,
): Promise<ModelSlotConfig | undefined> {
  const meta = await store.named_keys.get(keyId);
  if (meta === undefined) return undefined;
  const secret = await store.named_secrets.get(keyId);
  if (!hasSecret(secret)) return undefined;
  const config: ModelSlotConfig = { slot, baseUrl: meta.baseUrl, apiKey: secret?.apiKey ?? "", model };
  if (usePrimarySlot) config.usePrimarySlot = true;
  return config;
}

export async function resolveSlotConfigImpl(
  store: CleverInboxStore,
  slot: SlotName,
): Promise<ModelSlotConfig | undefined> {
  const binding = await store.slot_bindings.get(slot);
  if (binding === undefined) return legacySlotConfig(store, slot);
  if (slot !== "tier1" && binding.usePrimarySlot === true) {
    const primary = await store.slot_bindings.get("tier1");
    if (primary === undefined) return undefined;
    return namedConfig(store, slot, primary.keyId, binding.model.trim() || primary.model, true);
  }
  return namedConfig(store, slot, binding.keyId, binding.model, binding.usePrimarySlot === true);
}

export async function listMaskedSlotsImpl(store: CleverInboxStore): Promise<MaskedSlotSummary[]> {
  const [bindings, metas, secrets, legacy] = await Promise.all([
    store.slot_bindings.toArray(),
    store.named_keys.toArray(),
    store.named_secrets.toArray(),
    store.secrets.toArray(),
  ]);
  const metaById = new Map(metas.map((meta) => [meta.id, meta] as const));
  const secretById = new Map(secrets.map((row) => [row.id, row] as const));
  const bindingBySlot = new Map(bindings.map((binding) => [binding.slot, binding] as const));
  const boundSlots = new Set(bindings.map((binding) => binding.slot));
  const rows: MaskedSlotSummary[] = [];
  for (const binding of bindings) {
    const primary = binding.slot !== "tier1" && binding.usePrimarySlot === true
      ? bindingBySlot.get("tier1")
      : undefined;
    const keyId = primary?.keyId ?? binding.keyId;
    const meta = metaById.get(keyId);
    if (meta === undefined) continue;
    rows.push({
      slot: binding.slot,
      baseUrl: meta.baseUrl,
      model: binding.model.trim().length > 0 ? binding.model : primary?.model ?? "",
      hasApiKey: hasSecret(secretById.get(keyId)),
      usePrimarySlot: binding.usePrimarySlot === true,
      keyId,
      keyName: meta.name,
    });
  }
  for (const record of legacy) {
    if (boundSlots.has(record.slot)) continue;
    rows.push({
      slot: record.slot,
      baseUrl: record.baseUrl,
      model: record.model,
      hasApiKey: record.apiKey.trim().length > 0,
      usePrimarySlot: Boolean(record.usePrimarySlot),
    });
  }
  return rows;
}