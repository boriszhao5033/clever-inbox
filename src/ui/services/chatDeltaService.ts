import {
  RulesConfigSchema,
  type ChatDeltaRecord,
  type ChatEmailDeltaSnapshot,
  type CleverInboxStore,
  type ExtractedItem,
  type PromptPolicyRecord,
  type PromptStageId,
} from "../../index";
import { chatActions, findSession } from "../state/chatStore";
import {
  getEmailOverride,
  saveEmailOverride,
  unlockEmailOverride,
  type EmailManualOverride,
} from "../state/manualOverrideStore";
import { getMemorySnapshot, memoryActions } from "../state/memoryStore";
import { getProjectsSnapshot, projectActions } from "../state/projectStore";
import { getUiSnapshot, uiActions } from "../state/uiStore";
import { invalidateEmailIndex } from "./emailLookupIndex";
import { markBootstrapGuidanceCustomized } from "./promptPolicyStore";
import { store as runtimeStore, stopAndDrainActiveJob } from "./runtime";
import { getAccountAiMinDates, replaceAccountAiMinDates } from "./runtimeSupport";

export interface RecordChatTurnDeltaInput {
  sessionId: string;
  turnId: string;
  label: string;
  capturePrompts?: readonly PromptStageId[];
  captureBootstrap?: boolean;
  captureRulesConfig?: boolean;
  captureMemories?: boolean;
  captureProjects?: boolean;
  captureAccountDates?: boolean;
  affectedEmailIds?: readonly string[];
  preCapturedEmails?: ChatEmailDeltaSnapshot[];
  createdReportId?: string;
  targetStore?: CleverInboxStore;
}

export interface ChatRollbackPreview {
  canRollback: boolean;
  cutIndex: number;
  removedTurnCount: number;
  deltaCount: number;
  labels: string[];
  affectedEmailCount: number;
}

export interface ChatRollbackResult {
  removedTurns: number;
  revertedDeltas: number;
  restoredEmails: number;
}

let lastDeltaSeq = 0;
let deltaCounter = 0;

function nextDeltaSeq(): number {
  const candidate = Date.now() * 1000;
  lastDeltaSeq = Math.max(candidate, lastDeltaSeq + 1);
  return lastDeltaSeq;
}

function nextDeltaId(): string {
  deltaCounter += 1;
  return `delta_${Date.now()}_${deltaCounter}`;
}

function resolveStore(targetStore?: CleverInboxStore): CleverInboxStore {
  return targetStore ?? runtimeStore;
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

function parseItems(text: string): ExtractedItem[] {
  try {
    const parsed: unknown = JSON.parse(text);
    return Array.isArray(parsed) ? (parsed as ExtractedItem[]) : [];
  } catch {
    return [];
  }
}

function parseOverride(text: string): EmailManualOverride | null {
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    return parsed as EmailManualOverride;
  } catch {
    return null;
  }
}

function resolveTurnPair(sessionId: string, turnId: string): { userTurnId: string; assistantTurnId: string } {
  const session = findSession(sessionId);
  if (session === null) return { userTurnId: turnId, assistantTurnId: turnId };
  const idx = session.turns.findIndex((turn) => turn.id === turnId);
  if (idx < 0) return { userTurnId: turnId, assistantTurnId: turnId };
  const turn = session.turns[idx];
  if (turn?.role === "assistant") {
    let userTurnId = turnId;
    for (let i = idx - 1; i >= 0; i -= 1) {
      const candidate = session.turns[i];
      if (candidate?.role === "user") {
        userTurnId = candidate.id;
        break;
      }
    }
    return { userTurnId, assistantTurnId: turnId };
  }
  let assistantTurnId = turnId;
  for (let i = idx + 1; i < session.turns.length; i += 1) {
    const candidate = session.turns[i];
    if (candidate?.role === "assistant") {
      assistantTurnId = candidate.id;
      break;
    }
  }
  return { userTurnId: turnId, assistantTurnId };
}

export async function captureEmailExtractionSnapshots(
  emailIds: readonly string[],
  targetStore?: CleverInboxStore,
): Promise<ChatEmailDeltaSnapshot[]> {
  const store = resolveStore(targetStore);
  const uniqueIds = [...new Set(emailIds.filter((id) => typeof id === "string" && id.length > 0))];
  const snapshots: ChatEmailDeltaSnapshot[] = [];
  for (const emailId of uniqueIds) {
    const email = await store.emails.get(emailId);
    const items = await store.items.where("emailId").equals(emailId).toArray();
    const override = getEmailOverride(emailId);
    snapshots.push({
      emailId,
      prevEmailMeta: email === undefined ? null : {
        status: email.status,
        isIgnored: email.isIgnored,
        errorCode: email.errorCode,
        errorMsg: email.errorMsg,
        syncBatchId: email.syncBatchId,
      },
      prevItemsJson: JSON.stringify(items),
      prevOverrideJson: override === undefined ? null : JSON.stringify(override),
    });
  }
  return snapshots;
}

export async function recordChatTurnDelta(input: RecordChatTurnDeltaInput): Promise<ChatDeltaRecord | null> {
  const store = resolveStore(input.targetStore);
  const pair = resolveTurnPair(input.sessionId, input.turnId);
  const record: ChatDeltaRecord = {
    id: nextDeltaId(),
    seq: nextDeltaSeq(),
    sessionId: input.sessionId,
    userTurnId: pair.userTurnId,
    assistantTurnId: pair.assistantTurnId,
    createdAt: Date.now(),
    label: input.label,
  };
  let captured = false;

  if (input.capturePrompts !== undefined && input.capturePrompts.length > 0) {
    const policies = await store.listPromptPolicies();
    const prevPrompts: Partial<Record<PromptStageId, PromptPolicyRecord>> = {};
    for (const stage of input.capturePrompts) prevPrompts[stage] = policies[stage];
    record.prevPrompts = prevPrompts;
    captured = true;
  }
  if (input.captureBootstrap === true) {
    record.prevBootstrapPrompt = getUiSnapshot().bootstrapPrompt;
    captured = true;
  }
  if (input.captureRulesConfig === true) {
    record.prevRulesConfig = await store.getConfig();
    captured = true;
  }
  if (input.captureMemories === true) {
    record.prevMemoriesJson = JSON.stringify(getMemorySnapshot());
    captured = true;
  }
  if (input.captureProjects === true) {
    record.prevProjectsJson = JSON.stringify(getProjectsSnapshot());
    captured = true;
  }
  if (input.captureAccountDates === true) {
    record.prevAccountAiMinDates = getAccountAiMinDates();
    captured = true;
  }
  const snapshots = input.preCapturedEmails
    ?? (input.affectedEmailIds !== undefined
      ? await captureEmailExtractionSnapshots(input.affectedEmailIds, store)
      : undefined);
  if (snapshots !== undefined && snapshots.length > 0) {
    record.affectedEmails = snapshots;
    captured = true;
  }
  if (input.createdReportId !== undefined && input.createdReportId.length > 0) {
    record.createdReportId = input.createdReportId;
    captured = true;
  }
  if (!captured) return null;
  await store.addChatDelta(record);
  return record;
}

function selectRollbackDeltas(deltas: readonly ChatDeltaRecord[], removedTurnIds: readonly string[]): ChatDeltaRecord[] {
  const removedSet = new Set(removedTurnIds);
  return deltas.filter((delta) => removedSet.has(delta.userTurnId) || removedSet.has(delta.assistantTurnId));
}

export async function previewChatRollback(
  sessionId: string,
  targetTurnId: string,
  targetStore?: CleverInboxStore,
): Promise<ChatRollbackPreview> {
  const store = resolveStore(targetStore);
  const preview = chatActions.previewTruncateFromTurn(sessionId, targetTurnId);
  if (preview.cutIndex < 0) {
    return { canRollback: false, cutIndex: -1, removedTurnCount: 0, deltaCount: 0, labels: [], affectedEmailCount: 0 };
  }
  const deltas = await store.listSessionChatDeltas(sessionId);
  const matching = selectRollbackDeltas(deltas, preview.removedTurnIds);
  const affectedEmails = new Set<string>();
  for (const delta of matching) {
    for (const snapshot of delta.affectedEmails ?? []) affectedEmails.add(snapshot.emailId);
  }
  return {
    canRollback: true,
    cutIndex: preview.cutIndex,
    removedTurnCount: preview.removedTurnIds.length,
    deltaCount: matching.length,
    labels: matching.map((delta) => delta.label),
    affectedEmailCount: affectedEmails.size,
  };
}

async function applyEmailSnapshot(store: CleverInboxStore, snapshot: ChatEmailDeltaSnapshot): Promise<void> {
  const meta = snapshot.prevEmailMeta;
  if (meta !== null) {
    const current = await store.emails.get(snapshot.emailId);
    if (current !== undefined) {
      await store.emails.put({
        ...current,
        status: meta.status,
        isIgnored: meta.isIgnored,
        errorCode: meta.errorCode,
        errorMsg: meta.errorMsg,
        syncBatchId: meta.syncBatchId,
      });
    }
    await store.saveEmailItems(snapshot.emailId, parseItems(snapshot.prevItemsJson));
  }
  if (snapshot.prevOverrideJson === null) {
    unlockEmailOverride(snapshot.emailId);
  } else if (typeof snapshot.prevOverrideJson === "string") {
    const parsed = parseOverride(snapshot.prevOverrideJson);
    if (parsed !== null) saveEmailOverride(parsed);
  }
}

async function applyDelta(store: CleverInboxStore, delta: ChatDeltaRecord): Promise<number> {
  let restoredEmails = 0;
  for (const snapshot of delta.affectedEmails ?? []) {
    await applyEmailSnapshot(store, snapshot);
    restoredEmails += 1;
  }
  if (delta.prevPrompts !== undefined) {
    await store.restorePromptPoliciesSnapshot(delta.prevPrompts);
  }
  if (delta.prevBootstrapPrompt !== undefined) {
    uiActions.setBootstrapPrompt(delta.prevBootstrapPrompt);
    markBootstrapGuidanceCustomized(delta.prevBootstrapPrompt);
  }
  if (delta.prevRulesConfig !== undefined) {
    await store.config.put({
      key: "active",
      config: RulesConfigSchema.parse(delta.prevRulesConfig),
      updatedAt: Date.now(),
    });
  }
  if (delta.prevMemoriesJson !== undefined) {
    memoryActions.replaceAllNotes(parseJsonArray(delta.prevMemoriesJson));
    memoryActions.dismissToast();
  }
  if (delta.prevProjectsJson !== undefined) {
    projectActions.replaceAllProjects(parseJsonArray(delta.prevProjectsJson));
  }
  if (delta.prevAccountAiMinDates !== undefined) {
    replaceAccountAiMinDates(delta.prevAccountAiMinDates);
  }
  if (delta.createdReportId !== undefined) {
    await store.reports.delete(delta.createdReportId);
  }
  return restoredEmails;
}

let rollbackQueue: Promise<void> = Promise.resolve();

async function runRollback(
  sessionId: string,
  targetTurnId: string,
  targetStore?: CleverInboxStore,
): Promise<ChatRollbackResult> {
  if (targetStore === undefined) await stopAndDrainActiveJob();
  const store = resolveStore(targetStore);
  const preview = chatActions.previewTruncateFromTurn(sessionId, targetTurnId);
  if (preview.cutIndex < 0) return { removedTurns: 0, revertedDeltas: 0, restoredEmails: 0 };
  const deltas = await store.listSessionChatDeltas(sessionId);
  const matching = selectRollbackDeltas(deltas, preview.removedTurnIds).sort((a, b) => b.seq - a.seq);
  let restoredEmails = 0;
  let policyRestored = false;
  for (const delta of matching) {
    if (delta.prevPrompts !== undefined || delta.prevBootstrapPrompt !== undefined) policyRestored = true;
    restoredEmails += await applyDelta(store, delta);
  }
  await store.deleteChatDeltas(matching.map((delta) => delta.id));
  invalidateEmailIndex(store);
  chatActions.truncateFromTurn(sessionId, targetTurnId);
  if (policyRestored && typeof window !== "undefined") {
    window.dispatchEvent(new Event("ci:prompt-policy-updated"));
  }
  return { removedTurns: preview.removedTurnIds.length, revertedDeltas: matching.length, restoredEmails };
}

export function rollbackChatToBeforeTurn(
  sessionId: string,
  targetTurnId: string,
  targetStore?: CleverInboxStore,
): Promise<ChatRollbackResult> {
  const task = rollbackQueue.then(
    () => runRollback(sessionId, targetTurnId, targetStore),
    () => runRollback(sessionId, targetTurnId, targetStore),
  );
  rollbackQueue = task.then(() => undefined, () => undefined);
  return task;
}

export async function deleteChatSessionWithDeltas(sessionId: string, targetStore?: CleverInboxStore): Promise<void> {
  await resolveStore(targetStore).clearSessionChatDeltas(sessionId);
  chatActions.deleteSession(sessionId);
}