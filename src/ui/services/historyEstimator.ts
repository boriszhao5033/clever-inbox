import { cleanEmail, isSenderBlocked } from "../../index";
import type { EmailMeta, MailAdapter, RulesConfig } from "../../index";
import { WindowedAdapter } from "./windowedAdapter";

export type OrganizeRange = "7d" | "30d" | "90d" | "1y" | "all";

export interface HistoryEstimateResult {
  range: OrganizeRange;
  cutoffTs: number;
  total: number;
  normal: number;
  otp: number;
  image: number;
  blocked: number;
  cleanedChars: number;
  minTokens: number;
  maxTokens: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const TRIAGE_MIN_TOKENS = 120;
const TRIAGE_MAX_TOKENS = 320;
const VISION_MIN_TOKENS = 400;
const VISION_MAX_TOKENS = 1200;

export function computeRangeCutoffTs(range: OrganizeRange, nowMs: number = Date.now()): number {
  switch (range) {
    case "7d":
      return nowMs - 7 * DAY_MS;
    case "30d":
      return nowMs - 30 * DAY_MS;
    case "90d":
      return nowMs - 90 * DAY_MS;
    case "1y":
      return nowMs - 365 * DAY_MS;
    case "all":
      return 0;
  }
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted !== true) return;
  if (typeof DOMException !== "undefined") {
    throw new DOMException("The operation was aborted.", "AbortError");
  }
  const error = new Error("The operation was aborted.");
  error.name = "AbortError";
  throw error;
}

async function listMetas(
  adapter: MailAdapter,
  cutoffTs: number,
  accountIds: readonly string[] | null,
): Promise<EmailMeta[]> {
  if (!(adapter instanceof WindowedAdapter)) return adapter.listNew([]);
  const previousFloor = adapter.getMinTimestampFloor();
  const previousAccounts = adapter.getIncludedAccountIds();
  adapter.setMinTimestampFloor(cutoffTs);
  adapter.setIncludedAccountIds(accountIds);
  try {
    return await adapter.listNew([]);
  } finally {
    adapter.setMinTimestampFloor(previousFloor);
    adapter.setIncludedAccountIds(previousAccounts);
  }
}

export async function estimateHistoryScope(params: {
  adapter: MailAdapter;
  config: RulesConfig;
  range?: OrganizeRange;
  signal?: AbortSignal;
  nowMs?: number;
  cutoffTs?: number;
  accountIds?: readonly string[] | null;
  existingEmailIds?: ReadonlySet<string>;
}): Promise<HistoryEstimateResult> {
  const signal = params.signal;
  const range = params.range ?? "all";
  const accountIds = params.accountIds ?? null;
  const cutoffTs = params.cutoffTs !== undefined ? params.cutoffTs : computeRangeCutoffTs(range, params.nowMs);
  throwIfAborted(signal);
  const metas = await listMetas(params.adapter, cutoffTs, accountIds);
  throwIfAborted(signal);
  const accountFilter = accountIds === null ? null : new Set(accountIds);
  const blockedSenders = params.config.global.blocked_senders;
  let total = 0;
  let normal = 0;
  let otp = 0;
  let image = 0;
  let blocked = 0;
  let cleanedChars = 0;
  let minTokens = 0;
  let maxTokens = 0;

  for (const meta of metas) {
    throwIfAborted(signal);
    if (meta.receivedAt < cutoffTs) continue;
    if (accountFilter !== null && !accountFilter.has(meta.accountId)) continue;
    if (params.existingEmailIds?.has(meta.id) === true) continue;
    const raw = await params.adapter.getRaw(meta.platformMessageId ?? meta.id);
    throwIfAborted(signal);
    const cleaned = cleanEmail(raw, { blockedSenders });
    total += 1;
    if (cleaned.isBlockedSender || isSenderBlocked(raw.sender, blockedSenders)) {
      blocked += 1;
      continue;
    }
    const chars = cleaned.cleanMarkdown.length;
    cleanedChars += chars;
    if (cleaned.specialType === "otp_fasttrack") {
      otp += 1;
      continue;
    }
    if (cleaned.specialType === "image_only") {
      image += 1;
      if (params.config.global.auto_vision_for_image_only) {
        minTokens += VISION_MIN_TOKENS;
        maxTokens += VISION_MAX_TOKENS;
      }
      continue;
    }
    normal += 1;
    minTokens += TRIAGE_MIN_TOKENS + Math.floor(chars / 6);
    maxTokens += TRIAGE_MAX_TOKENS + Math.ceil(chars / 2);
  }

  return {
    range,
    cutoffTs,
    total,
    normal,
    otp,
    image,
    blocked,
    cleanedChars,
    minTokens,
    maxTokens,
  };
}
