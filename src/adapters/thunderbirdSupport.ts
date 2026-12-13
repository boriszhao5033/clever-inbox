import {
  baseContentType, blobToDataUrl, normalizeCid,
  type TbAttachmentInfo, type TbInlineTextPart, type TbMimePart,
} from "./thunderbirdMime";
import type { SyncTimeInterval } from "../core/store";

export interface TbFolder {
  id?: string | null;
  name?: string | null;
  type?: string | null;
  specialUse?: (string | null)[] | null;
  subFolders?: (TbFolder | null)[] | null;
}

export interface TbAccount {
  id?: string | null;
  name?: string | null;
  type?: string | null;
  folders?: (TbFolder | null)[] | null;
  rootFolder?: TbFolder | null;
}

export interface TbMessageHeader {
  id?: number | null;
  headerMessageId?: string | null;
  author?: string | null;
  subject?: string | null;
  date?: Date | number | string | null;
  folder?: { id?: string | null; name?: string | null; type?: string | null; accountId?: string | null } | null;
}

export interface TbMessagePage {
  id?: string | null;
  messages?: (TbMessageHeader | null)[] | null;
}

export interface TbGetFullOptions {
  decodeContent?: boolean;
  decodeHeaders?: boolean;
  decrypt?: boolean;
}

export interface TbMessageQuery {
  folderId?: string;
  fromDate?: Date;
  toDate?: Date;
  headerMessageId?: string;
}

export interface ThunderbirdMessenger {
  accounts: { list(): Promise<(TbAccount | null)[] | null> };
  folders?: {
    query?(query: { accountId: string; specialUse?: readonly string[] }): Promise<(TbFolder | null)[] | null>;
    getSubFolders?(folderId: string, includeSubFolders?: boolean): Promise<(TbFolder | null)[] | null>;
  };
  messages: {
    list(folder: string | TbFolder): Promise<TbMessagePage | null>;
    query?(queryInfo: TbMessageQuery): Promise<TbMessagePage | null>;
    continueList(pageId: string): Promise<TbMessagePage | null>;
    get(messageId: number): Promise<TbMessageHeader | null>;
    getFull(messageId: number, options?: TbGetFullOptions): Promise<TbMimePart | null>;
    listInlineTextParts?(messageId: number): Promise<(TbInlineTextPart | null)[] | null>;
    listAttachments?(messageId: number): Promise<(TbAttachmentInfo | null)[] | null>;
    getAttachmentFile?(messageId: number, partName: string): Promise<Blob | null>;
  };
  messageDisplay: { open(options: { messageId: number; active?: boolean }): Promise<unknown> };
}

export interface ThunderbirdAdapterOptions {
  messenger?: ThunderbirdMessenger;
  getIncludedFolderTypes?: () => Promise<readonly string[]> | readonly string[];
  getIncludedAccountIds?: () => Promise<readonly string[] | null | undefined> | readonly string[] | null | undefined;
  getMinTimestampFloor?: () => Promise<number> | number;
  getAccountMinTimestamps?: () => Promise<Readonly<Record<string, number>>> | Readonly<Record<string, number>>;
  getExistingEmailIds?: () => Promise<ReadonlySet<string>> | ReadonlySet<string>;
  getBlockedEmailIds?: () => ReadonlySet<string> | Promise<ReadonlySet<string>>;
  hasLocalEmail?: (emailId: string) => Promise<boolean> | boolean;
  getAbortSignal?: () => AbortSignal | undefined;
  shouldRefetchIncompleteEmail?: (emailId: string) => Promise<boolean> | boolean;
  timeouts?: Partial<ThunderbirdWebExtTimeouts>;
  getUncoveredWindows?: (
    accountId: string,
    effectiveFromTs: number,
    nowTs: number,
  ) => Promise<readonly SyncTimeInterval[]> | readonly SyncTimeInterval[];
  onFolderScanWarning?: (info: { accountId: string; folderName: string; reason: string }) => void;
}

export interface ThunderbirdWebExtTimeouts {
  readonly queryListMs: number;
  readonly getHeaderMs: number;
  readonly listPartsMs: number;
  readonly getFullMs: number;
}

export const THUNDERBIRD_WEBEXT_TIMEOUTS: ThunderbirdWebExtTimeouts = Object.freeze({
  queryListMs: 10_000,
  getHeaderMs: 5_000,
  listPartsMs: 4_000,
  getFullMs: 10_000,
});

export class WebExtTimeoutError extends Error {
  readonly label: string;
  readonly timeoutMs: number;
  constructor(label: string, timeoutMs: number) {
    super(`WebExtension call "${label}" timed out after ${timeoutMs}ms`);
    this.name = "WebExtTimeoutError";
    this.label = label;
    this.timeoutMs = timeoutMs;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export function isWebExtTimeoutError(error: unknown): error is WebExtTimeoutError {
  return error instanceof WebExtTimeoutError;
}

export function abortError(): Error {
  if (typeof DOMException !== "undefined") return new DOMException("The operation was aborted.", "AbortError");
  return Object.assign(new Error("The operation was aborted."), { name: "AbortError" });
}

export function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted !== true) return;
  throw abortError();
}

export async function raceWebExtCall<T>(
  promiseOrFactory: Promise<T> | (() => Promise<T>),
  timeoutMs: number,
  signal: AbortSignal | undefined,
  label: string,
): Promise<T> {
  throwIfAborted(signal);
  const pending = typeof promiseOrFactory === "function" ? promiseOrFactory() : promiseOrFactory;
  void pending.then(() => undefined, () => undefined);
  const cappedTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0 ? Math.max(1, Math.floor(timeoutMs)) : 1;
  return await new Promise<T>((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onAbort: () => void = () => undefined;
    const cleanup = (): void => {
      if (timer !== undefined) { clearTimeout(timer); timer = undefined; }
      if (signal !== undefined) signal.removeEventListener("abort", onAbort);
    };
    const finish = (action: () => void): void => {
      if (settled) return;
      settled = true;
      cleanup();
      action();
    };
    onAbort = (): void => { finish(() => reject(abortError())); };
    timer = setTimeout(() => { finish(() => reject(new WebExtTimeoutError(label, cappedTimeout))); }, cappedTimeout);
    if (signal !== undefined) {
      if (signal.aborted) { finish(() => reject(abortError())); return; }
      signal.addEventListener("abort", onAbort, { once: true });
    }
    pending.then(
      (value) => { finish(() => resolve(value)); },
      (error) => { finish(() => reject(error)); },
    );
  });
}

export function isAbortError(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { name?: unknown }).name === "AbortError";
}

export const asArray = <T>(value: readonly (T | null | undefined)[] | null | undefined): readonly T[] =>
  Array.isArray(value)
    ? (value as readonly (T | null | undefined)[]).filter((item): item is T => item != null)
    : [];

export function collectFolders(folders: readonly (TbFolder | null)[] | null | undefined): TbFolder[] {
  const collected: TbFolder[] = [];
  for (const folder of asArray(folders)) {
    collected.push(folder);
    if (Array.isArray(folder.subFolders)) collected.push(...collectFolders(folder.subFolders));
  }
  return collected;
}

export function accountFolders(account: TbAccount): readonly TbFolder[] {
  const direct = collectFolders(account.folders);
  const nested = collectFolders(account.rootFolder?.subFolders);
  return nested.length > 0 ? [...direct, ...nested] : direct;
}

export function matchesFolder(folder: TbFolder, included: ReadonlySet<string>): boolean {
  const types = [
    ...asArray(folder.specialUse).filter((item): item is string => typeof item === "string"),
    ...(typeof folder.type === "string" ? [folder.type] : []),
  ];
  return types.some((type) => included.has(type.toLowerCase()));
}

export function primaryFolderType(folder: TbFolder): string | undefined {
  if (typeof folder.type === "string") return folder.type;
  const first = asArray(folder.specialUse)[0];
  return typeof first === "string" ? first : undefined;
}

const MAX_FOLDER_PAGES = 10_000;

export interface RefetchTarget {
  id: string;
  platformMessageId?: string;
  headerMessageId?: string;
  accountId?: string;
  folderId?: string;
}

function listPage(messenger: ThunderbirdMessenger, folder: TbFolder): Promise<TbMessagePage | null> {
  return messenger.messages.list(folder.id == null ? folder : folder.id);
}

function matchMessage(page: TbMessagePage | null | undefined, headerMessageId: string): number | null {
  for (const message of asArray(page?.messages)) {
    if (message.headerMessageId === headerMessageId && typeof message.id === "number" && Number.isFinite(message.id)) {
      return message.id;
    }
  }
  return null;
}

async function safeList<T>(
  call: ((messageId: number) => Promise<(T | null)[] | null>) | undefined,
  messageId: number,
  signal: AbortSignal | undefined,
  label: string,
): Promise<readonly T[]> {
  throwIfAborted(signal);
  if (call === undefined) return [];
  try {
    return asArray(await raceWebExtCall(
      () => call(messageId),
      THUNDERBIRD_WEBEXT_TIMEOUTS.listPartsMs,
      signal,
      label,
    ));
  } catch (error) {
    throwIfAborted(signal);
    if (isAbortError(error)) throw error;
    return [];
  }
}

export function safeListAttachments(
  messenger: ThunderbirdMessenger,
  messageId: number,
  signal: AbortSignal | undefined,
): Promise<readonly TbAttachmentInfo[]> {
  const fn = messenger.messages.listAttachments;
  return safeList(fn === undefined ? undefined : (id) => fn(id), messageId, signal, "messages.listAttachments");
}

export function safeListInlineTextParts(
  messenger: ThunderbirdMessenger,
  messageId: number,
  signal: AbortSignal | undefined,
): Promise<readonly TbInlineTextPart[]> {
  const fn = messenger.messages.listInlineTextParts;
  return safeList(fn === undefined ? undefined : (id) => fn(id), messageId, signal, "messages.listInlineTextParts");
}

export async function fillInlineAttachmentData(
  messenger: ThunderbirdMessenger,
  messageId: number,
  infos: readonly TbAttachmentInfo[],
  cidMap: Record<string, string>,
  signal: AbortSignal | undefined,
): Promise<void> {
  const getFile = messenger.messages.getAttachmentFile;
  if (getFile === undefined) return;
  for (const info of infos) {
    throwIfAborted(signal);
    const cid = normalizeCid(info.contentId);
    const partName = typeof info.partName === "string" ? info.partName.trim() : "";
    const type = baseContentType(info.contentType);
    if (cid.length === 0 || partName.length === 0 || cidMap[cid] !== undefined || !type.startsWith("image/")) continue;
    try {
      const blob = await raceWebExtCall(
        () => getFile(messageId, partName),
        THUNDERBIRD_WEBEXT_TIMEOUTS.listPartsMs,
        signal,
        "messages.getAttachmentFile",
      );
      throwIfAborted(signal);
      if (blob === null) continue;
      const url = await blobToDataUrl(blob, type);
      if (url.length > 0) cidMap[cid] = url;
    } catch (error) {
      throwIfAborted(signal);
      if (isAbortError(error)) throw error;
    }
  }
}

async function scanTarget(
  messenger: ThunderbirdMessenger,
  target: RefetchTarget,
  headerMessageId: string,
  findFolders: (account: TbAccount, types: readonly string[]) => Promise<readonly TbFolder[]>,
  defaultTypes: readonly string[],
): Promise<number | null> {
  for (const account of asArray(await messenger.accounts.list())) {
    if (target.accountId !== undefined && account.id !== target.accountId) continue;
    const direct = target.folderId !== undefined ? [{ id: target.folderId }] : accountFolders(account);
    const folders = direct.length > 0 ? direct : await findFolders(account, defaultTypes);
    for (const folder of folders) {
      let page = await listPage(messenger, folder);
      let pages = 0;
      while (page != null && pages < MAX_FOLDER_PAGES) {
        const found = matchMessage(page, headerMessageId);
        if (found !== null) return found;
        pages += 1;
        const pageId = page.id;
        page = typeof pageId === "string" && pageId.length > 0 ? await messenger.messages.continueList(pageId) : null;
      }
    }
  }
  return null;
}

export async function resolveTargetMessageId(
  messenger: ThunderbirdMessenger,
  idCache: Map<string, number>,
  target: RefetchTarget,
  findFolders: (account: TbAccount, types: readonly string[]) => Promise<readonly TbFolder[]>,
  defaultTypes: readonly string[],
): Promise<number | null> {
  const cached = idCache.get(target.id);
  if (cached !== undefined) return cached;
  const platform = target.platformMessageId !== undefined ? Number(target.platformMessageId) : Number.NaN;
  if (Number.isFinite(platform)) {
    try {
      const header = await messenger.messages.get(platform);
      if (header != null && (target.headerMessageId === undefined || header.headerMessageId === target.headerMessageId)) {
        return platform;
      }
    } catch (error) {
      if (isAbortError(error)) throw error;
    }
  }
  const headerMessageId = target.headerMessageId;
  if (headerMessageId === undefined) return null;
  const query = messenger.messages.query;
  if (query !== undefined) {
    try {
      const page = await query({
        headerMessageId,
        ...(target.folderId !== undefined ? { folderId: target.folderId } : {}),
      });
      const found = matchMessage(page, headerMessageId);
      if (found !== null) return found;
    } catch (error) {
      if (isAbortError(error)) throw error;
    }
  }
  return scanTarget(messenger, target, headerMessageId, findFolders, defaultTypes);
}
