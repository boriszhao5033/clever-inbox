import type { SlotName } from "../../index";
import { DEMO_ENDPOINT_URL } from "./demoResponder";
import { queries } from "./runtime";

export { invokeCopilotSlot as callSlotText } from "./runtime";

export const MEMORY_ATTRIBUTION_RULE =
  "Memory attribution (hard rule): whenever a memory note influences a decision, suggestion, or scope restriction, explicitly cite that note's exact title in the reply, for example: 'According to the memory note \"<title>\" ...'. Cite every note that applies; never omit this attribution.";

export async function hasLiveSlotKey(slot: SlotName): Promise<boolean> {
  const masked = await queries.listMaskedSlots();
  const direct = masked.find((row) => row.slot === slot);
  const primary = masked.find((row) => row.slot === "tier1");
  const row = direct ?? primary;
  if (row === undefined || row.hasApiKey !== true) return false;
  return row.baseUrl.trim() !== DEMO_ENDPOINT_URL;
}
