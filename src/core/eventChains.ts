import {
  CANONICAL_EVENT_STAGES,
  sanitizeStatusLabel,
  type CanonicalEventStage,
} from "./prompts";
import type { CleverInboxStore } from "./store";
import type { EventChainRecord, EventChainSortMode, EventNodeRecord, EventNodeSource } from "../types/email";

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

export interface EventChainsCatalogOptions {
  maxChains?: number;
  nowMs?: number;
}

export async function buildActiveEventChainsCatalog(
  store: CleverInboxStore,
  opts?: EventChainsCatalogOptions,
): Promise<string> {
  const chains = sortPartitionedChains(await store.listEventChains({ includeArchived: false }), "manual");
  if (chains.length === 0) return "(none)";
  const limit = Math.max(1, opts?.maxChains ?? 12);
  const nowMs = opts?.nowMs ?? Date.now();
  const nodes = await store.listEventNodes();
  const nodesByChain = new Map<string, EventNodeRecord[]>();
  for (const node of nodes) {
    const bucket = nodesByChain.get(node.chainId);
    if (bucket === undefined) nodesByChain.set(node.chainId, [node]);
    else bucket.push(node);
  }
  const lines: string[] = [];
  for (const chain of chains.slice(0, limit)) {
    const inactive = isChainInactive14Days(chain, nowMs) ? " inactive14d" : "";
    const residual = chain.residualNote !== undefined && chain.residualNote.trim().length > 0
      ? `; residual=${neutralizeFenceMarkers(chain.residualNote.trim())}`
      : "";
    lines.push(`- ${neutralizeFenceMarkers(chain.title)} [${neutralizeFenceMarkers(chain.statusLabel)}] topic=${chain.topicKey} last=${new Date(chain.lastActivityAt).toISOString()}${inactive}${residual}`);
    const chainNodes = (nodesByChain.get(chain.id) ?? []).slice().sort((a, b) => b.occurredAt - a.occurredAt).slice(0, 4);
    for (const node of chainNodes) {
      const offline = node.emailId === null ? " offline" : "";
      const note = node.note !== undefined && node.note.trim().length > 0 ? `: ${neutralizeFenceMarkers(node.note.trim())}` : "";
      lines.push(`  * ${new Date(node.occurredAt).toISOString()} [${node.source}${offline}] ${neutralizeFenceMarkers(node.title)}${note}`);
    }
  }
  return lines.join("\n");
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