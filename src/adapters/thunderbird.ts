import type {
  EmailCursor, EmailMeta, MailAccountInfo, MailAdapter, RawEmail,
} from "../types/adapter";
import { computeEmailId } from "../core/cleaner";
import { extractMimeParts, type TbAttachmentInfo, type TbMimePart } from "./thunderbirdMime";

export type { TbAttachmentInfo, TbMimePart } from "./thunderbirdMime";

const DEFAULT_FOLDER_TYPES: readonly string[] = ["inbox"];
const MAX_FOLDER_PAGES = 10_000;

export interface TbFolder { id?: string | null; name?: string | null; type?: string | null; specialUse?: (string | null)[] | null; subFolders?: (TbFolder | null)[] | null; }
export interface TbAccount { id?: string | null; name?: string | null; folders?: (TbFolder | null)[] | null; rootFolder?: TbFolder | null; }
export interface TbMessageHeader {
  id?: number | null; headerMessageId?: string | null; author?: string | null; subject?: string | null; date?: Date | number | string | null;
  folder?: { id?: string | null; name?: string | null; type?: string | null; accountId?: string | null } | null;
}
export interface TbMessagePage { id?: string | null; messages?: (TbMessageHeader | null)[] | null; }
export interface ThunderbirdMessenger {
  accounts: { list(): Promise<(TbAccount | null)[] | null> };
  folders?: {
    query?(query: { accountId: string; specialUse?: readonly string[] }): Promise<(TbFolder | null)[] | null>;
    getSubFolders?(folderId: string, includeSubFolders?: boolean): Promise<(TbFolder | null)[] | null>;
  };
  messages: {
    list(folder: string | TbFolder): Promise<TbMessagePage | null>;
    query?(queryInfo: { folderId?: string; fromDate?: Date }): Promise<TbMessagePage | null>;
    continueList(pageId: string): Promise<TbMessagePage | null>;
    get(messageId: number): Promise<TbMessageHeader | null>;
    getFull(messageId: number): Promise<TbMimePart | null>;
    listAttachments?(messageId: number): Promise<(TbAttachmentInfo | null)[] | null>;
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
  hasLocalEmail?: (emailId: string) => Promise<boolean> | boolean;
  getAbortSignal?: () => AbortSignal | undefined;
}

export function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted !== true) return;
  if (typeof DOMException !== "undefined") throw new DOMException("The operation was aborted.", "AbortError");
  throw Object.assign(new Error("The operation was aborted."), { name: "AbortError" });
}

const asArray = <T>(value: readonly (T | null | undefined)[] | null | undefined): readonly T[] => Array.isArray(value) ? (value as readonly (T | null | undefined)[]).filter((item): item is T => item != null) : [];
function globalMessenger(): ThunderbirdMessenger | undefined { return (globalThis as unknown as { messenger?: ThunderbirdMessenger }).messenger; }
function collectFolders(folders: readonly (TbFolder | null)[] | null | undefined): TbFolder[] {
  const collected: TbFolder[] = [];
  for (const folder of asArray(folders)) { collected.push(folder); if (Array.isArray(folder.subFolders)) collected.push(...collectFolders(folder.subFolders)); }
  return collected;
}
function matchesFolder(folder: TbFolder, included: ReadonlySet<string>): boolean {
  const types = [...asArray(folder.specialUse).filter((x): x is string => typeof x === "string"), ...(typeof folder.type === "string" ? [folder.type] : [])];
  return types.some((type) => included.has(type.toLowerCase()));
}
function primaryFolderType(folder: TbFolder): string | undefined {
  if (typeof folder.type === "string") return folder.type;
  const first = asArray(folder.specialUse)[0];
  return typeof first === "string" ? first : undefined;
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
      .filter((x): x is string => typeof x === "string")
      .map((x) => x.toLowerCase());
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
    const includedAccounts = this.options.getIncludedAccountIds
      ? await this.options.getIncludedAccountIds()
      : undefined;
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
        await this.scanFolder(account, folder, effectiveFromTs, existingIds, signal, found);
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
    const full = await this.messenger.messages.getFull(numericId);
    throwIfAborted(signal);
    const attachmentsApi = this.messenger.messages.listAttachments;
    throwIfAborted(signal);
    const infos = attachmentsApi === undefined ? [] : asArray(await attachmentsApi(numericId));
    const parts = extractMimeParts(full, infos);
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
    signal: AbortSignal | undefined,
    out: EmailMeta[],
  ): Promise<void> {
    throwIfAborted(signal);
    const queryFn = this.messenger.messages.query;
    const folderId = folder.id;
    let page: TbMessagePage | null | undefined;
    if (effectiveFromTs > 0 && queryFn !== undefined && typeof folderId === "string" && folderId.length > 0) {
      try { page = await queryFn({ folderId, fromDate: new Date(effectiveFromTs) }); }
      catch (error) { throwIfAborted(signal); if (error instanceof Error && error.name === "AbortError") throw error; page = await this.messenger.messages.list(folderId); }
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
        if (typeof message.id === "number" && Number.isFinite(message.id)) this.idCache.set(id, message.id);
        const isExisting = existingIds?.has(id) === true
          || (this.options.hasLocalEmail !== undefined && (await this.options.hasLocalEmail(id)) === true);
        if (isExisting) continue;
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
