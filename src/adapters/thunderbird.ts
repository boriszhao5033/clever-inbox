import type { EmailCursor, EmailMeta, MailAccountInfo, MailAdapter, RawEmail } from "../types/adapter";
import { computeEmailId } from "../core/cleaner";
import { extractFullMimeData } from "./mimeExtractor";
import {
  asArray, isAbortError, matchesFolder, primaryFolderType, throwIfAborted,
  type TbAccount, type TbFolder, type TbMessageHeader, type TbMessagePage,
  type ThunderbirdAdapterOptions, type ThunderbirdMessenger,
} from "./thunderbirdSupport";
import {
  fillInlineAttachmentData, resolveTargetMessageId, safeListAttachments, safeListInlineTextParts,
  type RefetchTarget,
} from "./thunderbirdSupport";
import type { TbMimePart } from "./thunderbirdMime";

export type {
  TbAccount, TbFolder, TbGetFullOptions, TbMessageHeader, TbMessagePage, TbMessageQuery,
  ThunderbirdAdapterOptions, ThunderbirdMessenger,
} from "./thunderbirdSupport";
export { throwIfAborted } from "./thunderbirdSupport";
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

export class ThunderbirdAdapter implements MailAdapter {
  private readonly messenger: ThunderbirdMessenger;
  private readonly options: ThunderbirdAdapterOptions;
  private readonly idCache = new Map<string, number>();
  private readonly accountNames = new Map<string, string>();
  private lastAccountReadError: string | null = null;

  constructor(options: ThunderbirdAdapterOptions = {}) {
    const messenger = options.messenger ?? globalMessenger();
    if (messenger === undefined) throw new Error("ThunderbirdAdapter: messenger API unavailable; pass options.messenger or run inside Thunderbird 128+.");
    this.messenger = messenger;
    this.options = options;
  }

  getLastAccountReadError(): string | null {
    return this.lastAccountReadError;
  }

  async listAccounts(): Promise<MailAccountInfo[]> {
    this.lastAccountReadError = null;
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
        raw = await accountsApi.list(false);
      } catch {
        raw = await accountsApi.list();
      }
      const result: MailAccountInfo[] = [];
      for (const account of asArray(raw)) {
        const id = typeof account.id === "string" ? account.id : "";
        if (id.length === 0) continue;
        const name = typeof account.name === "string" ? account.name : "";
        this.accountNames.set(id, name);
        result.push({ id, name: name || id });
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
    const header = await this.messenger.messages.get(numericId);
    throwIfAborted(signal);
    const infos = await safeListAttachments(this.messenger, numericId, signal);
    const inline = await safeListInlineTextParts(this.messenger, numericId, signal);
    let full: TbMimePart | null = null;
    let fetchFailed = false;
    try {
      full = await this.messenger.messages.getFull(numericId, { decodeContent: true, decodeHeaders: true, decrypt: true });
    } catch (error) {
      throwIfAborted(signal);
      if (isAbortError(error)) throw error;
      fetchFailed = true;
    }
    throwIfAborted(signal);
    const parts = extractFullMimeData(full, infos, inline, { fetchFailed });
    await fillInlineAttachmentData(this.messenger, numericId, infos, parts.cidMap, signal);
    throwIfAborted(signal);
    const folder = header?.folder;
    const headerMessageId = typeof header?.headerMessageId === "string" ? header.headerMessageId : undefined;
    const receivedAt = this.normalizeDate(header?.date);
    const accountId = typeof folder?.accountId === "string" ? folder.accountId : "";
    const sender = typeof header?.author === "string" ? header.author : "";
    const subject = typeof header?.subject === "string" ? header.subject : "";
    const folderName = typeof folder?.name === "string" ? folder.name : "";
    const id = await computeEmailId({ accountId, headerMessageId, sender, receivedAt, subject });
    return {
      id, platformMessageId: String(numericId), headerMessageId, accountId,
      accountName: this.accountNames.get(accountId) ?? folderName,
      folderId: typeof folder?.id === "string" ? folder.id : undefined, folderName,
      folderType: typeof folder?.type === "string" ? folder.type : undefined, subject, sender, receivedAt,
      ...parts,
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
    if (preferFullTree) {
      try {
        return asArray(await accountsApi.list());
      } catch {
        try {
          return asArray(await accountsApi.list(false));
        } catch {
          return [];
        }
      }
    }
    try {
      return asArray(await accountsApi.list(false));
    } catch {
      try {
        return asArray(await accountsApi.list());
      } catch {
        return [];
      }
    }
  }

  private async accountFoldersOf(account: TbAccount): Promise<readonly TbFolder[]> {
    const merged = [...asArray(account.folders), ...asArray(account.rootFolder?.subFolders)];
    const walked = walkFolders(merged);
    if (walked.length > 0) return walked;
    const rootId = typeof account.rootFolder?.id === "string" && account.rootFolder.id.length > 0 ? account.rootFolder.id : undefined;
    if (rootId !== undefined) {
      try {
        const fetched = await this.messenger.folders?.getSubFolders?.(rootId, true);
        const fetchedWalked = walkFolders(fetched);
        if (fetchedWalked.length > 0) return fetchedWalked;
      } catch {
      }
    }
    return [];
  }

  private async reloadAccountFolders(account: TbAccount): Promise<readonly TbFolder[]> {
    const accountId = typeof account.id === "string" ? account.id : "";
    const accountsApi: TbAccountsApi | undefined = this.messenger?.accounts;
    if (accountsApi === undefined || typeof accountsApi.list !== "function") return [];
    const attempts: Array<() => Promise<(TbAccount | null)[] | null>> = [
      () => accountsApi.list(true),
      () => accountsApi.list(),
    ];
    for (const attempt of attempts) {
      try {
        const refreshed = asArray(await attempt());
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
    if (query !== undefined) {
      let queried: TbFolder[] = [];
      try {
        queried = walkFolders(asArray(await query({ accountId: account.id ?? "", specialUse: types })));
      } catch {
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
    const queryFn = this.messenger.messages.query;
    const folderId = folder.id;
    let page: TbMessagePage | null | undefined;
    if (effectiveFromTs > 0 && queryFn !== undefined && typeof folderId === "string" && folderId.length > 0) {
      try { page = await queryFn({ folderId, fromDate: new Date(effectiveFromTs) }); }
      catch (error) { throwIfAborted(signal); if (isAbortError(error)) throw error; page = await this.messenger.messages.list(folderId); }
    } else page = await this.messenger.messages.list(folder.id == null ? folder : folder.id);
    let pages = 0;
    while (page != null) {
      throwIfAborted(signal);
      pages += 1;
      if (pages > MAX_FOLDER_PAGES) break;
      for (const message of asArray(page.messages)) {
        throwIfAborted(signal);
        const receivedAt = this.normalizeDate(message.date);
        if (receivedAt < effectiveFromTs) continue;
        const headerMessageId = typeof message.headerMessageId === "string" ? message.headerMessageId : undefined;
        const author = typeof message.author === "string" ? message.author : "";
        const subject = typeof message.subject === "string" ? message.subject : "";
        const id = await computeEmailId({ accountId: account.id ?? "", headerMessageId, sender: author, receivedAt, subject });
        if (blockedIds?.has(id) === true) continue;
        if (typeof message.id === "number" && Number.isFinite(message.id)) this.cacheId(id, message.id);
        const isExisting = existingIds?.has(id) === true
          || (this.options.hasLocalEmail !== undefined && (await this.options.hasLocalEmail(id)) === true);
        if (isExisting) {
          const needsRefetch = this.options.shouldRefetchIncompleteEmail !== undefined
            && (await this.options.shouldRefetchIncompleteEmail(id)) === true;
          if (!needsRefetch) continue;
        }
        out.push({
          id, platformMessageId: typeof message.id === "number" ? String(message.id) : undefined, headerMessageId,
          accountId: account.id ?? "", accountName: account.name ?? "", folderId: folder.id ?? undefined,
          folderName: folder.name ?? "", folderType: primaryFolderType(folder), subject, sender: author, receivedAt,
        });
      }
      const pageId: string | null | undefined = page.id;
      page = typeof pageId === "string" && pageId.length > 0 ? await this.messenger.messages.continueList(pageId) : null;
    }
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