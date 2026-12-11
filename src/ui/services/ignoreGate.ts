import { isSenderBlocked } from "../../index";
import type { ExtractedItem, Rule, StoredEmail } from "../../index";
import type { TrackedProject } from "../state/projectStore";

export type IgnoreGateReason =
  | "manual_email"
  | "manual_item"
  | "blocked_sender"
  | "deterministic_rule"
  | "ignored_project"
  | "ignored_project_set"
  | "before_account_min_date";

export interface IgnoreGateContext {
  blockedSenders: readonly string[];
  negativeFeedback?: readonly string[];
  rules?: readonly Rule[];
  projects: readonly TrackedProject[];
  ignoredProjectSets?: ReadonlySet<string>;
  accountMinTimestamps: Readonly<Record<string, number>>;
  itemsByEmail?: ReadonlyMap<string, readonly ExtractedItem[]>;
}

export interface IgnoreDecision {
  ignored: boolean;
  reason: IgnoreGateReason | null;
}

interface SenderInfo {
  email: string;
  domain: string;
}

function senderInfo(sender: string): SenderInfo {
  const angle = /<([^<>]+)>/.exec(sender);
  const candidate = (angle?.[1] ?? sender).trim();
  const found = (/[^\s<>@,;]+@[^\s<>@,;]+/.exec(candidate)?.[0] ?? "").toLowerCase();
  const email = found.replace(/^[("']+|[)"'.,;:>]+$/g, "");
  const domain = email.includes("@") ? email.slice(email.lastIndexOf("@") + 1) : "";
  return { email, domain };
}
function domainMatches(domain: string, pattern: string): boolean {
  const clean = pattern.trim().toLowerCase().replace(/^@/, "");
  if (domain.length === 0 || clean.length === 0) return false;
  return domain === clean || domain.endsWith(`.${clean}`);
}
function matchesSenderTarget(info: SenderInfo, target: string): boolean {
  if (target.length === 0) return false;
  if (target.startsWith("@")) return domainMatches(info.domain, target);
  if (target.includes("@")) return info.email === target;
  return domainMatches(info.domain, target);
}
function matchesNegativeFeedback(email: StoredEmail, entries: readonly string[]): boolean {
  if (entries.length === 0) return false;
  const info = senderInfo(email.sender);
  const senderText = email.sender.toLowerCase();
  const subject = email.subject.toLowerCase();
  for (const raw of entries) {
    const entry = raw.trim().toLowerCase();
    if (entry.length === 0) continue;
    if (entry.startsWith("ignore:")) {
      const keyword = entry.slice("ignore:".length).trim();
      if (keyword.length > 0 && (senderText.includes(keyword) || subject.includes(keyword))) return true;
      continue;
    }
    if (entry.startsWith("sender:")) {
      if (matchesSenderTarget(info, entry.slice("sender:".length).trim())) return true;
      continue;
    }
    if (entry.startsWith("domain:")) {
      if (domainMatches(info.domain, entry.slice("domain:".length).trim())) return true;
      continue;
    }
    if (entry.startsWith("subject:")) {
      const needle = entry.slice("subject:".length).trim();
      if (needle.length > 0 && subject.includes(needle)) return true;
      continue;
    }
    if (entry.startsWith("@")) {
      if (domainMatches(info.domain, entry)) return true;
      continue;
    }
    if (entry.includes("@")) {
      if (info.email === entry) return true;
      continue;
    }
    if (domainMatches(info.domain, entry)) return true;
  }
  return false;
}

/**
 * Pre-computes the ignored project-set names exactly once per run so the per-email
 * gate never re-walks the whole project list again.
 */
export function computeIgnoredProjectSets(projects: readonly TrackedProject[]): Set<string> {
  const sets = new Set<string>();
  const grouped = new Map<string, TrackedProject[]>();
  for (const project of projects) {
    const setName = (project.setName ?? "").trim();
    if (setName.length === 0) continue;
    const list = grouped.get(setName);
    if (list === undefined) grouped.set(setName, [project]);
    else list.push(project);
  }
  for (const [setName, list] of grouped) {
    if (list.length > 0 && list.every((project) => project.isIgnored === true)) sets.add(setName);
  }
  return sets;
}

function collectIgnoredSets(ctx: IgnoreGateContext): ReadonlySet<string> {
  if (ctx.ignoredProjectSets !== undefined) return ctx.ignoredProjectSets;
  return computeIgnoredProjectSets(ctx.projects);
}
function projectIsIgnored(project: TrackedProject, ignoredSets: ReadonlySet<string>): boolean {
  if (project.isIgnored === true) return true;
  const setName = (project.setName ?? "").trim();
  return setName.length > 0 && ignoredSets.has(setName);
}
function projectMatchesEmail(project: TrackedProject, email: StoredEmail, items: readonly ExtractedItem[]): boolean {
  if (project.includedEmailIds.includes(email.id)) return true;
  for (const item of items) {
    if (item.ruleId !== null && project.linkedRuleIds.includes(item.ruleId)) return true;
  }
  const haystack = `${email.subject} ${email.sender} ${email.cleanMarkdown}`.toLowerCase();
  for (const keyword of project.keywordFilters) {
    const needle = keyword.trim().toLowerCase();
    if (needle.length > 0 && haystack.includes(needle)) return true;
  }
  return false;
}

function evaluateProjectGate(
  email: StoredEmail,
  ctx: IgnoreGateContext,
  items: readonly ExtractedItem[],
): IgnoreDecision | null {
  const ignoredSets = collectIgnoredSets(ctx);
  const includedByActive = ctx.projects.some((project) =>
    !projectIsIgnored(project, ignoredSets) && project.includedEmailIds.includes(email.id));
  if (includedByActive) return null;
  for (const project of ctx.projects) {
    if (!projectIsIgnored(project, ignoredSets)) continue;
    if (project.excludedEmailIds.includes(email.id)) continue;
    if (!projectMatchesEmail(project, email, items)) continue;
    const setName = (project.setName ?? "").trim();
    return { ignored: true, reason: setName.length > 0 ? "ignored_project_set" : "ignored_project" };
  }
  return null;
}
export function evaluateIgnoreGate(
  email: StoredEmail,
  ctx: IgnoreGateContext,
  opts?: { allowSingleManualReprocess?: boolean },
): IgnoreDecision {
  if (isSenderBlocked(email.sender, ctx.blockedSenders)) return { ignored: true, reason: "blocked_sender" };
  if (opts?.allowSingleManualReprocess === true) return { ignored: false, reason: null };
  if (email.isIgnored) return { ignored: true, reason: "manual_email" };
  const items = ctx.itemsByEmail?.get(email.id) ?? [];
  if (items.length > 0 && items.every((item) => item.isIgnored === true)) {
    return { ignored: true, reason: "manual_item" };
  }
  if (matchesNegativeFeedback(email, ctx.negativeFeedback ?? [])) {
    return { ignored: true, reason: "deterministic_rule" };
  }
  const minTs = ctx.accountMinTimestamps[email.accountId] ?? 0;
  if (minTs > 0 && email.receivedAt < minTs) return { ignored: true, reason: "before_account_min_date" };
  const projectDecision = evaluateProjectGate(email, ctx, items);
  if (projectDecision !== null) return projectDecision;
  return { ignored: false, reason: null };
}

function buildItemsByEmail(items: readonly ExtractedItem[]): Map<string, ExtractedItem[]> {
  const grouped = new Map<string, ExtractedItem[]>();
  for (const item of items) {
    const list = grouped.get(item.emailId);
    if (list === undefined) grouped.set(item.emailId, [item]);
    else list.push(item);
  }
  return grouped;
}
export interface BriefingCandidateFilterResult {
  allowedEmails: StoredEmail[];
  allowedItems: ExtractedItem[];
  excludedEmailIds: string[];
}
export function filterBriefingCandidates(
  emails: readonly StoredEmail[],
  items: readonly ExtractedItem[],
  ctx: IgnoreGateContext,
): BriefingCandidateFilterResult {
  const fullCtx: IgnoreGateContext = { ...ctx, itemsByEmail: ctx.itemsByEmail ?? buildItemsByEmail(items) };
  const allowedEmails: StoredEmail[] = [];
  const excludedEmailIds: string[] = [];
  for (const email of emails) {
    if (evaluateIgnoreGate(email, fullCtx).ignored) excludedEmailIds.push(email.id);
    else allowedEmails.push(email);
  }
  const allowedIds = new Set(allowedEmails.map((email) => email.id));
  const allowedItems = items.filter((item) => item.isIgnored !== true && allowedIds.has(item.emailId));
  return { allowedEmails, allowedItems, excludedEmailIds };
}
