import type { ExtractedItem, Rule, StoredEmail } from "../../index";
import { getExtraTags } from "../components/emailDetailHelpers";
import { resolveRuleReference, type ToolValidationFailure } from "../copilot/copilotEntityResolver";
import type { RadarResolvedEntry } from "./radarSelector";

const DAY_MS = 86_400_000;
const UNMATCHED_RULE_ID = "__unmatched__";
const UNMATCHED_ALIASES = new Set<string>(["__unmatched__", "unclassified", "uncategorized", "未分类"]);

export type BulkSpecialType = "otp" | "promo" | "newsletter" | "Notification";
export const BULK_SPECIAL_TYPES: readonly BulkSpecialType[] = ["otp", "promo", "newsletter", "Notification"];

const OTP_SIGNATURE_RE = /验证码|动态码|校验码|安全码|确认码|一次性密码|登录码|verification\s*code|security\s*code|one[-\s]?time\s*(?:password|passcode|code)|auth(?:entication)?\s*code|login\s*code|\botp\b|\b2fa\b|\bmfa\s*code\b/i;
const PROMO_RULE_RE = /广告|促销|营销|推广|优惠|折扣|特惠|大促|活动促销|商业推广|\bpromo(?:tion|tions|tional)?\b|\bmarketing\b|\badvertis(?:ing|ement)?\b|\bcoupon\b|\bdiscount\b|\bdeals?\b|\bsale\b|special\s*offer/i;
const PROMO_CONTENT_RE = /广告|促销|营销|推广|限时优惠|满减|折扣|优惠券|特惠|大促|秒杀|抢购|领券|会员专享|买一送一|新品首发|好物推荐|精选特卖|商业推广|活动特惠|unsubscribe\s*from\s*(?:marketing|promotional)|promotional|special\s*offer|limited[-\s]*time\s*(?:offer|deal)|flash\s*sale|\d+%\s*off\b|\bpromo(?:tion|tional)?\b|\bmarketing\b|\bcoupons?\b|\bdiscounts?\b|exclusive\s*deal/i;
const NEWSLETTER_RE = /订阅|周刊|月刊|日报|简讯|新闻通讯|资讯精选|\bnewsletter\b|weekly\s*digest|monthly\s*digest|daily\s*digest|\bsubstack\b|mailing\s*list/i;
const NOTIFICATION_RE = /系统通知|自动通知|消息提醒|状态通知|\bnotifications?\b|no-?reply@|noreply@/i;

const OTP_SYNONYM_RE = /^(?:验证码|动态码|校验码|安全码|确认码|登录码|一次性密码|otp|2fa|mfa|code|verification\s*code|security\s*code|auth\s*code|one-time\s*code)$/i;
const PROMO_SYNONYM_RE = /^(?:广告|促销|营销|推广|优惠|折扣|特惠|大促|活动|活动促销|广告营销|广告促销|营销推广|商业推广|优惠券|promo|promotions?|promotional|marketing|ads?|advertis(?:ing|ement)|discounts?|coupons?|deals?|sales?|special\s*offers?)$/i;
const NEWSLETTER_SYNONYM_RE = /^(?:订阅|周刊|月刊|日报|简讯|newsletter|digest)$/i;
const NOTIFICATION_SYNONYM_RE = /^(?:通知|系统通知|自动通知|notifications?)$/i;

function synonymRegexFor(type: BulkSpecialType): RegExp {
  if (type === "otp") return OTP_SYNONYM_RE;
  if (type === "promo") return PROMO_SYNONYM_RE;
  if (type === "newsletter") return NEWSLETTER_SYNONYM_RE;
  return NOTIFICATION_SYNONYM_RE;
}

export function normalizeSpecialTypes(raw: unknown): BulkSpecialType[] {
  const values = Array.isArray(raw) ? raw : typeof raw === "string" ? [raw] : [];
  const resolved = new Set<BulkSpecialType>();
  for (const entry of values) {
    if (typeof entry !== "string") continue;
    const token = entry.trim().toLowerCase();
    if (token.length === 0) continue;
    if (token === "otp" || token === "verification" || token === "验证码") resolved.add("otp");
    else if (token === "promo" || token === "promotion" || token === "promotions" || token === "marketing" || token === "ad" || token === "ads" || token === "广告" || token === "促销") resolved.add("promo");
    else if (token === "newsletter" || token === "digest" || token === "订阅") resolved.add("newsletter");
    else if (token === "notification" || token === "通知") resolved.add("Notification");
  }
  return [...resolved];
}

function ruleNameOf(item: ExtractedItem, ruleNameById: ReadonlyMap<string, string>): string {
  if (item.ruleId === null) return "";
  return ruleNameById.get(item.ruleId) ?? "";
}

export function isOtpEmailOrItem(email: StoredEmail, items: readonly ExtractedItem[]): boolean {
  if (email.specialType === "otp_fasttrack") return true;
  if (typeof email.otpCode === "string" && email.otpCode.trim().length > 0) return true;
  for (const item of items) {
    const reference = item.fields["otp_or_ref"];
    if (typeof reference === "string" && reference.trim().length > 0) return true;
    if (item.ext["fast_track_type"] === "otp") return true;
  }
  const haystack = [email.subject, email.otpSentence ?? "", ...items.flatMap((item) => [item.title, item.summary, ...getExtraTags(item)])].join(" ");
  return OTP_SIGNATURE_RE.test(haystack);
}

export function isPromoEmailOrItem(
  email: StoredEmail,
  items: readonly ExtractedItem[],
  ruleNameById: ReadonlyMap<string, string>,
): boolean {
  for (const item of items) {
    if (item.ext["fast_track_type"] === "promo") return true;
    const ruleName = ruleNameOf(item, ruleNameById);
    if (ruleName.length > 0 && PROMO_RULE_RE.test(ruleName)) return true;
    if (getExtraTags(item).some((tag) => PROMO_RULE_RE.test(tag))) return true;
  }
  const haystack = [email.subject, ...items.flatMap((item) => [item.title, item.summary])].join(" ");
  return PROMO_CONTENT_RE.test(haystack);
}

export function isNewsletterEmailOrItem(
  email: StoredEmail,
  items: readonly ExtractedItem[],
  ruleNameById: ReadonlyMap<string, string>,
): boolean {
  const haystack = [
    email.subject,
    email.sender,
    ...items.flatMap((item) => [item.title, item.summary, ruleNameOf(item, ruleNameById), ...getExtraTags(item)]),
  ].join(" ");
  return NEWSLETTER_RE.test(haystack);
}

export function isNotificationEmailOrItem(
  email: StoredEmail,
  items: readonly ExtractedItem[],
  ruleNameById: ReadonlyMap<string, string>,
): boolean {
  const haystack = [
    email.subject,
    email.sender,
    ...items.flatMap((item) => [item.title, item.summary, ruleNameOf(item, ruleNameById), ...getExtraTags(item)]),
  ].join(" ");
  return NOTIFICATION_RE.test(haystack);
}

export interface ServerBulkFilterCriteria {
  includeKeywords: string[];
  allKeywords: string[];
  specialTypes: BulkSpecialType[];
  ruleIds: string[];
  senders: string[];
  olderThanDays: number | null;
  olderThanMonths: number | null;
  dateBeforeMs: number | null;
  dateToInclusiveMs: number | null;
  dateAfterMs: number | null;
  excludeKeywords: string[];
  excludeIds: string[];
  excludeRuleIds: string[];
}

export type ServerBulkCriteriaParseResult = { ok: true; criteria: ServerBulkFilterCriteria } | ToolValidationFailure;

function toTextArray(raw: unknown): string[] {
  if (typeof raw === "string") {
    return raw.split(/[,，;；\n|]+/).map((part) => part.trim()).filter((part) => part.length > 0);
  }
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const entry of raw) if (typeof entry === "string" && entry.trim().length > 0) out.push(entry.trim());
  return out;
}

function positiveNumberOrNull(raw: unknown): number | null {
  return typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? raw : null;
}

function dateBoundaryStart(raw: unknown): number | null {
  if (typeof raw !== "string" || raw.trim().length === 0) return null;
  const value = raw.trim();
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value;
  const timestamp = new Date(normalized).getTime();
  return Number.isFinite(timestamp) ? timestamp : null;
}

function dateBoundaryEnd(raw: unknown): number | null {
  if (typeof raw !== "string" || raw.trim().length === 0) return null;
  const value = raw.trim();
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T23:59:59.999` : value;
  const timestamp = new Date(normalized).getTime();
  return Number.isFinite(timestamp) ? timestamp : null;
}

function ruleResolutionFailure(rawValue: string, field: string): ToolValidationFailure {
  return {
    ok: false,
    errorCode: "RULE_NOT_FOUND",
    field,
    message: `No configured category rule matched "${rawValue}". If you are filtering by a topic rather than a configured rule, use specialTypes or includeKeywords instead.`,
    userFriendlyMessage: `没有找到该分类规则，请改用邮件类型或关键词筛选。 / No matching category rule; use special type or keyword filters instead.`,
  };
}

function resolveRuleIdList(
  raw: unknown,
  rules: readonly Rule[],
  field: string,
): { ok: true; ids: string[] } | ToolValidationFailure {
  const values = toTextArray(raw);
  const ids = new Set<string>();
  for (const value of values) {
    const lowered = value.toLowerCase();
    if (UNMATCHED_ALIASES.has(lowered)) {
      ids.add(UNMATCHED_RULE_ID);
      continue;
    }
    const resolved = resolveRuleReference(value, rules);
    if (!resolved.ok) return ruleResolutionFailure(value, field);
    if (resolved.ruleId !== null) ids.add(resolved.ruleId);
  }
  return { ok: true, ids: [...ids] };
}

export function parseServerBulkCriteria(rawArgs: Record<string, unknown>, rules: readonly Rule[]): ServerBulkCriteriaParseResult {
  const includeKeywords = toTextArray(rawArgs["includeKeywords"]);
  const allKeywords = toTextArray(rawArgs["allKeywords"]);
  const specialTypes = normalizeSpecialTypes(rawArgs["specialTypes"]);
  const senderList = toTextArray(rawArgs["senders"]);
  const legacySender = typeof rawArgs["sender"] === "string" ? rawArgs["sender"].trim() : "";
  const senders = [...new Set(legacySender.length > 0 ? [...senderList, legacySender] : senderList)];
  const excludeKeywords = toTextArray(rawArgs["excludeKeywords"]);
  const excludeIds = toTextArray(rawArgs["excludeIds"]);

  const includeRule = resolveRuleIdList(rawArgs["ruleIds"], rules, "ruleIds");
  if (includeRule.ok !== true) return includeRule;
  const excludeRule = resolveRuleIdList(rawArgs["excludeRuleIds"], rules, "excludeRuleIds");
  if (excludeRule.ok !== true) return excludeRule;

  const olderThanDays = positiveNumberOrNull(rawArgs["olderThanDays"]);
  const olderThanMonths = positiveNumberOrNull(rawArgs["olderThanMonths"]);
  const dateBeforeMs = dateBoundaryStart(rawArgs["dateBefore"] ?? rawArgs["beforeDate"]);
  const dateToInclusiveMs = dateBoundaryEnd(rawArgs["toDate"] ?? rawArgs["dateTo"]);
  const dateAfterMs = dateBoundaryStart(rawArgs["dateAfter"] ?? rawArgs["fromDate"] ?? rawArgs["dateFrom"]);

  return {
    ok: true,
    criteria: {
      includeKeywords,
      allKeywords,
      specialTypes,
      ruleIds: includeRule.ids,
      senders,
      olderThanDays,
      olderThanMonths,
      dateBeforeMs,
      dateToInclusiveMs,
      dateAfterMs,
      excludeKeywords,
      excludeIds,
      excludeRuleIds: excludeRule.ids,
    },
  };
}

export function hasPositiveBulkCriteria(criteria: ServerBulkFilterCriteria): boolean {
  return criteria.includeKeywords.length > 0
    || criteria.allKeywords.length > 0
    || criteria.specialTypes.length > 0
    || criteria.ruleIds.length > 0
    || criteria.senders.length > 0
    || criteria.olderThanDays !== null
    || criteria.olderThanMonths !== null
    || criteria.dateBeforeMs !== null
    || criteria.dateToInclusiveMs !== null
    || criteria.dateAfterMs !== null;
}

export function hasAnyBulkCriteria(criteria: ServerBulkFilterCriteria): boolean {
  return hasPositiveBulkCriteria(criteria)
    || criteria.excludeKeywords.length > 0
    || criteria.excludeIds.length > 0
    || criteria.excludeRuleIds.length > 0;
}

function buildRuleNameLowerMap(rules: readonly Rule[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const rule of rules) map.set(rule.id, rule.name.toLowerCase());
  return map;
}

function emailHaystack(email: StoredEmail, items: readonly ExtractedItem[], ruleNameById: ReadonlyMap<string, string>): string {
  const parts: string[] = [email.subject, email.sender, email.otpSentence ?? ""];
  for (const item of items) {
    parts.push(item.title, item.summary);
    if (item.ruleId !== null) parts.push(ruleNameById.get(item.ruleId) ?? "");
    parts.push(...getExtraTags(item));
  }
  return parts.join(" ").toLowerCase();
}

function specialTypeMatches(
  type: BulkSpecialType,
  email: StoredEmail,
  items: readonly ExtractedItem[],
  ruleNameById: ReadonlyMap<string, string>,
): boolean {
  if (type === "otp") return isOtpEmailOrItem(email, items);
  if (type === "promo") return isPromoEmailOrItem(email, items, ruleNameById);
  if (type === "newsletter") return isNewsletterEmailOrItem(email, items, ruleNameById);
  return isNotificationEmailOrItem(email, items, ruleNameById);
}

function allKeywordsAreTypeSynonyms(keywords: readonly string[], specialTypes: readonly BulkSpecialType[]): boolean {
  if (keywords.length === 0 || specialTypes.length === 0) return false;
  return keywords.every((keyword) => specialTypes.some((type) => synonymRegexFor(type).test(keyword.trim())));
}

function matchesPositiveDimensions(
  email: StoredEmail,
  items: readonly ExtractedItem[],
  ruleNameById: ReadonlyMap<string, string>,
  criteria: ServerBulkFilterCriteria,
  haystackLower: string,
  nowMs: number,
): boolean {
  const hasSpecial = criteria.specialTypes.length > 0;
  const hasInclude = criteria.includeKeywords.length > 0;
  if (hasSpecial && hasInclude) {
    const specialMatch = criteria.specialTypes.some((type) => specialTypeMatches(type, email, items, ruleNameById));
    const includeMatch = criteria.includeKeywords.some((keyword) => haystackLower.includes(keyword.toLowerCase()));
    const genericUnion = allKeywordsAreTypeSynonyms(criteria.includeKeywords, criteria.specialTypes);
    if (genericUnion) {
      if (!(specialMatch || includeMatch)) return false;
    } else if (!(specialMatch && includeMatch)) {
      return false;
    }
  } else if (hasSpecial) {
    if (!criteria.specialTypes.some((type) => specialTypeMatches(type, email, items, ruleNameById))) return false;
  } else if (hasInclude) {
    if (!criteria.includeKeywords.some((keyword) => haystackLower.includes(keyword.toLowerCase()))) return false;
  }

  if (criteria.allKeywords.length > 0 && !criteria.allKeywords.every((keyword) => haystackLower.includes(keyword.toLowerCase()))) return false;

  if (criteria.ruleIds.length > 0) {
    const matchedRuleIds = new Set<string>();
    for (const item of items) matchedRuleIds.add(item.ruleId === null ? UNMATCHED_RULE_ID : item.ruleId);
    if (items.length === 0) matchedRuleIds.add(UNMATCHED_RULE_ID);
    if (!criteria.ruleIds.some((id) => matchedRuleIds.has(id))) return false;
  }

  if (criteria.senders.length > 0) {
    const senderLower = email.sender.toLowerCase();
    if (!criteria.senders.some((sender) => senderLower.includes(sender.toLowerCase()))) return false;
  }

  if (criteria.olderThanDays !== null && !(email.receivedAt < nowMs - criteria.olderThanDays * DAY_MS)) return false;
  if (criteria.olderThanMonths !== null && !(email.receivedAt < nowMs - criteria.olderThanMonths * 30 * DAY_MS)) return false;
  if (criteria.dateBeforeMs !== null && !(email.receivedAt < criteria.dateBeforeMs)) return false;
  if (criteria.dateToInclusiveMs !== null && !(email.receivedAt <= criteria.dateToInclusiveMs)) return false;
  if (criteria.dateAfterMs !== null && !(email.receivedAt >= criteria.dateAfterMs)) return false;
  return true;
}

function matchesNegativeDimensions(
  email: StoredEmail,
  items: readonly ExtractedItem[],
  criteria: ServerBulkFilterCriteria,
  haystackLower: string,
): boolean {
  if (criteria.excludeKeywords.length > 0 && criteria.excludeKeywords.some((keyword) => haystackLower.includes(keyword.toLowerCase()))) return false;
  if (criteria.excludeIds.length > 0) {
    const excluded = new Set(criteria.excludeIds);
    if (excluded.has(email.id)) return false;
    if (items.some((item) => excluded.has(item.id))) return false;
  }
  if (criteria.excludeRuleIds.length > 0) {
    const excludedRules = new Set(criteria.excludeRuleIds);
    if (items.some((item) => item.ruleId !== null && excludedRules.has(item.ruleId))) return false;
  }
  return true;
}

function emailMatchesCriteria(
  email: StoredEmail,
  items: readonly ExtractedItem[],
  ruleNameById: ReadonlyMap<string, string>,
  criteria: ServerBulkFilterCriteria,
  nowMs: number,
): boolean {
  const haystackLower = emailHaystack(email, items, ruleNameById);
  if (!matchesPositiveDimensions(email, items, ruleNameById, criteria, haystackLower, nowMs)) return false;
  return matchesNegativeDimensions(email, items, criteria, haystackLower);
}

export function filterEmailsWithServerCriteria(
  emails: readonly StoredEmail[],
  itemsByEmail: ReadonlyMap<string, readonly ExtractedItem[]>,
  rules: readonly Rule[],
  criteria: ServerBulkFilterCriteria,
  nowMs: number = Date.now(),
): StoredEmail[] {
  const ruleNameById = buildRuleNameLowerMap(rules);
  const matched: StoredEmail[] = [];
  for (const email of emails) {
    const items = itemsByEmail.get(email.id) ?? [];
    if (emailMatchesCriteria(email, items, ruleNameById, criteria, nowMs)) matched.push(email);
  }
  return matched;
}

export function filterRadarEntriesWithServerCriteria(
  entries: readonly RadarResolvedEntry[],
  rules: readonly Rule[],
  criteria: ServerBulkFilterCriteria,
  nowMs: number = Date.now(),
): RadarResolvedEntry[] {
  const ruleNameById = buildRuleNameLowerMap(rules);
  const matched: RadarResolvedEntry[] = [];
  for (const entry of entries) {
    if (emailMatchesCriteria(entry.email, [entry.item], ruleNameById, criteria, nowMs)) matched.push(entry);
  }
  return matched;
}

export interface BulkFacetSummary {
  byRule: Record<string, number>;
  byAge: {
    olderThan6Months: number;
    oneToSixMonths: number;
    within30Days: number;
  };
  byType: {
    otp: number;
    promo: number;
    newsletter: number;
    Notification: number;
  };
}

function buildRuleLabelMap(rules: readonly Rule[]): Map<string, string> {
  const nameCount = new Map<string, number>();
  for (const rule of rules) {
    const name = rule.name.trim();
    nameCount.set(name, (nameCount.get(name) ?? 0) + 1);
  }
  const labelById = new Map<string, string>();
  for (const rule of rules) {
    const name = rule.name.trim();
    const unique = name.length > 0 && (nameCount.get(name) ?? 0) === 1;
    labelById.set(rule.id, unique ? name : rule.id);
  }
  return labelById;
}

type FacetAccumulator = BulkFacetSummary & { labelById: Map<string, string> };

function emptyFacets(rules: readonly Rule[]): FacetAccumulator {
  const labelById = buildRuleLabelMap(rules);
  const byRule: Record<string, number> = {};
  for (const rule of rules) byRule[labelById.get(rule.id) ?? rule.id] = 0;
  byRule["unclassified"] = 0;
  return {
    byRule,
    byAge: { olderThan6Months: 0, oneToSixMonths: 0, within30Days: 0 },
    byType: { otp: 0, promo: 0, newsletter: 0, Notification: 0 },
    labelById,
  };
}

function primaryRuleLabel(items: readonly ExtractedItem[], labelById: ReadonlyMap<string, string>): string {
  let primary: ExtractedItem | undefined;
  for (const item of items) {
    if (primary === undefined || item.importanceScore > primary.importanceScore) primary = item;
  }
  if (primary === undefined || primary.ruleId === null) return "unclassified";
  return labelById.get(primary.ruleId) ?? "unclassified";
}

function accumulateFacets(
  facets: FacetAccumulator,
  email: StoredEmail,
  items: readonly ExtractedItem[],
  ruleNameById: ReadonlyMap<string, string>,
  nowMs: number,
): void {
  const label = primaryRuleLabel(items, facets.labelById);
  facets.byRule[label] = (facets.byRule[label] ?? 0) + 1;

  const ageMs = nowMs - email.receivedAt;
  if (ageMs <= 30 * DAY_MS) facets.byAge.within30Days += 1;
  else if (ageMs <= 180 * DAY_MS) facets.byAge.oneToSixMonths += 1;
  else facets.byAge.olderThan6Months += 1;

  if (isOtpEmailOrItem(email, items)) facets.byType.otp += 1;
  if (isPromoEmailOrItem(email, items, ruleNameById)) facets.byType.promo += 1;
  if (isNewsletterEmailOrItem(email, items, ruleNameById)) facets.byType.newsletter += 1;
  if (isNotificationEmailOrItem(email, items, ruleNameById)) facets.byType.Notification += 1;
}

function stripFacets(facets: FacetAccumulator): BulkFacetSummary {
  return { byRule: facets.byRule, byAge: facets.byAge, byType: facets.byType };
}

export function computeEmailFacets(
  emails: readonly StoredEmail[],
  itemsByEmail: ReadonlyMap<string, readonly ExtractedItem[]>,
  rules: readonly Rule[],
  nowMs: number = Date.now(),
): BulkFacetSummary {
  const ruleNameById = buildRuleNameLowerMap(rules);
  const facets = emptyFacets(rules);
  for (const email of emails) accumulateFacets(facets, email, itemsByEmail.get(email.id) ?? [], ruleNameById, nowMs);
  return stripFacets(facets);
}

export function computeRadarFacets(
  entries: readonly RadarResolvedEntry[],
  rules: readonly Rule[],
  nowMs: number = Date.now(),
): BulkFacetSummary {
  const ruleNameById = buildRuleNameLowerMap(rules);
  const facets = emptyFacets(rules);
  for (const entry of entries) accumulateFacets(facets, entry.email, [entry.item], ruleNameById, nowMs);
  return stripFacets(facets);
}