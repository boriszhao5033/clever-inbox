import type { CleverInboxStore, ModelSlotConfig } from "../../index";

export interface AcceleratorEndpointMeta {
  id: string;
  keyId: string;
  model: string;
  enabled: boolean;
}

export interface MaskedAcceleratorEndpoint {
  id: string;
  name: string;
  baseUrl: string;
  model: string;
  enabled: boolean;
  hasApiKey: boolean;
}

export interface AcceleratorEndpointInput {
  id?: string | null;
  name: string;
  baseUrl: string;
  model: string;
  apiKey?: string;
  enabled?: boolean;
}

export const ACCELERATOR_POOL_STORAGE_KEY = "ci.batchAcceleratorPool";
export const MAX_ACCELERATOR_ENDPOINTS = 2;

function randomId(): string {
  return `acc_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseMeta(value: unknown): AcceleratorEndpointMeta | null {
  if (!isRecord(value)) return null;
  const id = typeof value["id"] === "string" ? value["id"].trim() : "";
  const keyId = typeof value["keyId"] === "string" ? value["keyId"].trim() : "";
  const model = typeof value["model"] === "string" ? value["model"] : "";
  if (id.length === 0 || keyId.length === 0) return null;
  return { id, keyId, model, enabled: value["enabled"] === true };
}

function readStorage(): AcceleratorEndpointMeta[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = localStorage.getItem(ACCELERATOR_POOL_STORAGE_KEY);
    if (raw === null || raw.trim().length === 0) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const metas: AcceleratorEndpointMeta[] = [];
    for (const entry of parsed) {
      const meta = parseMeta(entry);
      if (meta !== null) metas.push(meta);
    }
    return metas.slice(0, MAX_ACCELERATOR_ENDPOINTS);
  } catch {
    return [];
  }
}

function writeStorage(metas: readonly AcceleratorEndpointMeta[]): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(ACCELERATOR_POOL_STORAGE_KEY, JSON.stringify(metas.slice(0, MAX_ACCELERATOR_ENDPOINTS)));
  } catch {
    /* storage is optional */
  }
}

export function listAcceleratorEndpointMetas(): AcceleratorEndpointMeta[] {
  return readStorage();
}

export async function listMaskedAcceleratorEndpoints(store: CleverInboxStore): Promise<MaskedAcceleratorEndpoint[]> {
  const metas = readStorage();
  const rows: MaskedAcceleratorEndpoint[] = [];
  for (const meta of metas) {
    const keyMeta = await store.named_keys.get(meta.keyId);
    const secret = await store.named_secrets.get(meta.keyId);
    rows.push({
      id: meta.id,
      name: keyMeta?.name ?? "",
      baseUrl: keyMeta?.baseUrl ?? "",
      model: meta.model,
      enabled: meta.enabled,
      hasApiKey: (secret?.apiKey.trim().length ?? 0) > 0,
    });
  }
  return rows;
}

export async function resolveActiveAcceleratorSlots(store: CleverInboxStore): Promise<ModelSlotConfig[]> {
  const metas = readStorage();
  const slots: ModelSlotConfig[] = [];
  for (const meta of metas) {
    if (!meta.enabled) continue;
    const keyMeta = await store.named_keys.get(meta.keyId);
    if (keyMeta === undefined) continue;
    const secret = await store.named_secrets.get(meta.keyId);
    const apiKey = secret?.apiKey.trim() ?? "";
    if (apiKey.length === 0) continue;
    slots.push({ slot: "tier1", baseUrl: keyMeta.baseUrl, apiKey, model: meta.model });
  }
  return slots;
}

export async function saveAcceleratorEndpoint(
  store: CleverInboxStore,
  input: AcceleratorEndpointInput,
): Promise<MaskedAcceleratorEndpoint> {
  const name = input.name.trim();
  const baseUrl = input.baseUrl.trim();
  const model = input.model.trim();
  if (name.length === 0 || baseUrl.length === 0 || model.length === 0) {
    throw new Error("Accelerator endpoint requires a name, base URL, and model");
  }
  const metas = readStorage();
  const existingIndex = input.id == null ? -1 : metas.findIndex((entry) => entry.id === input.id);
  if (existingIndex < 0 && metas.length >= MAX_ACCELERATOR_ENDPOINTS) {
    throw new Error("At most two accelerator endpoints are supported");
  }
  const rawKey = input.apiKey === undefined ? "" : input.apiKey.trim();
  const keyPatch = rawKey.length > 0 ? { apiKey: rawKey } : {};
  let id: string;
  let keyId: string;
  let enabled: boolean;
  if (existingIndex >= 0) {
    const existing = metas[existingIndex];
    if (existing === undefined) throw new Error("Accelerator endpoint not found");
    id = existing.id;
    keyId = existing.keyId;
    enabled = input.enabled ?? existing.enabled;
    await store.saveNamedKey({ id: keyId, name, baseUrl, ...keyPatch });
    metas[existingIndex] = { id, keyId, model, enabled };
  } else {
    const summary = await store.saveNamedKey({ name, baseUrl, ...keyPatch });
    id = randomId();
    keyId = summary.id;
    enabled = input.enabled ?? true;
    metas.push({ id, keyId, model, enabled });
  }
  writeStorage(metas);
  const secret = await store.named_secrets.get(keyId);
  return { id, name, baseUrl, model, enabled, hasApiKey: (secret?.apiKey.trim().length ?? 0) > 0 };
}

export async function setAcceleratorEndpointEnabled(id: string, enabled: boolean): Promise<void> {
  const metas = readStorage();
  const index = metas.findIndex((entry) => entry.id === id);
  if (index < 0) return;
  const existing = metas[index];
  if (existing === undefined) return;
  metas[index] = { ...existing, enabled };
  writeStorage(metas);
}

export async function deleteAcceleratorEndpoint(store: CleverInboxStore, id: string): Promise<void> {
  const metas = readStorage();
  const meta = metas.find((entry) => entry.id === id);
  writeStorage(metas.filter((entry) => entry.id !== id));
  if (meta !== undefined) await store.deleteNamedKey(meta.keyId);
}
