import { LLMHttpError, LLMTimeoutError, StructuredParseError, uiT } from "../../index";
import type { LocaleCode, SlotName } from "../../index";
import { DEMO_ENDPOINT_URL } from "./demoResponder";
import { queries } from "./runtime";

export { invokeCopilotLLM as callSlotCopilot, invokeCopilotSlot as callSlotText } from "./runtime";

export const MEMORY_ATTRIBUTION_RULE =
  "Memory attribution (hard rule): whenever a memory note influences a decision, suggestion, or scope restriction, explicitly cite that note's exact title in the reply, for example: 'According to the memory note \"<title>\" ...'. Cite every note that applies; never omit this attribution.";

export const COPILOT_WATCHDOG_MS = 70_000;

export function withCopilotWatchdog<T>(
  work: () => Promise<T>,
  watchdogMs = COPILOT_WATCHDOG_MS,
  onTimeout?: () => void,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>((_resolve, reject) => {
    timer = setTimeout(() => {
      onTimeout?.();
      const error = new Error("Copilot watchdog timed out");
      error.name = "CopilotWatchdogError";
      reject(error);
    }, watchdogMs);
  });
  return Promise.race([work(), timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : "";
}

function nameOf(err: unknown): string {
  return err instanceof Error ? err.name : "";
}

function isNetworkError(err: unknown, message: string): boolean {
  if (err instanceof TypeError) return true;
  return /network|failed to fetch|fetch failed|load failed|offline/i.test(message);
}

export function summarizeCopilotError(err: unknown, locale: LocaleCode): string {
  const name = nameOf(err);
  const message = messageOf(err);
  if (message === uiT(locale, "copilot.emptyReplyError")) return message;
  if (name === "AbortError" || name === "LLMAbortError" || name === "LLMTimeoutError" || name === "CopilotWatchdogError") {
    return uiT(locale, "copilot.timeoutError");
  }
  if (err instanceof LLMTimeoutError) return uiT(locale, "copilot.timeoutError");
  if (err instanceof LLMHttpError) return uiT(locale, "copilot.httpError", { status: err.status });
  if (err instanceof StructuredParseError) {
    if (/did not contain assistant content/i.test(err.message)) return uiT(locale, "copilot.emptyReplyError");
    return uiT(locale, "copilot.genericError");
  }
  if (isNetworkError(err, message)) return uiT(locale, "copilot.networkError");
  return uiT(locale, "copilot.genericError");
}

export async function hasLiveSlotKey(slot: SlotName): Promise<boolean> {
  const masked = await queries.listMaskedSlots();
  const direct = masked.find((row) => row.slot === slot);
  const primary = masked.find((row) => row.slot === "tier1");
  const row = direct ?? primary;
  if (row === undefined || row.hasApiKey !== true) return false;
  return row.baseUrl.trim() !== DEMO_ENDPOINT_URL;
}