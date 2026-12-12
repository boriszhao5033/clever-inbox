import { LLMHttpError, LLMTimeoutError, StructuredParseError, isModelNotFoundHttpError, uiT } from "../../index";
import type { LocaleCode, SlotName, UiKey } from "../../index";
import { DEMO_ENDPOINT_URL } from "./demoResponder";
import { queries } from "./runtime";

export { invokeCopilotLLM as callSlotCopilot, invokeCopilotSlot as callSlotText } from "./runtime";

export const MEMORY_ATTRIBUTION_RULE =
  "Memory attribution (hard rule): whenever a memory note influences a decision, suggestion, or scope restriction, explicitly cite that note's exact title in the reply, for example: 'According to the memory note \"<title>\" ...'. Cite every note that applies; never omit this attribution.";

export const COPILOT_WATCHDOG_MS = 45_000;
export const COPILOT_ACTION_WATCHDOG_MS = 30_000;

export class CopilotWatchdogTimeoutError extends Error {
  readonly watchdogMs: number;
  constructor(watchdogMs: number) {
    super(`Copilot watchdog timed out after ${watchdogMs}ms`);
    this.name = "CopilotWatchdogTimeoutError";
    this.watchdogMs = watchdogMs;
  }
}

let configuredWatchdogMs = COPILOT_WATCHDOG_MS;

export function configureCopilotWatchdogForTests(ms?: number): void {
  configuredWatchdogMs = ms !== undefined && Number.isFinite(ms) && ms > 0 ? Math.floor(ms) : COPILOT_WATCHDOG_MS;
}

export function withCopilotWatchdog<T>(
  work: () => Promise<T>,
  watchdogMs = configuredWatchdogMs,
  onTimeout?: () => void,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>((_resolve, reject) => {
    timer = setTimeout(() => {
      onTimeout?.();
      reject(new CopilotWatchdogTimeoutError(watchdogMs));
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
  if (name === "AbortError" || name === "LLMAbortError" || name === "LLMTimeoutError" || name === "CopilotWatchdogError" || name === "CopilotWatchdogTimeoutError") {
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

export interface CopilotErrorClassification {
  code: string;
  title: string;
  summary: string;
  suggestion: string;
  slotName?: SlotName;
  slotLabel?: string;
  modelName?: string;
  status?: number;
  canOpenSettings?: boolean;
  retryable?: boolean;
}

export type CopilotClassifiedError = CopilotErrorClassification;

const SLOT_LABEL_KEYS: Record<SlotName, UiKey> = {
  tier1: "slot.tier1.label",
  tier2: "slot.tier2.label",
  tier3: "slot.tier3.label",
  vision: "slot.vision.label",
  table_organize: "slot.table_organize.label",
  rule_plan: "slot.rule_plan.label",
  config_optimize: "slot.config_optimize.label",
  chat: "slot.chat.label",
  data_repair: "slot.data_repair.label",
  email_translate: "slot.email_translate.label",
};

export function resolveSlotDisplayLabel(slotName: SlotName, locale: LocaleCode): string {
  return uiT(locale, SLOT_LABEL_KEYS[slotName]);
}

function httpStatusOf(err: unknown): number | null {
  if (err instanceof LLMHttpError) return err.status;
  const message = messageOf(err);
  const explicit = /HTTP\s*(\d{3})/i.exec(message);
  if (explicit !== null) {
    const parsed = Number(explicit[1]);
    if (Number.isFinite(parsed)) return parsed;
  }
  const loose = /\b(401|402|403|404|429|500|502|503|504|529)\b/.exec(message);
  if (loose !== null) {
    const parsed = Number(loose[1]);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

export function classifyCopilotError(
  err: unknown,
  locale: LocaleCode,
  fallbackContext?: { slotName?: SlotName; modelName?: string },
): CopilotErrorClassification {
  const zh = String(locale).toLowerCase().startsWith("zh");
  const name = nameOf(err);
  const message = messageOf(err);
  const httpError = err instanceof LLMHttpError ? err : undefined;
  const slotName = httpError?.slotName ?? fallbackContext?.slotName;
  const modelName = httpError?.modelName ?? fallbackContext?.modelName;
  const status = httpError?.status ?? httpStatusOf(err);
  const body = httpError?.message ?? message;
  const slotLabel = slotName === undefined ? undefined : resolveSlotDisplayLabel(slotName, locale);
  const slotInfo = slotName === undefined && modelName === undefined
    ? undefined
    : zh
      ? `调用槽位：${slotLabel ?? "未指定槽位"} · 当前模型：${modelName || "未设置"}`
      : `Task slot: ${slotLabel ?? "Unspecified slot"} · Current model: ${modelName || "(unset)"}`;
  const diagnostic = (
    classification: Omit<CopilotErrorClassification, "slotName" | "slotLabel" | "modelName" | "status">,
  ): CopilotErrorClassification => ({
    ...classification,
    ...(slotName === undefined ? {} : { slotName }),
    ...(slotLabel === undefined ? {} : { slotLabel }),
    ...(modelName === undefined ? {} : { modelName }),
    ...(status === null ? {} : { status }),
  });
  const withSlot = (base: string): string => (slotInfo === undefined ? base : `${slotInfo}${zh ? "。" : ". "}${base}`);
  const timedOut = name === "AbortError" || name === "LLMAbortError" || name === "LLMTimeoutError" || name === "CopilotWatchdogError" || name === "CopilotWatchdogTimeoutError" || err instanceof LLMTimeoutError;
  if (timedOut) {
    return diagnostic({
      code: "TIMEOUT",
      title: zh ? "响应超时" : "Response timed out",
      summary: uiT(locale, "copilot.timeoutError"),
      suggestion: withSlot(zh ? "建议缩小处理范围后重试，或改用列表顶部的手动批量选择。" : "Try a smaller scope, or use manual batch selection at the top of the list."),
    });
  }
  if (status !== null) {
    if (isModelNotFoundHttpError(status, body)) {
      return diagnostic({
        code: "HTTP_MODEL_NOT_FOUND",
        title: zh ? "模型名称不存在或不可用" : "Model name not found or unavailable",
        summary: zh ? "模型名称不存在或不可用（HTTP " + String(status) + "）" : "Model name does not exist or is unavailable (HTTP " + String(status) + ")",
        suggestion: zh
          ? `${slotInfo !== undefined ? slotInfo + "。" : ""}请点击「打开模型与密钥设置」，核对并修正该任务槽位的模型名称拼写后重试。`
          : `${slotInfo !== undefined ? slotInfo + ". " : ""}Open Models & Keys Settings, verify and fix the model name for this task slot, then retry.`,
        canOpenSettings: true,
        retryable: true,
      });
    }
    if (status === 400) {
      return diagnostic({
        code: "HTTP_BAD_REQUEST",
        title: zh ? "模型服务拒绝了请求参数" : "Request parameters rejected",
        summary: zh ? "模型服务拒绝了请求参数（HTTP 400）" : "The model service rejected the request parameters (HTTP 400)",
        suggestion: zh
          ? `${slotInfo !== undefined ? slotInfo + "。" : ""}当前接口或模型不支持部分请求参数，请打开设置核对接口地址与模型名称后重试。`
          : `${slotInfo !== undefined ? slotInfo + ". " : ""}The current endpoint or model rejected one of the request parameters. Check the endpoint URL and model name in Settings, then retry.`,
        canOpenSettings: true,
        retryable: true,
      });
    }
    if (status === 401 || status === 403) return diagnostic({ code: "HTTP_AUTH", title: zh ? "密钥无效或无权限" : "Invalid or unauthorized key", summary: zh ? "模型服务拒绝了本次请求：密钥无效、已过期或没有访问权限。" : "The model service rejected the request: the key is invalid, expired, or lacks permission.", suggestion: withSlot(zh ? "请前往「设置 → 模型与密钥」核对密钥是否正确。" : "Open Settings > Models & Keys and verify the key.") });
    if (status === 402) return diagnostic({ code: "HTTP_QUOTA", title: zh ? "账户余额或额度不足" : "Insufficient balance", summary: zh ? "模型服务返回额度不足，请检查账户余额。" : "The model service reports an insufficient quota or balance.", suggestion: withSlot(zh ? "请前往服务商后台充值或换用可用密钥。" : "Top up the provider account or switch to a usable key.") });
    if (status === 404) return diagnostic({ code: "HTTP_NOT_FOUND", title: zh ? "接口地址或模型名称不存在" : "Endpoint or model not found", summary: zh ? "请求的接口路径或模型名称不存在。" : "The requested endpoint path or model name does not exist.", suggestion: withSlot(zh ? "请前往「设置 → 模型与密钥」检查接口地址与模型名拼写。" : "Open Settings > Models & Keys and check the endpoint and model spelling.") });
    if (status === 429) return diagnostic({ code: "HTTP_RATE_LIMIT", title: zh ? "请求过于频繁" : "Rate limited", summary: zh ? "模型服务触发了限流保护。" : "The model service applied rate limiting.", suggestion: withSlot(zh ? "请稍候 10-30 秒后点击重试，或缩小处理范围。" : "Wait 10-30 seconds and retry, or reduce the scope.") });
    if (status >= 500 && status < 600) return diagnostic({ code: "HTTP_SERVER", title: zh ? "模型服务暂时繁忙" : "Model service is busy", summary: zh ? "模型云端服务暂时繁忙或异常，本地数据完好无损。" : "The model cloud service is temporarily busy or failing; local data is untouched.", suggestion: withSlot(zh ? "请稍候重试，或在设置中切换备用模型。" : "Retry shortly, or switch to a backup model in Settings.") });
  }
  if (isNetworkError(err, message) || /ECONNREFUSED|ENOTFOUND|ETIMEDOUT|proxy/i.test(message)) {
    return diagnostic({ code: "NETWORK", title: zh ? "网络连接中断" : "Network connection lost", summary: uiT(locale, "copilot.networkError"), suggestion: withSlot(zh ? "请检查网络、代理设置或接口地址后重试。" : "Check the network, proxy, or endpoint address and retry.") });
  }
  if (message === uiT(locale, "copilot.emptyReplyError") || (err instanceof StructuredParseError && /did not contain assistant content/i.test(err.message))) {
    return diagnostic({ code: "EMPTY_REPLY", title: zh ? "模型返回了空回复" : "Empty reply", summary: zh ? "模型没有返回可用的回复内容。" : "The model did not return usable reply text.", suggestion: withSlot(zh ? "请重新发送请求或换用其他模型。" : "Send the request again or switch to another model.") });
  }
  return diagnostic({ code: "GENERIC", title: zh ? "处理失败" : "Request failed", summary: zh ? "处理本次请求时出现异常，已保存的数据未受影响。" : "Something went wrong while handling the request; saved data is unaffected.", suggestion: withSlot(zh ? "请稍候重试；如果持续失败，请检查设置或切换到备用模型。" : "Retry shortly; if it keeps failing, check Settings or switch to a backup model.") });
}

export async function hasLiveSlotKey(slot: SlotName): Promise<boolean> {
  const masked = await queries.listMaskedSlots();
  const direct = masked.find((row) => row.slot === slot);
  const primary = masked.find((row) => row.slot === "tier1");
  const row = direct ?? primary;
  if (row === undefined || row.hasApiKey !== true) return false;
  return row.baseUrl.trim() !== DEMO_ENDPOINT_URL;
}