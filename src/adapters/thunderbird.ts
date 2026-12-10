import type { EmailCursor, EmailMeta, MailAccountInfo, MailAdapter, RawEmail } from "../types/adapter";
import { computeEmailId } from "../core/cleaner";
import { extractFullMimeData } from "./mimeExtractor";
import {
  asArray, collectFolders, isAbortError, matchesFolder, primaryFolderType, throwIfAborted,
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

function globalMessenger(): ThunderbirdMessenger | undefined {
  return (globalThis as unknown as { messenger?: ThunderbirdMessenger }).messenger;
}

export class ThunderbirdAdapter implements MailAdapter {
  private readonly messenger: ThunderbirdMessenger;
  private readonly options: ThunderbirdAdapterOptions;
  private readonly idCache = new Map<string, number>();
  private readonly accountNames = new Map<string, string>();

  constructor(options: ThunderbirdAdapterOptions = {}) {
    const messenger = options.messenger ?? globalMessenger();
    if (messenger === undefined) throw new Error("ThunderbirdAdapter: messenger API unavailable; pass options.messenger or run inside Thunderbird 128+.");
    this.messenger = messenger;
    this.options = options;
  }

  async listAccounts(): Promise<MailAccountInfo[]> {
    const result: MailAccountInfo[] = [];
    for (const account of asArray(await this.messenger.accounts.list())) {
      const id = typeof account.id === "string" ? account.id : "";
      if (id.length === 0) continue;
      const name = typeof account.name === "string" ? account.name : "";
      this.accountNames.set(id, name);
      result.push({ id, name: name || id });
    }
    return result;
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
    for (const account of asArray(await this.messenger.accounts.list())) {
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

  private async findFolders(account: TbAccount, types: readonly string[]): Promise<readonly TbFolder[]> {
    if (types.length === 0) return [];
    const queried = await this.messenger.folders?.query?.({ accountId: account.id ?? "", specialUse: types }).catch(() => undefined);
    const queriedFolders = asArray(queried);
    if (queriedFolders.length > 0) return queriedFolders;
    const root = account.rootFolder;
    const nested = collectFolders(root?.subFolders);
    if (nested.length > 0) return nested;
    const rootId = typeof root?.id === "string" && root.id.length > 0 ? root.id : undefined;
    const fetched = rootId === undefined ? undefined : await this.messenger.folders?.getSubFolders?.(rootId, true).catch(() => undefined);
    const fetchedFolders = asArray(fetched);
    if (fetchedFolders.length > 0) return collectFolders(fetchedFolders);
    return asArray(account.folders);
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
