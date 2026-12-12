import {
  ThunderbirdAdapter,
  type AttachmentMeta,
  type CalendarEventMeta,
  type CanonicalEventStage,
  type CleverInboxStore,
  type EventChainRecord,
  type EventNodeRecord,
  type ExtractedItem,
  type ForwardedMessageSummary,
  type IngestionStatus,
  type LargeImage,
  type MailAccountInfo,
  type MailAdapter,
  type SlotName,
  type StoredEmail,
  type TbAccount,
  type TbAttachmentInfo,
  type TbFolder,
  type TbInlineTextPart,
  type TbMessageHeader,
  type TbMessagePage,
  type TbMimePart,
  type ThunderbirdMessenger,
} from "../../index";
import {
  CURRENT_BODY_SCHEMA_VERSION,
  bodyStore,
  clearEmailBodyExts,
  isEmailPartialError,
  type StoredEmailBodyExt,
} from "./emailBodyStore";
import type { CleaningTelemetry } from "./emailContentCleaner";
import { detectMailClient } from "./runtimeSupport";
import { uiActions } from "../state/uiStore";

export type HarnessDatasetName = "canary50" | "real400" | "scale4000";

export interface HarnessEmailRecord {
  id: string;
  platformMessageId?: string;
  headerMessageId?: string;
  accountId?: string;
  accountName?: string;
  folderId?: string;
  folderName?: string;
  folderType?: string;
  subject?: string;
  sender?: string;
  receivedAt?: number;
  cleanMarkdown?: string;
  rawPlainText?: string;
  linkMap?: Record<string, string>;
  attachments?: readonly unknown[];
  inlineImageCount?: number;
  largeImages?: readonly unknown[];
  specialType?: string;
  status?: string;
  syncBatchId?: string;
  isIgnored?: boolean;
  [key: string]: unknown;
}

export interface HarnessBodyRecord {
  emailId?: string;
  bodyHtml?: string;
  bodyPlain?: string;
  attachmentsMeta?: readonly unknown[];
  calendarEvent?: unknown;
  forwardedMessages?: readonly unknown[];
  cidMap?: Record<string, string>;
  ingestionStatus?: string;
  bodySchemaVersion?: number;
  cleanViewMarkdown?: string;
  telemetry?: unknown;
  compactHtml?: string;
  updatedAt?: number;
  [key: string]: unknown;
}

export interface HarnessDatasetPayload {
  emails: HarnessEmailRecord[];
  bodies: Record<string, HarnessBodyRecord>;
}

export interface ScaleExpansionOptions {
  rounds?: number;
  spanDays?: number;
  now?: number;
}

export interface ScaleExpansionResult extends HarnessDatasetPayload {
  rounds: number;
  spanDays: number;
}

export interface HarnessActivationInput {
  isDev: boolean;
  hasMailClient: boolean;
  protocol: string;
  search: string;
}

export interface HarnessMetrics {
  dataset: HarnessDatasetName;
  emailCount: number;
  itemCount: number;
  bodyCount: number;
  eventChainCount: number;
  eventNodeCount: number;
  lastHydrationMs: number;
}

export interface HarnessWindowHandle {
  dataset: HarnessDatasetName;
  getMetrics(): Promise<HarnessMetrics>;
  resetAndReload(): void;
}

declare global {
  interface Window {
    __CI_HARNESS__?: HarnessWindowHandle;
  }
}

const HARNESS_KEY_ID = "harness-dev-local-key";
const HARNESS_PLACEHOLDER_KEY = "harness-dev-proxy-key";
const HARNESS_ACTIVE_DATASET_KEY = "ci.harness.activeDataset";
const HARNESS_HYDRATED_META_KEY = "ci.harness.hydratedMeta";
const HARNESS_RESET_KEYS = [
  "ci.manualOverrides",
  "ci.projects",
  "ci.memories",
  "ci.chatSessions",
  "ci.lastReportCheckpointTs",
  "ci.accountAiMinDates",
  "ci.tokenTelemetry",
  "ci.apiRateProfile",
];
const HARNESS_SLOTS: readonly SlotName[] = [
  "tier1", "tier2", "tier3", "chat", "email_translate", "data_repair",
];
const SCALE_BATCH_SIZE = 400;
const CHAIN_LIMIT = 24;
const CHAIN_STAGES: readonly CanonicalEventStage[] = ["active", "planning", "mostly_done", "completed", "urgent"];
const DEFAULT_TELEMETRY: CleaningTelemetry = {
  rawHtmlChars: 0,
  cleanedChars: 0,
  strippedMarkupRatio: 0,
  collapsedQuoteChars: 0,
  tableCount: 0,
  imageCount: 0,
  attachmentCount: 0,
  fragmentedLineRatio: 0,
  nonEmptyLineCount: 0,
  usedSource: "html",
};

let activeAdapter: MailAdapter | null = null;
let activeStore: CleverInboxStore | null = null;
let activeDataset: HarnessDatasetName = "canary50";
let lastHydrationMs = 0;

export function evaluateHarnessActivation(input: HarnessActivationInput): boolean {
  if (!input.isDev) return false;
  if (input.hasMailClient) return false;
  if (input.protocol === "moz-extension:") return false;
  return new URLSearchParams(input.search).get("harness") === "1";
}

export function isDevHarnessActive(): boolean {
  if (typeof window === "undefined") return false;
  return evaluateHarnessActivation({
    isDev: import.meta.env.DEV,
    hasMailClient: detectMailClient(),
    protocol: window.location.protocol,
    search: window.location.search,
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(record: Record<string, unknown>, key: string, fallback = ""): string {
  const value = record[key];
  return typeof value === "string" ? value : fallback;
}

function readNumber(record: Record<string, unknown>, key: string, fallback = 0): number {
  const value = record[key];
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function readBoolean(record: Record<string, unknown>, key: string, fallback = false): boolean {
  const value = record[key];
  return typeof value === "boolean" ? value : fallback;
}

function readStringRecord(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  const result: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === "string") result[key] = entry;
  }
  return result;
}

function toAttachmentMeta(value: unknown): AttachmentMeta[] {
  if (!Array.isArray(value)) return [];
  const result: AttachmentMeta[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    const name = readString(entry, "name").trim();
    if (name.length === 0) continue;
    result.push({
      name,
      contentType: readString(entry, "contentType"),
      size: readNumber(entry, "size"),
    });
  }
  return result;
}

function toLargeImages(value: unknown): LargeImage[] {
  if (!Array.isArray(value)) return [];
  const result: LargeImage[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    const base64DataUrl = readString(entry, "base64DataUrl");
    if (base64DataUrl.length === 0) continue;
    result.push({
      contentType: readString(entry, "contentType", "application/octet-stream"),
      base64DataUrl,
      estimatedBytes: readNumber(entry, "estimatedBytes"),
    });
  }
  return result;
}

function toCalendarEvent(value: unknown): CalendarEventMeta | null {
  if (!isRecord(value)) return null;
  return {
    summary: readString(value, "summary"),
    dtStart: readString(value, "dtStart"),
    dtEnd: readString(value, "dtEnd"),
    location: readString(value, "location"),
    organizer: readString(value, "organizer"),
  };
}

function toForwardedMessages(value: unknown): ForwardedMessageSummary[] {
  if (!Array.isArray(value)) return [];
  const result: ForwardedMessageSummary[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    result.push({
      sender: readString(entry, "sender"),
      subject: readString(entry, "subject"),
      snippet: readString(entry, "snippet"),
    });
  }
  return result;
}

function toTelemetry(value: unknown): CleaningTelemetry {
  if (!isRecord(value)) return { ...DEFAULT_TELEMETRY };
  return {
    rawHtmlChars: readNumber(value, "rawHtmlChars"),
    cleanedChars: readNumber(value, "cleanedChars"),
    strippedMarkupRatio: readNumber(value, "strippedMarkupRatio"),
    collapsedQuoteChars: readNumber(value, "collapsedQuoteChars"),
    tableCount: readNumber(value, "tableCount"),
    imageCount: readNumber(value, "imageCount"),
    attachmentCount: readNumber(value, "attachmentCount"),
    fragmentedLineRatio: readNumber(value, "fragmentedLineRatio"),
    nonEmptyLineCount: readNumber(value, "nonEmptyLineCount"),
    usedSource: value["usedSource"] === "plain" ? "plain" : "html",
  };
}

function toIngestionStatus(value: unknown): IngestionStatus {
  return value === "encrypted" || value === "partial_error" ? value : "ok";
}

function toSpecialType(value: unknown): StoredEmail["specialType"] {
  return value === "otp_fasttrack" || value === "image_only" ? value : "normal";
}
function buildFallbackBody(email: HarnessEmailRecord): HarnessBodyRecord {
  return {
    emailId: email.id,
    bodyHtml: "",
    bodyPlain: readString(email, "rawPlainText") || readString(email, "cleanMarkdown"),
    attachmentsMeta: [],
    calendarEvent: null,
    forwardedMessages: [],
    cidMap: readStringRecord(email["linkMap"]),
    ingestionStatus: "ok",
    bodySchemaVersion: CURRENT_BODY_SCHEMA_VERSION,
    cleanViewMarkdown: readString(email, "cleanMarkdown"),
    telemetry: {},
    updatedAt: Date.now(),
  };
}

export function parseHarnessDataset(raw: unknown): HarnessDatasetPayload {
  if (!isRecord(raw)) throw new Error("Harness dataset payload is invalid");
  const rawEmails = raw["emails"];
  if (!Array.isArray(rawEmails)) throw new Error("Harness dataset emails are missing");
  const emails: HarnessEmailRecord[] = [];
  for (const entry of rawEmails) {
    if (!isRecord(entry)) continue;
    const id = readString(entry, "id").trim();
    if (id.length === 0) continue;
    const email = { ...entry } as HarnessEmailRecord;
    email.id = id;
    email.accountId = readString(entry, "accountId", "harness-account");
    email.accountName = readString(entry, "accountName", email.accountId);
    email.folderName = readString(entry, "folderName", "Inbox");
    email.folderType = "inbox";
    email.subject = readString(entry, "subject");
    email.sender = readString(entry, "sender");
    email.receivedAt = readNumber(entry, "receivedAt");
    emails.push(email);
  }
  const bodies: Record<string, HarnessBodyRecord> = {};
  const rawBodies = raw["bodies"];
  if (Array.isArray(rawBodies)) {
    for (let index = 0; index < rawBodies.length; index += 1) {
      const entry = rawBodies[index];
      if (!isRecord(entry)) continue;
      const emailId = readString(entry, "emailId") || emails[index]?.id || "";
      if (emailId.length === 0) continue;
      bodies[emailId] = { ...entry, emailId };
    }
  } else if (isRecord(rawBodies)) {
    for (const [key, entry] of Object.entries(rawBodies)) {
      if (!isRecord(entry)) continue;
      const emailId = readString(entry, "emailId") || key;
      if (emailId.length === 0) continue;
      bodies[emailId] = { ...entry, emailId };
    }
  }
  for (const email of emails) {
    if (bodies[email.id] === undefined) bodies[email.id] = buildFallbackBody(email);
  }
  return { emails, bodies };
}

function roundHeaderMessageId(original: string, round: number, index: number): string {
  const trimmed = original.trim();
  if (round === 0 && trimmed.length > 0) return trimmed;
  const inner = trimmed.replace(/^</, "").replace(/>$/, "");
  const base = inner.length > 0 ? inner : `harness-${index}@local`;
  return `<harness-r${round}-i${index}-${base}>`;
}

export function expandDatasetToScale(
  emails: readonly HarnessEmailRecord[],
  bodies: Record<string, HarnessBodyRecord>,
  options: ScaleExpansionOptions = {},
): ScaleExpansionResult {
  const rounds = Math.max(1, Math.floor(options.rounds ?? 10));
  const spanDays = Math.max(1, options.spanDays ?? 190);
  const now = options.now ?? Date.now();
  const spanMs = spanDays * 24 * 60 * 60 * 1000;
  const total = emails.length * rounds;
  const outputEmails: HarnessEmailRecord[] = [];
  const outputBodies: Record<string, HarnessBodyRecord> = {};
  if (emails.length === 0) return { emails: outputEmails, bodies: outputBodies, rounds, spanDays };
  for (let round = 0; round < rounds; round += 1) {
    for (let index = 0; index < emails.length; index += 1) {
      const baseEmail = emails[index];
      if (baseEmail === undefined) continue;
      const globalIndex = round * emails.length + index;
      const headerMessageId = roundHeaderMessageId(readString(baseEmail, "headerMessageId"), round, index);
      const accountId = readString(baseEmail, "accountId", "harness-account");
      const id = `${accountId}::${headerMessageId}`;
      const receivedAt = total <= 1 ? now : now - Math.round((globalIndex / (total - 1)) * spanMs);
      const platformMessageId = String(1001 + globalIndex);
      const email: HarnessEmailRecord = {
        ...baseEmail,
        id,
        headerMessageId,
        platformMessageId,
        receivedAt,
        folderType: "inbox",
      };
      outputEmails.push(email);
      const sourceBody = bodies[baseEmail.id];
      outputBodies[id] = sourceBody === undefined
        ? buildFallbackBody(email)
        : { ...sourceBody, emailId: id };
    }
  }
  return { emails: outputEmails, bodies: outputBodies, rounds, spanDays };
}

interface HarnessRecord {
  email: HarnessEmailRecord;
  body: HarnessBodyRecord;
  numericId: number;
  accountId: string;
  accountName: string;
  folderId: string;
  folderName: string;
}

function buildHarnessRecords(dataset: HarnessDatasetPayload): HarnessRecord[] {
  return dataset.emails.map((source, index) => {
    const numericId = 1001 + index;
    const accountId = readString(source, "accountId", "harness-account");
    const accountName = readString(source, "accountName", accountId);
    const folderName = readString(source, "folderName", "Inbox");
    const folderId = readString(source, "folderId") || `${accountId}:inbox`;
    const body = dataset.bodies[source.id] ?? buildFallbackBody(source);
    const email: HarnessEmailRecord = {
      ...source,
      accountId,
      accountName,
      folderId,
      folderName,
      folderType: "inbox",
      platformMessageId: String(numericId),
    };
    return { email, body, numericId, accountId, accountName, folderId, folderName };
  });
}

function buildHeader(record: HarnessRecord): TbMessageHeader {
  return {
    id: record.numericId,
    headerMessageId: readString(record.email, "headerMessageId") || null,
    author: readString(record.email, "sender"),
    subject: readString(record.email, "subject"),
    date: readNumber(record.email, "receivedAt"),
    folder: {
      id: record.folderId,
      name: record.folderName,
      type: "inbox",
      accountId: record.accountId,
    },
  };
}

function dataUrlContentType(value: string): string {
  const match = /^data:([^;,]+)/i.exec(value);
  return match?.[1] ?? "application/octet-stream";
}

function calendarToIcs(calendar: CalendarEventMeta): string {
  return [
    "BEGIN:VCALENDAR",
    "BEGIN:VEVENT",
    `SUMMARY:${calendar.summary}`,
    `DTSTART:${calendar.dtStart}`,
    `DTEND:${calendar.dtEnd}`,
    `LOCATION:${calendar.location}`,
    `ORGANIZER:${calendar.organizer}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
}

function buildMimeTree(body: HarnessBodyRecord): TbMimePart {
  const parts: TbMimePart[] = [];
  const html = readString(body, "bodyHtml");
  const plain = readString(body, "bodyPlain");
  if (html.trim().length > 0) parts.push({ contentType: "text/html", body: html });
  if (plain.trim().length > 0) parts.push({ contentType: "text/plain", body: plain });
  const cidMap = readStringRecord(body["cidMap"]);
  for (const [cid, dataUrl] of Object.entries(cidMap)) {
    parts.push({
      contentType: dataUrlContentType(dataUrl),
      body: dataUrl,
      partName: `cid:${cid}`,
      headers: { "content-id": [`<${cid}>`] },
    });
  }
  for (const attachment of toAttachmentMeta(body["attachmentsMeta"])) {
    parts.push({
      contentType: attachment.contentType || "application/octet-stream",
      name: attachment.name,
      size: attachment.size,
      body: "",
      headers: { "content-disposition": [`attachment; filename="${attachment.name}"`] },
    });
  }
  for (const forwarded of toForwardedMessages(body["forwardedMessages"])) {
    parts.push({
      contentType: "message/rfc822",
      headers: { from: [forwarded.sender], subject: [forwarded.subject] },
      parts: [{ contentType: "text/plain", body: forwarded.snippet }],
    });
  }
  const calendar = toCalendarEvent(body["calendarEvent"]);
  if (calendar !== null) parts.push({ contentType: "text/calendar", body: calendarToIcs(calendar) });
  if (parts.length === 1) {
    const only = parts[0];
    if (only !== undefined) return only;
  }
  return { contentType: "multipart/mixed", parts };
}

export class HarnessThunderbirdMessenger implements ThunderbirdMessenger {
  private readonly records: readonly HarnessRecord[];
  private readonly byNumericId: Map<number, HarnessRecord>;
  private readonly accountRows: readonly (MailAccountInfo & { folders: TbFolder[] })[];

  constructor(dataset: HarnessDatasetPayload) {
    this.records = buildHarnessRecords(dataset);
    this.byNumericId = new Map(this.records.map((record) => [record.numericId, record] as const));
    const accounts = new Map<string, { id: string; name: string; folders: Map<string, TbFolder> }>();
    for (const record of this.records) {
      let account = accounts.get(record.accountId);
      if (account === undefined) {
        account = { id: record.accountId, name: record.accountName, folders: new Map() };
        accounts.set(record.accountId, account);
      }
      if (!account.folders.has(record.folderId)) {
        account.folders.set(record.folderId, {
          id: record.folderId,
          name: record.folderName,
          type: "inbox",
        });
      }
    }
    this.accountRows = [...accounts.values()].map((account) => ({
      id: account.id,
      name: account.name,
      folders: [...account.folders.values()],
    }));
  }

  readonly accounts: ThunderbirdMessenger["accounts"] = {
    list: async (): Promise<(TbAccount | null)[]> =>
      this.accountRows.map((account) => ({ id: account.id, name: account.name, folders: account.folders })),
  };

  readonly messages: ThunderbirdMessenger["messages"] = {
    list: async (folder: string | TbFolder): Promise<TbMessagePage | null> => {
      const folderId = typeof folder === "string" ? folder : (folder.id ?? "");
      const headers = this.records
        .filter((record) => record.folderId === folderId)
        .map((record) => buildHeader(record));
      return { messages: headers };
    },
    continueList: async (): Promise<TbMessagePage | null> => null,
    get: async (messageId: number): Promise<TbMessageHeader | null> => {
      const record = this.byNumericId.get(messageId);
      return record === undefined ? null : buildHeader(record);
    },
    getFull: async (messageId: number): Promise<TbMimePart | null> => {
      const record = this.byNumericId.get(messageId);
      return record === undefined ? null : buildMimeTree(record.body);
    },
    listAttachments: async (): Promise<(TbAttachmentInfo | null)[]> => [],
    listInlineTextParts: async (): Promise<(TbInlineTextPart | null)[]> => [],
  };

  readonly messageDisplay: ThunderbirdMessenger["messageDisplay"] = {
    open: async (): Promise<unknown> => null,
  };
}
export function createHarnessAdapter(store: CleverInboxStore, dataset: HarnessDatasetPayload): MailAdapter {
  const messenger = new HarnessThunderbirdMessenger(dataset);
  return new ThunderbirdAdapter({
    messenger,
    getIncludedFolderTypes: async () => {
      const config = await store.getConfig();
      const types = config.global.included_folder_types;
      return types.length > 0 ? types : ["inbox"];
    },
    getIncludedAccountIds: () => null,
    getMinTimestampFloor: () => 0,
    getAccountMinTimestamps: () => ({}),
    getExistingEmailIds: async () => new Set((await store.emails.toCollection().primaryKeys()).map(String)),
    getBlockedEmailIds: () => store.getTombstoneIdSet(),
    shouldRefetchIncompleteEmail: (emailId) => isEmailPartialError(emailId),
  });
}

export interface HarnessHydratedMeta {
  dataset: HarnessDatasetName;
  emails: number;
  bodies: number;
  chains: number;
}

function readHydratedMeta(): HarnessHydratedMeta | null {
  const raw = readStorage(HARNESS_HYDRATED_META_KEY);
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return null;
    const dataset = parsed["dataset"];
    if (dataset !== "canary50" && dataset !== "real400" && dataset !== "scale4000") return null;
    return {
      dataset,
      emails: readNumber(parsed, "emails"),
      bodies: readNumber(parsed, "bodies"),
      chains: readNumber(parsed, "chains"),
    };
  } catch {
    return null;
  }
}

function writeHydratedMeta(meta: HarnessHydratedMeta): void {
  writeStorage(HARNESS_HYDRATED_META_KEY, JSON.stringify(meta));
}

export function createLazyHarnessAdapter(
  store: CleverInboxStore,
  loadPayload: () => Promise<HarnessDatasetPayload>,
): MailAdapter {
  let pending: Promise<MailAdapter> | null = null;
  const resolveAdapter = (): Promise<MailAdapter> => {
    if (pending === null) pending = loadPayload().then((payload) => createHarnessAdapter(store, payload));
    return pending;
  };
  return {
    listNew: async (cursors, limitPerAccount) => (await resolveAdapter()).listNew(cursors, limitPerAccount),
    getRaw: async (messageId) => (await resolveAdapter()).getRaw(messageId),
    openInClient: async (messageId) => (await resolveAdapter()).openInClient(messageId),
    listAccounts: async () => {
      const adapter = await resolveAdapter();
      return adapter.listAccounts ? adapter.listAccounts() : [];
    },
    refetchRawEmail: async (target) => {
      const adapter = await resolveAdapter();
      return adapter.refetchRawEmail ? adapter.refetchRawEmail(target) : null;
    },
  };
}

export function getHarnessAdapter(): MailAdapter {
  if (activeAdapter === null) throw new Error("Harness adapter has not been hydrated yet");
  return activeAdapter;
}

function readStorage(key: string): string | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(key, value);
  } catch {
    return;
  }
}

function removeStorage(key: string): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.removeItem(key);
  } catch {
    return;
  }
}

interface HarnessRuntimeConfig {
  hasLlmConfig: boolean;
  model: string;
  proxyBaseUrl: string;
}

function parseRuntimeConfig(raw: unknown): HarnessRuntimeConfig {
  if (!isRecord(raw)) {
    return { hasLlmConfig: false, model: "", proxyBaseUrl: "/__ci_harness/llm-proxy/v1" };
  }
  const rawProxy = readString(raw, "proxyBaseUrl", "/__ci_harness/llm-proxy/v1");
  const proxyBaseUrl = rawProxy.replace(/\/+$/g, "") || "/__ci_harness/llm-proxy/v1";
  return {
    hasLlmConfig: raw["hasLlmConfig"] === true,
    model: readString(raw, "model"),
    proxyBaseUrl,
  };
}

async function fetchHarnessJson(url: string): Promise<unknown> {
  const response = await globalThis.fetch(url, {
    headers: { accept: "application/json" },
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`Harness request failed with status ${response.status}`);
  return response.json() as Promise<unknown>;
}

async function bindHarnessModel(store: CleverInboxStore, config: HarnessRuntimeConfig): Promise<void> {
  if (!config.hasLlmConfig || config.model.trim().length === 0) return;
  const baseUrl = `${window.location.origin}${config.proxyBaseUrl}`;
  await store.saveNamedKey({
    id: HARNESS_KEY_ID,
    name: "Local Harness",
    baseUrl,
    apiKey: HARNESS_PLACEHOLDER_KEY,
  });
  for (const slot of HARNESS_SLOTS) {
    await store.saveSlotBinding({ slot, keyId: HARNESS_KEY_ID, model: config.model });
  }
}

async function ensureHarnessLocale(
  store: CleverInboxStore,
  lang: string | null,
  shouldForce: boolean,
): Promise<void> {
  const explicit = lang === "zh-CN" || lang === "en-US" ? lang : null;
  if (explicit === null && !shouldForce) return;
  const target = explicit ?? "zh-CN";
  const config = await store.getConfig();
  if (config.global.ui_locale === target && config.global.output_language === target) return;
  await store.config.put({
    key: "active",
    config: {
      ...config,
      global: { ...config.global, ui_locale: target, output_language: target },
    },
    updatedAt: Date.now(),
  });
}

function markOnboardingComplete(): void {
  writeStorage("ci.onboardingCompleted", "true");
  uiActions.dismissOnboarding();
}

async function clearHarnessTables(store: CleverInboxStore): Promise<void> {
  await Promise.all([
    store.emails.clear(),
    store.items.clear(),
    store.reports.clear(),
    store.event_chains.clear(),
    store.event_nodes.clear(),
    store.repair_checkpoints.clear(),
    store.tombstones.clear(),
    store.sync_rewinds.clear(),
    store.chat_deltas.clear(),
    store.chat_delta_chunks.clear(),
    store.checkpoints.clear(),
    store.email_translations.clear(),
    store.chat_sessions.clear(),
    store.tracked_projects.clear(),
    store.manual_overrides.clear(),
    clearEmailBodyExts(),
  ]);
}

function clearHarnessCaches(): void {
  for (const key of HARNESS_RESET_KEYS) removeStorage(key);
  removeStorage(HARNESS_ACTIVE_DATASET_KEY);
  removeStorage(HARNESS_HYDRATED_META_KEY);
}

function toStoredEmail(email: HarnessEmailRecord, body: HarnessBodyRecord): StoredEmail {
  const accountId = readString(email, "accountId", "harness-account");
  const bodyAttachments = toAttachmentMeta(body["attachmentsMeta"]);
  return {
    id: email.id,
    platformMessageId: readString(email, "platformMessageId"),
    headerMessageId: readString(email, "headerMessageId") || undefined,
    accountId,
    accountName: readString(email, "accountName", accountId),
    folderId: readString(email, "folderId") || `${accountId}:inbox`,
    folderName: readString(email, "folderName", "Inbox"),
    folderType: "inbox",
    subject: readString(email, "subject"),
    sender: readString(email, "sender"),
    receivedAt: readNumber(email, "receivedAt"),
    cleanMarkdown: readString(email, "cleanMarkdown") || readString(body, "cleanViewMarkdown"),
    rawPlainText: readString(email, "rawPlainText") || readString(body, "bodyPlain"),
    linkMap: readStringRecord(email["linkMap"]),
    attachments: bodyAttachments.length > 0 ? bodyAttachments : toAttachmentMeta(email["attachments"]),
    inlineImageCount: readNumber(email, "inlineImageCount"),
    largeImages: toLargeImages(email["largeImages"]),
    specialType: toSpecialType(email["specialType"]),
    status: "tier2_done",
    syncBatchId: "harness-scale4000",
    isIgnored: readBoolean(email, "isIgnored"),
  };
}

function toStoredBody(email: HarnessEmailRecord, body: HarnessBodyRecord): StoredEmailBodyExt {
  const compactHtml = readString(body, "compactHtml");
  const record: StoredEmailBodyExt = {
    emailId: email.id,
    bodyHtml: readString(body, "bodyHtml"),
    bodyPlain: readString(body, "bodyPlain"),
    attachmentsMeta: toAttachmentMeta(body["attachmentsMeta"]),
    calendarEvent: toCalendarEvent(body["calendarEvent"]),
    forwardedMessages: toForwardedMessages(body["forwardedMessages"]),
    cidMap: readStringRecord(body["cidMap"]),
    ingestionStatus: toIngestionStatus(body["ingestionStatus"]),
    bodySchemaVersion: CURRENT_BODY_SCHEMA_VERSION,
    cleanViewMarkdown: readString(body, "cleanViewMarkdown") || readString(email, "cleanMarkdown"),
    telemetry: toTelemetry(body["telemetry"]),
    updatedAt: readNumber(body, "updatedAt") || Date.now(),
  };
  if (compactHtml.length > 0) record.compactHtml = compactHtml;
  return record;
}

function toExtractedItem(email: HarnessEmailRecord, index: number): ExtractedItem {
  const subject = readString(email, "subject");
  return {
    id: `harness_item_${index + 1}`,
    emailId: email.id,
    ruleId: null,
    syncBatchId: "harness-scale4000",
    receivedAt: readNumber(email, "receivedAt"),
    title: subject.slice(0, 160) || `Harness item ${index + 1}`,
    summary: "",
    reason: "Harness fixture",
    importanceScore: (index * 37) % 101,
    deadline: null,
    actionUrl: null,
    fields: { harness: true },
    verifyMap: {},
    isIgnored: false,
    ext: {},
  };
}

function senderOrgKey(sender: string): string {
  const angle = /<([^>]+)>/.exec(sender);
  const address = (angle?.[1] ?? sender).trim().toLowerCase();
  const at = address.lastIndexOf("@");
  return at >= 0 ? address.slice(at + 1) : address;
}

function subjectStem(subject: string): string {
  return subject
    .toLowerCase()
    .replace(/^(re|fwd|fw)\s*:\s*/g, "")
    .replace(/\d+/g, "#")
    .replace(/[^a-z0-9\u4e00-\u9fff#]+/g, " ")
    .trim()
    .slice(0, 80);
}

interface HarnessChainSeed {
  chains: EventChainRecord[];
  nodes: EventNodeRecord[];
}

function buildEventChains(
  emails: readonly HarnessEmailRecord[],
  itemIdByEmailId: ReadonlyMap<string, string>,
): HarnessChainSeed {
  const groups = new Map<string, HarnessEmailRecord[]>();
  for (const email of emails) {
    const key = `${senderOrgKey(readString(email, "sender"))}|${subjectStem(readString(email, "subject"))}`;
    const bucket = groups.get(key);
    if (bucket === undefined) groups.set(key, [email]);
    else bucket.push(email);
  }
  const candidates = [...groups.values()]
    .filter((group) => group.length >= 2)
    .sort((left, right) => {
      if (left.length !== right.length) return right.length - left.length;
      const leftTs = Math.max(...left.map((email) => readNumber(email, "receivedAt")));
      const rightTs = Math.max(...right.map((email) => readNumber(email, "receivedAt")));
      return rightTs - leftTs;
    })
    .slice(0, CHAIN_LIMIT);
  const chains: EventChainRecord[] = [];
  const nodes: EventNodeRecord[] = [];
  for (let index = 0; index < candidates.length; index += 1) {
    const group = [...(candidates[index] ?? [])].sort((left, right) =>
      readNumber(left, "receivedAt") - readNumber(right, "receivedAt"));
    const chainId = `harness_chain_${index + 1}`;
    const timestamps = group.map((email) => readNumber(email, "receivedAt"));
    const createdAt = Math.min(...timestamps);
    const lastActivityAt = Math.max(...timestamps);
    const stage = CHAIN_STAGES[index % CHAIN_STAGES.length] ?? "active";
    chains.push({
      id: chainId,
      topicKey: `harness-topic-${index + 1}`,
      title: `Harness chain ${index + 1}`,
      projectId: null,
      canonicalStage: stage,
      statusLabel: stage,
      manualRank: index,
      boundEmailIds: group.map((email) => email.id),
      unboundEmailIds: [],
      lastActivityAt,
      createdAt,
      updatedAt: lastActivityAt,
    });
    for (let nodeIndex = 0; nodeIndex < group.length; nodeIndex += 1) {
      const email = group[nodeIndex];
      if (email === undefined) continue;
      const occurredAt = readNumber(email, "receivedAt");
      nodes.push({
        id: `harness_node_${index + 1}_${nodeIndex + 1}`,
        chainId,
        emailId: email.id,
        itemId: itemIdByEmailId.get(email.id) ?? null,
        source: "email",
        title: `Event ${nodeIndex + 1}`,
        occurredAt,
        createdAt: occurredAt,
      });
    }
  }
  return { chains, nodes };
}

async function seedScaleDataset(store: CleverInboxStore, dataset: HarnessDatasetPayload): Promise<void> {
  const storedEmails: StoredEmail[] = [];
  const items: ExtractedItem[] = [];
  const bodyRecords: StoredEmailBodyExt[] = [];
  const itemIdByEmailId = new Map<string, string>();
  for (let index = 0; index < dataset.emails.length; index += 1) {
    const email = dataset.emails[index];
    if (email === undefined) continue;
    const body = dataset.bodies[email.id] ?? buildFallbackBody(email);
    storedEmails.push(toStoredEmail(email, body));
    const item = toExtractedItem(email, index);
    items.push(item);
    itemIdByEmailId.set(email.id, item.id);
    bodyRecords.push(toStoredBody(email, body));
  }
  for (let start = 0; start < storedEmails.length; start += SCALE_BATCH_SIZE) {
    const emailBatch = storedEmails.slice(start, start + SCALE_BATCH_SIZE);
    const itemBatch = items.slice(start, start + SCALE_BATCH_SIZE);
    const bodyBatch = bodyRecords.slice(start, start + SCALE_BATCH_SIZE);
    await Promise.all([
      store.emails.bulkPut(emailBatch),
      store.items.bulkPut(itemBatch),
      bodyStore.bodies.bulkPut(bodyBatch),
    ]);
  }
  const chainSeed = buildEventChains(dataset.emails, itemIdByEmailId);
  if (chainSeed.chains.length > 0) {
    await store.event_chains.bulkPut(chainSeed.chains);
    await store.event_nodes.bulkPut(chainSeed.nodes);
  }
}

function installHarnessHandle(dataset: HarnessDatasetName, store: CleverInboxStore): void {
  if (typeof window === "undefined") return;
  activeStore = store;
  window.__CI_HARNESS__ = {
    dataset,
    getMetrics: async (): Promise<HarnessMetrics> => {
      const [emailCount, itemCount, eventChainCount, eventNodeCount, bodyCount] = await Promise.all([
        store.emails.count(),
        store.items.count(),
        store.event_chains.count(),
        store.event_nodes.count(),
        bodyStore.bodies.count(),
      ]);
      return {
        dataset,
        emailCount,
        itemCount,
        bodyCount,
        eventChainCount,
        eventNodeCount,
        lastHydrationMs,
      };
    },
    resetAndReload: (): void => {
      removeStorage(HARNESS_ACTIVE_DATASET_KEY);
  removeStorage(HARNESS_HYDRATED_META_KEY);
      const url = new URL(window.location.href);
      url.searchParams.set("reset", "1");
      window.location.assign(url.toString());
    },
  };
}

export async function hydrateDevHarnessIfRequested(
  store: CleverInboxStore,
): Promise<{ activated: boolean; dataset: HarnessDatasetName }> {
  if (!isDevHarnessActive()) return { activated: false, dataset: activeDataset };
  const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
  activeStore = store;
  const params = new URLSearchParams(window.location.search);
  const requested = params.get("dataset");
  const dataset: HarnessDatasetName =
    requested === "real400" || requested === "scale4000" ? requested : "canary50";
  const reset = params.get("reset") === "1";
  const lang = params.get("lang");
  const previousDataset = readStorage(HARNESS_ACTIVE_DATASET_KEY);
  const datasetChanged = previousDataset !== dataset;
  const shouldReset = reset || datasetChanged;
  if (shouldReset) {
    await clearHarnessTables(store);
    clearHarnessCaches();
  }
  const runtimeConfig = parseRuntimeConfig(await fetchHarnessJson("/__ci_harness/config"));
  if (runtimeConfig.hasLlmConfig) await bindHarnessModel(store, runtimeConfig);
  await ensureHarnessLocale(store, lang, shouldReset);
  markOnboardingComplete();

  const loadMountedPayload = async (): Promise<HarnessDatasetPayload> => {
    const endpointName = dataset === "scale4000" ? "real400" : dataset;
    const payload = parseHarnessDataset(await fetchHarnessJson(`/__ci_harness/dataset?name=${endpointName}`));
    if (dataset !== "scale4000") return payload;
    const expanded = expandDatasetToScale(payload.emails, payload.bodies, { rounds: 10, spanDays: 190 });
    return { emails: expanded.emails, bodies: expanded.bodies };
  };

  if (!shouldReset) {
    const previousMeta = readHydratedMeta();
    if (previousMeta !== null && previousMeta.dataset === dataset) {
      const [emailCount, bodyCount, chainCount] = await Promise.all([
        store.emails.count(), bodyStore.bodies.count(), store.event_chains.count(),
      ]);
      const warmStoreReady = emailCount > 0
        && emailCount === previousMeta.emails
        && bodyCount === previousMeta.bodies
        && chainCount === previousMeta.chains;
      if (warmStoreReady) {
        activeAdapter = createLazyHarnessAdapter(store, loadMountedPayload);
        activeDataset = dataset;
        writeStorage(HARNESS_ACTIVE_DATASET_KEY, dataset);
        lastHydrationMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - startedAt;
        installHarnessHandle(dataset, store);
        return { activated: true, dataset };
      }
    }
  }

  const mounted = await loadMountedPayload();
  if (dataset === "scale4000") {
    const existing = await store.emails.count();
    if (existing !== mounted.emails.length) {
      if (!shouldReset) await clearHarnessTables(store);
      await seedScaleDataset(store, mounted);
    }
  }
  activeAdapter = createHarnessAdapter(store, mounted);
  activeDataset = dataset;
  writeStorage(HARNESS_ACTIVE_DATASET_KEY, dataset);
  if (dataset === "scale4000") {
    const [emailCount, bodyCount, chainCount] = await Promise.all([
      store.emails.count(), bodyStore.bodies.count(), store.event_chains.count(),
    ]);
    writeHydratedMeta({ dataset, emails: emailCount, bodies: bodyCount, chains: chainCount });
  }
  lastHydrationMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - startedAt;
  installHarnessHandle(dataset, store);
  return { activated: true, dataset };
}