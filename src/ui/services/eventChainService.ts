import {
  CANONICAL_EVENT_STAGES,
  defaultStageLabel,
  isCanonicalEventStage,
  normalizeTopicKey,
  sanitizeStatusLabel,
  topicKeyFromSubject,
} from "../../index";
import type {
  CanonicalEventStage,
  CleverInboxStore,
  EventChainRecord,
  EventChainSortMode,
  EventNodeRecord,
  ExtractedItem,
  LocaleCode,
  StoredEmail,
} from "../../index";
import { getOverridesSnapshot, mergeEmailItemsWithOverride } from "../state/manualOverrideStore";
import { projectActions, resolveProjectEmails, type TrackedProject } from "../state/projectStore";
import { store as runtimeStore } from "./runtime";

const FIFTEEN_MINUTES_MS = 15 * 60_000;

export interface ReconcileEventChainsOptions {
  projects?: readonly TrackedProject[];
  outputLanguage?: string;
  nowMs?: number;
}

export interface ReconcileEventChainsResult {
  chainCount: number;
  nodeCount: number;
}

interface Candidate {
  email: StoredEmail;
  item: ExtractedItem;
  topicKey: string;
  projectId: string | null;
  stage: CanonicalEventStage;
  explicitStage: CanonicalEventStage | undefined;
  statusLabel: string;
  residualNote: string | undefined;
  title: string;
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

function resolveCandidateTitle(email: StoredEmail, item: ExtractedItem): string {
  return extString(item.ext, "chain_title") ?? (item.title.trim() || email.subject);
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
      const topicKey = rawTopic !== undefined ? normalizeTopicKey(rawTopic) : topicKeyFromSubject(email.subject);
      const resolvedTopic = topicKey.length > 0 ? topicKey : topicKeyFromSubject(email.subject);
      const stage = inferStage(email, item, nowMs);
      const candidate: Candidate = {
        email,
        item,
        topicKey: resolvedTopic,
        projectId: projectByEmail.get(email.id) ?? null,
        stage,
        explicitStage: resolveExplicitStage(item),
        statusLabel: sanitizeStatusLabel(extString(item.ext, "status_label"), stage, outputLanguage) ?? defaultStageLabel(stage, outputLanguage),
        residualNote: extString(item.ext, "residual_note"),
        title: resolveCandidateTitle(email, item),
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

function freshChain(params: {
  topicKey: string;
  title: string;
  projectId: string | null;
  stage: CanonicalEventStage;
  statusLabel: string;
  residualNote?: string;
  manualRank: number;
  occurredAt: number;
}): EventChainRecord {
  const now = Date.now();
  return {
    id: `chain_${now}_${randomSuffix()}`,
    topicKey: params.topicKey,
    title: params.title,
    projectId: params.projectId,
    canonicalStage: params.stage,
    statusLabel: params.statusLabel,
    residualNote: params.residualNote,
    manualRank: params.manualRank,
    boundEmailIds: [],
    unboundEmailIds: [],
    lastActivityAt: params.occurredAt,
    createdAt: now,
    updatedAt: now,
  };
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
    && left.stageAfter === right.stageAfter
    && left.statusLabelAfter === right.statusLabelAfter
    && left.residualNoteAfter === right.residualNoteAfter;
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

async function reconcileEventChainsBody(
  store: CleverInboxStore,
  opts?: ReconcileEventChainsOptions,
): Promise<ReconcileEventChainsResult> {
  const nowMs = opts?.nowMs ?? Date.now();
  const outputLanguage = opts?.outputLanguage ?? "en-US";
  const projects = (opts?.projects ?? []).filter((project) => project.isIgnored !== true);
  const tombstones = await store.getTombstoneIdSet();
  const allEmails = await store.emails.toArray();
  const emails = allEmails.filter((email) => !email.isIgnored && !tombstones.has(email.id));
  const useOverrides = store === runtimeStore;
  const overrides = useOverrides ? getOverridesSnapshot() : {};
  const rawItems = await store.items.toArray();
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

  const chains = await store.listEventChains({ includeArchived: false });
  const chainById = new Map(chains.map((chain) => [chain.id, chain] as const));
  const chainByKey = new Map<string, EventChainRecord>();
  for (const chain of chains) chainByKey.set(chainKey(chain.projectId, chain.topicKey), chain);
  const boundChainByEmail = new Map<string, EventChainRecord>();
  for (const chain of chains) {
    for (const emailId of chain.boundEmailIds) {
      if (!boundChainByEmail.has(emailId)) boundChainByEmail.set(emailId, chain);
    }
  }

  const candidates = buildCandidates(emails, itemsByEmail, projectByEmail, outputLanguage, nowMs);
  const pendingGroups = new Map<string, Candidate[]>();
  const assignments: { candidate: Candidate; chain: EventChainRecord }[] = [];

  for (const candidate of candidates) {
    const bound = boundChainByEmail.get(candidate.email.id);
    if (bound !== undefined) {
      assignments.push({ candidate, chain: bound });
      continue;
    }
    const key = chainKey(candidate.projectId, candidate.topicKey);
    const existing = chainByKey.get(key);
    if (existing !== undefined) {
      if (existing.unboundEmailIds.includes(candidate.email.id)) continue;
      assignments.push({ candidate, chain: existing });
      continue;
    }
    const bucket = pendingGroups.get(key);
    if (bucket === undefined) pendingGroups.set(key, [candidate]);
    else bucket.push(candidate);
  }

  let maxRank = nextManualRank(chains) - 10;
  const newChainIds = new Set<string>();
  const chainsToWrite = new Map<string, EventChainRecord>();
  for (const group of pendingGroups.values()) {
    const first = group[0];
    if (first === undefined) continue;
    const uniqueEmailIds = new Set(group.map((candidate) => candidate.email.id));
    const hasActiveStage = group.some((candidate) =>
      candidate.stage === "urgent" || candidate.stage === "active" || candidate.stage === "planning");
    const freeChain = first.projectId === null;
    if (freeChain && uniqueEmailIds.size < 2 && !hasActiveStage) continue;
    const latest = latestBy(group) ?? first;
    const explicit = latestBy(group.filter((candidate) => candidate.explicitStage !== undefined));
    const stage = explicit?.explicitStage ?? latest.stage;
    maxRank += 10;
    const chain = freshChain({
      topicKey: first.topicKey,
      title: latest.title,
      projectId: first.projectId,
      stage,
      statusLabel: sanitizeStatusLabel(explicit?.statusLabel ?? latest.statusLabel, stage, outputLanguage) ?? defaultStageLabel(stage, outputLanguage),
      residualNote: explicit?.residualNote ?? latest.residualNote,
      manualRank: maxRank,
      occurredAt: latest.occurredAt,
    });
    chainsToWrite.set(chain.id, chain);
    newChainIds.add(chain.id);
    chainByKey.set(chainKey(chain.projectId, chain.topicKey), chain);
    chainById.set(chain.id, chain);
    for (const candidate of group) assignments.push({ candidate, chain });
  }

  const existingNodes = await store.event_nodes.toArray();
  const existingNodeById = new Map(existingNodes.map((node) => [node.id, node] as const));
  const activityByChain = new Map<string, number>();
  for (const existing of existingNodes) {
    const previousActivity = activityByChain.get(existing.chainId) ?? 0;
    if (existing.occurredAt > previousActivity) activityByChain.set(existing.chainId, existing.occurredAt);
  }
  const nodesToWrite: EventNodeRecord[] = [];
  const affectedChainIds = new Set<string>();
  for (const assignment of assignments) {
    const { candidate, chain } = assignment;
    const node: EventNodeRecord = {
      id: nodeIdForEmail(candidate.email.id, candidate.item.id),
      chainId: chain.id,
      emailId: candidate.email.id,
      itemId: candidate.item.id,
      source: "email",
      title: candidate.title,
      note: candidate.item.summary.trim().length > 0 ? candidate.item.summary : undefined,
      occurredAt: candidate.occurredAt,
      stageAfter: candidate.explicitStage,
      statusLabelAfter: candidate.explicitStage !== undefined ? candidate.statusLabel : undefined,
      residualNoteAfter: candidate.explicitStage !== undefined ? candidate.residualNote : undefined,
      createdAt: Date.now(),
    };
    const existing = existingNodeById.get(node.id);
    if (existing === undefined || !sameNodeRecord(existing, node)) nodesToWrite.push(node);
    const previousActivity = activityByChain.get(chain.id) ?? 0;
    if (node.occurredAt > previousActivity) activityByChain.set(chain.id, node.occurredAt);
    affectedChainIds.add(chain.id);
  }
  if (nodesToWrite.length > 0) await store.event_nodes.bulkPut(nodesToWrite);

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
  if (chainsToWrite.size > 0) await store.event_chains.bulkPut([...chainsToWrite.values()]);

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
  const title = input.title.trim() || input.chainTitle?.trim() || "Untitled progress";
  const note = typeof input.note === "string" && input.note.trim().length > 0 ? input.note.trim() : undefined;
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
  const now = Date.now();
  if (chain === undefined) {
    const stage = input.stageAfter ?? "active";
    const all = await store.listEventChains({});
    chain = freshChain({
      topicKey: normalizeTopicKey(input.topicKey ?? "") || topicKeyFromSubject(title),
      title: input.chainTitle?.trim() || title,
      projectId: input.projectId ?? null,
      stage,
      statusLabel: sanitizeStatusLabel(input.statusLabelAfter, stage, outputLanguage) ?? defaultStageLabel(stage, outputLanguage),
      residualNote: input.residualNoteAfter,
      manualRank: nextManualRank(all),
      occurredAt,
    });
    if (input.stageAfter !== undefined) chain.statusUpdatedAt = occurredAt;
    await store.putEventChain(chain);
  }
  const node: EventNodeRecord = {
    id: `en_${now}_${randomSuffix()}`,
    chainId: chain.id,
    emailId: null,
    source: input.source ?? "manual",
    title,
    note,
    occurredAt,
    stageAfter: input.stageAfter,
    statusLabelAfter: input.stageAfter !== undefined
      ? sanitizeStatusLabel(input.statusLabelAfter, input.stageAfter, outputLanguage) ?? defaultStageLabel(input.stageAfter, outputLanguage)
      : undefined,
    residualNoteAfter: input.residualNoteAfter,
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
  chain.statusLabel = sanitizeStatusLabel(input.statusLabel, input.stage, language) ?? defaultStageLabel(input.stage, language);
  chain.residualNote = input.residualNote !== undefined ? (input.residualNote.trim().length > 0 ? input.residualNote.trim() : undefined) : chain.residualNote;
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
    changes.manualStatusLabel = (statusLabel ?? "").trim();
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
  const trimmed = title.trim();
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
  for (const node of sourceNodes) await store.putEventNode({ ...node, chainId: targetChainId });
  const bound = new Set([...target.boundEmailIds, ...source.boundEmailIds]);
  target.boundEmailIds = [...bound];
  target.unboundEmailIds = [...new Set([...target.unboundEmailIds, ...source.unboundEmailIds])].filter((id) => !bound.has(id));
  target.lastActivityAt = Math.max(target.lastActivityAt, source.lastActivityAt);
  if (mergedTitle !== undefined && mergedTitle.trim().length > 0) target.title = mergedTitle.trim();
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