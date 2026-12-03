import type { SlotName } from "../../index";
import { DEMO_ENDPOINT_URL } from "./demoResponder";
import { queries } from "./runtime";

export { invokeCopilotSlot as callSlotText } from "./runtime";

export async function hasLiveSlotKey(slot: SlotName): Promise<boolean> {
  const masked = await queries.listMaskedSlots();
  const direct = masked.find((row) => row.slot === slot);
  const primary = masked.find((row) => row.slot === "tier1");
  const row = direct ?? primary;
  if (row === undefined || row.hasApiKey !== true) return false;
  return row.baseUrl.trim() !== DEMO_ENDPOINT_URL;
}
