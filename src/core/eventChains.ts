import {
  CANONICAL_EVENT_STAGES,
  sanitizeStatusLabel,
  type CanonicalEventStage,
} from "./prompts";
import type { CleverInboxStore } from "./store";
import type { EventChainRecord, EventChainSortMode, EventNodeRecord, EventNodeSource, StoredEmail } from "../types/email";
import type { RulesConfig } from "../types/config";
import { sanitizeSingleTag } from "./tagHygiene";

export const INACTIVE_CHAIN_THRESHOLD_MS = 14 * 86_400_000;
export const MAX_EVENT_CHAIN_NODES = 100;

const STAGE_URGENCY_WEIGHT: Readonly<Record<CanonicalEventStage, number>> = {
  urgent: 0,
  active: 1,
  planning: 2,
  mostly_done: 3,
  completed: 4,
};

const ZH_STAGE_LABELS: Readonly<Record<CanonicalEventStage, string>> = {
  urgent: "紧急待处理",
  active: "持续推进中",
  planning: "规划筹备中",
  mostly_done: "基本办结",
  completed: "已办结",
};

const EN_STAGE_LABELS: Readonly<Record<CanonicalEventStage, string>> = {
  urgent: "Urgent",
  active: "In Progress",
  planning: "Planning",
  mostly_done: "Mostly Done",
  completed: "Completed",
};

export function isCanonicalEventStage(value: unknown): value is CanonicalEventStage {
  return typeof value === "string" && (CANONICAL_EVENT_STAGES as readonly string[]).includes(value);
}

export function defaultStageLabel(stage: CanonicalEventStage, locale: string): string {
  return locale.trim().toLowerCase().startsWith("zh") ? ZH_STAGE_LABELS[stage] : EN_STAGE_LABELS[stage];
}

export function getStagePartitionTier(stage: CanonicalEventStage): 0 | 1 | 2 {
  if (stage === "urgent" || stage === "active" || stage === "planning") return 0;
  if (stage === "mostly_done") return 1;
  return 2;
}

export function stageUrgencyWeight(stage: CanonicalEventStage): number {
  return STAGE_URGENCY_WEIGHT[stage];
}

function compareWithinTier(
  manualRankA: number,
  activityA: number,
  stageA: CanonicalEventStage,
  manualRankB: number,
  activityB: number,
  stageB: CanonicalEventStage,
  mode: EventChainSortMode,
): number {
  if (mode === "urgency") {
    const weight = stageUrgencyWeight(stageA) - stageUrgencyWeight(stageB);
    if (weight !== 0) return weight;
    if (manualRankA !== manualRankB) return manualRankA - manualRankB;
    return activityB - activityA;
  }
  if (mode === "recent") {
    if (activityB !== activityA) return activityB - activityA;
    return manualRankA - manualRankB;
  }
  if (manualRankA !== manualRankB) return manualRankA - manualRankB;
  return activityB - activityA;
}

export function sortPartitionedChains(
  chains: readonly EventChainRecord[],
  mode: EventChainSortMode,
): EventChainRecord[] {
  return [...chains].sort((a, b) => {
    const tier = getStagePartitionTier(a.canonicalStage) - getStagePartitionTier(b.canonicalStage);
    if (tier !== 0) return tier;
    return compareWithinTier(a.manualRank, a.lastActivityAt, a.canonicalStage, b.manualRank, b.lastActivityAt, b.canonicalStage, mode);
  });
}

export function sortPartitionedProjects<T>(
  projects: readonly T[],
  resolveStage: (project: T) => CanonicalEventStage,
  mode: EventChainSortMode,
  resolveManualRank: (project: T) => number,
  resolveActivity: (project: T) => number,
): T[] {
  return [...projects].sort((a, b) => {
    const stageA = resolveStage(a);
    const stageB = resolveStage(b);
    const tier = getStagePartitionTier(stageA) - getStagePartitionTier(stageB);
    if (tier !== 0) return tier;
    return compareWithinTier(resolveManualRank(a), resolveActivity(a), stageA, resolveManualRank(b), resolveActivity(b), stageB, mode);
  });
}

export function isChainInactive14Days(chain: EventChainRecord, nowMs = Date.now()): boolean {
  if (chain.isArchived === true) return false;
  if (chain.canonicalStage !== "urgent" && chain.canonicalStage !== "active" && chain.canonicalStage !== "planning") return false;
  return nowMs - chain.lastActivityAt >= INACTIVE_CHAIN_THRESHOLD_MS;
}

export function reorderChainsInPartition(
  chains: readonly EventChainRecord[],
  chainId: string,
  direction: -1 | 1,
): EventChainRecord[] {
  const target = chains.find((chain) => chain.id === chainId);
  if (target === undefined) return [...chains];
  const tier = getStagePartitionTier(target.canonicalStage);
  const partition = chains
    .filter((chain) => getStagePartitionTier(chain.canonicalStage) === tier)
    .sort((a, b) => a.manualRank - b.manualRank || b.lastActivityAt - a.lastActivityAt);
  const index = partition.findIndex((chain) => chain.id === chainId);
  const nextIndex = index + direction;
  if (index < 0 || nextIndex < 0 || nextIndex >= partition.length) return [...chains];
  const reordered = [...partition];
  const current = reordered[index];
  const adjacent = reordered[nextIndex];
  if (current === undefined || adjacent === undefined) return [...chains];
  reordered[index] = adjacent;
  reordered[nextIndex] = current;
  const rankById = new Map(reordered.map((chain, position) => [chain.id, (position + 1) * 10] as const));
  return chains.map((chain) => {
    const rank = rankById.get(chain.id);
    return rank === undefined ? chain : { ...chain, manualRank: rank };
  });
}

export interface ProjectStatusSource {
  id: string;
  manualStage?: CanonicalEventStage | null;
  manualStatusLabel?: string;
}

export interface ProjectEffectiveStatus {
  stage: CanonicalEventStage;
  label: string;
  isManual: boolean;
}

export function computeProjectEffectiveStatus(
  project: ProjectStatusSource,
  childChains: readonly EventChainRecord[],
  locale: string,
): ProjectEffectiveStatus {
  const zh = locale.trim().toLowerCase().startsWith("zh");
  if (project.manualStage !== undefined && project.manualStage !== null) {
    const label = sanitizeStatusLabel(project.manualStatusLabel, project.manualStage, locale) ?? defaultStageLabel(project.manualStage, locale);
    return { stage: project.manualStage, label, isManual: true };
  }
  const activeChains = childChains.filter((chain) => chain.isArchived !== true);
  if (activeChains.length === 0) {
    return { stage: "planning", label: zh ? "规划筹备中" : "Planning", isManual: false };
  }
  if (activeChains.every((chain) => chain.canonicalStage === "completed")) {
    return { stage: "completed", label: zh ? "已办结" : "Completed", isManual: false };
  }
  const activeCount = activeChains.filter((chain) =>
    chain.canonicalStage === "urgent" || chain.canonicalStage === "active" || chain.canonicalStage === "planning").length;
  if (activeCount === 0) {
    return { stage: "mostly_done", label: zh ? "基本办结" : "Mostly Done", isManual: false };
  }
  const urgentCount = activeChains.filter((chain) => chain.canonicalStage === "urgent").length;
  if (urgentCount > 0) {
    if (zh) {
      const label = urgentCount >= 100 ? "多项待处理" : `${urgentCount}项待处理`;
      return { stage: "urgent", label, isManual: false };
    }
    return { stage: "urgent", label: `${urgentCount} Urgent`, isManual: false };
  }
  return { stage: "active", label: zh ? "持续推进中" : "In Progress", isManual: false };
}

const UNTRUSTED_FENCE_MARKER = /<<<\s*(?:END_)?UNTRUSTED_EMAIL_/gi;

export function neutralizeFenceMarkers(text: string): string {
  let result = text;
  for (let guard = 0; guard < 64; guard += 1) {
    const next = result.replace(UNTRUSTED_FENCE_MARKER, (match) => `< < <${match.slice(3)}`);
    if (next === result) break;
    result = next;
  }
  return result;
}

export function normalizeTopicKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^(?:(?:re|fw|fwd|回复|转发)\s*[:：]\s*)+/gi, "")
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
}

export function topicKeyFromSubject(subject: string): string {
  return normalizeTopicKey(subject) || "misc";
}

const DAY_MS = 86_400_000;

function tokenizeRelevance(input: string): string[] {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, " ")
    .split(" ")
    .map((token) => token.trim())
    .filter((token) => (/^[\u4e00-\u9fff]+$/.test(token) ? token.length >= 2 : token.length >= 3));
}

function senderRelevanceTokens(sender: string): Set<string> {
  const tokens = new Set<string>();
  const lower = sender.toLowerCase();
  const at = lower.indexOf("@");
  const local = at >= 0 ? lower.slice(0, at) : lower;
  const domain = at >= 0 ? lower.slice(at + 1) : "";
  for (const token of tokenizeRelevance(local)) tokens.add(token);
  for (const part of domain.split(".")) {
    const trimmed = part.trim();
    if (trimmed.length >= 3) tokens.add(trimmed);
  }
  return tokens;
}

const GENERIC_TOPIC_TOKENS = new Set<string>([
  "com", "edu", "org", "net", "gov", "au", "cn", "uk", "mail", "email", "noreply", "notice",
  "notification", "update", "alert", "info", "support", "service", "team", "unsw", "moodle",
  "canvas", "google", "microsoft", "amazon", "paypal", "alipay", "wechat",
  "通知", "提醒", "邮件", "确认", "更新", "系统", "服务", "平台", "账号", "消息", "资讯", "动态",
]);

const WIDE_PORTAL_ORGS = new Set<string>([
  "unsw", "moodle", "canvas", "blackboard", "google", "microsoft", "amazon", "paypal", "alipay", "wechat",
]);

/** High-distinctiveness token: drops years, numeric ids, domain suffixes and generic mail boilerplate. */
export function isSpecificChainToken(token: string): boolean {
  const trimmed = token.trim().toLowerCase();
  if (trimmed.length < 2) return false;
  if (/^\d+$/.test(trimmed)) return false;
  if (/^(?:19|20)\d{2}$/.test(trimmed)) return false;
  if (GENERIC_TOPIC_TOKENS.has(trimmed)) return false;
  return true;
}

export function isWidePortalOrg(org: string): boolean {
  return WIDE_PORTAL_ORGS.has(org.trim().toLowerCase());
}

function distinctiveTokens(text: string): string[] {
  return [...new Set(tokenizeRelevance(text))].filter(isSpecificChainToken);
}

function isTopicPrefixMerge(shorter: string, longer: string): boolean {
  if (shorter === longer) return true;
  if (!longer.startsWith(`${shorter}-`)) return false;
  return distinctiveTokens(shorter).length >= 1;
}
function estimateCatalogTokens(text: string): number {
  let cjk = 0;
  let other = 0;
  for (const char of text) {
    if (/[\u4e00-\u9fff]/.test(char)) cjk += 1;
    else other += 1;
  }
  return Math.ceil(cjk * 0.8 + other / 3.5);
}

function scoreChainRelevance(
  chain: EventChainRecord,
  batchEmails: readonly Pick<StoredEmail, "id" | "sender" | "subject">[],
  matchedProjectIds: readonly string[],
  nowMs: number,
): number {
  let score = 0;
  if (batchEmails.some((email) => chain.boundEmailIds.includes(email.id))) score += 100;
  if (chain.projectId !== null && matchedProjectIds.includes(chain.projectId)) score += 50;
  const chainTokens = new Set(tokenizeRelevance(`${chain.topicKey} ${chain.title}`));
  let senderOverlap = false;
  for (const email of batchEmails) {
    for (const token of senderRelevanceTokens(email.sender)) {
      if (chainTokens.has(token)) { senderOverlap = true; break; }
    }
    if (senderOverlap) break;
  }
  if (senderOverlap) score += 40;
  let subjectHits = 0;
  for (const email of batchEmails) {
    for (const token of tokenizeRelevance(email.subject)) {
      if (chainTokens.has(token)) subjectHits += 1;
    }
  }
  score += Math.min(45, subjectHits * 15);
  if (chain.canonicalStage === "urgent" || chain.canonicalStage === "active" || chain.canonicalStage === "planning") {
    score += 15;
  } else if (chain.canonicalStage === "mostly_done") {
    score += 8;
  } else if (chain.canonicalStage === "completed") {
    score += nowMs - chain.lastActivityAt <= 60 * DAY_MS ? 3 : -20;
  }
  const ageDays = (nowMs - chain.lastActivityAt) / DAY_MS;
  if (ageDays <= 60) score += Math.max(0, Math.round(12 * (1 - Math.max(0, ageDays) / 60)));
  return score;
}

function rankChainsByRelevance(
  chains: readonly EventChainRecord[],
  batchEmails: readonly Pick<StoredEmail, "id" | "sender" | "subject">[],
  matchedProjectIds: readonly string[],
  nowMs: number,
): EventChainRecord[] {
  return chains
    .map((chain, index) => ({ chain, index, score: scoreChainRelevance(chain, batchEmails, matchedProjectIds, nowMs) }))
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .map((entry) => entry.chain);
}

function formatChainCatalogBlock(
  chain: EventChainRecord,
  chainNodes: readonly EventNodeRecord[],
  nowMs: number,
): string[] {
  const inactive = isChainInactive14Days(chain, nowMs) ? " inactive14d" : "";
  const residual = chain.residualNote !== undefined && chain.residualNote.trim().length > 0
    ? `; residual=${neutralizeFenceMarkers(chain.residualNote.trim())}`
    : "";
  const lines = [`- ${neutralizeFenceMarkers(chain.title)} [${neutralizeFenceMarkers(chain.statusLabel)}] topic=${chain.topicKey} last=${new Date(chain.lastActivityAt).toISOString()}${inactive}${residual}`];
  const latestNodes = [...chainNodes].sort((left, right) => right.occurredAt - left.occurredAt).slice(0, 3);
  for (const node of latestNodes) {
    const offline = node.emailId === null ? " offline" : "";
    const note = node.note !== undefined && node.note.trim().length > 0 ? `: ${neutralizeFenceMarkers(node.note.trim())}` : "";
    lines.push(`  * ${new Date(node.occurredAt).toISOString()} [${node.source}${offline}] ${neutralizeFenceMarkers(node.title)}${note}`);
  }
  return lines;
}

export interface EventChainRegistrySource {
  listRegisteredChains(): readonly EventChainRecord[];
}

export interface EventChainsCatalogOptions {
  maxChains?: number;
  maxTokensBudget?: number;
  nowMs?: number;
  batchEmails?: readonly Pick<StoredEmail, "id" | "sender" | "subject">[];
  matchedProjectIds?: readonly string[];
  liveRegistry?: EventChainRegistrySource;
}

export async function buildActiveEventChainsCatalog(
  store: CleverInboxStore,
  opts?: EventChainsCatalogOptions,
): Promise<string> {
  const storedChains = await store.listEventChains({ includeArchived: false });
  const liveChains = opts?.liveRegistry?.listRegisteredChains() ?? [];
  const chains = sortPartitionedChains(mergeLiveChains(storedChains, liveChains), "manual");
  if (chains.length === 0) return "(none)";
  const limit = Math.min(25, Math.max(1, opts?.maxChains ?? 25));
  const maxTokens = Math.min(780, Math.max(100, opts?.maxTokensBudget ?? 750));
  const nowMs = opts?.nowMs ?? Date.now();
  const nodes = await store.listEventNodes();
  const nodesByChain = new Map<string, EventNodeRecord[]>();
  for (const node of nodes) {
    const bucket = nodesByChain.get(node.chainId);
    if (bucket === undefined) nodesByChain.set(node.chainId, [node]);
    else bucket.push(node);
  }
  const batchEmails = opts?.batchEmails ?? [];
  const matchedProjectIds = opts?.matchedProjectIds ?? [];
  const ranked = batchEmails.length > 0 || matchedProjectIds.length > 0
    ? rankChainsByRelevance(chains, batchEmails, matchedProjectIds, nowMs)
    : chains;
  const selected = ranked.slice(0, limit);
  const lines: string[] = [];
  let usedTokens = 0;
  for (const chain of selected) {
    const block = formatChainCatalogBlock(chain, nodesByChain.get(chain.id) ?? [], nowMs);
    const blockTokens = estimateCatalogTokens(block.join("\n"));
    if (lines.length > 0 && usedTokens + blockTokens > maxTokens) break;
    lines.push(...block);
    usedTokens += blockTokens;
    if (usedTokens >= maxTokens) break;
  }
  return lines.length > 0 ? lines.join("\n") : "(none)";
}

export async function buildStandardTagPoolHint(
  store: CleverInboxStore,
  config: RulesConfig,
  maxTags = 30,
): Promise<string> {
  const counts = new Map<string, { label: string; count: number }>();
  const bump = (raw: string): void => {
    const cleaned = sanitizeSingleTag(raw);
    if (cleaned === null) return;
    const label = cleaned.slice(0, 40);
    if (label.length === 0) return;
    const key = label.toLowerCase();
    const existing = counts.get(key);
    if (existing === undefined) counts.set(key, { label, count: 1 });
    else existing.count += 1;
  };
  for (const rule of config.rules) {
    if (rule.enabled) bump(rule.name);
  }
  const items = await store.items.toArray();
  for (const item of items) {
    const tags = item.ext["extra_tags"];
    if (!Array.isArray(tags)) continue;
    for (const tag of tags) {
      if (typeof tag === "string") bump(tag);
    }
  }
  const ranked = [...counts.values()].sort((left, right) => right.count - left.count || left.label.localeCompare(right.label));
  const selected: string[] = [];
  const seen = new Set<string>();
  let length = 0;
  for (const entry of ranked) {
    if (selected.length >= maxTags) break;
    const key = entry.label.toLowerCase();
    if (seen.has(key)) continue;
    const addition = (selected.length === 0 ? 0 : 2) + entry.label.length;
    if (length + addition > 450) break;
    selected.push(entry.label);
    seen.add(key);
    length += addition;
  }
  return selected.join(", ");
}
export interface StandaloneReportNode {
  node: EventNodeRecord;
  chain: EventChainRecord;
}

export async function listStandaloneReportNodes(
  store: CleverInboxStore,
  fromTs: number,
  toTs: number,
): Promise<StandaloneReportNode[]> {
  const chains = await store.listEventChains({ includeArchived: false });
  const chainById = new Map(chains.map((chain) => [chain.id, chain] as const));
  const nodes = await store.listEventNodes();
  const output: StandaloneReportNode[] = [];
  for (const node of nodes) {
    if (node.emailId !== null) continue;
    if (node.source !== "manual" && node.source !== "copilot") continue;
    if (node.occurredAt < fromTs || node.occurredAt > toTs) continue;
    const chain = chainById.get(node.chainId);
    if (chain === undefined) continue;
    output.push({ node, chain });
  }
  return output.sort((a, b) => a.node.occurredAt - b.node.occurredAt);
}

export type { EventNodeSource };
const FREEMAIL_DOMAINS = new Set<string>([
  "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com",
  "qq.com", "foxmail.com", "163.com", "126.com", "sina.com", "sohu.com",
  "icloud.com", "me.com", "yahoo.com", "yahoo.com.au", "aol.com", "proton.me", "protonmail.com",
  "gmx.com", "gmx.de", "mail.com", "yandex.com", "zoho.com",
]);

const GENERIC_SENDER_LABELS = new Set<string>([
  "mail", "email", "notifications", "notification", "noreply", "no-reply", "info", "news",
  "newsletter", "support", "service", "services", "hello", "team", "admin", "automated",
  "bounce", "updates", "update", "system", "postmaster", "do-not-reply", "donotreply",
]);

function senderHost(sender: string): string {
  const trimmed = sender.trim().toLowerCase();
  const at = trimmed.lastIndexOf("@");
  const host = at >= 0 ? trimmed.slice(at + 1) : "";
  return host.replace(/[^a-z0-9.-]+/g, "").replace(/^\.+|\.+$/g, "");
}

function registrableDomain(host: string): string {
  const labels = host.split(".").filter((label) => label.length > 0);
  if (labels.length <= 2) return labels.join(".");
  const last = labels[labels.length - 1] ?? "";
  const secondLast = labels[labels.length - 2] ?? "";
  if (last.length === 2 && secondLast.length <= 3) return labels.slice(-3).join(".");
  return labels.slice(-2).join(".");
}

/** Non-freemail organization token of a sender (e.g. cbdcollege, nationalcrimecheck). */
export function extractSenderOrgKey(sender: string): string | undefined {
  const host = senderHost(sender);
  if (host.length === 0) return undefined;
  if (FREEMAIL_DOMAINS.has(host) || FREEMAIL_DOMAINS.has(registrableDomain(host))) return undefined;
  const labels = host.split(".").filter((label) => label.length > 0);
  for (let index = 0; index < labels.length - 1; index += 1) {
    const token = (labels[index] ?? "").replace(/[^a-z0-9]/g, "");
    if (token.length >= 3 && !GENERIC_SENDER_LABELS.has(token)) return token;
  }
  return undefined;
}

export interface Stage2AffinityCandidate {
  email: Pick<StoredEmail, "id" | "sender" | "subject" | "receivedAt" | "specialType">;
  title?: string;
  summary?: string;
  tags?: readonly string[];
  ruleId?: string | null;
  hasTrackedFields?: boolean;
}

function chainAffinityTokens(text: string): string[] {
  return tokenizeRelevance(text);
}

function sharedAffinityCount(left: readonly string[], right: readonly string[]): number {
  const rightSet = new Set(right);
  const unique = new Set(left.filter((token) => rightSet.has(token)));
  return unique.size;
}

/**
 * Affinity key used by stage-2 packing and the serialization gate. Each key is
 * scoped to an organization plus up to two high-distinctiveness topic anchors,
 * so unrelated courses/notices from the same portal no longer serialize behind
 * one shared lock. Without an organization the topic anchor alone is used.
 */
export function stage2AffinityKey(candidate: Stage2AffinityCandidate): string {
  const org = extractSenderOrgKey(candidate.email.sender);
  const topicAnchor = distinctiveTokens(`${candidate.email.subject} ${candidate.title ?? ""}`)
    .sort()
    .slice(0, 2)
    .join("-");
  if (org !== undefined) return topicAnchor.length > 0 ? `org:${org}:${topicAnchor}` : `org:${org}`;
  return topicAnchor.length > 0 ? `subj:${topicAnchor}` : "misc";
}

const OTP_PATTERN = /(verification code|one[ -]?time (?:password|passcode|code)|\botp\b|passcode|验证码|动态码|校验码|一次性密码|登录码|短信码)/i;
const ACCOUNT_COMPROMISE_PATTERN = /(account takeover|account compromise|suspicious activity|unauthorized access|security alert|account locked|账号被盗|账号异常|账号安全|可疑登录|未经授权|安全警报|账户被盗)/i;
const PROMO_PATTERN = /(unsubscribe|\bpromo(?:tion|tional)?\b|discount|coupon|voucher|limited[ -]time|newsletter|marketing|促销|折扣|优惠券|特惠|限时|订阅|推广|广告)/i;
const RECEIPT_PATTERN = /(\breceipt\b|tax invoice|order confirmation|payment received|invoice paid|收据|已支付|付款成功|支付成功|订单已完成|交易成功)/i;
const UNSETTLED_PATTERN = /(unpaid|outstanding|payment due|pending payment|refund|dispute|待付款|未支付|欠款|纠纷|退款)/i;
const LOGIN_PATTERN = /(new sign[ -]?in|login notification|sign[ -]?in alert|new device (?:login|sign[ -]?in)|新设备登录|登录提醒|新登录)/i;
const LOGIN_FOLLOWUP_PATTERN = /(reset|confirm|verify|action required|password change|确认|验证|重置|后续|处理)/i;

/** Hard noise gate: OTP, settled receipts, promos and routine single logins never open a chain. */
export function isStage2ChainNoise(candidate: Stage2AffinityCandidate): boolean {
  const text = `${candidate.email.subject} ${candidate.title ?? ""} ${candidate.summary ?? ""} ${(candidate.tags ?? []).join(" ")}`;
  const tracked = candidate.hasTrackedFields === true || (candidate.ruleId !== null && candidate.ruleId !== undefined);
  const otpSignal = candidate.email.specialType === "otp_fasttrack" || OTP_PATTERN.test(text);
  if (otpSignal) return !ACCOUNT_COMPROMISE_PATTERN.test(text);
  if (PROMO_PATTERN.test(text) && !tracked) return true;
  if (RECEIPT_PATTERN.test(text) && !UNSETTLED_PATTERN.test(text) && !tracked) return true;
  if (LOGIN_PATTERN.test(text) && !ACCOUNT_COMPROMISE_PATTERN.test(text) && !LOGIN_FOLLOWUP_PATTERN.test(text) && !tracked) return true;
  return false;
}

export interface Stage2ChainCandidate extends Stage2AffinityCandidate {
  itemId?: string;
  topicKey?: string | null;
  chainTitle?: string | null;
  canonicalStage?: CanonicalEventStage | null;
  statusLabel?: string | null;
  residualNote?: string | null;
  occurredAt?: number;
  projectId?: string | null;
}

export interface Stage2ChainDecision {
  noise: boolean;
  topicKey: string | null;
  chainTitle: string | null;
  canonicalStage: CanonicalEventStage | null;
  statusLabel: string | null;
  residualNote: string | null;
  chainId: string | null;
}

const MATCH_GAP_MS = 45 * DAY_MS;
const COMPLETED_GAP_MS = 60 * DAY_MS;

let liveChainSeq = 0;

export interface LiveEventChainRegistrySeed {
  chains?: readonly EventChainRecord[];
  nodes?: readonly EventNodeRecord[];
}

/**
 * In-memory, concurrency-safe event-chain registry.
 *
 * - `withAffinityLock` serializes same-organization stage-2 micro-batches while
 *   unrelated organizations keep running in parallel.
 * - `withWriteLock` is the single-writer lane that normalizes `topic_key` across
 *   concurrent workers so the same affair always converges onto one chain.
 */
export class LiveEventChainRegistry implements EventChainRegistrySource {
  private readonly chainList: EventChainRecord[];
  private readonly byId = new Map<string, EventChainRecord>();
  private readonly orgByChain = new Map<string, Set<string>>();
  private readonly affinityTails = new Map<string, Promise<void>>();
  private readonly nodes: EventNodeRecord[];
  private readonly nodeCountByChain = new Map<string, number>();
  private writeTail: Promise<void> = Promise.resolve();

  constructor(seed?: LiveEventChainRegistrySeed) {
    this.chainList = [...(seed?.chains ?? [])];
    this.nodes = [...(seed?.nodes ?? [])];
    for (const chain of this.chainList) {
      this.byId.set(chain.id, chain);
      this.orgByChain.set(chain.id, new Set<string>());
    }
    for (const node of this.nodes) {
      this.nodeCountByChain.set(node.chainId, (this.nodeCountByChain.get(node.chainId) ?? 0) + 1);
    }
  }

  static async load(store: Pick<CleverInboxStore, "listEventChains" | "listEventNodes">): Promise<LiveEventChainRegistry> {
    const [chains, nodes] = await Promise.all([
      store.listEventChains({ includeArchived: false }),
      store.listEventNodes(),
    ]);
    return new LiveEventChainRegistry({ chains, nodes });
  }

  listRegisteredChains(): readonly EventChainRecord[] {
    return this.chainList;
  }

  listRegisteredNodes(): readonly EventNodeRecord[] {
    return this.nodes;
  }

  withAffinityLock<T>(keys: readonly string[], fn: () => Promise<T>): Promise<T> {
    const normalized = [...new Set(keys.map((key) => key.trim()).filter((key) => key.length > 0))].sort();
    if (normalized.length === 0) return fn();
    const previous = Promise.all(
      normalized.map((key) => this.affinityTails.get(key) ?? Promise.resolve()),
    ).then(() => undefined);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    for (const key of normalized) this.affinityTails.set(key, gate);
    return previous.then(fn).finally(() => {
      for (const key of normalized) {
        if (this.affinityTails.get(key) === gate) this.affinityTails.delete(key);
      }
      release();
    });
  }

  withWriteLock<T>(fn: () => T | Promise<T>): Promise<T> {
    const run = this.writeTail.then(fn, fn);
    this.writeTail = run.then(() => undefined, () => undefined);
    return run;
  }

  resolveAndRegisterStage2Output(candidate: Stage2ChainCandidate): Stage2ChainDecision {
    const nullDecision = (noise: boolean): Stage2ChainDecision => ({
      noise, topicKey: null, chainTitle: null, canonicalStage: null, statusLabel: null, residualNote: null, chainId: null,
    });
    if (isStage2ChainNoise(candidate)) return nullDecision(true);
    const rawTopic = typeof candidate.topicKey === "string" ? candidate.topicKey.trim() : "";
    if (rawTopic.length === 0) return nullDecision(false);
    const normalized = normalizeTopicKey(rawTopic);
    if (normalized.length === 0) return nullDecision(false);
    const occurredAt = typeof candidate.occurredAt === "number" && Number.isFinite(candidate.occurredAt)
      ? candidate.occurredAt
      : candidate.email.receivedAt;
    const matched = this.findMatchingChain(candidate, normalized, occurredAt);
    if (matched !== undefined) {
      const alreadyHasEmail = this.nodes.some((node) => node.chainId === matched.id && node.emailId === candidate.email.id);
      if (!alreadyHasEmail && (this.nodeCountByChain.get(matched.id) ?? 0) >= MAX_EVENT_CHAIN_NODES) {
        return {
          noise: false,
          topicKey: matched.topicKey,
          chainTitle: matched.title,
          canonicalStage: matched.canonicalStage,
          statusLabel: matched.statusLabel,
          residualNote: matched.residualNote ?? null,
          chainId: null,
        };
      }
      this.attachToChain(matched, candidate, occurredAt);
      return {
        noise: false,
        topicKey: matched.topicKey,
        chainTitle: candidate.chainTitle ?? matched.title,
        canonicalStage: candidate.canonicalStage ?? matched.canonicalStage,
        statusLabel: candidate.statusLabel ?? matched.statusLabel,
        residualNote: candidate.residualNote ?? matched.residualNote ?? null,
        chainId: matched.id,
      };
    }
    const created = this.createChain(candidate, normalized, occurredAt);
    return {
      noise: false,
      topicKey: created.topicKey,
      chainTitle: created.title,
      canonicalStage: created.canonicalStage,
      statusLabel: created.statusLabel,
      residualNote: created.residualNote ?? null,
      chainId: created.id,
    };
  }

  private boundaryOk(candidate: Stage2ChainCandidate, chain: EventChainRecord, occurredAt: number): boolean {
    if (candidate.projectId !== null && candidate.projectId !== undefined && chain.projectId !== null && chain.projectId !== candidate.projectId) {
      return false;
    }
    if (chain.canonicalStage === "completed" && occurredAt - chain.lastActivityAt > COMPLETED_GAP_MS) return false;
    return true;
  }

  private chainMatchesOrg(chain: EventChainRecord, org: string): boolean {
    if (this.orgByChain.get(chain.id)?.has(org) === true) return true;
    const tokens = chainAffinityTokens(`${chain.topicKey} ${chain.title}`);
    return tokens.some((token) => token === org
      || (org.length >= 4 && token.startsWith(org))
      || (token.length >= 4 && org.startsWith(token)));
  }

  private findMatchingChain(
    candidate: Stage2ChainCandidate,
    normalized: string,
    occurredAt: number,
  ): EventChainRecord | undefined {
    for (const chain of this.chainList) {
      if (!this.boundaryOk(candidate, chain, occurredAt)) continue;
      if (chain.topicKey === normalized) return chain;
    }
    const candidateTokens = distinctiveTokens(`${normalized} ${candidate.chainTitle ?? candidate.title ?? ""}`);
    for (const chain of this.chainList) {
      if (!this.boundaryOk(candidate, chain, occurredAt)) continue;
      const chainTokens = distinctiveTokens(`${chain.topicKey} ${chain.title}`);
      if (sharedAffinityCount(candidateTokens, chainTokens) >= 2) return chain;
    }
    for (const chain of this.chainList) {
      if (!this.boundaryOk(candidate, chain, occurredAt)) continue;
      const left = normalized;
      const right = chain.topicKey;
      if (left.length >= 5 && right.length >= 5) {
        const shorter = left.length <= right.length ? left : right;
        const longer = left.length <= right.length ? right : left;
        if (isTopicPrefixMerge(shorter, longer)) return chain;
      }
    }
    const org = extractSenderOrgKey(candidate.email.sender);
    if (org !== undefined) {
      const candidateDistinct = new Set(distinctiveTokens(`${normalized} ${candidate.chainTitle ?? candidate.title ?? ""} ${candidate.email.subject}`));
      const widePortal = isWidePortalOrg(org);
      for (const chain of this.chainList) {
        if (!this.boundaryOk(candidate, chain, occurredAt)) continue;
        if (Math.abs(occurredAt - chain.lastActivityAt) > MATCH_GAP_MS) continue;
        if (!this.chainMatchesOrg(chain, org)) continue;
        const shared = sharedAffinityCount([...candidateDistinct], distinctiveTokens(`${chain.topicKey} ${chain.title}`));
        const shorterTopic = normalized.length <= chain.topicKey.length ? normalized : chain.topicKey;
        const longerTopic = normalized.length <= chain.topicKey.length ? chain.topicKey : normalized;
        const topicPrefix = shorterTopic.length >= 5 && longerTopic.length >= 5
          && isTopicPrefixMerge(shorterTopic, longerTopic);
        if (topicPrefix || shared >= (widePortal ? 2 : 1)) return chain;
      }
    }
    return undefined;
  }

  private rememberOrg(chainId: string, org: string | undefined): void {
    if (org === undefined) return;
    const set = this.orgByChain.get(chainId) ?? new Set<string>();
    set.add(org);
    this.orgByChain.set(chainId, set);
  }

  private appendNode(chain: EventChainRecord, candidate: Stage2ChainCandidate, occurredAt: number): void {
    if ((this.nodeCountByChain.get(chain.id) ?? 0) >= MAX_EVENT_CHAIN_NODES) return;
    liveChainSeq += 1;
    this.nodes.push({
      id: `live_node_${Date.now()}_${liveChainSeq}`,
      chainId: chain.id,
      emailId: candidate.email.id,
      itemId: candidate.itemId ?? null,
      source: "email",
      title: candidate.title ?? candidate.email.subject,
      note: candidate.summary !== undefined && candidate.summary.trim().length > 0 ? candidate.summary.trim() : undefined,
      occurredAt,
      stageAfter: candidate.canonicalStage ?? undefined,
      statusLabelAfter: candidate.statusLabel ?? undefined,
      residualNoteAfter: candidate.residualNote ?? undefined,
      createdAt: Date.now(),
    });
    this.nodeCountByChain.set(chain.id, (this.nodeCountByChain.get(chain.id) ?? 0) + 1);
  }

  private attachToChain(chain: EventChainRecord, candidate: Stage2ChainCandidate, occurredAt: number): void {
    if (!chain.boundEmailIds.includes(candidate.email.id)) chain.boundEmailIds.push(candidate.email.id);
    chain.unboundEmailIds = chain.unboundEmailIds.filter((id) => id !== candidate.email.id);
    if (occurredAt > chain.lastActivityAt) chain.lastActivityAt = occurredAt;
    this.rememberOrg(chain.id, extractSenderOrgKey(candidate.email.sender));
    if (candidate.canonicalStage !== null && candidate.canonicalStage !== undefined && chain.statusManualOverride !== true) {
      chain.canonicalStage = candidate.canonicalStage;
      if (candidate.statusLabel !== null && candidate.statusLabel !== undefined) chain.statusLabel = candidate.statusLabel;
      if (candidate.residualNote !== null && candidate.residualNote !== undefined) chain.residualNote = candidate.residualNote;
    }
    chain.updatedAt = Date.now();
    this.appendNode(chain, candidate, occurredAt);
  }

  private createChain(candidate: Stage2ChainCandidate, topicKey: string, occurredAt: number): EventChainRecord {
    liveChainSeq += 1;
    const now = Date.now();
    const stage: CanonicalEventStage = candidate.canonicalStage ?? "active";
    const statusLabel = candidate.statusLabel ?? defaultStageLabel(stage, "en-US");
    const chain: EventChainRecord = {
      id: `chain_live_${now}_${liveChainSeq}`,
      topicKey,
      title: (candidate.chainTitle ?? candidate.title ?? candidate.email.subject).trim() || topicKey,
      projectId: candidate.projectId ?? null,
      canonicalStage: stage,
      statusLabel,
      residualNote: candidate.residualNote ?? undefined,
      manualRank: 0,
      boundEmailIds: [candidate.email.id],
      unboundEmailIds: [],
      lastActivityAt: occurredAt,
      createdAt: now,
      updatedAt: now,
    };
    this.chainList.push(chain);
    this.byId.set(chain.id, chain);
    this.rememberOrg(chain.id, extractSenderOrgKey(candidate.email.sender));
    this.appendNode(chain, candidate, occurredAt);
    return chain;
  }
}

function mergeLiveChains(
  stored: readonly EventChainRecord[],
  live: readonly EventChainRecord[],
): EventChainRecord[] {
  if (live.length === 0) return [...stored];
  const byId = new Map(stored.map((chain) => [chain.id, chain] as const));
  const byTopic = new Map(stored.map((chain) => [chain.topicKey, chain] as const));
  const output = [...stored];
  for (const chain of live) {
    if (chain.isArchived === true) continue;
    const sameId = byId.get(chain.id);
    if (sameId !== undefined) {
      const index = output.findIndex((entry) => entry.id === chain.id);
      if (index >= 0) output[index] = chain;
      continue;
    }
    const sameTopic = byTopic.get(chain.topicKey);
    if (sameTopic !== undefined) {
      const index = output.findIndex((entry) => entry.id === sameTopic.id);
      if (index >= 0) output[index] = chain;
      byId.set(chain.id, chain);
      byTopic.set(chain.topicKey, chain);
      continue;
    }
    output.push(chain);
    byId.set(chain.id, chain);
    byTopic.set(chain.topicKey, chain);
  }
  return output;
}

/* ------------------------------------------------------------------ */
/* Phase 5.11 — lock-free Map-Reduce candidate chain merger           */
/* ------------------------------------------------------------------ */

export interface CandidateEventChain {
  topicKey: string;
  chainTitle: string;
  canonicalStage: CanonicalEventStage;
  statusLabel: string;
  residualNote?: string | null;
  threadRootKey?: string;
  sender?: string;
  senderDomain?: string;
  emailId?: string;
  itemId?: string | null;
  occurredAt: number;
  projectId?: string | null;
  source?: EventNodeSource;
  isManualChain?: boolean;
}

export interface ReduceCandidateEventChainsOptions {
  nowMs?: number;
  maxNodes?: number;
}

function reduceTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, " ")
    .split(" ")
    .map((token) => token.trim())
    .filter((token) => token.length >= 2);
}

function reduceSharedTokens(left: readonly string[], right: readonly string[]): number {
  const rightSet = new Set(right);
  return new Set(left.filter((token) => rightSet.has(token))).size;
}

function reducePrefixMerge(left: string, right: string): boolean {
  if (left === right) return true;
  const shorter = left.length <= right.length ? left : right;
  const longer = left.length <= right.length ? right : left;
  return shorter.length >= 5 && longer.startsWith(`${shorter}-`);
}

function reduceSenderDomain(sender: string | undefined): string {
  if (sender === undefined) return "";
  const normalized = sender.toLowerCase();
  const at = normalized.lastIndexOf("@");
  const host = at >= 0 ? normalized.slice(at + 1) : normalized;
  const labels = host.replace(/[^a-z0-9.-]+/g, "").split(".").filter((label) => label.length > 0);
  return labels.length <= 2 ? labels.join(".") : labels.slice(-2).join(".");
}

function reduceStableHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

interface ReduceGroup {
  topicKey: string;
  title: string;
  stage: CanonicalEventStage;
  statusLabel: string;
  residualNote?: string;
  threadRootKey: string;
  domain: string;
  projectId: string | null;
  tokens: string[];
  emailIds: string[];
  times: number[];
  firstAt: number;
  lastAt: number;
  isManual: boolean;
}

function candidateIsNoise(candidate: CandidateEventChain): boolean {
  const text = `${candidate.chainTitle} ${candidate.topicKey} ${candidate.statusLabel} ${candidate.residualNote ?? ""}`;
  const otpSignal = OTP_PATTERN.test(text);
  if (otpSignal) return !ACCOUNT_COMPROMISE_PATTERN.test(text);
  if (PROMO_PATTERN.test(text)) return true;
  if (RECEIPT_PATTERN.test(text) && !UNSETTLED_PATTERN.test(text)) return true;
  if (LOGIN_PATTERN.test(text) && !ACCOUNT_COMPROMISE_PATTERN.test(text) && !LOGIN_FOLLOWUP_PATTERN.test(text)) return true;
  return false;
}

function groupsMatch(group: ReduceGroup, topicKey: string, threadRootKey: string, domain: string, tokens: readonly string[], occurredAt: number): boolean {
  if (threadRootKey.length > 0 && group.threadRootKey.length > 0 && threadRootKey === group.threadRootKey) return true;
  if (group.topicKey === topicKey) return true;
  const withinSpan = Math.abs(occurredAt - group.lastAt) <= MATCH_GAP_MS;
  if (!withinSpan) return false;
  if (reducePrefixMerge(group.topicKey, topicKey)) return true;
  if (domain.length > 0 && domain === group.domain) {
    if (reduceSharedTokens(group.tokens, tokens) >= 1) return true;
  }
  return false;
}

/**
 * One-shot global reduce at the end of a batch. Merges concurrent same-affair
 * candidates (RFC 5322 thread-root, shared sender domain, topic-token overlap and
 * start/end span) into canonical chains, enforces the node cap, keeps bound
 * emails time-ascending, and drops receipt / OTP / single-login noise chains.
 */
export function reduceCandidateEventChains(
  candidates: readonly CandidateEventChain[],
  opts?: ReduceCandidateEventChainsOptions,
): EventChainRecord[] {
  const nowMs = opts?.nowMs ?? Date.now();
  const maxNodes = Math.min(MAX_EVENT_CHAIN_NODES, Math.max(1, opts?.maxNodes ?? MAX_EVENT_CHAIN_NODES));
  const sorted = [...candidates].sort((left, right) => left.occurredAt - right.occurredAt);
  const groups: ReduceGroup[] = [];
  for (const candidate of sorted) {
    if (candidate.isManualChain !== true && candidateIsNoise(candidate)) continue;
    const topicKey = normalizeTopicKey(candidate.topicKey || candidate.chainTitle);
    if (topicKey.length === 0) continue;
    const title = candidate.chainTitle.trim() || topicKey;
    const threadRootKey = (candidate.threadRootKey ?? "").trim().toLowerCase();
    const domain = (candidate.senderDomain ?? reduceSenderDomain(candidate.sender)).toLowerCase();
    const tokens = [...new Set(reduceTokens(`${topicKey} ${title}`))];
    const occurredAt = Number.isFinite(candidate.occurredAt) ? candidate.occurredAt : nowMs;
    const existing = groups.find((group) => groupsMatch(group, topicKey, threadRootKey, domain, tokens, occurredAt));
    const emailId = candidate.emailId ?? "";
    if (existing !== undefined) {
      if (candidate.isManualChain === true) existing.isManual = true;
      existing.lastAt = Math.max(existing.lastAt, occurredAt);
      existing.firstAt = Math.min(existing.firstAt, occurredAt);
      if (emailId.length > 0 && !existing.emailIds.includes(emailId)) existing.emailIds.push(emailId);
      existing.times.push(occurredAt);
      if (candidate.canonicalStage !== "completed" && existing.stage === "completed") existing.stage = candidate.canonicalStage;
      if (candidate.statusLabel.trim().length > 0) existing.statusLabel = candidate.statusLabel.trim();
      if (candidate.residualNote !== null && candidate.residualNote !== undefined && candidate.residualNote.trim().length > 0) {
        existing.residualNote = candidate.residualNote.trim();
      }
      if (existing.threadRootKey.length === 0) existing.threadRootKey = threadRootKey;
      continue;
    }
    groups.push({
      topicKey,
      title,
      stage: candidate.canonicalStage,
      statusLabel: candidate.statusLabel.trim() || defaultStageLabel(candidate.canonicalStage, "en-US"),
      residualNote: candidate.residualNote !== null && candidate.residualNote !== undefined && candidate.residualNote.trim().length > 0
        ? candidate.residualNote.trim()
        : undefined,
      threadRootKey,
      domain,
      projectId: candidate.projectId ?? null,
      tokens,
      emailIds: emailId.length > 0 ? [emailId] : [],
      times: [occurredAt],
      firstAt: occurredAt,
      lastAt: occurredAt,
      isManual: candidate.isManualChain === true,
    });
  }
  const chains: EventChainRecord[] = [];
  for (const group of groups) {
    const orderedEmails = group.emailIds.slice(0, maxNodes);
    const timeAscending = [...group.times].sort((left, right) => left - right);
    const lastActivityAt = timeAscending.length > 0 ? (timeAscending[timeAscending.length - 1] ?? group.lastAt) : group.lastAt;
    const idBase = `${group.projectId ?? "standalone"}::${group.topicKey}::${group.threadRootKey}`;
    chains.push({
      id: `chain_reduced_${reduceStableHash(idBase)}`,
      topicKey: group.topicKey,
      title: group.title,
      projectId: group.projectId,
      canonicalStage: group.stage,
      statusLabel: group.statusLabel,
      residualNote: group.residualNote,
      manualRank: 0,
      boundEmailIds: orderedEmails,
      unboundEmailIds: [],
      lastActivityAt,
      createdAt: Math.min(group.firstAt, nowMs),
      updatedAt: nowMs,
      ...(group.isManual ? { isManualChain: true } : {}),
    });
  }
  return chains.sort((left, right) => left.lastActivityAt - right.lastActivityAt);
}