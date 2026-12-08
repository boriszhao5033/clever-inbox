import type { CleverInboxStore, ModelSlotConfig, SlotName } from "../../index";

export const ALL_SLOTS: readonly SlotName[] = [
  "tier1",
  "tier2",
  "tier3",
  "vision",
  "table_organize",
  "rule_plan",
  "config_optimize",
  "chat",
  "data_repair",
  "email_translate",
];

export const KEY_TEMPLATE_FILENAME = "clever-inbox.keys.json";

const BLANK_TEMPLATE = `{
  "primary": {
    "baseUrl": "https://api.openai.com/v1",
    "apiKey": "",
    "model": "gpt-4o-mini"
  },
  "usePrimaryForAll": true,
  "slots": {
    "tier2": { "usePrimarySlot": true, "baseUrl": "", "apiKey": "", "model": "" },
    "tier3": { "usePrimarySlot": true, "baseUrl": "", "apiKey": "", "model": "" },
    "vision": { "usePrimarySlot": true, "baseUrl": "", "apiKey": "", "model": "" },
    "table_organize": { "usePrimarySlot": true, "baseUrl": "", "apiKey": "", "model": "" },
    "rule_plan": { "usePrimarySlot": true, "baseUrl": "", "apiKey": "", "model": "" },
    "config_optimize": { "usePrimarySlot": true, "baseUrl": "", "apiKey": "", "model": "" },
    "chat": { "usePrimarySlot": true, "baseUrl": "", "apiKey": "", "model": "" },
    "data_repair": { "usePrimarySlot": true, "baseUrl": "", "apiKey": "", "model": "" },
    "email_translate": { "usePrimarySlot": true, "baseUrl": "", "apiKey": "", "model": "" }
  }
}
`;

interface SlotEntry {
  baseUrl: string;
  apiKey: string;
  model: string;
  usePrimarySlot?: boolean;
}

interface SlotPlan {
  slot: SlotName;
  baseUrl: string;
  apiKey: string;
  model: string;
  usePrimarySlot: boolean;
}

interface ImportPlan {
  slots: SlotPlan[];
  primary: SlotEntry | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === "string" ? value : undefined;
}

function parseSlotEntry(value: unknown): SlotEntry | null {
  if (!isRecord(value)) return null;
  for (const key of ["baseUrl", "apiKey", "model"] as const) {
    if (value[key] !== undefined && typeof value[key] !== "string") return null;
  }
  const baseUrl = readString(value, "baseUrl");
  const apiKey = readString(value, "apiKey");
  const model = readString(value, "model");
  const usePrimarySlot = value["usePrimarySlot"];
  if (usePrimarySlot !== undefined && typeof usePrimarySlot !== "boolean") return null;
  const hasField = baseUrl !== undefined || apiKey !== undefined || model !== undefined;
  if (!hasField && typeof usePrimarySlot !== "boolean") return null;
  const entry: SlotEntry = {
    baseUrl: baseUrl ?? "",
    apiKey: apiKey ?? "",
    model: model ?? "",
  };
  if (typeof usePrimarySlot === "boolean") entry.usePrimarySlot = usePrimarySlot;
  return entry;
}

function toPlan(slot: SlotName, entry: SlotEntry, usePrimarySlot: boolean): SlotPlan {
  return {
    slot,
    baseUrl: entry.baseUrl,
    apiKey: entry.apiKey,
    model: entry.model,
    usePrimarySlot: slot !== "tier1" && usePrimarySlot,
  };
}

function collectTemplateSlots(value: unknown): Map<SlotName, SlotEntry> {
  const entries = new Map<SlotName, SlotEntry>();
  if (!isRecord(value)) return entries;
  for (const slot of ALL_SLOTS) {
    const entry = parseSlotEntry(value[slot]);
    if (entry !== null) entries.set(slot, entry);
  }
  return entries;
}

function buildTemplatePlan(root: Record<string, unknown>): ImportPlan | null {
  const primary = parseSlotEntry(root["primary"]);
  const slotEntries = collectTemplateSlots(root["slots"]);
  const primaryEntry = primary ?? slotEntries.get("tier1") ?? null;
  const usePrimaryForAll = root["usePrimaryForAll"] === true;
  const slots: SlotPlan[] = [];
  if (primaryEntry !== null) slots.push(toPlan("tier1", primaryEntry, false));
  if (usePrimaryForAll && primaryEntry !== null) {
    for (const slot of ALL_SLOTS) {
      if (slot === "tier1") continue;
      const entry = slotEntries.get(slot);
      slots.push({
        slot,
        baseUrl: entry?.baseUrl ?? "",
        apiKey: entry?.apiKey ?? "",
        model: entry?.model ?? "",
        usePrimarySlot: true,
      });
    }
  } else {
    for (const slot of ALL_SLOTS) {
      if (slot === "tier1") continue;
      const entry = slotEntries.get(slot);
      if (entry !== undefined) slots.push(toPlan(slot, entry, entry.usePrimarySlot === true));
    }
  }
  return slots.length === 0 ? null : { slots, primary: primaryEntry };
}

function buildTopLevelPlan(root: Record<string, unknown>): ImportPlan | null {
  const slots: SlotPlan[] = [];
  let primary: SlotEntry | null = null;
  for (const slot of ALL_SLOTS) {
    const entry = parseSlotEntry(root[slot]);
    if (entry === null) continue;
    slots.push(toPlan(slot, entry, entry.usePrimarySlot === true));
    if (slot === "tier1") primary = entry;
  }
  return slots.length === 0 ? null : { slots, primary };
}

export function buildBlankKeyTemplate(): string {
  return BLANK_TEMPLATE;
}

async function applyPlan(
  store: CleverInboxStore,
  plan: ImportPlan,
): Promise<{ importedCount: number; transientPrimary?: ModelSlotConfig }> {
  const primaryPlan = plan.slots.find((item) => item.slot === "tier1");
  const primarySecret = primaryPlan !== undefined && primaryPlan.apiKey.trim().length > 0 ? primaryPlan : undefined;
  let primaryKeyId: string | undefined;
  let importedCount = 0;
  if (primarySecret !== undefined) {
    const saved = await store.saveNamedKey({ name: "Primary", baseUrl: primarySecret.baseUrl, apiKey: primarySecret.apiKey });
    primaryKeyId = saved.id;
    await store.saveSlotBinding({ slot: "tier1", keyId: saved.id, model: primarySecret.model });
    importedCount += 1;
  }
  let index = 0;
  for (const item of plan.slots) {
    if (item.slot === "tier1") continue;
    index += 1;
    if (item.apiKey.trim().length > 0) {
      const baseUrl = item.baseUrl.trim().length > 0 ? item.baseUrl : primaryPlan?.baseUrl ?? "";
      const saved = await store.saveNamedKey({ name: `Key ${index}`, baseUrl, apiKey: item.apiKey });
      await store.saveSlotBinding({ slot: item.slot, keyId: saved.id, model: item.model });
      importedCount += 1;
    } else if (item.usePrimarySlot && primaryKeyId !== undefined) {
      await store.saveSlotBinding({ slot: item.slot, keyId: primaryKeyId, model: item.model, usePrimarySlot: true });
      importedCount += 1;
    }
  }
  if (importedCount === 0) throw new Error("INVALID_KEY_FILE");
  if (primarySecret === undefined) return { importedCount };
  return {
    importedCount,
    transientPrimary: {
      slot: "tier1",
      baseUrl: primarySecret.baseUrl,
      apiKey: primarySecret.apiKey,
      model: primarySecret.model,
    },
  };
}

export async function importKeyFileText(
  rawText: string,
  store: CleverInboxStore,
): Promise<{ importedCount: number; transientPrimary?: ModelSlotConfig }> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error("INVALID_KEY_FILE");
  }
  if (!isRecord(parsed)) throw new Error("INVALID_KEY_FILE");
  const isTemplate =
    parsed["slots"] !== undefined ||
    parsed["primary"] !== undefined ||
    parsed["usePrimaryForAll"] !== undefined;
  const plan = isTemplate ? buildTemplatePlan(parsed) : buildTopLevelPlan(parsed);
  if (plan === null) throw new Error("INVALID_KEY_FILE");
  return applyPlan(store, plan);
}