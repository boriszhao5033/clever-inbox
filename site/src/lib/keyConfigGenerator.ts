export const DEFAULT_DEEPSEEK_BASE_URL = "https://api.deepseek.com";
export const DEFAULT_DEEPSEEK_MODEL = "deepseek-flash";
export const KEY_CONFIG_FILENAME = "clever-inbox.keys.json";

export interface KeyGeneratorInput {
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  usePrimaryForAll?: boolean;
}

export type SecondarySlotName =
  | "tier2"
  | "tier3"
  | "vision"
  | "table_organize"
  | "rule_plan"
  | "config_optimize"
  | "chat"
  | "data_repair"
  | "email_translate";

export interface KeyConfigSlot {
  usePrimarySlot: true;
  baseUrl: "";
  apiKey: "";
  model: "";
}

export interface KeyConfigObject {
  primary: {
    baseUrl: string;
    apiKey: string;
    model: string;
  };
  usePrimaryForAll: boolean;
  slots: Record<SecondarySlotName, KeyConfigSlot>;
}

const SECONDARY_SLOT_NAMES: readonly SecondarySlotName[] = [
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

function blankSlot(): KeyConfigSlot {
  return { usePrimarySlot: true, baseUrl: "", apiKey: "", model: "" };
}

export function generateKeyConfigObject(input?: KeyGeneratorInput): KeyConfigObject {
  const baseUrl = (input?.baseUrl ?? "").trim() || DEFAULT_DEEPSEEK_BASE_URL;
  const model = (input?.model ?? "").trim() || DEFAULT_DEEPSEEK_MODEL;
  const apiKey = (input?.apiKey ?? "").trim();
  const usePrimaryForAll = input?.usePrimaryForAll ?? true;
  const slots = SECONDARY_SLOT_NAMES.reduce<Record<SecondarySlotName, KeyConfigSlot>>((accumulator, slot) => {
    accumulator[slot] = blankSlot();
    return accumulator;
  }, {} as Record<SecondarySlotName, KeyConfigSlot>);
  return {
    primary: {
      baseUrl,
      apiKey,
      model,
    },
    usePrimaryForAll,
    slots,
  };
}

export function generateKeyConfigJson(input?: KeyGeneratorInput): string {
  return `${JSON.stringify(generateKeyConfigObject(input), null, 2)}\n`;
}

export function maskApiKeyForPreview(apiKey: string): string {
  const trimmed = apiKey.trim();
  if (trimmed.length === 0) return "";
  if (trimmed.length <= 8) return "•".repeat(Math.max(6, trimmed.length));
  const headLength = trimmed.startsWith("sk-") ? 3 : Math.min(4, Math.floor(trimmed.length / 4));
  return `${trimmed.slice(0, headLength)}••••••${trimmed.slice(-4)}`;
}