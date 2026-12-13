import {
  PROMPT_STAGE_IDS,
  RulesConfigSchema,
  bumpRunEpoch,
  type CleverInboxStore,
  type GlobalCheckpointRecord,
  type GlobalConfig,
  type PromptPolicyRecord,
  type PromptStageId,
  type PromptUpdateSource,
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
export const CHECKPOINT_FILE_KIND = "clever_inbox_config_checkpoint";
export const CHECKPOINT_FILE_SCHEMA_VERSION = 1;

const MAX_IMPORT_FILE_CHARS = 10 * 1024 * 1024;
const MAX_PROMPT_DIRECTIVE_CHARS = 100_000;
const MAX_BOOTSTRAP_PROMPT_CHARS = 50_000;
const MAX_ACCOUNT_DATE_KEY_CHARS = 200;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const FORBIDDEN_PROPERTY_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const SECRET_LIKE_PROPERTY_KEYS = new Set([
  "apiKey",
  "api_key",
  "apiKeys",
  "api_keys",
  "namedKeys",
  "named_keys",
  "namedSecrets",
  "named_secrets",
  "slotBindings",
  "slot_bindings",
  "secrets",
  "secret",
  "accessToken",
  "access_token",
  "authorization",
  "bearer",
  "acceleratorPool",
  "accelerator_pool",
  "endpointKey",
  "endpoint_key",
]);

export interface ExportedCheckpointFilePayload {
  kind: typeof CHECKPOINT_FILE_KIND;
  schemaVersion: typeof CHECKPOINT_FILE_SCHEMA_VERSION;
  exportedAt: number;
  createdAt: number;
  note: string;
  pinned?: boolean;
  prompts: Record<PromptStageId, PromptPolicyRecord>;
  bootstrapPrompt: string;
  rulesConfig: RulesConfig;
  accountAiMinDates: Record<string, string>;
  projects: unknown[];
  manualOverrides: Record<string, unknown>;
  memories: unknown[];
  eventChains: unknown[];
  eventNodes: unknown[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sanitizeCheckpointValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((entry) => sanitizeCheckpointValue(entry));
  if (isPlainObject(value)) {
    const output: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (FORBIDDEN_PROPERTY_KEYS.has(key) || SECRET_LIKE_PROPERTY_KEYS.has(key)) continue;
      output[key] = sanitizeCheckpointValue(entry);
    }
    return output;
  }
  return value;
}

export function scrubAndVerifyNoSecrets(value: unknown, knownSecretValues: readonly string[]): unknown {
  const sanitized = sanitizeCheckpointValue(value);
  const serialized = JSON.stringify(sanitized) ?? "";
  for (const secret of knownSecretValues) {
    if (typeof secret !== "string" || secret.length < 6) continue;
    const escaped = JSON.stringify(secret).slice(1, -1);
    if (serialized.includes(secret) || (escaped.length >= 6 && serialized.includes(escaped))) {
      throw new Error("Checkpoint export refused: a secret value was detected in the payload");
    }
  }
  return sanitized;
}

async function readKnownSecretValues(store: CleverInboxStore): Promise<string[]> {
  const [namedRows, legacyRows] = await Promise.all([store.named_secrets.toArray(), store.secrets.toArray()]);
  const values: string[] = [];
  for (const row of namedRows) if (typeof row.apiKey === "string") values.push(row.apiKey);
  for (const row of legacyRows) if (typeof row.apiKey === "string") values.push(row.apiKey);
  return values.filter((value) => value.length >= 6);
}

function buildSafeFilenameSegment(note: string): string {
  let base = note.trim();
  for (const prefix of ["[导入]", "[Imported]"]) {
    if (base.startsWith(prefix)) base = base.slice(prefix.length).trim();
  }
  const safe = base
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-")
    .replace(/[^A-Za-z0-9\u3400-\u9fff_-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, 36);
  return safe.length > 0 ? safe : "config";
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

export function buildCheckpointExportFilename(note: string, timestampMs?: number): string {
  const date = new Date(timestampMs ?? Date.now());
  const stamp = `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}-${pad2(date.getHours())}${pad2(date.getMinutes())}`;
  return `clever-inbox-checkpoint-${buildSafeFilenameSegment(note)}-${stamp}.json`;
}

interface CheckpointExportResult {
  json: string;
  filename: string;
  payload: ExportedCheckpointFilePayload;
}

async function finalizeExport(payload: ExportedCheckpointFilePayload, store: CleverInboxStore): Promise<CheckpointExportResult> {
  const knownSecrets = await readKnownSecretValues(store);
  const scrubbed = scrubAndVerifyNoSecrets(payload, knownSecrets);
  const json = JSON.stringify(scrubbed, null, 2);
  return { json, filename: buildCheckpointExportFilename(payload.note, payload.exportedAt), payload };
}

export async function exportCheckpointToJson(checkpointId: string, targetStore?: CleverInboxStore): Promise<CheckpointExportResult> {
  const store = resolveStore(targetStore);
  const ckpt = await store.getCheckpoint(checkpointId);
  if (ckpt === undefined) throw new Error(`Checkpoint ${checkpointId} not found`);
  const payload: ExportedCheckpointFilePayload = {
    kind: CHECKPOINT_FILE_KIND,
    schemaVersion: CHECKPOINT_FILE_SCHEMA_VERSION,
    exportedAt: Date.now(),
    createdAt: ckpt.createdAt,
    note: ckpt.note,
    ...(ckpt.pinned === true ? { pinned: true } : {}),
    prompts: ckpt.prompts,
    bootstrapPrompt: ckpt.bootstrapPrompt,
    rulesConfig: ckpt.rulesConfig,
    accountAiMinDates: { ...ckpt.accountAiMinDates },
    projects: parseJsonArray(ckpt.projectsJson),
    manualOverrides: parseOverrideMap(typeof ckpt.manualOverridesJson === "string" ? ckpt.manualOverridesJson : "{}"),
    memories: parseJsonArray(ckpt.memoriesJson),
    eventChains: parseJsonArray(ckpt.eventChainsJson),
    eventNodes: parseJsonArray(ckpt.eventNodesJson),
  };
  return finalizeExport(payload, store);
}

export async function exportCurrentConfigToJson(note?: string, targetStore?: CleverInboxStore): Promise<CheckpointExportResult> {
  const store = resolveStore(targetStore);
  const prompts = await store.listPromptPolicies();
  const [rulesConfig, eventChains, eventNodes] = await Promise.all([
    store.getConfig(),
    store.event_chains.toArray(),
    store.event_nodes.toArray(),
  ]);
  const trimmed = (note ?? "").trim();
  const now = Date.now();
  const payload: ExportedCheckpointFilePayload = {
    kind: CHECKPOINT_FILE_KIND,
    schemaVersion: CHECKPOINT_FILE_SCHEMA_VERSION,
    exportedAt: now,
    createdAt: now,
    note: trimmed.length > 0 ? trimmed : new Date(now).toISOString(),
    prompts,
    bootstrapPrompt: getUiSnapshot().bootstrapPrompt,
    rulesConfig,
    accountAiMinDates: getAccountAiMinDates(),
    projects: [...getProjectsSnapshot()],
    manualOverrides: { ...getOverridesSnapshot() },
    memories: [...getMemorySnapshot()],
    eventChains,
    eventNodes,
  };
  return finalizeExport(payload, store);
}

export type CheckpointImportErrorCode =
  | "EMPTY_FILE"
  | "FILE_TOO_LARGE"
  | "INVALID_FORMAT"
  | "UNSUPPORTED_VERSION"
  | "INVALID_PROMPTS"
  | "INVALID_RULES_CONFIG"
  | "CONTAINS_FORBIDDEN_FIELDS";

export class CheckpointImportError extends Error {
  readonly code: CheckpointImportErrorCode;

  constructor(code: CheckpointImportErrorCode, message?: string) {
    super(message ?? code);
    this.name = "CheckpointImportError";
    this.code = code;
  }
}

function readArrayOrJson(raw: Record<string, unknown>, arrayKey: string, jsonKey: string): unknown[] {
  const direct = raw[arrayKey];
  if (Array.isArray(direct)) return direct;
  const jsonText = raw[jsonKey];
  if (typeof jsonText === "string" && jsonText.trim().length > 0) {
    try {
      const parsed: unknown = JSON.parse(jsonText);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      return [];
    }
  }
  return [];
}

function readOverridesOrJson(raw: Record<string, unknown>): Record<string, unknown> {
  const direct = raw["manualOverrides"];
  if (isPlainObject(direct)) return direct;
  const jsonText = raw["manualOverridesJson"];
  if (typeof jsonText === "string" && jsonText.trim().length > 0) {
    try {
      const parsed: unknown = JSON.parse(jsonText);
      if (isPlainObject(parsed)) return parsed;
    } catch {
      return {};
    }
  }
  return {};
}

function normalizePromptRecords(rawPrompts: Record<string, unknown>): Record<PromptStageId, PromptPolicyRecord> {
  const prompts = {} as Record<PromptStageId, PromptPolicyRecord>;
  for (const stage of PROMPT_STAGE_IDS) {
    const entry = rawPrompts[stage];
    if (!isPlainObject(entry)) throw new CheckpointImportError("INVALID_PROMPTS");
    const directive = entry["directive"];
    if (typeof directive !== "string" || directive.trim().length === 0 || directive.length > MAX_PROMPT_DIRECTIVE_CHARS) {
      throw new CheckpointImportError("INVALID_PROMPTS");
    }
    const versionRaw = entry["version"];
    const version =
      typeof versionRaw === "number" && Number.isFinite(versionRaw) && versionRaw >= 1 ? Math.trunc(versionRaw) : 1;
    const updatedAtRaw = entry["updatedAt"];
    const updatedAt = typeof updatedAtRaw === "number" && Number.isFinite(updatedAtRaw) ? updatedAtRaw : Date.now();
    const sourceRaw = entry["source"];
    const source: PromptUpdateSource =
      sourceRaw === "default" || sourceRaw === "manual" || sourceRaw === "copilot" || sourceRaw === "rollback"
        ? sourceRaw
        : "manual";
    prompts[stage] = { stage, directive, version, updatedAt, source };
  }
  return prompts;
}

function normalizeAccountDates(rawDates: unknown): Record<string, string> {
  const dates: Record<string, string> = {};
  if (!isPlainObject(rawDates)) return dates;
  for (const [key, value] of Object.entries(rawDates)) {
    if (key.length === 0 || key.length > MAX_ACCOUNT_DATE_KEY_CHARS) continue;
    if (typeof value === "string" && ISO_DATE_PATTERN.test(value)) dates[key] = value;
  }
  return dates;
}

function normalizeProjects(raw: Record<string, unknown>): unknown[] {
  return readArrayOrJson(raw, "projects", "projectsJson").filter((entry) => isPlainObject(entry));
}

function normalizeMemories(raw: Record<string, unknown>): unknown[] {
  return readArrayOrJson(raw, "memories", "memoriesJson").filter((entry) => isPlainObject(entry));
}

function normalizeManualOverrides(raw: Record<string, unknown>): Record<string, unknown> {
  const source = readOverridesOrJson(raw);
  const overrides: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    if (!isPlainObject(value)) continue;
    if (value["user_locked"] !== true) continue;
    overrides[key] = value;
  }
  return overrides;
}

export async function importCheckpointFromJson(
  rawText: string,
  targetStore?: CleverInboxStore,
  opts?: { notePrefix?: string },
): Promise<GlobalCheckpointRecord> {
  const store = resolveStore(targetStore);
  const text = rawText.startsWith("\uFEFF") ? rawText.slice(1) : rawText;
  if (text.trim().length === 0) throw new CheckpointImportError("EMPTY_FILE");
  if (text.length > MAX_IMPORT_FILE_CHARS) throw new CheckpointImportError("FILE_TOO_LARGE");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new CheckpointImportError("INVALID_FORMAT");
  }
  if (!isPlainObject(parsed)) throw new CheckpointImportError("INVALID_FORMAT");
  const sanitized = sanitizeCheckpointValue(parsed);
  if (!isPlainObject(sanitized)) throw new CheckpointImportError("INVALID_FORMAT");

  for (const versionKey of ["schemaVersion", "checkpoint_schema_version"]) {
    if (Object.prototype.hasOwnProperty.call(sanitized, versionKey) && sanitized[versionKey] !== CHECKPOINT_FILE_SCHEMA_VERSION) {
      throw new CheckpointImportError("UNSUPPORTED_VERSION");
    }
  }
  const kindRaw = sanitized["kind"];
  if (kindRaw !== undefined && kindRaw !== CHECKPOINT_FILE_KIND) {
    throw new CheckpointImportError("UNSUPPORTED_VERSION");
  }

  const rawPrompts = sanitized["prompts"];
  if (!isPlainObject(rawPrompts)) throw new CheckpointImportError("INVALID_PROMPTS");
  const prompts = normalizePromptRecords(rawPrompts);

  const rulesConfigRaw = sanitized["rulesConfig"];
  if (rulesConfigRaw === undefined) throw new CheckpointImportError("INVALID_RULES_CONFIG");
  const parsedConfig = RulesConfigSchema.safeParse(rulesConfigRaw);
  if (!parsedConfig.success) throw new CheckpointImportError("INVALID_RULES_CONFIG");

  const bootstrapRaw = sanitized["bootstrapPrompt"];
  let bootstrapPrompt = "";
  if (bootstrapRaw !== undefined) {
    if (typeof bootstrapRaw !== "string" || bootstrapRaw.length > MAX_BOOTSTRAP_PROMPT_CHARS) {
      throw new CheckpointImportError("INVALID_FORMAT");
    }
    bootstrapPrompt = bootstrapRaw;
  }

  const accountAiMinDates = normalizeAccountDates(sanitized["accountAiMinDates"]);
  const projects = normalizeProjects(sanitized);
  const manualOverrides = normalizeManualOverrides(sanitized);
  const memories = normalizeMemories(sanitized);
  const eventChains = readArrayOrJson(sanitized, "eventChains", "eventChainsJson");
  const eventNodes = readArrayOrJson(sanitized, "eventNodes", "eventNodesJson");
  const normalizedEvents = normalizeEventChainRecords(eventChains, eventNodes);

  const notePrefix = opts?.notePrefix ?? "[导入]";
  const rawNote = typeof sanitized["note"] === "string" ? sanitized["note"].trim() : "";
  let note = rawNote.length > 0 ? rawNote : new Date().toISOString();
  if (!note.startsWith("[导入]") && !note.startsWith("[Imported]")) {
    note = `${notePrefix} ${note}`.trim();
  }

  const record: GlobalCheckpointRecord = {
    id: `ckpt_${Date.now()}_${randomHex(4)}`,
    createdAt: Date.now(),
    note,
    prompts,
    bootstrapPrompt,
    rulesConfig: parsedConfig.data,
    memoriesJson: JSON.stringify(memories),
    projectsJson: JSON.stringify(projects),
    manualOverridesJson: JSON.stringify(manualOverrides),
    accountAiMinDates,
    eventChainsJson: JSON.stringify(normalizedEvents.chains),
    eventNodesJson: JSON.stringify(normalizedEvents.nodes),
  };
  return store.putCheckpoint(record);
}