import {
  CANONICAL_EVENT_STAGES,
  buildDeterministicBlufSummary,
  defaultStageLabel,
  isCanonicalEventStage,
  neutralizeFenceMarkers,
  normalizeTopicKey,
  sanitizeStatusLabel,
  stripMetaNarrativeShell,
  topicKeyFromSubject,
} from "../../index";
import type {
  CanonicalEventStage,
  CleverInboxStore,
  EventChainGenerationMode,
  EventChainRecord,
  EventChainSortMode,
  EventChainSuppressionRecord,
  EventNodeRecord,
  ExtractedItem,
  StoredEmail,
} from "../../index";
import { EventChainNodeLimitError, MAX_EVENT_CHAIN_NODES } from "../../index";
import { getOverridesSnapshot, mergeEmailItemsWithOverride } from "../state/manualOverrideStore";
import { didProjectsHydrationFail, getProjectsSnapshot, projectActions, resolveProjectEmails, type TrackedProject } from "../state/projectStore";
import { healOrphanChainProjectIds } from "./orphanSelfHealService";
import { store as runtimeStore } from "./runtime";

const FIFTEEN_MINUTES_MS = 15 * 60_000;
const DAY_MS = 86_400_000;
const SIXTY_DAYS_MS = 60 * DAY_MS;
const FORTY_FIVE_DAYS_MS = 45 * DAY_MS;

function nf(value: string | undefined): string | undefined {
  return value === undefined ? undefined : neutralizeFenceMarkers(value);
}

export interface ReconcileEventChainsOptions {
  projects?: readonly TrackedProject[];
  outputLanguage?: string;
  nowMs?: number;
  mode?: EventChainGenerationMode;
  preloadedEmails?: readonly StoredEmail[];
  preloadedItems?: readonly ExtractedItem[];
  onHeartbeat?: () => void;
}

export interface ReconcileEventChainsResult {
  chainCount: number;
  nodeCount: number;
}

interface Candidate {
  email: StoredEmail;
  item: ExtractedItem;
  topicKey: string;
  hasExplicitTopic: boolean;
  senderOrgKey: string | undefined;
  projectId: string | null;
  stage: CanonicalEventStage;
  explicitStage: CanonicalEventStage | undefined;
  statusLabel: string;
  residualNote: string | undefined;
  chainTitle: string;
  nodeTitle: string;
  occurredAt: number;
}

function randomSuffix(): string {
  return Math.random().toString(36).slice(2, 8);
}

function chainKey(projectId: string | null, topicKey: string): string {
  return `${projectId ?? "__free__"}::${topicKey}`;
}

function latestBy<T extends { occurredAt: number }>(entries: readonly T[]): T | undefined {
  let latest: T | undefined;
  for (const entry of entries) {
    if (latest === undefined || entry.occurredAt > latest.occurredAt) latest = entry;
  }
  return latest;
}

function inferStage(email: StoredEmail, item: ExtractedItem, nowMs: number): CanonicalEventStage {
  const extStage = item.ext["canonical_stage"];
  if (isCanonicalEventStage(extStage)) return extStage;
  const otpExpired = email.specialType === "otp_fasttrack" && nowMs - email.receivedAt > FIFTEEN_MINUTES_MS;
  if (item.importanceScore >= 8 && !otpExpired) return "urgent";
  const deadline = typeof item.deadline === "string" ? item.deadline.trim() : "";
  if (deadline.length > 0 || item.importanceScore >= 6) return "active";
  return "completed";
}

function extString(ext: Record<string, unknown>, key: string): string | undefined {
  const value = ext[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function resolveExplicitStage(item: ExtractedItem): CanonicalEventStage | undefined {
  const value = item.ext["canonical_stage"];
  return isCanonicalEventStage(value) ? value : undefined;
}

function normalizeTitleKey(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function resolveCandidateChainTitle(email: StoredEmail, item: ExtractedItem): string {
  return extString(item.ext, "chain_title") ?? (item.title.trim() || email.subject.trim());
}

function resolveCandidateNodeTitle(email: StoredEmail, item: ExtractedItem, chainTitle: string, chainTitleExt: string | undefined): string {
  const itemTitle = item.title.trim();
  const itemKey = normalizeTitleKey(itemTitle);
  const differsFromChain = itemTitle.length > 0 && itemKey !== normalizeTitleKey(chainTitle);
  const differsFromExt = chainTitleExt === undefined || itemKey !== normalizeTitleKey(chainTitleExt);
  if (differsFromChain && differsFromExt) return itemTitle;
  return email.subject.trim() || itemTitle || "Email update";
}
const PROGRESS_TITLE_MAX = 26;

function isZhOutput(outputLanguage: string): boolean {
  return outputLanguage.trim().toLowerCase().startsWith("zh");
}

function isMostlyLatin(text: string): boolean {
  const cjk = (text.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const latin = (text.match(/[A-Za-z]/g) ?? []).length;
  return cjk === 0 && latin >= 8;
}

function titleDedupKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s,，。.!！?？:：;；、'"“”‘’()（）\[\]【】<>《》\-—_·|/\\]+/g, "");
}

function firstSummaryClause(text: string): string {
  const cleaned = stripMetaNarrativeShell(text).replace(/\s+/g, " ").trim();
  if (cleaned.length === 0) return "";
  const clause = cleaned.split(/[。！？!?；;\n]/)[0] ?? cleaned;
  return clause.replace(/[，,、：:；;\s]+$/g, "").trim();
}

function capProgressTitle(text: string, max = PROGRESS_TITLE_MAX): string {
  const trimmed = text.trim();
  if (trimmed.length <= max) return trimmed;
  return trimmed.slice(0, max).trim();
}

function progressDateAnchor(occurredAt: number): string {
  const date = new Date(occurredAt);
  if (!Number.isFinite(date.getTime())) return "";
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

function buildLocalizedProgressTitle(candidate: Candidate, zh: boolean): string {
  const summaryClause = firstSummaryClause(candidate.item.summary);
  if (summaryClause.length > 0 && !(zh && isMostlyLatin(summaryClause))) {
    return capProgressTitle(summaryClause);
  }
  const itemClause = firstSummaryClause(candidate.item.title);
  if (itemClause.length > 0 && !(zh && isMostlyLatin(itemClause))) {
    return capProgressTitle(itemClause);
  }
  const bluf = buildDeterministicBlufSummary({
    subject: candidate.email.subject,
    sender: candidate.email.sender,
    body: candidate.email.cleanMarkdown,
    outputLanguage: zh ? "zh-CN" : "en-US",
  });
  const blufClause = firstSummaryClause(bluf.summary);
  const chosen = (blufClause.length > 0 ? blufClause : bluf.title).trim();
  return capProgressTitle(chosen.length > 0 ? chosen : candidate.email.subject);
}

function appendProgressAnchor(base: string, candidate: Candidate, zh: boolean, attempt: number): string {
  const stageLabel = defaultStageLabel(candidate.stage, zh ? "zh-CN" : "en-US");
  const anchor = progressDateAnchor(candidate.occurredAt) || stageLabel;
  const suffix = attempt <= 1 ? `（${anchor}）` : `（${anchor}·${attempt}）`;
  const room = Math.max(8, PROGRESS_TITLE_MAX - suffix.length);
  const stem = base.slice(0, room).trim() || stageLabel;
  return `${stem}${suffix}`;
}

function resolveDistinctNodeTitle(params: {
  candidate: Candidate;
  chain: EventChainRecord;
  zh: boolean;
  usedKeys: Set<string>;
  existingTitle: string | undefined;
}): string {
  const { candidate, chain, zh, usedKeys, existingTitle } = params;
  const chainKey = titleDedupKey(chain.title);
  const existingKey = existingTitle === undefined ? "" : titleDedupKey(existingTitle);
  let base = candidate.nodeTitle.trim();
  if (base.length === 0 || titleDedupKey(base) === chainKey || (zh && isMostlyLatin(base))) {
    base = buildLocalizedProgressTitle(candidate, zh);
  }
  if (base.length === 0 || titleDedupKey(base) === chainKey || (zh && isMostlyLatin(base))) {
    base = `${defaultStageLabel(candidate.stage, zh ? "zh-CN" : "en-US")}${zh ? "进展" : " update"}`;
  }
  if (base.length === 0 || (zh && isMostlyLatin(base))) {
    base = zh ? "进展更新" : "progress update";
  }
  const stem = base;
  let title = stem;
  let key = titleDedupKey(title);
  let attempt = 0;
  while ((usedKeys.has(key) && key !== existingKey) || key === chainKey || key.length === 0) {
    attempt += 1;
    title = appendProgressAnchor(stem, candidate, zh, attempt);
    key = titleDedupKey(title);
    if (attempt > 64) break;
  }
  usedKeys.add(key);
  return title;
}

const OTP_PATTERN = /(verification code|one[ -]?time (?:password|passcode|code)|\botp\b|passcode|验证码|动态码|校验码|一次性密码|登录码|短信码)/i;
const ACCOUNT_COMPROMISE_PATTERN = /(account takeover|account compromise|suspicious activity|unauthorized access|security alert|account locked|账号被盗|账号异常|账号安全|可疑登录|未经授权|安全警报|账户被盗)/i;
const PROMO_PATTERN = /(unsubscribe|\bpromo(?:tion|tional)?\b|discount|coupon|voucher|limited[ -]time|newsletter|marketing|促销|折扣|优惠券|特惠|限时|订阅|推广|广告)/i;
const RECEIPT_PATTERN = /(\breceipt\b|tax invoice|order confirmation|payment received|invoice paid|收据|已支付|付款成功|支付成功|订单已完成|交易成功)/i;
const UNSETTLED_PATTERN = /(unpaid|outstanding|payment due|pending payment|refund|dispute|待付款|未支付|欠款|纠纷|退款)/i;
const LOGIN_PATTERN = /(new sign[ -]?in|login notification|sign[ -]?in alert|new device (?:login|sign[ -]?in)|新设备登录|登录提醒|新登录)/i;
const LOGIN_FOLLOWUP_PATTERN = /(reset|confirm|verify|action required|password change|确认|验证|重置|后续|处理)/i;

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

const STOP_TOKENS = new Set<string>([
  "the", "and", "for", "with", "from", "your", "you", "our", "this", "that", "these",
  "those", "has", "have", "was", "were", "are", "will", "would", "can", "could", "should",
  "update", "updates", "updated", "email", "emails", "mail", "notification", "notifications",
  "reminder", "reminders", "notice", "alert", "alerts", "new", "status", "action", "required",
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

function affairTokens(text: string): string[] {
  const raw = text.toLowerCase().split(/[^a-z0-9\u4e00-\u9fff]+/);
  const tokens: string[] = [];
  for (const entry of raw) {
    const token = entry.trim();
    if (token.length === 0) continue;
    const isCjk = /^[\u4e00-\u9fff]+$/.test(token);
    if (isCjk ? token.length < 2 : token.length < 3) continue;
    if (STOP_TOKENS.has(token)) continue;
    if (!tokens.includes(token)) tokens.push(token);
  }
  return tokens;
}

function sharedTokenCount(left: string[], right: readonly string[]): number {
  const rightSet = new Set(right);
  const unique = new Set(left.filter((token) => rightSet.has(token)));
  return unique.size;
}

function chainEntityKeys(chain: EventChainRecord): Set<string> {
  const tokens = affairTokens(`${chain.topicKey} ${chain.title}`);
  const keys = new Set<string>(tokens);
  if (tokens.length >= 2) keys.add(`${tokens[0]}${tokens[1]}`);
  if (tokens.length >= 3) keys.add(`${tokens[0]}${tokens[1]}${tokens[2]}`);
  return keys;
}

function hasTrackedFieldDetail(item: ExtractedItem): boolean {
  if (item.ruleId !== null && item.ruleId !== undefined) return true;
  return Object.values(item.fields).some((value) => {
    if (typeof value === "string") return value.trim().length > 0;
    return value !== null && value !== undefined;
  });
}

export function isAutoChainNoiseCandidate(email: StoredEmail, item: ExtractedItem): boolean {
  const text = `${email.subject} ${item.title} ${item.summary}`;
  const otpField = item.fields["otp_or_ref"];
  const otpSignal = email.specialType === "otp_fasttrack"
    || typeof otpField === "string"
    || OTP_PATTERN.test(text);
  if (otpSignal) {
    if (ACCOUNT_COMPROMISE_PATTERN.test(text)) return false;
    return true;
  }
  const fastTrackType = extString(item.ext, "fast_track_type");
  const tracked = hasTrackedFieldDetail(item);
  if (fastTrackType === "promo" && !tracked) return true;
  if (PROMO_PATTERN.test(text) && !tracked) return true;
  if (RECEIPT_PATTERN.test(text) && !UNSETTLED_PATTERN.test(text)) return true;
  if (LOGIN_PATTERN.test(text) && !ACCOUNT_COMPROMISE_PATTERN.test(text) && !LOGIN_FOLLOWUP_PATTERN.test(text)) return true;
  return false;
}

function projectsCompatible(candidate: Candidate, chain: EventChainRecord): boolean {
  if (chain.projectId === candidate.projectId) return true;
  return chain.projectId === null && candidate.projectId !== null;
}

function withinCompletedBoundary(candidate: Candidate, chain: EventChainRecord): boolean {
  if (chain.canonicalStage !== "completed") return true;
  return Math.abs(candidate.occurredAt - chain.lastActivityAt) <= SIXTY_DAYS_MS;
}

function canonicalChainsMatch(candidate: Candidate, chain: EventChainRecord): boolean {
  if (chain.unboundEmailIds.includes(candidate.email.id)) return false;
  if (!projectsCompatible(candidate, chain)) return false;
  if (!withinCompletedBoundary(candidate, chain)) return false;
  const candidateTokens = affairTokens(`${candidate.topicKey} ${candidate.chainTitle}`);
  const chainTokens = affairTokens(`${chain.topicKey} ${chain.title}`);
  if (candidate.topicKey === chain.topicKey && candidate.topicKey.length > 0) return true;
  if (sharedTokenCount(candidateTokens, chainTokens) >= 2) return true;
  const left = candidate.topicKey;
  const right = chain.topicKey;
  if (left.length >= 5 && right.length >= 5) {
    const shorter = left.length <= right.length ? left : right;
    const longer = left.length <= right.length ? right : left;
    if (longer.startsWith(shorter)) return true;
  }
  if (candidate.senderOrgKey !== undefined) {
    const org = candidate.senderOrgKey;
    const keys = chainEntityKeys(chain);
    const orgMatch = [...keys].some((key) =>
      key === org
      || (org.length >= 4 && key.startsWith(org))
      || (key.length >= 4 && org.startsWith(key)));
    if (orgMatch && Math.abs(candidate.occurredAt - chain.lastActivityAt) <= FORTY_FIVE_DAYS_MS) return true;
  }
  return false;
}

function findSimilarArchivedChain(
  archived: readonly EventChainRecord[],
  candidate: Candidate,
): EventChainRecord | undefined {
  const candidateTokens = affairTokens(`${candidate.topicKey} ${candidate.chainTitle}`);
  let best: EventChainRecord | undefined;
  let bestScore = 0;
  for (const chain of archived) {
    if (chain.projectId !== candidate.projectId && chain.projectId !== null) continue;
    if (chain.topicKey === candidate.topicKey) return chain;
    const chainTokens = affairTokens(`${chain.topicKey} ${chain.title}`);
    const shared = sharedTokenCount(candidateTokens, chainTokens);
    if (shared >= 2 && shared > bestScore) { best = chain; bestScore = shared; }
  }
  return best;
}

function suppressionTopicMatches(suppression: EventChainSuppressionRecord, candidate: Candidate): boolean {
  const candidateTokens = affairTokens(`${candidate.topicKey} ${candidate.chainTitle}`);
  if (suppression.topicKey === candidate.topicKey) return true;
  if (sharedTokenCount(affairTokens(suppression.topicKey), candidateTokens) >= 2) return true;
  if (suppression.titleStem !== undefined && suppression.titleStem.trim().length > 0) {
    return sharedTokenCount(affairTokens(suppression.titleStem), candidateTokens) >= 2;
  }
  return false;
}

function candidateSuppressedByRecord(candidate: Candidate, suppression: EventChainSuppressionRecord): boolean {
  if (candidate.email.receivedAt > suppression.suppressedUpToTimestamp) return false;
  if (suppression.projectId !== candidate.projectId && suppression.projectId !== null) return false;
  return suppressionTopicMatches(suppression, candidate);
}

function buildSuppressionId(projectId: string | null, topicKey: string, fallbackChainId: string): string {
  return topicKey.trim().length > 0 ? `${projectId ?? "__free__"}::${topicKey}` : `chain::${fallbackChainId}`;
}

function buildCandidates(
  emails: readonly StoredEmail[],
  itemsByEmail: ReadonlyMap<string, readonly ExtractedItem[]>,
  projectByEmail: ReadonlyMap<string, string>,
  outputLanguage: string,
  nowMs: number,
): Candidate[] {
  const candidates: Candidate[] = [];
  for (const email of emails) {
    const items = itemsByEmail.get(email.id) ?? [];
    const byTopic = new Map<string, Candidate>();
    for (const item of items) {
      if (item.ext["tier1Pending"] === true) continue;
      if (item.isIgnored) continue;
      const rawTopic = extString(item.ext, "topic_key");
      const hasExplicitTopic = rawTopic !== undefined;
      const topicKey = rawTopic !== undefined ? normalizeTopicKey(rawTopic) : topicKeyFromSubject(email.subject);
      const resolvedTopic = topicKey.length > 0 ? topicKey : topicKeyFromSubject(email.subject);
      const stage = inferStage(email, item, nowMs);
      const chainTitle = resolveCandidateChainTitle(email, item);
      const chainTitleExt = extString(item.ext, "chain_title");
      const candidate: Candidate = {
        email,
        item,
        topicKey: resolvedTopic,
        hasExplicitTopic,
        senderOrgKey: extractSenderOrgKey(email.sender),
        projectId: projectByEmail.get(email.id) ?? null,
        stage,
        explicitStage: resolveExplicitStage(item),
        statusLabel: sanitizeStatusLabel(extString(item.ext, "status_label"), stage, outputLanguage) ?? defaultStageLabel(stage, outputLanguage),
        residualNote: extString(item.ext, "residual_note"),
        chainTitle,
        nodeTitle: resolveCandidateNodeTitle(email, item, chainTitle, chainTitleExt),
        occurredAt: item.receivedAt > 0 ? item.receivedAt : email.receivedAt,
      };
      const existing = byTopic.get(resolvedTopic);
      if (existing === undefined || candidate.item.importanceScore > existing.item.importanceScore) byTopic.set(resolvedTopic, candidate);
    }
    candidates.push(...byTopic.values());
  }
  return candidates;
}

function nextManualRank(chains: readonly EventChainRecord[]): number {
  return chains.reduce((max, chain) => Math.max(max, chain.manualRank), 0) + 10;
}

interface FreshChainParams {
  topicKey: string;
  title: string;
  projectId: string | null;
  stage: CanonicalEventStage;
  statusLabel: string;
  residualNote?: string;
  manualRank: number;
  occurredAt: number;
  isManualChain?: boolean;
  color?: string;
}

function freshChain(params: FreshChainParams): EventChainRecord {
  const now = Date.now();
  const chain: EventChainRecord = {
    id: `chain_${now}_${randomSuffix()}`,
    topicKey: params.topicKey,
    title: neutralizeFenceMarkers(params.title),
    projectId: params.projectId,
    canonicalStage: params.stage,
    statusLabel: neutralizeFenceMarkers(params.statusLabel),
    residualNote: params.residualNote === undefined ? undefined : neutralizeFenceMarkers(params.residualNote),
    manualRank: params.manualRank,
    boundEmailIds: [],
    unboundEmailIds: [],
    lastActivityAt: params.occurredAt,
    createdAt: now,
    updatedAt: now,
  };
  if (params.isManualChain === true) chain.isManualChain = true;
  if (params.color !== undefined && params.color.trim().length > 0) chain.color = params.color.trim();
  return chain;
}

function nodeIdForEmail(emailId: string, itemId: string): string {
  return `node_${emailId}_${itemId}`;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === "string");
}

function asFiniteNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function normalizeEventChainRecords(
  chains: readonly unknown[],
  nodes: readonly unknown[],
): { chains: EventChainRecord[]; nodes: EventNodeRecord[] } {
  const now = Date.now();
  const normalizedChains: EventChainRecord[] = [];
  for (const entry of chains) {
    const rec = asRecord(entry);
    if (rec === null) continue;
    const id = asString(rec["id"]).trim();
    if (id.length === 0) continue;
    const stageRaw = rec["canonicalStage"];
    const statusUpdatedAtRaw = rec["statusUpdatedAt"];
    const colorRaw = rec["color"];
    normalizedChains.push({
      id,
      topicKey: asString(rec["topicKey"]),
      title: asString(rec["title"]),
      projectId: typeof rec["projectId"] === "string" ? rec["projectId"] : null,
      canonicalStage: isCanonicalEventStage(stageRaw) ? stageRaw : "active",
      statusLabel: asString(rec["statusLabel"]),
      statusManualOverride: rec["statusManualOverride"] === true ? true : undefined,
      statusUpdatedAt: typeof statusUpdatedAtRaw === "number" && Number.isFinite(statusUpdatedAtRaw) ? statusUpdatedAtRaw : undefined,
      residualNote: typeof rec["residualNote"] === "string" ? rec["residualNote"] : undefined,
      manualRank: asFiniteNumber(rec["manualRank"], 0),
      isArchived: rec["isArchived"] === true ? true : undefined,
      isManualChain: rec["isManualChain"] === true ? true : undefined,
      color: typeof colorRaw === "string" && colorRaw.trim().length > 0 ? colorRaw.trim() : undefined,
      boundEmailIds: asStringArray(rec["boundEmailIds"]),
      unboundEmailIds: asStringArray(rec["unboundEmailIds"]),
      lastActivityAt: asFiniteNumber(rec["lastActivityAt"], 0),
      createdAt: asFiniteNumber(rec["createdAt"], now),
      updatedAt: asFiniteNumber(rec["updatedAt"], now),
    });
  }
  const normalizedNodes: EventNodeRecord[] = [];
  for (const entry of nodes) {
    const rec = asRecord(entry);
    if (rec === null) continue;
    const id = asString(rec["id"]).trim();
    if (id.length === 0) continue;
    const sourceRaw = rec["source"];
    const stageAfterRaw = rec["stageAfter"];
    normalizedNodes.push({
      id,
      chainId: asString(rec["chainId"]).trim(),
      emailId: typeof rec["emailId"] === "string" ? rec["emailId"] : null,
      itemId: typeof rec["itemId"] === "string" ? rec["itemId"] : null,
      source: sourceRaw === "manual" || sourceRaw === "copilot" ? sourceRaw : "email",
      title: asString(rec["title"]),
      note: typeof rec["note"] === "string" ? rec["note"] : undefined,
      occurredAt: asFiniteNumber(rec["occurredAt"], now),
      timeManualOverride: rec["timeManualOverride"] === true ? true : undefined,
      titleManualOverride: rec["titleManualOverride"] === true ? true : undefined,
      stageAfter: isCanonicalEventStage(stageAfterRaw) ? stageAfterRaw : undefined,
      statusLabelAfter: typeof rec["statusLabelAfter"] === "string" ? rec["statusLabelAfter"] : undefined,
      residualNoteAfter: typeof rec["residualNoteAfter"] === "string" ? rec["residualNoteAfter"] : undefined,
      createdAt: asFiniteNumber(rec["createdAt"], now),
    });
  }
  return { chains: normalizedChains, nodes: normalizedNodes };
}

function sameNodeRecord(left: EventNodeRecord, right: EventNodeRecord): boolean {
  return left.chainId === right.chainId
    && left.emailId === right.emailId
    && left.itemId === right.itemId
    && left.source === right.source
    && left.title === right.title
    && left.note === right.note
    && left.occurredAt === right.occurredAt
    && left.timeManualOverride === right.timeManualOverride
    && left.titleManualOverride === right.titleManualOverride
    && left.stageAfter === right.stageAfter
    && left.statusLabelAfter === right.statusLabelAfter
    && left.residualNoteAfter === right.residualNoteAfter;
}

export function sortEventNodesChronologically(
  nodes: readonly EventNodeRecord[],
  direction: "asc" | "desc" = "asc",
): EventNodeRecord[] {
  return [...nodes].sort((left, right) => {
    const time = direction === "asc" ? left.occurredAt - right.occurredAt : right.occurredAt - left.occurredAt;
    if (time !== 0) return time;
    const created = direction === "asc" ? left.createdAt - right.createdAt : right.createdAt - left.createdAt;
    if (created !== 0) return created;
    return left.id.localeCompare(right.id);
  });
}

const reconcileQueues = new WeakMap<CleverInboxStore, Promise<void>>();

export function reconcileEventChains(
  store: CleverInboxStore,
  opts?: ReconcileEventChainsOptions,
): Promise<ReconcileEventChainsResult> {
  const previous = reconcileQueues.get(store) ?? Promise.resolve();
  const task = previous.then(
    () => reconcileEventChainsBody(store, opts),
    () => reconcileEventChainsBody(store, opts),
  );
  reconcileQueues.set(store, task.then(() => undefined, () => undefined));
  return task;
}

interface CleanupJunkChainsParams {
  store: CleverInboxStore;
  chains: readonly EventChainRecord[];
  nodes: readonly EventNodeRecord[];
  emails: readonly StoredEmail[];
  items: readonly ExtractedItem[];
  onHeartbeat?: () => void;
}

async function cleanupJunkChainsInMemory(params: CleanupJunkChainsParams): Promise<void> {
  const { store, chains, nodes, emails, items, onHeartbeat } = params;
  const nodesByChain = new Map<string, EventNodeRecord[]>();
  for (const node of nodes) {
    const bucket = nodesByChain.get(node.chainId);
    if (bucket === undefined) nodesByChain.set(node.chainId, [node]);
    else bucket.push(node);
  }
  const emailById = new Map(emails.map((email) => [email.id, email] as const));
  const itemsByEmail = new Map<string, ExtractedItem[]>();
  for (const item of items) {
    const bucket = itemsByEmail.get(item.emailId);
    if (bucket === undefined) itemsByEmail.set(item.emailId, [item]);
    else bucket.push(item);
  }
  const chainIdsToDelete: string[] = [];
  const nodeIdsByChain = new Map<string, string[]>();
  for (const chain of chains) {
    if (chain.isManualChain === true) continue;
    const chainNodes = nodesByChain.get(chain.id) ?? [];
    if (chainNodes.length === 0) {
      chainIdsToDelete.push(chain.id);
      continue;
    }
    if (chainNodes.length !== 1) continue;
    const only = chainNodes[0];
    if (only === undefined || only.emailId === null) continue;
    const email = emailById.get(only.emailId);
    const emailItems = email === undefined ? [] : itemsByEmail.get(email.id) ?? [];
    const item = emailItems.find((entry) => entry.id === only.itemId) ?? emailItems[0];
    const noise = chain.projectId === null && email !== undefined && item !== undefined
      ? isAutoChainNoiseCandidate(email, item)
      : false;
    const settledOrphan = chain.canonicalStage === "completed" && chain.projectId === null && chain.boundEmailIds.length === 0;
    if (!noise && !settledOrphan) continue;
    chainIdsToDelete.push(chain.id);
    nodeIdsByChain.set(chain.id, chainNodes.map((node) => node.id));
  }
  if (chainIdsToDelete.length === 0) return;
  for (let offset = 0; offset < chainIdsToDelete.length; offset += 256) {
    const chainChunk = chainIdsToDelete.slice(offset, offset + 256);
    const nodeIds: string[] = [];
    for (const chainId of chainChunk) {
      const ids = nodeIdsByChain.get(chainId);
      if (ids !== undefined) nodeIds.push(...ids);
    }
    await store.transaction("rw", store.event_nodes, store.event_chains, async () => {
      if (nodeIds.length > 0) await store.event_nodes.bulkDelete(nodeIds);
      await store.event_chains.bulkDelete(chainChunk);
    });
    onHeartbeat?.();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}

async function reconcileEventChainsBody(
  store: CleverInboxStore,
  opts?: ReconcileEventChainsOptions,
): Promise<ReconcileEventChainsResult> {
  const nowMs = opts?.nowMs ?? Date.now();
  const outputLanguage = opts?.outputLanguage ?? "en-US";
  const zhOutput = isZhOutput(outputLanguage);
  const config = await store.getConfig();
  const mode = opts?.mode ?? config.global.event_chain_mode ?? "auto";
  const projects = (opts?.projects ?? []).filter((project) => project.isIgnored !== true);
  const fullProjectList = opts?.projects ?? (store === runtimeStore ? getProjectsSnapshot() : undefined);
  if (!(store === runtimeStore && didProjectsHydrationFail())) {
    await healOrphanChainProjectIds(store, fullProjectList === undefined ? null : new Set(fullProjectList.map((project) => project.id)));
  }
  const tombstones = await store.getTombstoneIdSet();
  const allEmails: readonly StoredEmail[] = opts?.preloadedEmails ?? await store.emails.toArray();
  const emails = allEmails.filter((email) => !email.isIgnored && !tombstones.has(email.id));
  const useOverrides = store === runtimeStore;
  const overrides = useOverrides ? getOverridesSnapshot() : {};
  const rawItems: readonly ExtractedItem[] = opts?.preloadedItems ?? await store.items.toArray();
  const rawByEmail = new Map<string, ExtractedItem[]>();
  for (const item of rawItems) {
    if (item.ext["tier1Pending"] === true) continue;
    const bucket = rawByEmail.get(item.emailId);
    if (bucket === undefined) rawByEmail.set(item.emailId, [item]);
    else bucket.push(item);
  }
  const itemsByEmail = new Map<string, ExtractedItem[]>();
  for (const email of emails) {
    const own = rawByEmail.get(email.id) ?? [];
    itemsByEmail.set(email.id, useOverrides ? mergeEmailItemsWithOverride(email, own, overrides[email.id]) : own);
  }
  const projectByEmail = new Map<string, string>();
  for (const project of projects) {
    for (const email of resolveProjectEmails(project, emails, itemsByEmail)) {
      if (!projectByEmail.has(email.id)) projectByEmail.set(email.id, project.id);
    }
  }

  const allChains = await store.listEventChains({ includeArchived: true });
  const suppressions = await store.listEventChainSuppressions();
  const chains = allChains.filter((chain) => chain.isArchived !== true);
  const archivedChains = allChains.filter((chain) => chain.isArchived === true);
  const chainById = new Map(chains.map((chain) => [chain.id, chain] as const));
  const chainByKey = new Map<string, EventChainRecord>();
  for (const chain of chains) chainByKey.set(chainKey(chain.projectId, chain.topicKey), chain);
  const boundChainByEmail = new Map<string, EventChainRecord>();
  for (const chain of chains) {
    for (const emailId of chain.boundEmailIds) {
      if (!boundChainByEmail.has(emailId)) boundChainByEmail.set(emailId, chain);
    }
  }
  const archivedEmailIds = new Set<string>();
  const archivedByKey = new Map<string, EventChainRecord>();
  for (const chain of archivedChains) {
    for (const emailId of chain.boundEmailIds) archivedEmailIds.add(emailId);
    for (const emailId of chain.unboundEmailIds) archivedEmailIds.add(emailId);
    archivedByKey.set(chainKey(chain.projectId, chain.topicKey), chain);
  }
  const suppressedEmailIds = new Set<string>();
  for (const suppression of suppressions) {
    for (const emailId of suppression.suppressedEmailIds) suppressedEmailIds.add(emailId);
  }

  const candidates = buildCandidates(emails, itemsByEmail, projectByEmail, outputLanguage, nowMs);
  const assignments: { candidate: Candidate; chain: EventChainRecord }[] = [];
  const virtualChains: EventChainRecord[] = [];
  const virtualById = new Map<string, EventChainRecord>();
  const virtualGroups = new Map<string, Candidate[]>();
  const knownChains: EventChainRecord[] = [...chains];

  function healProject(candidate: Candidate, chain: EventChainRecord): void {
    if (chain.projectId === null && candidate.projectId !== null) chain.projectId = candidate.projectId;
  }

  function findCanonical(candidate: Candidate): EventChainRecord | undefined {
    let best: EventChainRecord | undefined;
    let bestScore = -1;
    for (const chain of knownChains) {
      if (!canonicalChainsMatch(candidate, chain)) continue;
      const score = chain.topicKey === candidate.topicKey ? 3
        : sharedTokenCount(affairTokens(candidate.chainTitle), affairTokens(chain.title));
      if (score > bestScore) { best = chain; bestScore = score; }
    }
    return best;
  }

  for (const candidate of candidates) {
    const bound = boundChainByEmail.get(candidate.email.id);
    if (bound !== undefined) {
      assignments.push({ candidate, chain: bound });
      continue;
    }
    if (archivedEmailIds.has(candidate.email.id)) continue;
    const noise = isAutoChainNoiseCandidate(candidate.email, candidate.item);
    if (noise && candidate.projectId === null) continue;
    const explicitlySuppressed = candidate.item.ext["chain_suppressed"] === true
      || suppressedEmailIds.has(candidate.email.id)
      || suppressions.some((suppression) => candidateSuppressedByRecord(candidate, suppression));
    const key = chainKey(candidate.projectId, candidate.topicKey);
    const exact = chainByKey.get(key);
    if (exact !== undefined) {
      if (explicitlySuppressed) continue;
      if (exact.unboundEmailIds.includes(candidate.email.id)) continue;
      assignments.push({ candidate, chain: exact });
      continue;
    }
    const canonical = findCanonical(candidate);
    if (canonical !== undefined) {
      if (explicitlySuppressed) continue;
      healProject(candidate, canonical);
      if (canonical.id.startsWith("__pending_")) {
        const group = virtualGroups.get(canonical.id);
        if (group === undefined) virtualGroups.set(canonical.id, [candidate]);
        else group.push(candidate);
      } else {
        assignments.push({ candidate, chain: canonical });
      }
      continue;
    }
    if (mode === "update_only") continue;
    if (explicitlySuppressed) continue;
    const archivedMatch = archivedByKey.get(key) ?? findSimilarArchivedChain(archivedChains, candidate);
    if (archivedMatch !== undefined && candidate.occurredAt <= Math.max(archivedMatch.updatedAt, archivedMatch.lastActivityAt)) continue;
    const virtual = freshChain({
      topicKey: candidate.topicKey,
      title: candidate.chainTitle,
      projectId: candidate.projectId,
      stage: candidate.stage,
      statusLabel: sanitizeStatusLabel(candidate.statusLabel, candidate.stage, outputLanguage) ?? defaultStageLabel(candidate.stage, outputLanguage),
      residualNote: candidate.residualNote,
      manualRank: 0,
      occurredAt: candidate.occurredAt,
    });
    virtual.id = `__pending_${virtualChains.length}_${randomSuffix()}`;
    virtualChains.push(virtual);
    virtualById.set(virtual.id, virtual);
    virtualGroups.set(virtual.id, [candidate]);
    knownChains.push(virtual);
  }

  let maxRank = nextManualRank(chains) - 10;
  const newChainIds = new Set<string>();
  const chainsToWrite = new Map<string, EventChainRecord>();
  for (const virtual of virtualChains) {
    const group = virtualGroups.get(virtual.id) ?? [];
    if (group.length === 0) continue;
    const uniqueEmailIds = new Set(group.map((candidate) => candidate.email.id));
    const hasActiveStage = group.some((candidate) =>
      candidate.stage === "urgent" || candidate.stage === "active" || candidate.stage === "planning");
    const freeChain = virtual.projectId === null;
    const hasExplicitTopic = group.some((candidate) => candidate.hasExplicitTopic);
    if (freeChain) {
      if (uniqueEmailIds.size < 2 && !hasActiveStage) continue;
      if (uniqueEmailIds.size < 2 && !hasExplicitTopic) continue;
    }
    const limitedGroup = [...group].sort((left, right) => left.occurredAt - right.occurredAt).slice(-MAX_EVENT_CHAIN_NODES);
    const latest = latestBy(limitedGroup) ?? limitedGroup[0];
    if (latest === undefined) continue;
    const explicit = latestBy(limitedGroup.filter((candidate) => candidate.explicitStage !== undefined));
    const stage = explicit?.explicitStage ?? latest.stage;
    maxRank += 10;
    const chain = freshChain({
      topicKey: virtual.topicKey,
      title: latest.chainTitle || virtual.title,
      projectId: virtual.projectId,
      stage,
      statusLabel: sanitizeStatusLabel(explicit?.statusLabel ?? latest.statusLabel, stage, outputLanguage) ?? defaultStageLabel(stage, outputLanguage),
      residualNote: explicit?.residualNote ?? latest.residualNote,
      manualRank: maxRank,
      occurredAt: latest.occurredAt,
    });
    chainsToWrite.set(chain.id, chain);
    newChainIds.add(chain.id);
    chainById.set(chain.id, chain);
    chainByKey.set(chainKey(chain.projectId, chain.topicKey), chain);
    for (const candidate of limitedGroup) assignments.push({ candidate, chain });
  }

  const existingNodes = await store.event_nodes.toArray();
  const nodeCountByChain = new Map<string, number>();
  for (const existing of existingNodes) {
    nodeCountByChain.set(existing.chainId, (nodeCountByChain.get(existing.chainId) ?? 0) + 1);
  }
  const existingNodeById = new Map(existingNodes.map((node) => [node.id, node] as const));
  const activityByChain = new Map<string, number>();
  for (const existing of existingNodes) {
    const previousActivity = activityByChain.get(existing.chainId) ?? 0;
    if (existing.occurredAt > previousActivity) activityByChain.set(existing.chainId, existing.occurredAt);
  }
  const existingTitleKeysByChain = new Map<string, Set<string>>();
  for (const existing of existingNodes) {
    if (existing.source !== "email") continue;
    const bucket = existingTitleKeysByChain.get(existing.chainId);
    if (bucket === undefined) existingTitleKeysByChain.set(existing.chainId, new Set([titleDedupKey(existing.title)]));
    else bucket.add(titleDedupKey(existing.title));
  }
  const usedTitleKeysByChain = new Map<string, Set<string>>();
  const nodeTitleUsage = (chain: EventChainRecord): Set<string> => {
    const cached = usedTitleKeysByChain.get(chain.id);
    if (cached !== undefined) return cached;
    const seeded = new Set<string>([titleDedupKey(chain.title)]);
    for (const key of existingTitleKeysByChain.get(chain.id) ?? []) {
      if (key.length > 0) seeded.add(key);
    }
    usedTitleKeysByChain.set(chain.id, seeded);
    return seeded;
  };
  const nodesToWrite: EventNodeRecord[] = [];
  const affectedChainIds = new Set<string>();
  for (const assignment of assignments) {
    const { candidate, chain } = assignment;
    const existing = existingNodeById.get(nodeIdForEmail(candidate.email.id, candidate.item.id));
    const existingInChain = existing !== undefined && existing.chainId === chain.id;
    if (!existingInChain && (nodeCountByChain.get(chain.id) ?? 0) >= MAX_EVENT_CHAIN_NODES) continue;
    const title = neutralizeFenceMarkers(existing?.titleManualOverride === true
      ? existing.title
      : resolveDistinctNodeTitle({
        candidate,
        chain,
        zh: zhOutput,
        usedKeys: nodeTitleUsage(chain),
        existingTitle: existing?.title,
      }));
    const occurredAt = existing?.timeManualOverride === true ? existing.occurredAt : candidate.occurredAt;
    const node: EventNodeRecord = {
      id: nodeIdForEmail(candidate.email.id, candidate.item.id),
      chainId: chain.id,
      emailId: candidate.email.id,
      itemId: candidate.item.id,
      source: "email",
      title,
      note: candidate.item.summary.trim().length > 0 ? neutralizeFenceMarkers(candidate.item.summary) : undefined,
      occurredAt,
      stageAfter: candidate.explicitStage,
      statusLabelAfter: candidate.explicitStage !== undefined ? neutralizeFenceMarkers(candidate.statusLabel) : undefined,
      residualNoteAfter: candidate.explicitStage !== undefined ? nf(candidate.residualNote) : undefined,
      createdAt: existing?.createdAt ?? Date.now(),
    };
    if (existing?.timeManualOverride === true) node.timeManualOverride = true;
    if (existing?.titleManualOverride === true) node.titleManualOverride = true;
    if (existing === undefined || !sameNodeRecord(existing, node)) nodesToWrite.push(node);
    if (!existingInChain) nodeCountByChain.set(chain.id, (nodeCountByChain.get(chain.id) ?? 0) + 1);
    const previousActivity = activityByChain.get(chain.id) ?? 0;
    if (node.occurredAt > previousActivity) activityByChain.set(chain.id, node.occurredAt);
    affectedChainIds.add(chain.id);
  }
  if (nodesToWrite.length > 0) {
    for (let offset = 0; offset < nodesToWrite.length; offset += 128) {
      const chunk = nodesToWrite.slice(offset, offset + 128);
      await store.transaction("rw", store.event_nodes, store.event_chains, async () => {
        await store.event_nodes.bulkPut(chunk);
      });
      opts?.onHeartbeat?.();
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }

  for (const chainId of affectedChainIds) {
    const chain = chainById.get(chainId);
    if (chain === undefined) continue;
    const lastActivityAt = Math.max(activityByChain.get(chainId) ?? 0, chain.lastActivityAt);
    if (!newChainIds.has(chainId)) {
      const chainCandidates = assignments.filter((assignment) => assignment.chain.id === chainId).map((assignment) => assignment.candidate);
      const latestCandidate = latestBy(chainCandidates);
      const latestExplicit = latestBy(chainCandidates.filter((candidate) => candidate.explicitStage !== undefined));
      let basis: Candidate | undefined;
      if (chain.statusManualOverride !== true) basis = latestCandidate;
      else if (latestExplicit !== undefined && latestExplicit.occurredAt > (chain.statusUpdatedAt ?? 0)) basis = latestExplicit;
      if (basis !== undefined) {
        const stage = basis.explicitStage ?? basis.stage;
        chain.canonicalStage = stage;
        chain.statusLabel = sanitizeStatusLabel(basis.statusLabel, stage, outputLanguage) ?? defaultStageLabel(stage, outputLanguage);
        chain.residualNote = basis.residualNote;
        chain.statusUpdatedAt = basis.occurredAt;
      }
    }
    chain.lastActivityAt = lastActivityAt;
    chain.updatedAt = Date.now();
    chainsToWrite.set(chainId, chain);
  }
  if (chainsToWrite.size > 0) {
    const chains = [...chainsToWrite.values()];
    for (let offset = 0; offset < chains.length; offset += 128) {
      const chunk = chains.slice(offset, offset + 128);
      await store.transaction("rw", store.event_nodes, store.event_chains, async () => {
        await store.event_chains.bulkPut(chunk);
      });
      opts?.onHeartbeat?.();
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }

  const finalChainById = new Map<string, EventChainRecord>();
  for (const chain of allChains) finalChainById.set(chain.id, chain);
  for (const [chainId, chain] of chainsToWrite) finalChainById.set(chainId, chain);
  const finalNodeById = new Map<string, EventNodeRecord>();
  for (const node of existingNodes) finalNodeById.set(node.id, node);
  for (const node of nodesToWrite) finalNodeById.set(node.id, node);
  await cleanupJunkChainsInMemory({
    store,
    chains: [...finalChainById.values()],
    nodes: [...finalNodeById.values()],
    emails: allEmails,
    items: rawItems,
    onHeartbeat: opts?.onHeartbeat,
  });

  return { chainCount: affectedChainIds.size, nodeCount: assignments.length };
}

export interface AddStandaloneEventNodeInput {
  chainId?: string;
  topicKey?: string;
  chainTitle?: string;
  projectId?: string | null;
  title: string;
  note?: string;
  occurredAt?: number | string;
  source?: "manual" | "copilot";
  stageAfter?: CanonicalEventStage;
  statusLabelAfter?: string;
  residualNoteAfter?: string;
  color?: string;
  outputLanguage?: string;
}

function resolveOccurredAt(value: number | string | undefined): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return Date.now();
}

export async function addStandaloneEventNode(
  store: CleverInboxStore,
  input: AddStandaloneEventNodeInput,
): Promise<{ chain: EventChainRecord; node: EventNodeRecord }> {
  const outputLanguage = input.outputLanguage ?? "en-US";
  const occurredAt = resolveOccurredAt(input.occurredAt);
  const title = neutralizeFenceMarkers(input.title.trim() || input.chainTitle?.trim() || "Untitled progress");
  const note = typeof input.note === "string" && neutralizeFenceMarkers(input.note).trim().length > 0 ? neutralizeFenceMarkers(input.note).trim() : undefined;
  let chain: EventChainRecord | undefined;
  if (input.chainId !== undefined && input.chainId.trim().length > 0) {
    chain = await store.event_chains.get(input.chainId.trim());
  }
  if (chain === undefined && input.topicKey !== undefined && input.topicKey.trim().length > 0) {
    const normalized = normalizeTopicKey(input.topicKey);
    const all = await store.listEventChains({ includeArchived: true });
    const matches = all.filter((entry) => entry.topicKey === normalized
      && (input.projectId === undefined || entry.projectId === (input.projectId ?? null)));
    chain = matches.find((entry) => entry.isArchived !== true) ?? matches[0];
  }
  if (chain !== undefined) {
    const count = await store.event_nodes.where("chainId").equals(chain.id).count();
    if (count >= MAX_EVENT_CHAIN_NODES) throw new EventChainNodeLimitError();
  }
  const now = Date.now();
  if (chain === undefined) {
    const stage = input.stageAfter ?? "active";
    const all = await store.listEventChains({});
    chain = freshChain({
      topicKey: normalizeTopicKey(input.topicKey ?? "") || topicKeyFromSubject(title),
      title: neutralizeFenceMarkers(input.chainTitle?.trim() || title),
      projectId: input.projectId ?? null,
      stage,
      statusLabel: sanitizeStatusLabel(input.statusLabelAfter, stage, outputLanguage) ?? defaultStageLabel(stage, outputLanguage),
      residualNote: input.residualNoteAfter,
      manualRank: nextManualRank(all),
      occurredAt,
      isManualChain: true,
      color: input.color,
    });
    if (input.stageAfter !== undefined) chain.statusUpdatedAt = occurredAt;
    await store.putEventChain(chain);
  }
  const node: EventNodeRecord = {
    id: `en_${now}_${randomSuffix()}`,
    chainId: chain.id,
    emailId: null,
    itemId: null,
    source: input.source ?? "manual",
    title,
    note,
    occurredAt,
    stageAfter: input.stageAfter,
    statusLabelAfter: input.stageAfter !== undefined
      ? sanitizeStatusLabel(nf(input.statusLabelAfter), input.stageAfter, outputLanguage) ?? defaultStageLabel(input.stageAfter, outputLanguage)
      : undefined,
    residualNoteAfter: nf(input.residualNoteAfter),
    createdAt: now,
  };
  await store.putEventNode(node);
  chain.lastActivityAt = Math.max(chain.lastActivityAt, occurredAt);
  chain.isArchived = false;
  if (input.stageAfter !== undefined || input.statusLabelAfter !== undefined) {
    const stage = input.stageAfter ?? chain.canonicalStage;
    chain.canonicalStage = stage;
    chain.statusLabel = sanitizeStatusLabel(input.statusLabelAfter, stage, outputLanguage) ?? defaultStageLabel(stage, outputLanguage);
    if (input.residualNoteAfter !== undefined) chain.residualNote = input.residualNoteAfter;
    chain.statusUpdatedAt = occurredAt;
  }
  chain.updatedAt = now;
  await store.putEventChain(chain);
  return { chain, node };
}

export async function deleteStandaloneNode(store: CleverInboxStore, nodeId: string): Promise<void> {
  const node = await store.event_nodes.get(nodeId);
  if (node === undefined || node.emailId !== null) return;
  await store.deleteEventNode(nodeId);
}

export async function updateChainStatus(
  store: CleverInboxStore,
  chainId: string,
  input: { stage: CanonicalEventStage; statusLabel?: string; residualNote?: string; outputLanguage?: string },
): Promise<EventChainRecord | null> {
  const chain = await store.event_chains.get(chainId);
  if (chain === undefined) return null;
  const language = input.outputLanguage ?? "en-US";
  const now = Date.now();
  chain.canonicalStage = input.stage;
  chain.statusLabel = sanitizeStatusLabel(nf(input.statusLabel), input.stage, language) ?? defaultStageLabel(input.stage, language);
  chain.residualNote = input.residualNote !== undefined ? (neutralizeFenceMarkers(input.residualNote).trim().length > 0 ? neutralizeFenceMarkers(input.residualNote).trim() : undefined) : chain.residualNote;
  chain.statusManualOverride = true;
  chain.statusUpdatedAt = now;
  chain.updatedAt = now;
  await store.putEventChain(chain);
  return chain;
}

function normalizeProjectColor(value: string): string | undefined {
  const trimmed = value.trim();
  if (trimmed.length === 0) return undefined;
  return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed.toUpperCase() : undefined;
}

function normalizeChainColor(value: string | null): string | undefined {
  if (value === null) return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export async function updateEventChainMeta(
  store: CleverInboxStore,
  chainId: string,
  input: {
    title?: string;
    projectId?: string | null;
    color?: string | null;
    stage?: CanonicalEventStage;
    statusLabel?: string;
    residualNote?: string;
    outputLanguage?: string;
  },
): Promise<EventChainRecord | null> {
  const chain = await store.event_chains.get(chainId);
  if (chain === undefined) return null;
  const language = input.outputLanguage ?? "en-US";
  const now = Date.now();
  if (input.title !== undefined) {
    const trimmed = neutralizeFenceMarkers(input.title).trim();
    if (trimmed.length > 0) chain.title = trimmed;
  }
  if (input.projectId !== undefined) {
    chain.projectId = input.projectId !== null && input.projectId.trim().length > 0 ? input.projectId.trim() : null;
  }
  if (input.color !== undefined) chain.color = normalizeChainColor(input.color);
  if (input.stage !== undefined) {
    chain.canonicalStage = input.stage;
    chain.statusLabel = sanitizeStatusLabel(nf(input.statusLabel), input.stage, language) ?? defaultStageLabel(input.stage, language);
    chain.statusManualOverride = true;
    chain.statusUpdatedAt = now;
  } else if (input.statusLabel !== undefined) {
    chain.statusLabel = sanitizeStatusLabel(nf(input.statusLabel), chain.canonicalStage, language) ?? defaultStageLabel(chain.canonicalStage, language);
    chain.statusManualOverride = true;
    chain.statusUpdatedAt = now;
  }
  if (input.residualNote !== undefined) {
    const trimmed = neutralizeFenceMarkers(input.residualNote).trim();
    chain.residualNote = trimmed.length > 0 ? trimmed : undefined;
  }
  chain.updatedAt = now;
  await store.putEventChain(chain);
  return chain;
}

async function recomputeChainActivity(store: CleverInboxStore, chainId: string): Promise<void> {
  const chain = await store.event_chains.get(chainId);
  if (chain === undefined) return;
  const nodes = await store.listEventNodes(chainId);
  const lastActivityAt = nodes.reduce((max, node) => Math.max(max, node.occurredAt), 0);
  chain.lastActivityAt = lastActivityAt > 0 ? lastActivityAt : chain.lastActivityAt;
  chain.updatedAt = Date.now();
  await store.putEventChain(chain);
}

export async function updateEventNode(
  store: CleverInboxStore,
  nodeId: string,
  input: {
    title?: string;
    note?: string;
    occurredAt?: number | string;
    stageAfter?: CanonicalEventStage | null;
    statusLabelAfter?: string;
    residualNoteAfter?: string;
    outputLanguage?: string;
  },
): Promise<EventNodeRecord | null> {
  const node = await store.event_nodes.get(nodeId);
  if (node === undefined) return null;
  const language = input.outputLanguage ?? "en-US";
  if (input.title !== undefined) {
    const trimmed = neutralizeFenceMarkers(input.title).trim();
    if (trimmed.length > 0) {
      node.title = trimmed;
      node.titleManualOverride = true;
    }
  }
  if (input.note !== undefined) {
    const trimmed = neutralizeFenceMarkers(input.note).trim();
    node.note = trimmed.length > 0 ? trimmed : undefined;
  }
  if (input.occurredAt !== undefined) {
    node.occurredAt = resolveOccurredAt(input.occurredAt);
    node.timeManualOverride = true;
  }
  if (input.stageAfter !== undefined) {
    if (input.stageAfter === null) {
      node.stageAfter = undefined;
      node.statusLabelAfter = undefined;
      node.residualNoteAfter = undefined;
    } else {
      node.stageAfter = input.stageAfter;
      if (input.statusLabelAfter !== undefined) {
        node.statusLabelAfter = sanitizeStatusLabel(nf(input.statusLabelAfter), input.stageAfter, language) ?? defaultStageLabel(input.stageAfter, language);
      }
      if (input.residualNoteAfter !== undefined) {
        const trimmed = neutralizeFenceMarkers(input.residualNoteAfter).trim();
        node.residualNoteAfter = trimmed.length > 0 ? trimmed : undefined;
      }
    }
  } else {
    if (input.statusLabelAfter !== undefined) node.statusLabelAfter = neutralizeFenceMarkers(input.statusLabelAfter).trim() || undefined;
    if (input.residualNoteAfter !== undefined) {
      const trimmed = neutralizeFenceMarkers(input.residualNoteAfter).trim();
      node.residualNoteAfter = trimmed.length > 0 ? trimmed : undefined;
    }
  }
  await store.putEventNode(node);
  await recomputeChainActivity(store, node.chainId);
  return node;
}

export async function removeNodeFromChain(store: CleverInboxStore, nodeId: string): Promise<void> {
  const node = await store.event_nodes.get(nodeId);
  if (node === undefined) return;
  if (node.emailId !== null) {
    await unbindEmailFromChain(store, node.chainId, [node.emailId]);
    return;
  }
  await store.deleteEventNode(nodeId);
}

export async function updateProjectStatus(
  projectId: string,
  stage: CanonicalEventStage | "auto",
  statusLabel?: string,
  color?: string,
): Promise<TrackedProject | null> {
  const changes: Partial<Omit<TrackedProject, "id">> = {};
  if (stage === "auto") {
    changes.manualStage = null;
    changes.manualStatusLabel = "";
  } else {
    changes.manualStage = stage;
    changes.manualStatusLabel = neutralizeFenceMarkers((statusLabel ?? "").trim());
  }
  if (color !== undefined) changes.color = normalizeProjectColor(color);
  return projectActions.updateProject(projectId, changes);
}

export interface CreateEventChainInput {
  title: string;
  topicKey?: string;
  projectId?: string | null;
  canonicalStage?: CanonicalEventStage;
  statusLabel?: string;
  residualNote?: string;
  initialNote?: string;
  color?: string;
  outputLanguage?: string;
  source?: "manual" | "copilot";
}

export async function createEventChain(
  store: CleverInboxStore,
  input: CreateEventChainInput,
): Promise<{ chain: EventChainRecord; node?: EventNodeRecord }> {
  const language = input.outputLanguage ?? "en-US";
  const stage = input.canonicalStage ?? "planning";
  const all = await store.listEventChains({});
  const now = Date.now();
  const chain = freshChain({
    topicKey: normalizeTopicKey(input.topicKey ?? "") || topicKeyFromSubject(input.title),
    title: input.title.trim() || "Untitled chain",
    projectId: input.projectId ?? null,
    stage,
    statusLabel: sanitizeStatusLabel(input.statusLabel, stage, language) ?? defaultStageLabel(stage, language),
    residualNote: input.residualNote,
    manualRank: nextManualRank(all),
    occurredAt: now,
    isManualChain: true,
    color: input.color,
  });
  await store.putEventChain(chain);
  if (input.initialNote !== undefined && input.initialNote.trim().length > 0) {
    const { node } = await addStandaloneEventNode(store, {
      chainId: chain.id,
      title: input.title,
      note: input.initialNote,
      source: input.source ?? "manual",
      occurredAt: now,
      stageAfter: input.canonicalStage,
      statusLabelAfter: input.statusLabel,
      residualNoteAfter: input.residualNote,
      outputLanguage: language,
    });
    return { chain, node };
  }
  return { chain };
}

export async function renameEventChain(store: CleverInboxStore, chainId: string, title: string): Promise<EventChainRecord | null> {
  const chain = await store.event_chains.get(chainId);
  if (chain === undefined) return null;
  const trimmed = neutralizeFenceMarkers(title).trim();
  if (trimmed.length === 0) return chain;
  chain.title = trimmed;
  chain.updatedAt = Date.now();
  await store.putEventChain(chain);
  return chain;
}

export async function archiveEventChain(store: CleverInboxStore, chainId: string, archived = true): Promise<EventChainRecord | null> {
  const chain = await store.event_chains.get(chainId);
  if (chain === undefined) return null;
  chain.isArchived = archived;
  chain.updatedAt = Date.now();
  await store.putEventChain(chain);
  return chain;
}

export async function mergeEventChains(
  store: CleverInboxStore,
  sourceChainId: string,
  targetChainId: string,
  mergedTitle?: string,
): Promise<EventChainRecord | null> {
  if (sourceChainId === targetChainId) return (await store.event_chains.get(targetChainId)) ?? null;
  const source = await store.event_chains.get(sourceChainId);
  const target = await store.event_chains.get(targetChainId);
  if (source === undefined || target === undefined) return null;
  const sourceNodes = await store.listEventNodes(sourceChainId);
  const targetNodes = await store.listEventNodes(targetChainId);
  const mergedNodeIds = new Set<string>(targetNodes.map((node) => node.id));
  for (const node of sourceNodes) mergedNodeIds.add(node.id);
  if (mergedNodeIds.size > MAX_EVENT_CHAIN_NODES) throw new EventChainNodeLimitError();
  for (const node of sourceNodes) await store.putEventNode({ ...node, chainId: targetChainId });
  const bound = new Set([...target.boundEmailIds, ...source.boundEmailIds]);
  target.boundEmailIds = [...bound];
  target.unboundEmailIds = [...new Set([...target.unboundEmailIds, ...source.unboundEmailIds])].filter((id) => !bound.has(id));
  target.lastActivityAt = Math.max(target.lastActivityAt, source.lastActivityAt);
  if (mergedTitle !== undefined && mergedTitle.trim().length > 0) target.title = neutralizeFenceMarkers(mergedTitle).trim();
  target.updatedAt = Date.now();
  await store.putEventChain(target);
  await store.event_chains.delete(sourceChainId);
  return target;
}

export async function bindEmailsToChain(
  store: CleverInboxStore,
  chainId: string,
  emailIds: readonly string[],
): Promise<EventChainRecord | null> {
  const chain = await store.event_chains.get(chainId);
  if (chain === undefined) return null;
  const ids = [...new Set(emailIds.map((id) => id.trim()).filter((id) => id.length > 0))];
  const existingNodes = await store.listEventNodes(chain.id);
  const existingNodeIds = new Set(existingNodes.map((node) => node.id));
  let newNodes = 0;
  for (const emailId of ids) {
    const email = await store.emails.get(emailId);
    if (email === undefined) continue;
    if (!existingNodeIds.has(nodeIdForEmail(emailId, `bound_${chain.id}`))) newNodes += 1;
  }
  if (existingNodes.length + newNodes > MAX_EVENT_CHAIN_NODES) throw new EventChainNodeLimitError();
  chain.boundEmailIds = [...new Set([...chain.boundEmailIds, ...ids])];
  const boundSet = new Set(chain.boundEmailIds);
  chain.unboundEmailIds = chain.unboundEmailIds.filter((id) => !boundSet.has(id));
  const now = Date.now();
  for (const emailId of ids) {
    const email = await store.emails.get(emailId);
    if (email === undefined) continue;
    await store.putEventNode({
      id: nodeIdForEmail(emailId, `bound_${chain.id}`),
      chainId: chain.id,
      emailId,
      itemId: null,
      source: "email",
      title: email.subject,
      occurredAt: email.receivedAt,
      createdAt: now,
    });
    chain.lastActivityAt = Math.max(chain.lastActivityAt, email.receivedAt);
  }
  chain.updatedAt = now;
  await store.putEventChain(chain);
  await clearChainSuppressionForEmails(store, ids);
  return chain;
}

export async function unbindEmailFromChain(
  store: CleverInboxStore,
  chainId: string,
  emailIds: readonly string[],
): Promise<EventChainRecord | null> {
  const chain = await store.event_chains.get(chainId);
  if (chain === undefined) return null;
  const ids = new Set(emailIds.map((id) => id.trim()).filter((id) => id.length > 0));
  chain.boundEmailIds = chain.boundEmailIds.filter((id) => !ids.has(id));
  chain.unboundEmailIds = [...new Set([...chain.unboundEmailIds, ...ids])];
  const nodes = await store.listEventNodes(chainId);
  for (const node of nodes) {
    if (node.emailId !== null && ids.has(node.emailId)) await store.event_nodes.delete(node.id);
  }
  const remaining = await store.listEventNodes(chainId);
  if (remaining.length === 0 && chain.isManualChain !== true) {
    await store.event_chains.delete(chain.id);
    return null;
  }
  chain.lastActivityAt = remaining.reduce((max, node) => Math.max(max, node.occurredAt), 0) || chain.lastActivityAt;
  chain.updatedAt = Date.now();
  await store.putEventChain(chain);
  return chain;
}

export async function moveChainToProject(
  store: CleverInboxStore,
  chainId: string,
  projectId: string | null,
): Promise<EventChainRecord | null> {
  const chain = await store.event_chains.get(chainId);
  if (chain === undefined) return null;
  chain.projectId = projectId !== null && projectId.trim().length > 0 ? projectId.trim() : null;
  chain.updatedAt = Date.now();
  await store.putEventChain(chain);
  return chain;
}

export async function setChainManualRank(
  store: CleverInboxStore,
  chainId: string,
  manualRank: number,
): Promise<EventChainRecord | null> {
  const chain = await store.event_chains.get(chainId);
  if (chain === undefined) return null;
  chain.manualRank = Number.isFinite(manualRank) ? manualRank : chain.manualRank;
  chain.updatedAt = Date.now();
  await store.putEventChain(chain);
  return chain;
}

export async function solidifyChainSort(store: CleverInboxStore, mode: EventChainSortMode): Promise<EventChainRecord[]> {
  if (mode === "manual") return [];
  const chains = await store.listEventChains({});
  const active = chains
    .filter((chain) => chain.canonicalStage === "urgent" || chain.canonicalStage === "active" || chain.canonicalStage === "planning")
    .sort((a, b) => {
      if (mode === "urgency") {
        const weight: Record<CanonicalEventStage, number> = { urgent: 0, active: 1, planning: 2, mostly_done: 3, completed: 4 };
        const diff = weight[a.canonicalStage] - weight[b.canonicalStage];
        if (diff !== 0) return diff;
        return b.lastActivityAt - a.lastActivityAt;
      }
      return b.lastActivityAt - a.lastActivityAt;
    });
  const rankById = new Map(active.map((chain, index) => [chain.id, (index + 1) * 10] as const));
  const updated: EventChainRecord[] = [];
  for (const chain of chains) {
    const rank = rankById.get(chain.id);
    if (rank === undefined || rank === chain.manualRank) continue;
    const next = { ...chain, manualRank: rank, updatedAt: Date.now() };
    await store.putEventChain(next);
    updated.push(next);
  }
  return updated;
}

export interface ChainOperationResult {
  chains: EventChainRecord[];
  nodes: EventNodeRecord[];
}

export async function snapshotEventState(store: CleverInboxStore): Promise<ChainOperationResult> {
  const [chains, nodes] = await Promise.all([store.event_chains.toArray(), store.event_nodes.toArray()]);
  return { chains, nodes };
}

export function isEventChainStage(value: unknown): value is CanonicalEventStage {
  return typeof value === "string" && (CANONICAL_EVENT_STAGES as readonly string[]).includes(value);
}

export interface SplitEventChainInput {
  sourceChainId: string;
  nodeIds: readonly string[];
  newTitle: string;
  newTopicKey?: string;
  canonicalStage?: CanonicalEventStage;
  statusLabel?: string;
  projectId?: string | null;
  color?: string;
  outputLanguage?: string;
}

export async function splitEventChain(
  store: CleverInboxStore,
  input: SplitEventChainInput,
): Promise<{ sourceChain: EventChainRecord | null; newChain: EventChainRecord } | null> {
  const source = await store.event_chains.get(input.sourceChainId);
  if (source === undefined) return null;
  const nodeIdSet = new Set(input.nodeIds);
  const sourceNodes = await store.listEventNodes(source.id);
  const moving = sourceNodes.filter((node) => nodeIdSet.has(node.id));
  if (moving.length === 0) return null;
  const language = input.outputLanguage ?? "en-US";
  const stage = input.canonicalStage ?? source.canonicalStage;
  const title = neutralizeFenceMarkers(input.newTitle).trim() || source.title;
  const projectId = input.projectId !== undefined ? input.projectId : source.projectId;
  const chain = freshChain({
    topicKey: normalizeTopicKey(input.newTopicKey ?? "") || source.topicKey,
    title,
    projectId,
    stage,
    statusLabel: sanitizeStatusLabel(input.statusLabel, stage, language) ?? defaultStageLabel(stage, language),
    residualNote: undefined,
    manualRank: nextManualRank(await store.listEventChains({})),
    occurredAt: moving.reduce((max, node) => Math.max(max, node.occurredAt), 0) || Date.now(),
    isManualChain: true,
    color: input.color,
  });
  if (input.canonicalStage !== undefined || input.statusLabel !== undefined) chain.statusUpdatedAt = Date.now();
  await store.putEventChain(chain);
  const movedEmailIds: string[] = [];
  for (const node of moving) {
    await store.putEventNode({ ...node, chainId: chain.id });
    if (node.emailId !== null && !movedEmailIds.includes(node.emailId)) movedEmailIds.push(node.emailId);
  }
  const movedSet = new Set(movedEmailIds);
  chain.boundEmailIds = movedEmailIds;
  chain.unboundEmailIds = [];
  const remaining = await store.listEventNodes(source.id);
  const remainingEmails = remaining.filter((node) => node.emailId !== null).map((node) => node.emailId as string);
  source.boundEmailIds = source.boundEmailIds.filter((id) => !movedSet.has(id));
  source.unboundEmailIds = [...new Set([...source.unboundEmailIds, ...movedEmailIds])].filter((id) => !remainingEmails.includes(id));
  source.lastActivityAt = remaining.reduce((max, node) => Math.max(max, node.occurredAt), 0) || source.lastActivityAt;
  source.updatedAt = Date.now();
  chain.lastActivityAt = moving.reduce((max, node) => Math.max(max, node.occurredAt), 0) || chain.lastActivityAt;
  chain.updatedAt = Date.now();
  await store.putEventChain(chain);
  if (remaining.length === 0 && source.isManualChain !== true) {
    await store.event_chains.delete(source.id);
    return { sourceChain: null, newChain: chain };
  }
  await store.putEventChain(source);
  return { sourceChain: source, newChain: chain };
}

export async function mergeMultipleEventChains(
  store: CleverInboxStore,
  sourceChainIds: readonly string[],
  targetChainId: string,
  mergedTitle?: string,
): Promise<EventChainRecord | null> {
  const target = await store.event_chains.get(targetChainId);
  if (target === undefined) return null;
  const unique = [...new Set(sourceChainIds.map((id) => id.trim()).filter((id) => id.length > 0 && id !== targetChainId))];
  const projectedNodeIds = new Set<string>();
  for (const node of await store.listEventNodes(targetChainId)) projectedNodeIds.add(node.id);
  for (const sourceId of unique) {
    for (const node of await store.listEventNodes(sourceId)) projectedNodeIds.add(node.id);
  }
  if (projectedNodeIds.size > MAX_EVENT_CHAIN_NODES) throw new EventChainNodeLimitError();
  for (const sourceId of unique) {
    await mergeEventChains(store, sourceId, targetChainId);
  }
  const refreshed = await store.event_chains.get(targetChainId);
  if (refreshed === undefined) return null;
  if (mergedTitle !== undefined && mergedTitle.trim().length > 0) {
    refreshed.title = neutralizeFenceMarkers(mergedTitle).trim();
    refreshed.updatedAt = Date.now();
    await store.putEventChain(refreshed);
  }
  return refreshed;
}

export async function findRelatedEmailsForChainSeed(
  store: CleverInboxStore,
  seedEmailId: string,
  limit = 30,
): Promise<StoredEmail[]> {
  const seed = await store.emails.get(seedEmailId);
  if (seed === undefined) return [];
  const tombstones = await store.getTombstoneIdSet();
  const [allEmails, allItems] = await Promise.all([store.emails.toArray(), store.items.toArray()]);
  const primaryByEmail = new Map<string, ExtractedItem>();
  for (const item of allItems) {
    const existing = primaryByEmail.get(item.emailId);
    if (existing === undefined || item.importanceScore > existing.importanceScore) primaryByEmail.set(item.emailId, item);
  }
  const seedItem = primaryByEmail.get(seed.id);
  const seedSubjectKey = normalizeTopicKey(seed.subject);
  const seedOrgKey = extractSenderOrgKey(seed.sender);
  const seedDomain = senderHost(seed.sender);
  const seedTopicKey = seedItem === undefined ? undefined : extString(seedItem.ext, "topic_key");
  const seedTokens = affairTokens(`${seed.subject} ${seedItem?.title ?? ""} ${seedItem?.summary ?? ""}`);
  const related: StoredEmail[] = [];
  for (const email of allEmails) {
    if (email.id === seed.id) continue;
    if (email.isIgnored || tombstones.has(email.id)) continue;
    const item = primaryByEmail.get(email.id);
    let matched = false;
    if (seedSubjectKey !== "misc" && normalizeTopicKey(email.subject) === seedSubjectKey) matched = true;
    if (!matched && seedOrgKey !== undefined && extractSenderOrgKey(email.sender) === seedOrgKey) matched = true;
    if (!matched && seedDomain.length > 0 && !FREEMAIL_DOMAINS.has(seedDomain) && senderHost(email.sender) === seedDomain) matched = true;
    if (!matched && seedTopicKey !== undefined && item !== undefined && extString(item.ext, "topic_key") === seedTopicKey) matched = true;
    if (!matched) {
      const tokens = affairTokens(`${email.subject} ${item?.title ?? ""} ${item?.summary ?? ""}`);
      if (sharedTokenCount(seedTokens, tokens) >= 2) matched = true;
    }
    if (matched) related.push(email);
  }
  related.sort((left, right) => right.receivedAt - left.receivedAt);
  const max = Math.max(1, Math.min(MAX_EVENT_CHAIN_NODES - 1, Math.floor(limit)));
  return related.slice(0, max);
}

export interface CreateChainFromEmailInput {
  seedEmailId: string;
  relatedEmailIds?: readonly string[];
  title: string;
  projectId?: string | null;
  canonicalStage?: CanonicalEventStage;
  statusLabel?: string;
  color?: string;
  outputLanguage?: string;
}

export async function createChainFromEmail(
  store: CleverInboxStore,
  input: CreateChainFromEmailInput,
): Promise<{ chain: EventChainRecord; boundCount: number }> {
  const seed = await store.emails.get(input.seedEmailId);
  if (seed === undefined) throw new Error("Seed email not found");
  const language = input.outputLanguage ?? "en-US";
  const stage = input.canonicalStage ?? "planning";
  const requested = [input.seedEmailId, ...(input.relatedEmailIds ?? [])]
    .map((id) => id.trim())
    .filter((id, index, list) => id.length > 0 && list.indexOf(id) === index);
  const emails: StoredEmail[] = [];
  for (const id of requested) {
    const email = await store.emails.get(id);
    if (email !== undefined) emails.push(email);
  }
  if (emails.length > MAX_EVENT_CHAIN_NODES) throw new EventChainNodeLimitError();
  const items = await store.items.toArray();
  const itemsByEmail = new Map<string, ExtractedItem[]>();
  for (const item of items) {
    const bucket = itemsByEmail.get(item.emailId);
    if (bucket === undefined) itemsByEmail.set(item.emailId, [item]);
    else bucket.push(item);
  }
  const seedItems = itemsByEmail.get(seed.id) ?? [];
  const seedPrimary = seedItems.reduce<ExtractedItem | undefined>((best, item) => best === undefined || item.importanceScore > best.importanceScore ? item : best, undefined);
  const title = neutralizeFenceMarkers(input.title).trim() || (seedPrimary?.title.trim() ?? "") || seed.subject.trim() || "Untitled chain";
  const chain = freshChain({
    topicKey: topicKeyFromSubject(title),
    title,
    projectId: input.projectId ?? null,
    stage,
    statusLabel: sanitizeStatusLabel(input.statusLabel, stage, language) ?? defaultStageLabel(stage, language),
    manualRank: nextManualRank(await store.listEventChains({})),
    occurredAt: emails.reduce((max, email) => Math.max(max, email.receivedAt), 0) || Date.now(),
    isManualChain: true,
    color: input.color,
  });
  await store.putEventChain(chain);
  const boundEmailIds: string[] = [];
  for (const email of emails) {
    const own = (itemsByEmail.get(email.id) ?? [])
      .slice()
      .sort((left, right) => right.importanceScore - left.importanceScore);
    const primary = own[0];
    const nodeTitle = email.subject.trim() || primary?.title.trim() || chain.title;
    const occurredAt = primary !== undefined && primary.receivedAt > 0 ? primary.receivedAt : email.receivedAt;
    const node: EventNodeRecord = {
      id: nodeIdForEmail(email.id, primary?.id ?? "manual"),
      chainId: chain.id,
      emailId: email.id,
      itemId: primary?.id ?? null,
      source: "email",
      title: nodeTitle,
      note: primary !== undefined && primary.summary.trim().length > 0 ? primary.summary.trim() : undefined,
      occurredAt,
      createdAt: Date.now(),
    };
    await store.putEventNode(node);
    boundEmailIds.push(email.id);
  }
  chain.boundEmailIds = boundEmailIds;
  chain.unboundEmailIds = [];
  chain.lastActivityAt = emails.reduce((max, email) => Math.max(max, email.receivedAt), 0) || chain.lastActivityAt;
  chain.updatedAt = Date.now();
  await store.putEventChain(chain);
  await clearChainSuppressionForEmails(store, boundEmailIds, { projectId: chain.projectId, topicKey: chain.topicKey });
  return { chain, boundCount: boundEmailIds.length };
}

export type JunkChainReason = "empty_ghost" | "single_noise" | "duplicate_shell";

export interface JunkEventChainPreview {
  chain: EventChainRecord;
  nodeCount: number;
  reason: JunkChainReason;
}

export async function previewJunkEventChains(store: CleverInboxStore): Promise<JunkEventChainPreview[]> {
  const [chains, nodes, emails, items] = await Promise.all([
    store.listEventChains({ includeArchived: true }),
    store.event_nodes.toArray(),
    store.emails.toArray(),
    store.items.toArray(),
  ]);
  const nodesByChain = new Map<string, EventNodeRecord[]>();
  for (const node of nodes) {
    const bucket = nodesByChain.get(node.chainId);
    if (bucket === undefined) nodesByChain.set(node.chainId, [node]);
    else bucket.push(node);
  }
  const emailById = new Map(emails.map((email) => [email.id, email] as const));
  const itemsByEmail = new Map<string, ExtractedItem[]>();
  for (const item of items) {
    const bucket = itemsByEmail.get(item.emailId);
    if (bucket === undefined) itemsByEmail.set(item.emailId, [item]);
    else bucket.push(item);
  }
  const healthyKeys = new Set<string>();
  for (const chain of chains) {
    const count = nodesByChain.get(chain.id)?.length ?? 0;
    if (count > 0 || chain.isManualChain === true) healthyKeys.add(chainKey(chain.projectId, chain.topicKey));
  }
  const preview: JunkEventChainPreview[] = [];
  for (const chain of chains) {
    if (chain.isManualChain === true) continue;
    const chainNodes = nodesByChain.get(chain.id) ?? [];
    if (chainNodes.length === 0) {
      const key = chainKey(chain.projectId, chain.topicKey);
      preview.push({ chain, nodeCount: 0, reason: healthyKeys.has(key) ? "duplicate_shell" : "empty_ghost" });
      continue;
    }
    if (chainNodes.length !== 1) continue;
    const only = chainNodes[0];
    if (only === undefined || only.emailId === null) continue;
    const email = emailById.get(only.emailId);
    const emailItems = email === undefined ? [] : itemsByEmail.get(email.id) ?? [];
    const item = emailItems.find((entry) => entry.id === only.itemId) ?? emailItems[0];
    const noise = chain.projectId === null && email !== undefined && item !== undefined ? isAutoChainNoiseCandidate(email, item) : false;
    const settledOrphan = chain.canonicalStage === "completed" && chain.projectId === null && chain.boundEmailIds.length === 0;
    if (noise || settledOrphan) preview.push({ chain, nodeCount: 1, reason: "single_noise" });
  }
  return preview;
}

export async function cleanJunkEventChains(
  store: CleverInboxStore,
  chainIds?: readonly string[],
): Promise<{ removedChainCount: number; removedNodeCount: number }> {
  const allowed = chainIds === undefined ? null : new Set(chainIds);
  const preview = await previewJunkEventChains(store);
  const targets = preview.filter((entry) => allowed === null || allowed.has(entry.chain.id));
  if (targets.length === 0) return { removedChainCount: 0, removedNodeCount: 0 };
  const targetChainIds = targets.map((entry) => entry.chain.id);
  const targetChainIdSet = new Set(targetChainIds);
  const nodes = await store.event_nodes.toArray();
  const nodeIdsByChain = new Map<string, string[]>();
  for (const node of nodes) {
    if (!targetChainIdSet.has(node.chainId)) continue;
    const bucket = nodeIdsByChain.get(node.chainId);
    if (bucket === undefined) nodeIdsByChain.set(node.chainId, [node.id]);
    else bucket.push(node.id);
  }
  let removedChainCount = 0;
  let removedNodeCount = 0;
  for (let offset = 0; offset < targetChainIds.length; offset += 256) {
    const chainChunk = targetChainIds.slice(offset, offset + 256);
    const nodeIds: string[] = [];
    for (const chainId of chainChunk) {
      const ids = nodeIdsByChain.get(chainId);
      if (ids !== undefined) nodeIds.push(...ids);
    }
    await store.transaction("rw", store.event_nodes, store.event_chains, async () => {
      for (let nodeOffset = 0; nodeOffset < nodeIds.length; nodeOffset += 256) {
        await store.event_nodes.bulkDelete(nodeIds.slice(nodeOffset, nodeOffset + 256));
      }
      await store.event_chains.bulkDelete(chainChunk);
    });
    removedChainCount += chainChunk.length;
    removedNodeCount += nodeIds.length;
  }
  return { removedChainCount, removedNodeCount };
}

export interface DeletedEventChainsSnapshot {
  deletedChains: EventChainRecord[];
  deletedNodes: EventNodeRecord[];
  previousSuppressions: EventChainSuppressionRecord[];
  addedSuppressionIds: string[];
  affectedItemFlags: Array<{ itemId: string; prevChainSuppressed: boolean }>;
}

export interface BatchRemoveNodesResult {
  removedNodeCount: number;
  unboundEmailIds: string[];
  chainAutoDeleted: boolean;
  deletedSnapshot?: DeletedEventChainsSnapshot;
}

function mergeUniqueStrings(...lists: ReadonlyArray<readonly string[]>): string[] {
  const output: string[] = [];
  const seen = new Set<string>();
  for (const list of lists) {
    for (const value of list) {
      if (typeof value !== "string" || value.trim().length === 0 || seen.has(value)) continue;
      seen.add(value);
      output.push(value);
    }
  }
  return output;
}

async function markItemsChainSuppressed(
  store: CleverInboxStore,
  emailIds: readonly string[],
): Promise<Array<{ itemId: string; prevChainSuppressed: boolean }>> {
  if (emailIds.length === 0) return [];
  const items = await store.items.where("emailId").anyOf([...emailIds]).toArray();
  const affected: Array<{ itemId: string; prevChainSuppressed: boolean }> = [];
  const toPut: ExtractedItem[] = [];
  for (const item of items) {
    const prev = item.ext["chain_suppressed"] === true;
    affected.push({ itemId: item.id, prevChainSuppressed: prev });
    if (!prev) toPut.push({ ...item, ext: { ...item.ext, chain_suppressed: true } });
  }
  if (toPut.length > 0) await store.items.bulkPut(toPut);
  return affected;
}

export async function deleteEventChains(
  store: CleverInboxStore,
  chainIds: readonly string[],
): Promise<DeletedEventChainsSnapshot> {
  const ids = mergeUniqueStrings(chainIds);
  const empty: DeletedEventChainsSnapshot = {
    deletedChains: [],
    deletedNodes: [],
    previousSuppressions: [],
    addedSuppressionIds: [],
    affectedItemFlags: [],
  };
  if (ids.length === 0) return empty;
  const now = Date.now();
  let snapshot = empty;
  await store.transaction(
    "rw",
    [store.event_chains, store.event_nodes, store.event_chain_suppressions, store.items, store.emails],
    async () => {
      const chainRows = await store.event_chains.bulkGet(ids);
      const foundChains = chainRows.filter((row): row is EventChainRecord => row !== undefined);
      if (foundChains.length === 0) return;
      const foundIds = foundChains.map((chain) => chain.id);
      const foundIdSet = new Set(foundIds);
      const allNodes = await store.event_nodes.toArray();
      const deletedNodes = allNodes.filter((node) => foundIdSet.has(node.chainId));
      const emailIdSet = new Set<string>();
      for (const chain of foundChains) for (const emailId of chain.boundEmailIds) emailIdSet.add(emailId);
      for (const node of deletedNodes) if (node.emailId !== null) emailIdSet.add(node.emailId);
      const emailIds = [...emailIdSet];
      const emailRows = emailIds.length > 0 ? await store.emails.bulkGet(emailIds) : [];
      let maxReceivedAt = 0;
      for (const email of emailRows) {
        if (email !== undefined && email.receivedAt > maxReceivedAt) maxReceivedAt = email.receivedAt;
      }
      const pending = new Map<string, EventChainSuppressionRecord>();
      const previousSuppressions: EventChainSuppressionRecord[] = [];
      const addedSuppressionIds: string[] = [];
      for (const chain of foundChains) {
        const suppressionId = buildSuppressionId(chain.projectId, chain.topicKey, chain.id);
        const existing = await store.event_chain_suppressions.get(suppressionId);
        if (existing !== undefined) {
          if (!previousSuppressions.some((row) => row.id === suppressionId)) {
            previousSuppressions.push({ ...existing, suppressedEmailIds: [...existing.suppressedEmailIds] });
          }
        } else if (!addedSuppressionIds.includes(suppressionId)) {
          addedSuppressionIds.push(suppressionId);
        }
        const chainEmailIds: string[] = [...chain.boundEmailIds];
        for (const node of deletedNodes) {
          if (node.chainId === chain.id && node.emailId !== null) chainEmailIds.push(node.emailId);
        }
        const merged = pending.get(suppressionId);
        const previousEmailIds = merged?.suppressedEmailIds ?? existing?.suppressedEmailIds ?? [];
        const suppressedEmailIds = mergeUniqueStrings(previousEmailIds, chainEmailIds);
        const suppressedUpToTimestamp = Math.max(
          now,
          maxReceivedAt,
          chain.lastActivityAt,
          merged?.suppressedUpToTimestamp ?? 0,
        );
        pending.set(suppressionId, {
          id: suppressionId,
          projectId: chain.projectId,
          topicKey: chain.topicKey,
          titleStem: normalizeTopicKey(chain.title) || chain.topicKey,
          suppressedUpToTimestamp,
          suppressedEmailIds,
          updatedAt: now,
        });
      }
      const affectedItemFlags = await markItemsChainSuppressed(store, emailIds);
      await store.putEventChainSuppressions([...pending.values()]);
      if (deletedNodes.length > 0) await store.event_nodes.bulkDelete(deletedNodes.map((node) => node.id));
      await store.event_chains.bulkDelete(foundIds);
      snapshot = {
        deletedChains: foundChains,
        deletedNodes,
        previousSuppressions,
        addedSuppressionIds,
        affectedItemFlags,
      };
    },
  );
  return snapshot;
}

export async function restoreDeletedEventChains(
  store: CleverInboxStore,
  snapshot: DeletedEventChainsSnapshot,
): Promise<void> {
  await store.transaction(
    "rw",
    [store.event_chains, store.event_nodes, store.event_chain_suppressions, store.items],
    async () => {
      if (snapshot.deletedChains.length > 0) await store.event_chains.bulkPut([...snapshot.deletedChains]);
      if (snapshot.deletedNodes.length > 0) await store.event_nodes.bulkPut([...snapshot.deletedNodes]);
      if (snapshot.addedSuppressionIds.length > 0) {
        await store.deleteEventChainSuppressions(snapshot.addedSuppressionIds);
      }
      if (snapshot.previousSuppressions.length > 0) {
        await store.putEventChainSuppressions(snapshot.previousSuppressions);
      }
      if (snapshot.affectedItemFlags.length > 0) {
        const itemIds = snapshot.affectedItemFlags.map((flag) => flag.itemId);
        const rows = await store.items.bulkGet(itemIds);
        const toPut: ExtractedItem[] = [];
        for (let index = 0; index < snapshot.affectedItemFlags.length; index += 1) {
          const flag = snapshot.affectedItemFlags[index];
          const row = rows[index];
          if (flag === undefined || row === undefined) continue;
          const ext = { ...row.ext };
          if (flag.prevChainSuppressed) ext["chain_suppressed"] = true;
          else delete ext["chain_suppressed"];
          toPut.push({ ...row, ext });
        }
        if (toPut.length > 0) await store.items.bulkPut(toPut);
      }
    },
  );
}

export async function batchRemoveNodesFromChain(
  store: CleverInboxStore,
  chainId: string,
  nodeIds: readonly string[],
): Promise<BatchRemoveNodesResult> {
  const nodeIdSet = new Set(mergeUniqueStrings(nodeIds));
  const now = Date.now();
  let result: BatchRemoveNodesResult = { removedNodeCount: 0, unboundEmailIds: [], chainAutoDeleted: false };
  if (nodeIdSet.size === 0) return result;
  await store.transaction(
    "rw",
    [store.event_chains, store.event_nodes, store.event_chain_suppressions, store.items, store.emails],
    async () => {
      const chain = await store.event_chains.get(chainId);
      if (chain === undefined) return;
      const allNodes = await store.event_nodes.where("chainId").equals(chainId).toArray();
      const removed = allNodes.filter((node) => nodeIdSet.has(node.id));
      if (removed.length === 0) return;
      const removedNodeIds = new Set(removed.map((node) => node.id));
      const remaining = allNodes.filter((node) => !removedNodeIds.has(node.id));
      const removedEmailIds = mergeUniqueStrings(
        removed.filter((node) => node.emailId !== null).map((node) => node.emailId as string),
      );
      const remainingEmailIds = new Set(
        remaining.filter((node) => node.emailId !== null).map((node) => node.emailId as string),
      );
      if (remaining.length === 0 && chain.isManualChain !== true) {
        const emailIdSet = new Set<string>(chain.boundEmailIds);
        for (const emailId of removedEmailIds) emailIdSet.add(emailId);
        const emailIds = [...emailIdSet];
        const emailRows = emailIds.length > 0 ? await store.emails.bulkGet(emailIds) : [];
        let maxReceivedAt = 0;
        for (const email of emailRows) {
          if (email !== undefined && email.receivedAt > maxReceivedAt) maxReceivedAt = email.receivedAt;
        }
        const suppressionId = buildSuppressionId(chain.projectId, chain.topicKey, chain.id);
        const existing = await store.event_chain_suppressions.get(suppressionId);
        const previousSuppressions: EventChainSuppressionRecord[] = existing === undefined
          ? []
          : [{ ...existing, suppressedEmailIds: [...existing.suppressedEmailIds] }];
        const addedSuppressionIds = existing === undefined ? [suppressionId] : [];
        const suppressedEmailIds = mergeUniqueStrings(
          existing?.suppressedEmailIds ?? [],
          chain.boundEmailIds,
          removedEmailIds,
        );
        await store.putEventChainSuppressions([{
          id: suppressionId,
          projectId: chain.projectId,
          topicKey: chain.topicKey,
          titleStem: normalizeTopicKey(chain.title) || chain.topicKey,
          suppressedUpToTimestamp: Math.max(now, maxReceivedAt, chain.lastActivityAt),
          suppressedEmailIds,
          updatedAt: now,
        }]);
        const affectedItemFlags = await markItemsChainSuppressed(store, emailIds);
        await store.event_nodes.bulkDelete(removed.map((node) => node.id));
        await store.event_chains.delete(chain.id);
        result = {
          removedNodeCount: removed.length,
          unboundEmailIds: removedEmailIds,
          chainAutoDeleted: true,
          deletedSnapshot: {
            deletedChains: [chain],
            deletedNodes: removed,
            previousSuppressions,
            addedSuppressionIds,
            affectedItemFlags,
          },
        };
        return;
      }
      await store.event_nodes.bulkDelete(removed.map((node) => node.id));
      const boundEmailIds = chain.boundEmailIds.filter((emailId) => !removedEmailIds.includes(emailId));
      const unboundEmailIds = mergeUniqueStrings(chain.unboundEmailIds, removedEmailIds)
        .filter((emailId) => !remainingEmailIds.has(emailId));
      const lastActivityAt = remaining.reduce((max, node) => Math.max(max, node.occurredAt), 0);
      await store.event_chains.put({
        ...chain,
        boundEmailIds,
        unboundEmailIds,
        lastActivityAt: lastActivityAt > 0 ? lastActivityAt : chain.lastActivityAt,
        updatedAt: now,
      });
      result = { removedNodeCount: removed.length, unboundEmailIds: removedEmailIds, chainAutoDeleted: false };
    },
  );
  return result;
}

async function clearChainSuppressionForEmails(
  store: CleverInboxStore,
  emailIds: readonly string[],
  opts?: { projectId?: string | null; topicKey?: string },
): Promise<void> {
  const ids = new Set(mergeUniqueStrings(emailIds));
  if (ids.size === 0) return;
  const all = await store.listEventChainSuppressions();
  const toDelete: string[] = [];
  const toPut: EventChainSuppressionRecord[] = [];
  const normalizedTopic = opts?.topicKey !== undefined ? opts.topicKey.trim() : "";
  for (const row of all) {
    const topicMatches = normalizedTopic.length > 0
      && row.topicKey === normalizedTopic
      && (opts?.projectId === undefined || row.projectId === opts.projectId);
    if (topicMatches) {
      toDelete.push(row.id);
      continue;
    }
    const remaining = row.suppressedEmailIds.filter((emailId) => !ids.has(emailId));
    if (remaining.length === row.suppressedEmailIds.length) continue;
    if (remaining.length === 0) toDelete.push(row.id);
    else toPut.push({ ...row, suppressedEmailIds: remaining, updatedAt: Date.now() });
  }
  if (toDelete.length > 0) await store.deleteEventChainSuppressions(toDelete);
  if (toPut.length > 0) await store.putEventChainSuppressions(toPut);
  const items = await store.items.where("emailId").anyOf([...ids]).toArray();
  const toPutItems: ExtractedItem[] = [];
  for (const item of items) {
    if (item.ext["chain_suppressed"] !== true) continue;
    const ext = { ...item.ext };
    delete ext["chain_suppressed"];
    toPutItems.push({ ...item, ext });
  }
  if (toPutItems.length > 0) await store.items.bulkPut(toPutItems);
}

