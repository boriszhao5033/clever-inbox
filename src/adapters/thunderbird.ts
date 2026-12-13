import type { EmailCursor, EmailMeta, MailAccountInfo, MailAdapter, RawEmail } from "../types/adapter";
import { computeEmailId } from "../core/cleaner";
import { extractFullMimeData } from "./mimeExtractor";
import {
  asArray, isAbortError, isWebExtTimeoutError, matchesFolder, primaryFolderType, raceWebExtCall,
  THUNDERBIRD_WEBEXT_TIMEOUTS, throwIfAborted,
  type TbAccount, type TbFolder, type TbMessageHeader, type TbMessagePage,
  type ThunderbirdAdapterOptions, type ThunderbirdMessenger, type ThunderbirdWebExtTimeouts,
} from "./thunderbirdSupport";
import {
  fillInlineAttachmentData, resolveTargetMessageId, safeListAttachments, safeListInlineTextParts,
  type RefetchTarget,
} from "./thunderbirdSupport";
import type { TbMimePart } from "./thunderbirdMime";

export type {
  TbAccount, TbFolder, TbGetFullOptions, TbMessageHeader, TbMessagePage, TbMessageQuery,
  ThunderbirdAdapterOptions, ThunderbirdMessenger, ThunderbirdWebExtTimeouts,
} from "./thunderbirdSupport";
export {
  WebExtTimeoutError, THUNDERBIRD_WEBEXT_TIMEOUTS, raceWebExtCall, throwIfAborted,
} from "./thunderbirdSupport";
export type { ExtractedMimeParts, ExtractedMimeResult, TbAttachmentInfo, TbInlineTextPart, TbMimePart } from "./thunderbirdMime";

const DEFAULT_FOLDER_TYPES: readonly string[] = ["inbox"];
const MAX_FOLDER_PAGES = 10_000;
const MAX_ID_CACHE_ENTRIES = 12_000;

interface TbAccountsApi {
  list(includeSubFolders?: boolean): Promise<(TbAccount | null)[] | null>;
}

type TbFolderCompat = TbFolder & {
  path?: string | null;
  folders?: (TbFolder | null)[] | null;
};

function globalMessenger(): ThunderbirdMessenger | undefined {
  const scope = globalThis as unknown as {
    messenger?: ThunderbirdMessenger;
    browser?: ThunderbirdMessenger;
  };
  return scope.messenger ?? scope.browser;
}

function folderKey(folder: TbFolder): string | undefined {
  const id = typeof folder.id === "string" && folder.id.length > 0 ? folder.id : undefined;
  if (id !== undefined) return id;
  const path = (folder as TbFolderCompat).path;
  if (typeof path === "string" && path.length > 0) return path;
  const name = typeof folder.name === "string" && folder.name.length > 0 ? folder.name : undefined;
  return name === undefined ? undefined : `name:${name}`;
}

function walkFolders(folders: readonly (TbFolder | null | undefined)[] | null | undefined): TbFolder[] {
  const collected: TbFolder[] = [];
  const seen = new Set<string>();
  const visit = (folder: TbFolder | null | undefined): void => {
    if (folder == null) return;
    const key = folderKey(folder);
    if (key !== undefined) {
      if (seen.has(key)) return;
      seen.add(key);
    }
    collected.push(folder);
    for (const child of asArray(folder.subFolders)) visit(child);
    for (const child of asArray((folder as TbFolderCompat).folders)) visit(child);
  };
  for (const folder of asArray(folders)) visit(folder);
  return collected;
}

interface CachedHeaderEntry {
  header: TbMessageHeader;
  accountId: string;
  accountName: string;
  folderType?: string;
}

const MAX_HEADER_CACHE_ENTRIES = 10_000;

export class ThunderbirdAdapter implements MailAdapter {
  private readonly messenger: ThunderbirdMessenger;
  private readonly options: ThunderbirdAdapterOptions;
  private readonly timeouts: ThunderbirdWebExtTimeouts;
  private readonly idCache = new Map<string, number>();
  private readonly cachedHeadersByNumericId = new Map<number, CachedHeaderEntry>();
  private readonly accountNames = new Map<string, string>();
  private lastAccountReadError: string | null = null;

  constructor(options: ThunderbirdAdapterOptions = {}) {
    const messenger = options.messenger ?? globalMessenger();
    if (messenger === undefined) throw new Error("ThunderbirdAdapter: messenger API unavailable; pass options.messenger or run inside Thunderbird 128+.");
    this.messenger = messenger;
    this.options = options;
    const overrides = options.timeouts ?? {};
    this.timeouts = {
      queryListMs: overrides.queryListMs ?? THUNDERBIRD_WEBEXT_TIMEOUTS.queryListMs,
      getHeaderMs: overrides.getHeaderMs ?? THUNDERBIRD_WEBEXT_TIMEOUTS.getHeaderMs,
      listPartsMs: overrides.listPartsMs ?? THUNDERBIRD_WEBEXT_TIMEOUTS.listPartsMs,
      getFullMs: overrides.getFullMs ?? THUNDERBIRD_WEBEXT_TIMEOUTS.getFullMs,
    };
  }

  getLastAccountReadError(): string | null {
    return this.lastAccountReadError;
  }

  async listAccounts(): Promise<MailAccountInfo[]> {
    this.lastAccountReadError = null;
    const signal = this.options.getAbortSignal?.();
    try {
      const accountsApi: TbAccountsApi | undefined = this.messenger?.accounts;
      if (accountsApi === undefined || typeof accountsApi.list !== "function") {
        const detail = "accounts.list is unavailable in this runtime";
        this.lastAccountReadError = detail;
        console.warn("[CleverInbox][ThunderbirdAdapter] listAccounts unavailable:", detail);
        return [];
      }
      let raw: readonly (TbAccount | null)[] | null | undefined;
      try {
        raw = await raceWebExtCall(() => accountsApi.list(false), this.timeouts.queryListMs, signal, "accounts.list");
      } catch (error) {
        if (signal?.aborted === true || isAbortError(error)) throw error;
        raw = await raceWebExtCall(() => accountsApi.list(), this.timeouts.queryListMs, signal, "accounts.list");
      }
      const result: MailAccountInfo[] = [];
      for (const account of asArray(raw)) {
        const id = typeof account.id === "string" ? account.id : "";
        if (id.length === 0) continue;
        const name = typeof account.name === "string" ? account.name : "";
        const type = typeof account.type === "string" && account.type.trim().length > 0 ? account.type : undefined;
        this.accountNames.set(id, name);
        result.push({ id, name: name || id, ...(type !== undefined ? { type } : {}) });
      }
      return result;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.lastAccountReadError = detail;
      console.warn("[CleverInbox][ThunderbirdAdapter] listAccounts failed:", detail);
      return [];
    }
  }

  async listNew(cursors: EmailCursor[], limitPerAccount?: number): Promise<EmailMeta[]> {
    const signal = this.options.getAbortSignal?.();
    throwIfAborted(signal);
    const includedTypes = asArray(await (this.options.getIncludedFolderTypes ?? (() => DEFAULT_FOLDER_TYPES))())
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.toLowerCase());
    const included = new Set(includedTypes);
    const cursorMap = new Map<string, number>();
    const accountCursors = new Map<string, number>();
    for (const cursor of asArray(cursors)) {
      const folderKey = cursor.folderId ?? (cursor.folderName ? `name:${cursor.folderName}` : undefined);
      if (folderKey === undefined) {
        const previous = accountCursors.get(cursor.accountId);
        accountCursors.set(cursor.accountId, previous === undefined ? cursor.lastTimestamp : Math.max(previous, cursor.lastTimestamp));
      } else cursorMap.set(`${cursor.accountId}\u0000${folderKey}`, cursor.lastTimestamp);
    }
    const globalFloor = Math.max(0, Number(await this.options.getMinTimestampFloor?.()) || 0);
    const accountFloors = (await this.options.getAccountMinTimestamps?.()) ?? {};
    const existingIds = this.options.getExistingEmailIds ? await this.options.getExistingEmailIds() : undefined;
    const blockedIds = this.options.getBlockedEmailIds ? await this.options.getBlockedEmailIds() : undefined;
    const includedAccounts = this.options.getIncludedAccountIds ? await this.options.getIncludedAccountIds() : undefined;
    const includedSet = includedAccounts == null ? null : new Set(includedAccounts);
    const result: EmailMeta[] = [];
    const accounts = await this.fetchAccounts(this.messenger.folders?.query === undefined);
    for (const account of accounts) {
      throwIfAborted(signal);
      const accountId = account.id ?? "";
      if (includedSet !== null && !includedSet.has(accountId)) continue;
      this.accountNames.set(accountId, account.name ?? "");
      const found: EmailMeta[] = [];
      for (const folder of await this.findFolders(account, includedTypes)) {
        throwIfAborted(signal);
        if (!matchesFolder(folder, included)) continue;
        const folderCursor = folder.id == null ? undefined : cursorMap.get(`${accountId}\u0000${folder.id}`);
        const cursorTs = folderCursor ?? cursorMap.get(`${accountId}\u0000name:${folder.name ?? ""}`) ?? accountCursors.get(accountId) ?? 0;
        const accountFloor = Math.max(0, accountFloors[accountId] ?? 0);
        const effectiveFromTs = Math.max(cursorTs, globalFloor, accountFloor);
        await this.scanFolder(account, folder, effectiveFromTs, existingIds, blockedIds, signal, found);
      }
      found.sort((left, right) => left.receivedAt - right.receivedAt);
      result.push(...(limitPerAccount !== undefined && limitPerAccount > 0 ? found.slice(0, limitPerAccount) : found));
    }
    return result;
  }

  async getRaw(messageId: string): Promise<RawEmail> {
    const signal = this.options.getAbortSignal?.();
    throwIfAborted(signal);
    const numericId = this.resolveNumericId(messageId);
    const cached = this.cachedHeadersByNumericId.get(numericId);
    let header: TbMessageHeader | null;
    try {
      header = await raceWebExtCall(
        () => this.messenger.messages.get(numericId),
        this.timeouts.getHeaderMs,
        signal,
        "messages.get",
      );
    } catch (error) {
      throwIfAborted(signal);
      if (isAbortError(error)) throw error;
      if (cached !== undefined) header = cached.header;
      else throw error;
    }
    throwIfAborted(signal);
    const infos = await safeListAttachments(this.messenger, numericId, signal);
    const inline = await safeListInlineTextParts(this.messenger, numericId, signal);
    let full: TbMimePart | null = null;
    let fetchFailed = false;
    try {
      full = await raceWebExtCall(
        () => this.messenger.messages.getFull(numericId, { decodeContent: true, decodeHeaders: true, decrypt: true }),
        this.timeouts.getFullMs,
        signal,
        "messages.getFull",
      );
    } catch (error) {
      throwIfAborted(signal);
      if (isAbortError(error)) throw error;
      fetchFailed = true;
      full = null;
    }
    throwIfAborted(signal);
    const parts = extractFullMimeData(full, infos, inline, { fetchFailed });
    await fillInlineAttachmentData(this.messenger, numericId, infos, parts.cidMap, signal);
    throwIfAborted(signal);
    const folder = header?.folder;
    const headerMessageId = typeof header?.headerMessageId === "string" ? header.headerMessageId : undefined;
    const receivedAt = this.normalizeDate(header?.date);
    const accountId = typeof folder?.accountId === "string" && folder.accountId.length > 0
      ? folder.accountId
      : (cached?.accountId ?? "");
    const sender = typeof header?.author === "string" ? header.author : "";
    const subject = typeof header?.subject === "string" ? header.subject : "";
    const folderName = typeof folder?.name === "string" ? folder.name : "";
    const folderType = typeof folder?.type === "string" ? folder.type : cached?.folderType;
    const accountName = this.accountNames.get(accountId) ?? cached?.accountName ?? folderName;
    const id = await computeEmailId({ accountId, headerMessageId, sender, receivedAt, subject });
    let textBody = parts.textBody;
    const htmlBody = parts.htmlBody;
    if (fetchFailed && textBody.trim().length === 0 && htmlBody.trim().length === 0) {
      textBody = [subject, sender].filter((part) => part.trim().length > 0).join("\n");
    }
    return {
      id, platformMessageId: String(numericId), headerMessageId, accountId, accountName,
      folderId: typeof folder?.id === "string" ? folder.id : undefined, folderName,
      ...(folderType !== undefined ? { folderType } : {}),
      subject, sender, receivedAt,
      ...parts,
      textBody,
      htmlBody,
      ...(fetchFailed ? { ingestionStatus: "partial_error" as const, needsBodyRefetch: true } : {}),
    };
  }

  async refetchRawEmail(target: RefetchTarget): Promise<RawEmail | null> {
    const signal = this.options.getAbortSignal?.();
    throwIfAborted(signal);
    const blockedIds = this.options.getBlockedEmailIds ? await this.options.getBlockedEmailIds() : undefined;
    if (blockedIds?.has(target.id) === true) return null;
    const numericId = await resolveTargetMessageId(
      this.messenger, this.idCache, target,
      (account, types) => this.findFolders(account, types),
      DEFAULT_FOLDER_TYPES,
    );
    throwIfAborted(signal);
    if (numericId === null) return null;
    this.cacheId(target.id, numericId);
    const raw = await this.getRaw(String(numericId));
    if (target.headerMessageId !== undefined && raw.headerMessageId !== undefined && raw.headerMessageId !== target.headerMessageId) {
      this.idCache.delete(target.id);
      return null;
    }
    return { ...raw, id: target.id };
  }

  async openInClient(messageId: string): Promise<void> {
    const numericId = this.resolveNumericId(messageId);
    await this.messenger.messageDisplay.open({ messageId: numericId, active: true });
  }

  private async fetchAccounts(preferFullTree: boolean): Promise<readonly TbAccount[]> {
    const accountsApi: TbAccountsApi | undefined = this.messenger?.accounts;
    if (accountsApi === undefined || typeof accountsApi.list !== "function") return [];
    const signal = this.options.getAbortSignal?.();
    const call = async (includeSubFolders: boolean | undefined): Promise<readonly TbAccount[]> =>
      asArray(await raceWebExtCall(
        () => (includeSubFolders === undefined ? accountsApi.list() : accountsApi.list(includeSubFolders)),
        this.timeouts.queryListMs,
        signal,
        "accounts.list",
      ));
    const order: readonly (boolean | undefined)[] = preferFullTree ? [undefined, false] : [false, undefined];
    for (const includeSubFolders of order) {
      try {
        return await call(includeSubFolders);
      } catch (error) {
        if (signal?.aborted === true || isAbortError(error)) throw error;
      }
    }
    return [];
  }

  private async accountFoldersOf(account: TbAccount): Promise<readonly TbFolder[]> {
    const merged = [...asArray(account.folders), ...asArray(account.rootFolder?.subFolders)];
    const walked = walkFolders(merged);
    if (walked.length > 0) return walked;
    const rootId = typeof account.rootFolder?.id === "string" && account.rootFolder.id.length > 0 ? account.rootFolder.id : undefined;
    const signal = this.options.getAbortSignal?.();
    const getSubFolders = this.messenger.folders?.getSubFolders;
    if (rootId !== undefined && getSubFolders !== undefined) {
      try {
        const fetched = await raceWebExtCall(
          () => getSubFolders(rootId, true),
          this.timeouts.queryListMs,
          signal,
          "folders.getSubFolders",
        );
        const fetchedWalked = walkFolders(fetched);
        if (fetchedWalked.length > 0) return fetchedWalked;
      } catch (error) {
        if (signal?.aborted === true || isAbortError(error)) throw error;
      }
    }
    return [];
  }

  private async reloadAccountFolders(account: TbAccount): Promise<readonly TbFolder[]> {
    const accountId = typeof account.id === "string" ? account.id : "";
    const accountsApi: TbAccountsApi | undefined = this.messenger?.accounts;
    if (accountsApi === undefined || typeof accountsApi.list !== "function") return [];
    const signal = this.options.getAbortSignal?.();
    const attempts: Array<() => Promise<(TbAccount | null)[] | null>> = [
      () => accountsApi.list(true),
      () => accountsApi.list(),
    ];
    for (const attempt of attempts) {
      try {
        const refreshed = asArray(await raceWebExtCall(attempt, this.timeouts.queryListMs, signal, "accounts.list"));
        const match = refreshed.find((candidate) => (typeof candidate.id === "string" ? candidate.id : "") === accountId);
        if (match === undefined) continue;
        const folders = await this.accountFoldersOf(match);
        if (folders.length > 0) return folders;
      } catch {
      }
    }
    return [];
  }

  private async findFolders(account: TbAccount, types: readonly string[]): Promise<readonly TbFolder[]> {
    if (types.length === 0) return [];
    const query = this.messenger.folders?.query;
    const signal = this.options.getAbortSignal?.();
    if (query !== undefined) {
      let queried: TbFolder[] = [];
      try {
        queried = walkFolders(asArray(await raceWebExtCall(
          () => query({ accountId: account.id ?? "", specialUse: types }),
          this.timeouts.queryListMs,
          signal,
          "folders.query",
        )));
      } catch (error) {
        if (signal?.aborted === true || isAbortError(error)) throw error;
        queried = [];
      }
      if (queried.length > 0) return queried;
      const localQueried = await this.accountFoldersOf(account);
      if (localQueried.length > 0) return localQueried;
      return await this.reloadAccountFolders(account);
    }
    const local = await this.accountFoldersOf(account);
    if (local.length > 0) return local;
    return await this.reloadAccountFolders(account);
  }

  private async scanFolder(
    account: TbAccount,
    folder: TbFolder,
    effectiveFromTs: number,
    existingIds: ReadonlySet<string> | undefined,
    blockedIds: ReadonlySet<string> | undefined,
    signal: AbortSignal | undefined,
    out: EmailMeta[],
  ): Promise<void> {
    throwIfAborted(signal);
    const accountId = account.id ?? "";
    const accountName = account.name ?? "";
    const folderType = primaryFolderType(folder);
    const windowsProvider = this.options.getUncoveredWindows;
    if (windowsProvider !== undefined) {
      await this.scanFolderWindows(accountId, accountName, folder, folderType, effectiveFromTs, windowsProvider, existingIds, blockedIds, signal, out);
      return;
    }
    const seen = new Set<string>();
    const queryFn = this.messenger.messages.query;
    const folderId = folder.id;
    let page: TbMessagePage | null | undefined;
    if (effectiveFromTs > 0 && queryFn !== undefined && typeof folderId === "string" && folderId.length > 0) {
      try {
        page = await raceWebExtCall(
          () => queryFn({ folderId, fromDate: new Date(effectiveFromTs) }),
          this.timeouts.queryListMs,
          signal,
          "messages.query",
        );
      } catch (error) {
        throwIfAborted(signal);
        if (isAbortError(error)) throw error;
        if (isWebExtTimeoutError(error)) {
          this.options.onFolderScanWarning?.({ accountId, folderName: folder.name ?? "", reason: "messages.query timeout" });
          console.warn("[CleverInbox][ThunderbirdAdapter] folder scan skipped after query timeout:", accountId, folder.name);
          return;
        }
        page = await this.messenger.messages.list(folderId);
      }
    } else {
      page = await this.messenger.messages.list(folder.id == null ? folder : folder.id);
    }
    let pages = 0;
    while (page != null) {
      throwIfAborted(signal);
      pages += 1;
      if (pages > MAX_FOLDER_PAGES) break;
      for (const message of asArray(page.messages)) {
        await this.collectHeader(message, accountId, accountName, folder, folderType, effectiveFromTs, 0, existingIds, blockedIds, seen, out, signal);
      }
      const pageId: string | null | undefined = page.id;
      if (typeof pageId !== "string" || pageId.length === 0) { page = null; continue; }
      try {
        page = await raceWebExtCall(() => this.messenger.messages.continueList(pageId), this.timeouts.queryListMs, signal, "messages.continueList");
      } catch (error) {
        throwIfAborted(signal);
        if (isAbortError(error)) throw error;
        this.options.onFolderScanWarning?.({ accountId, folderName: folder.name ?? "", reason: "messages.continueList timeout" });
        console.warn("[CleverInbox][ThunderbirdAdapter] pagination aborted for folder:", accountId, folder.name);
        break;
      }
    }
  }

  private async scanFolderWindows(
    accountId: string,
    accountName: string,
    folder: TbFolder,
    folderType: string | undefined,
    effectiveFromTs: number,
    windowsProvider: NonNullable<ThunderbirdAdapterOptions["getUncoveredWindows"]>,
    existingIds: ReadonlySet<string> | undefined,
    blockedIds: ReadonlySet<string> | undefined,
    signal: AbortSignal | undefined,
    out: EmailMeta[],
  ): Promise<void> {
    const windows = [...(await windowsProvider(accountId, effectiveFromTs, Date.now()))]
      .filter((win) => Number.isFinite(win.fromTs) && Number.isFinite(win.toTs) && win.toTs >= win.fromTs)
      .sort((a, b) => b.fromTs - a.fromTs);
    if (windows.length === 0) return;
    const seenMetaIds = new Set<string>();
    for (const win of windows) {
      throwIfAborted(signal);
      const fromTs = Math.max(0, Math.floor(win.fromTs));
      const toTs = win.toTs <= 0 ? 0 : Math.floor(win.toTs);
      await this.scanWindow(accountId, accountName, folder, folderType, fromTs, toTs, existingIds, blockedIds, signal, out, seenMetaIds);
    }
  }

  private async scanWindow(
    accountId: string,
    accountName: string,
    folder: TbFolder,
    folderType: string | undefined,
    fromTs: number,
    toTs: number,
    existingIds: ReadonlySet<string> | undefined,
    blockedIds: ReadonlySet<string> | undefined,
    signal: AbortSignal | undefined,
    out: EmailMeta[],
    seenMetaIds: Set<string>,
  ): Promise<void> {
    const folderName = folder.name ?? "";
    const folderId = folder.id;
    const queryFn = this.messenger.messages.query;
    const hasFolderId = typeof folderId === "string" && folderId.length > 0;
    let page: TbMessagePage | null | undefined;
    let usedList = false;
    if (queryFn !== undefined && hasFolderId) {
      try {
        page = await raceWebExtCall(
          () => queryFn({
            folderId,
            fromDate: new Date(fromTs),
            ...(toTs > 0 ? { toDate: new Date(toTs) } : {}),
          }),
          this.timeouts.queryListMs,
          signal,
          "messages.query",
        );
      } catch (error) {
        throwIfAborted(signal);
        if (isAbortError(error)) throw error;
        if (isWebExtTimeoutError(error)) {
          this.options.onFolderScanWarning?.({ accountId, folderName, reason: "messages.query timeout" });
          console.warn("[CleverInbox][ThunderbirdAdapter] folder scan skipped after query timeout:", accountId, folderName);
          return;
        }
        page = undefined;
        usedList = true;
      }
    } else {
      usedList = true;
    }
    if (usedList) {
      try {
        page = await raceWebExtCall(
          () => this.messenger.messages.list(folder.id == null ? folder : folder.id),
          this.timeouts.queryListMs,
          signal,
          "messages.list",
        );
      } catch (error) {
        throwIfAborted(signal);
        if (isAbortError(error)) throw error;
        this.options.onFolderScanWarning?.({ accountId, folderName, reason: "messages.list failed" });
        console.warn("[CleverInbox][ThunderbirdAdapter] folder scan skipped:", accountId, folderName, "messages.list");
        return;
      }
    }
    let pages = 0;
    let prevPageMinTs: number | undefined;
    while (page != null) {
      throwIfAborted(signal);
      pages += 1;
      if (pages > MAX_FOLDER_PAGES) break;
      const messages = asArray(page.messages);
      let pageMaxTs = Number.NEGATIVE_INFINITY;
      let pageMinTs = Number.POSITIVE_INFINITY;
      const stamps: number[] = [];
      for (const message of messages) {
        const ts = this.normalizeDate(message.date);
        if (ts > 0) {
          stamps.push(ts);
          if (ts > pageMaxTs) pageMaxTs = ts;
          if (ts < pageMinTs) pageMinTs = ts;
        }
        await this.collectHeader(message, accountId, accountName, folder, folderType, fromTs, toTs, existingIds, blockedIds, seenMetaIds, out, signal);
      }
      if (usedList && fromTs > 0 && messages.length > 0 && stamps.length > 0) {
        const descending = pageMaxTs > pageMinTs
          || (prevPageMinTs !== undefined && pageMaxTs <= prevPageMinTs);
        const allOlder = stamps.every((ts) => ts < fromTs);
        if (descending && allOlder) break;
      }
      if (pageMinTs !== Number.POSITIVE_INFINITY) prevPageMinTs = pageMinTs;
      const pageId: string | null | undefined = page.id;
      if (typeof pageId !== "string" || pageId.length === 0) { page = null; continue; }
      try {
        page = await raceWebExtCall(() => this.messenger.messages.continueList(pageId), this.timeouts.queryListMs, signal, "messages.continueList");
      } catch (error) {
        throwIfAborted(signal);
        if (isAbortError(error)) throw error;
        this.options.onFolderScanWarning?.({ accountId, folderName, reason: "messages.continueList timeout" });
        console.warn("[CleverInbox][ThunderbirdAdapter] pagination aborted for folder:", accountId, folderName);
        break;
      }
    }
  }

  private async collectHeader(
    message: TbMessageHeader,
    accountId: string,
    accountName: string,
    folder: TbFolder,
    folderType: string | undefined,
    fromTs: number,
    toTs: number,
    existingIds: ReadonlySet<string> | undefined,
    blockedIds: ReadonlySet<string> | undefined,
    seen: Set<string>,
    out: EmailMeta[],
    signal: AbortSignal | undefined,
  ): Promise<void> {
    throwIfAborted(signal);
    const receivedAt = this.normalizeDate(message.date);
    if (receivedAt < fromTs) return;
    if (toTs > 0 && receivedAt > toTs) return;
    const headerMessageId = typeof message.headerMessageId === "string" ? message.headerMessageId : undefined;
    const author = typeof message.author === "string" ? message.author : "";
    const subject = typeof message.subject === "string" ? message.subject : "";
    const id = await computeEmailId({ accountId, headerMessageId, sender: author, receivedAt, subject });
    if (seen.has(id)) return;
    seen.add(id);
    if (blockedIds?.has(id) === true) return;
    if (typeof message.id === "number" && Number.isFinite(message.id)) {
      this.cacheId(id, message.id);
      this.cacheHeader(message.id, { header: message, accountId, accountName, folderType });
    }
    const isExisting = existingIds?.has(id) === true
      || (this.options.hasLocalEmail !== undefined && (await this.options.hasLocalEmail(id)) === true);
    if (isExisting) {
      const needsRefetch = this.options.shouldRefetchIncompleteEmail !== undefined
        && (await this.options.shouldRefetchIncompleteEmail(id)) === true;
      if (!needsRefetch) return;
    }
    out.push({
      id, platformMessageId: typeof message.id === "number" ? String(message.id) : undefined, headerMessageId,
      accountId, accountName, folderId: folder.id ?? undefined,
      folderName: folder.name ?? "", folderType, subject, sender: author, receivedAt,
    });
  }

  private cacheId(emailId: string, numericId: number): void {
    this.idCache.delete(emailId);
    this.idCache.set(emailId, numericId);
    while (this.idCache.size > MAX_ID_CACHE_ENTRIES) {
      const oldest = this.idCache.keys().next().value;
      if (oldest === undefined) break;
      this.idCache.delete(oldest);
    }
  }

  private cacheHeader(numericId: number, entry: CachedHeaderEntry): void {
    this.cachedHeadersByNumericId.delete(numericId);
    this.cachedHeadersByNumericId.set(numericId, entry);
    while (this.cachedHeadersByNumericId.size > MAX_HEADER_CACHE_ENTRIES) {
      const oldest = this.cachedHeadersByNumericId.keys().next().value;
      if (oldest === undefined) break;
      this.cachedHeadersByNumericId.delete(oldest);
    }
  }

  private resolveNumericId(messageId: string): number {
    const cached = this.idCache.get(messageId);
    if (cached !== undefined) return cached;
    const parsed = Number(messageId);
    if (!Number.isFinite(parsed)) throw new Error(`ThunderbirdAdapter: unknown message id "${messageId}"; call listNew() first or pass a numeric Thunderbird id.`);
    return parsed;
  }

  private normalizeDate(date: TbMessageHeader["date"]): number {
    if (date == null) return 0;
    if (date instanceof Date) { const time = date.getTime(); return Number.isFinite(time) ? time : 0; }
    if (typeof date === "number") return Number.isFinite(date) ? date : 0;
    if (typeof date === "string") { const num = Number(date); if (Number.isFinite(num)) return num; const parsed = Date.parse(date); return Number.isFinite(parsed) ? parsed : 0; }
    return 0;
  }
}