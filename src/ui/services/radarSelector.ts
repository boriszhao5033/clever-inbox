import { normalizeTopicKey } from "../../index";
import type { EventChainRecord, EventNodeRecord, ExtractedItem, Rule, StoredEmail } from "../../index";

const CODE_KEYS = ["otp_or_ref", "assignment_code", "reference", "query_code"] as const;
const DUE_KEYS = ["due_date", "deadline"] as const;
const OTP_TTL_MS = 15 * 60_000;
const SECURITY_KEYWORDS = [
  "security", "breach", "abnormal login", "suspicious login", "password reset",
  "安全", "异常登录", "盗号", "风险", "身份验证失败", "账号异常",
];

export const HOME_RADAR_DISPLAY_LIMIT = 6;

export interface RadarCardDigest {
  itemId: string;
  emailId: string;
  title: string;
  deadline: string;
  priority: number;
  sender: string;
}

export interface RadarResolvedEntry {
  itemId: string;
  emailId: string;
  item: ExtractedItem;
  email: StoredEmail;
  title: string;
  sender: string;
  deadline: string;
  priority: number;
  otp: boolean;
  code: string;
  due: string;
  dismissed: boolean;
}

export interface SelectRadarInput {
  emails: readonly StoredEmail[];
  effectiveItems: readonly ExtractedItem[];
  rules: readonly Rule[];
  dismissedIds?: Iterable<string>;
  eventChains?: readonly EventChainRecord[];
  eventNodes?: readonly EventNodeRecord[];
  nowMs?: number;
  limit?: number;
  includeDismissed?: boolean;
}

function textOf(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number") return String(value);
  return "";
}

function isOtpRadarItem(email: StoredEmail, item: ExtractedItem): boolean {
  if (email.specialType === "otp_fasttrack") return true;
  if (textOf(email.otpCode).length > 0) return true;
  if (typeof item.fields["otp_or_ref"] === "string" && item.fields["otp_or_ref"].trim().length > 0) return true;
  const haystack = (item.title + " " + item.summary).toLowerCase();
  const looksLikeOtp = /验证码|verification code|one-time code|one time code|\botp\b/.test(haystack);
  if (!looksLikeOtp) return false;
  return !SECURITY_KEYWORDS.some((keyword) => haystack.includes(keyword.toLowerCase()));
}

export function isExpiredOtpRadarItem(email: StoredEmail, item: ExtractedItem, nowMs: number): boolean {
  if (!isOtpRadarItem(email, item)) return false;
  return nowMs - email.receivedAt > OTP_TTL_MS;
}

function stageOfItem(item: ExtractedItem): string | null {
  const stage = item.ext["canonical_stage"];
  return typeof stage === "string" ? stage : null;
}

function isSettledStage(stage: string | null): boolean {
  return stage === "mostly_done" || stage === "completed";
}

function topicOf(item: ExtractedItem): string {
  const raw = item.ext["topic_key"];
  return typeof raw === "string" ? normalizeTopicKey(raw) : "";
}

export function isResolvedByEventChain(
  email: StoredEmail,
  item: ExtractedItem,
  allItems: readonly ExtractedItem[],
  chains: readonly EventChainRecord[],
  nodes?: readonly EventNodeRecord[],
): boolean {
  const topicKey = topicOf(item);
  for (const chain of chains) {
    if (chain.isArchived === true) continue;
    const linkedByEmail = chain.boundEmailIds.includes(email.id)
      || (nodes !== undefined && nodes.some((node) => node.chainId === chain.id && node.emailId === email.id));
    const linkedByTopic = topicKey.length > 0 && normalizeTopicKey(chain.topicKey) === topicKey;
    if ((linkedByEmail || linkedByTopic) && isSettledStage(chain.canonicalStage)) return true;
  }
  if (isSettledStage(stageOfItem(item))) return true;
  if (topicKey.length > 0) {
    const sameTopic = allItems.filter((entry) => topicOf(entry) === topicKey);
    if (sameTopic.length > 0) {
      const latest = [...sameTopic].sort((left, right) => right.receivedAt - left.receivedAt)[0];
      if (latest !== undefined && isSettledStage(stageOfItem(latest))) return true;
    }
  }
  return false;
}

function codeFor(email: StoredEmail, item: ExtractedItem): string {
  const otp = textOf(email.otpCode);
  if (otp.length > 0) return otp;
  for (const key of CODE_KEYS) {
    const value = textOf(item.fields[key]);
    if (value.length > 0 && item.verifyMap[key] === "verified") return value;
  }
  return "";
}

function dueFor(item: ExtractedItem): string {
  const direct = textOf(item.deadline);
  if (direct.length > 0) return direct;
  for (const key of DUE_KEYS) {
    const value = textOf(item.fields[key]);
    if (value.length > 0) return value;
  }
  return "";
}

function rankOf(entry: RadarResolvedEntry): number {
  return (entry.otp ? 4 : 0) + (entry.code.length > 0 ? 2 : 0) + (entry.due.length > 0 ? 1 : 0);
}

export function selectRadarEntries(input: SelectRadarInput): RadarResolvedEntry[] {
  const nowMs = input.nowMs ?? Date.now();
  const includeDismissed = input.includeDismissed === true;
  const emailById = new Map<string, StoredEmail>();
  for (const entry of input.emails) emailById.set(entry.id, entry);
  const highRuleIds = new Set<string>();
  for (const rule of input.rules) {
    if (rule.priority === "high") highRuleIds.add(rule.id);
  }
  const dismissedSet = new Set(input.dismissedIds ?? []);
  const eventChains = input.eventChains ?? [];
  const eventNodes = input.eventNodes ?? [];
  const settledChainIds = new Set<string>();
  const settledChainEmailIds = new Set<string>();
  const settledChainTopics = new Set<string>();
  for (const chain of eventChains) {
    if (chain.isArchived === true) continue;
    if (!isSettledStage(chain.canonicalStage)) continue;
    settledChainIds.add(chain.id);
    for (const emailId of chain.boundEmailIds) settledChainEmailIds.add(emailId);
    const topic = normalizeTopicKey(chain.topicKey);
    if (topic.length > 0) settledChainTopics.add(topic);
  }
  for (const node of eventNodes) {
    if (node.emailId === null) continue;
    if (!settledChainIds.has(node.chainId)) continue;
    settledChainEmailIds.add(node.emailId);
  }
  const latestItemByTopic = new Map<string, ExtractedItem>();
  for (const item of input.effectiveItems) {
    const topic = topicOf(item);
    if (topic.length === 0) continue;
    const existing = latestItemByTopic.get(topic);
    if (existing === undefined || item.receivedAt > existing.receivedAt) latestItemByTopic.set(topic, item);
  }
  const settledLatestTopics = new Set<string>();
  for (const [topic, item] of latestItemByTopic) {
    if (isSettledStage(stageOfItem(item))) settledLatestTopics.add(topic);
  }
  const entries: RadarResolvedEntry[] = [];
  for (const item of input.effectiveItems) {
    if (item.isIgnored) continue;
    const email = emailById.get(item.emailId);
    if (email === undefined || email.isIgnored) continue;
    const dismissed = item.radarAcknowledged === true
      || email.radarAcknowledged === true
      || dismissedSet.has(email.id)
      || dismissedSet.has(item.id);
    if (dismissed && !includeDismissed) continue;
    if (isExpiredOtpRadarItem(email, item, nowMs)) continue;
    const topic = topicOf(item);
    const resolved = settledChainEmailIds.has(email.id)
      || isSettledStage(stageOfItem(item))
      || (topic.length > 0 && (settledChainTopics.has(topic) || settledLatestTopics.has(topic)));
    if (resolved) continue;
    const otp = email.specialType === "otp_fasttrack" || textOf(email.otpCode).length > 0;
    const code = codeFor(email, item);
    const due = dueFor(item);
    const urgent = item.importanceScore >= 8 || (item.ruleId !== null && highRuleIds.has(item.ruleId));
    if (!otp && !urgent && code.length === 0 && due.length === 0) continue;
    entries.push({
      itemId: item.id,
      emailId: email.id,
      item,
      email,
      title: item.title || email.subject,
      sender: email.sender,
      deadline: due,
      priority: item.importanceScore,
      otp,
      code,
      due,
      dismissed,
    });
  }
  entries.sort((left, right) => rankOf(right) - rankOf(left) || right.item.receivedAt - left.item.receivedAt);
  const limit = input.limit;
  return limit !== undefined && Number.isFinite(limit) && limit >= 0 ? entries.slice(0, limit) : entries;
}

export function selectActiveRadarCards(input: SelectRadarInput): RadarResolvedEntry[] {
  return selectRadarEntries({ ...input, includeDismissed: false });
}

const SIX_MONTHS_MS = 180 * 86_400_000;

export function parseRadarDeadlineTs(entry: Pick<RadarResolvedEntry, "due" | "item">): number | null {
  const inlineTs = entry.item.ext["deadlineTs"];
  if (typeof inlineTs === "number" && Number.isFinite(inlineTs)) return inlineTs;
  const due = entry.due.trim();
  if (due.length === 0) return null;
  const dateMatch = due.match(/(\d{4})\s*[-/.\u5e74]\s*(\d{1,2})\s*[-/.\u6708]\s*(\d{1,2})/);
  if (dateMatch !== null) {
    const yearText = dateMatch[1];
    const monthText = dateMatch[2];
    const dayText = dateMatch[3];
    if (yearText === undefined || monthText === undefined || dayText === undefined) return null;
    const year = Number(yearText);
    const month = Number(monthText);
    const day = Number(dayText);
    const timeMatch = due.match(/(\d{1,2}):(\d{2})/);
    const hourText = timeMatch === null ? undefined : timeMatch[1];
    const minuteText = timeMatch === null ? undefined : timeMatch[2];
    const ts = hourText !== undefined && minuteText !== undefined
      ? new Date(year, month - 1, day, Number(hourText), Number(minuteText), 0, 0).getTime()
      : new Date(year, month - 1, day, 23, 59, 59, 999).getTime();
    return Number.isFinite(ts) ? ts : null;
  }
  if (/\b20\d{2}\b/.test(due)) {
    const parsed = Date.parse(due);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

export function isStale6mRadarEntry(entry: RadarResolvedEntry, nowMs: number = Date.now()): boolean {
  const receivedAt = entry.item.receivedAt > 0 ? entry.item.receivedAt : entry.email.receivedAt;
  if (receivedAt >= nowMs - SIX_MONTHS_MS) return false;
  const deadlineTs = parseRadarDeadlineTs(entry);
  if (deadlineTs !== null && deadlineTs > nowMs) return false;
  return true;
}