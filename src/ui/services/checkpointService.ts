import {
  PROMPT_STAGE_IDS,
  RulesConfigSchema,
  bumpRunEpoch,
  type CleverInboxStore,
  type GlobalCheckpointRecord,
  type GlobalConfig,
  type PromptStageId,
  type RulesConfig,
} from "../../index";
import { getMemorySnapshot, memoryActions } from "../state/memoryStore";
import {
  flushOverridePersistence,
  getOverridesSnapshot,
  replaceAllOverrides,
  type ManualOverrideMap,
} from "../state/manualOverrideStore";
import { flushProjectPersistence, getProjectsSnapshot, projectActions } from "../state/projectStore";
import { getUiSnapshot, uiActions } from "../state/uiStore";
import {
  computeDirectiveDiff,
  markBootstrapGuidanceCustomized,
  type DirectiveDiffLine,
} from "./promptPolicyStore";
import { store as runtimeStore, stopAndDrainActiveJob } from "./runtime";
import { normalizeEventChainRecords } from "./eventChainService";
import { getAccountAiMinDates, replaceAccountAiMinDates } from "./runtimeSupport";

export interface PromptStageDiffSummary {
  stage: PromptStageId;
  changed: boolean;
  checkpointVersion: number;
  currentVersion: number;
  addedLines: number;
  removedLines: number;
  diffLines: DirectiveDiffLine[];
}

export interface CheckpointDiffPreview {
  checkpointId: string;
  checkpointNote: string;
  createdAt: number;
  hasAnyChange: boolean;
  prompts: Record<PromptStageId, PromptStageDiffSummary>;
  bootstrapPromptChanged: boolean;
  rulesAdded: string[];
  rulesRemoved: string[];
  rulesModified: string[];
  globalPrefsChangedKeys: string[];
  memoriesCountBefore: number;
  memoriesCountTarget: number;
  memoriesChanged: boolean;
  projectsCountBefore: number;
  projectsCountTarget: number;
  projectsChanged: boolean;
  manualOverridesChanged: boolean;
  manualOverridesCountBefore: number;
  manualOverridesCountTarget: number;
  accountDatesChanged: boolean;
}

function resolveStore(targetStore?: CleverInboxStore): CleverInboxStore {
  return targetStore ?? runtimeStore;
}

function randomHex(bytes: number): string {
  const buffer = new Uint8Array(bytes);
  const cryptoApi = globalThis.crypto;
  if (cryptoApi !== undefined && typeof cryptoApi.getRandomValues === "function") {
    cryptoApi.getRandomValues(buffer);
  } else {
    for (let i = 0; i < buffer.length; i += 1) buffer[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(buffer, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function parseJsonArray(text: string | null | undefined): unknown[] {
  if (typeof text !== "string" || text.trim().length === 0) return [];
  try {
    const parsed: unknown = JSON.parse(text);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function parseOverrideMap(text: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    return {};
  }
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(stableStringify).join(",") + "]";
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    return "{" + keys.map((key) => JSON.stringify(key) + ":" + stableStringify(record[key])).join(",") + "}";
  }
  return JSON.stringify(value) ?? "null";
}

function sameStringRecord(left: Readonly<Record<string, string>>, right: Readonly<Record<string, string>>): boolean {
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  for (const key of keys) {
    if (left[key] !== right[key]) return false;
  }
  return true;
}

function diffRules(current: RulesConfig, target: RulesConfig): { added: string[]; removed: string[]; modified: string[] } {
  const currentById = new Map(current.rules.map((rule) => [rule.id, rule] as const));
  const targetById = new Map(target.rules.map((rule) => [rule.id, rule] as const));
  const added: string[] = [];
  const removed: string[] = [];
  const modified: string[] = [];
  for (const [id, rule] of targetById) {
    const existing = currentById.get(id);
    if (existing === undefined) added.push(rule.name);
    else if (JSON.stringify(existing) !== JSON.stringify(rule)) modified.push(rule.name);
  }
  for (const [id, rule] of currentById) {
    if (!targetById.has(id)) removed.push(rule.name);
  }
  return { added, removed, modified };
}

function diffGlobalPrefs(current: RulesConfig, target: RulesConfig): string[] {
  const keys = new Set<keyof GlobalConfig>();
  for (const key of Object.keys(current.global) as (keyof GlobalConfig)[]) keys.add(key);
  for (const key of Object.keys(target.global) as (keyof GlobalConfig)[]) keys.add(key);
  const changed: string[] = [];
  for (const key of keys) {
    if (JSON.stringify(current.global[key]) !== JSON.stringify(target.global[key])) changed.push(String(key));
  }
  return changed.sort();
}

export async function createGlobalCheckpoint(
  note: string,
  targetStore?: CleverInboxStore,
  opts?: { pinned?: boolean },
): Promise<GlobalCheckpointRecord> {
  const store = resolveStore(targetStore);
  const prompts = await store.listPromptPolicies();
  const bootstrapPrompt = getUiSnapshot().bootstrapPrompt;
  const rulesConfig = await store.getConfig();
  const memoriesJson = JSON.stringify(getMemorySnapshot());
  const projectsJson = JSON.stringify(getProjectsSnapshot());
  const manualOverridesJson = JSON.stringify(getOverridesSnapshot());
  const accountAiMinDates = getAccountAiMinDates();
  const [eventChains, eventNodes] = await Promise.all([store.event_chains.toArray(), store.event_nodes.toArray()]);
  const trimmedNote = note.trim();
  const record: GlobalCheckpointRecord = {
    id: `ckpt_${Date.now()}_${randomHex(4)}`,
    createdAt: Date.now(),
    note: trimmedNote.length > 0 ? trimmedNote : new Date().toISOString(),
    prompts,
    bootstrapPrompt,
    rulesConfig,
    memoriesJson,
    projectsJson,
    manualOverridesJson,
    accountAiMinDates,
    eventChainsJson: JSON.stringify(eventChains),
    eventNodesJson: JSON.stringify(eventNodes),
    ...(opts?.pinned === true ? { pinned: true } : {}),
  };
  return store.putCheckpoint(record);
}

export async function listGlobalCheckpoints(targetStore?: CleverInboxStore): Promise<GlobalCheckpointRecord[]> {
  return resolveStore(targetStore).listCheckpoints();
}

export async function previewCheckpointDiff(checkpointId: string, targetStore?: CleverInboxStore): Promise<CheckpointDiffPreview> {
  const store = resolveStore(targetStore);
  const ckpt = await store.getCheckpoint(checkpointId);
  if (ckpt === undefined) throw new Error(`Checkpoint ${checkpointId} not found`);
  const livePrompts = await store.listPromptPolicies();
  const liveConfig = await store.getConfig();
  const checkpointConfig = RulesConfigSchema.parse(ckpt.rulesConfig);

  const prompts = {} as Record<PromptStageId, PromptStageDiffSummary>;
  let hasAnyChange = false;
  for (const stage of PROMPT_STAGE_IDS) {
    const current = livePrompts[stage];
    const target = ckpt.prompts[stage];
    const diffLines = computeDirectiveDiff(current.directive, target.directive);
    const addedLines = diffLines.filter((line) => line.type === "add").length;
    const removedLines = diffLines.filter((line) => line.type === "remove").length;
    const changed = current.directive !== target.directive;
    prompts[stage] = {
      stage,
      changed,
      checkpointVersion: target.version,
      currentVersion: current.version,
      addedLines,
      removedLines,
      diffLines,
    };
    if (changed) hasAnyChange = true;
  }

  const bootstrapPromptChanged = getUiSnapshot().bootstrapPrompt !== ckpt.bootstrapPrompt;
  if (bootstrapPromptChanged) hasAnyChange = true;

  const ruleDiff = diffRules(liveConfig, checkpointConfig);
  if (ruleDiff.added.length > 0 || ruleDiff.removed.length > 0 || ruleDiff.modified.length > 0) hasAnyChange = true;

  const globalPrefsChangedKeys = diffGlobalPrefs(liveConfig, checkpointConfig);
  if (globalPrefsChangedKeys.length > 0) hasAnyChange = true;

  const currentNotes = getMemorySnapshot();
  const checkpointNotes = parseJsonArray(ckpt.memoriesJson);
  const memoriesChanged = JSON.stringify(currentNotes) !== JSON.stringify(checkpointNotes);
  if (memoriesChanged) hasAnyChange = true;

  const currentProjects = getProjectsSnapshot();
  const checkpointProjects = parseJsonArray(ckpt.projectsJson);
  const projectsChanged = JSON.stringify(currentProjects) !== JSON.stringify(checkpointProjects);
  if (projectsChanged) hasAnyChange = true;

  const currentOverrides = getOverridesSnapshot();
  const manualOverridesCountBefore = Object.keys(currentOverrides).length;
  let manualOverridesCountTarget = manualOverridesCountBefore;
  let manualOverridesChanged = false;
  if (typeof ckpt.manualOverridesJson === "string") {
    const targetOverrides = parseOverrideMap(ckpt.manualOverridesJson);
    manualOverridesCountTarget = Object.keys(targetOverrides).length;
    manualOverridesChanged = stableStringify(currentOverrides) !== stableStringify(targetOverrides);
    if (manualOverridesChanged) hasAnyChange = true;
  }

  const accountDatesChanged = !sameStringRecord(getAccountAiMinDates(), ckpt.accountAiMinDates);
  if (accountDatesChanged) hasAnyChange = true;

  return {
    checkpointId: ckpt.id,
    checkpointNote: ckpt.note,
    createdAt: ckpt.createdAt,
    hasAnyChange,
    prompts,
    bootstrapPromptChanged,
    rulesAdded: ruleDiff.added,
    rulesRemoved: ruleDiff.removed,
    rulesModified: ruleDiff.modified,
    globalPrefsChangedKeys,
    memoriesCountBefore: currentNotes.length,
    memoriesCountTarget: checkpointNotes.length,
    memoriesChanged,
    projectsCountBefore: currentProjects.length,
    projectsCountTarget: checkpointProjects.length,
    projectsChanged,
    manualOverridesChanged,
    manualOverridesCountBefore,
    manualOverridesCountTarget,
    accountDatesChanged,
  };
}

export async function restoreGlobalCheckpoint(checkpointId: string, targetStore?: CleverInboxStore): Promise<GlobalCheckpointRecord> {
  bumpRunEpoch();
  if (targetStore === undefined) await stopAndDrainActiveJob();
  const store = resolveStore(targetStore);
  const ckpt = await store.getCheckpoint(checkpointId);
  if (ckpt === undefined) throw new Error(`Checkpoint ${checkpointId} not found`);
  const parsedConfig = RulesConfigSchema.safeParse(ckpt.rulesConfig);
  if (!parsedConfig.success) throw new Error(`Checkpoint ${checkpointId} has invalid configuration`);
  const restoredConfig = parsedConfig.data;
  await store.restorePromptPoliciesSnapshot(ckpt.prompts);
  uiActions.setBootstrapPrompt(ckpt.bootstrapPrompt);
  markBootstrapGuidanceCustomized(ckpt.bootstrapPrompt);
  await store.saveConfigWithSnapshot(restoredConfig, `Restore checkpoint: ${ckpt.note}`);
  memoryActions.replaceAllNotes(parseJsonArray(ckpt.memoriesJson));
  projectActions.replaceAllProjects(parseJsonArray(ckpt.projectsJson));
  if (typeof ckpt.manualOverridesJson === "string") {
    replaceAllOverrides(parseOverrideMap(ckpt.manualOverridesJson) as unknown as ManualOverrideMap);
  }
  if (ckpt.eventChainsJson !== undefined && ckpt.eventNodesJson !== undefined) {
    const normalized = normalizeEventChainRecords(parseJsonArray(ckpt.eventChainsJson), parseJsonArray(ckpt.eventNodesJson));
    await store.replaceAllEventChainsAndNodes(normalized.chains, normalized.nodes);
  }
  replaceAccountAiMinDates(ckpt.accountAiMinDates);
  await Promise.all([flushProjectPersistence(), flushOverridePersistence()]);
  return ckpt;
}

export async function deleteGlobalCheckpoint(checkpointId: string, targetStore?: CleverInboxStore): Promise<void> {
  await resolveStore(targetStore).deleteCheckpoint(checkpointId);
}

export async function setGlobalCheckpointPinned(
  checkpointId: string,
  pinned: boolean,
  targetStore?: CleverInboxStore,
): Promise<GlobalCheckpointRecord | undefined> {
  return resolveStore(targetStore).setCheckpointPinned(checkpointId, pinned);
}