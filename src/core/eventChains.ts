import {
  CANONICAL_EVENT_STAGES,
  sanitizeStatusLabel,
  type CanonicalEventStage,
} from "./prompts";
import type { CleverInboxStore } from "./store";
import type { EventChainRecord, EventChainSortMode, EventNodeRecord, EventNodeSource, StoredEmail } from "../types/email";
import type { RulesConfig } from "../types/config";

export const INACTIVE_CHAIN_THRESHOLD_MS = 14 * 86_400_000;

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

export interface EventChainsCatalogOptions {
  maxChains?: number;
  maxTokensBudget?: number;
  nowMs?: number;
  batchEmails?: readonly Pick<StoredEmail, "id" | "sender" | "subject">[];
  matchedProjectIds?: readonly string[];
}

export async function buildActiveEventChainsCatalog(
  store: CleverInboxStore,
  opts?: EventChainsCatalogOptions,
): Promise<string> {
  const chains = sortPartitionedChains(await store.listEventChains({ includeArchived: false }), "manual");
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
    const label = raw.trim().replace(/\s+/g, " ").slice(0, 40);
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