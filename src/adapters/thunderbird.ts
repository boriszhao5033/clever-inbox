import type {
  AttachmentMeta,
  EmailCursor,
  EmailMeta,
  LargeImage,
  MailAdapter,
  RawEmail,
} from "../types/adapter";
import { computeEmailId } from "../core/cleaner";
const DEFAULT_FOLDER_TYPES: readonly string[] = ["inbox"];
const LARGE_IMAGE_BYTES = 15 * 1024;
const MAX_FOLDER_PAGES = 10_000;
export interface TbFolder { id: string; name: string; type?: string; subFolders?: TbFolder[]; }
export interface TbAccount { id: string; name: string; folders?: TbFolder[]; }
export interface TbMessageHeader {
  id: number; headerMessageId?: string; author: string; subject: string;
  date: Date | number | string;
  folder?: { id?: string; name?: string; type?: string; accountId?: string };
}
export interface TbMessagePage { id?: string; messages: TbMessageHeader[]; }
export interface TbMimePart {
  contentType?: string; body?: string; size?: number; name?: string;
  headers?: Record<string, string[]>; parts?: TbMimePart[];
}
export interface TbAttachmentInfo { name?: string; contentType?: string; size?: number; }
export interface ThunderbirdMessenger {
  accounts: { list(): Promise<TbAccount[]> };
  messages: {
    list(folderId: string): Promise<TbMessagePage>;
    continueList(pageId: string): Promise<TbMessagePage>;
    get(messageId: number): Promise<TbMessageHeader>;
    getFull(messageId: number): Promise<TbMimePart>;
    listAttachments?(messageId: number): Promise<TbAttachmentInfo[]>;
  };
  messageDisplay: { open(options: { messageId: number; active?: boolean }): Promise<unknown> };
}
export interface ThunderbirdAdapterOptions {
  messenger?: ThunderbirdMessenger;
  getIncludedFolderTypes?: () => Promise<readonly string[]> | readonly string[];
}
function globalMessenger(): ThunderbirdMessenger | undefined {
  return (globalThis as unknown as { messenger?: ThunderbirdMessenger }).messenger;
}
function collectFolders(folders: readonly TbFolder[]): TbFolder[] {
  const collected: TbFolder[] = [];
  for (const folder of folders) {
    collected.push(folder);
    if (folder.subFolders !== undefined) collected.push(...collectFolders(folder.subFolders));
  }
  return collected;
}
function headerValue(headers: Record<string, string[]> | undefined, name: string): string {
  if (headers === undefined) return "";
  for (const [key, values] of Object.entries(headers)) {
    if (key.toLowerCase() === name) return (values[0] ?? "").toLowerCase();
  }
  return "";
}
function disposition(part: TbMimePart): string {
  return headerValue(part.headers, "content-disposition");
}
function isAttachmentPart(part: TbMimePart): boolean {
  const name = part.name?.trim() ?? "";
  return name.length > 0 && !disposition(part).includes("inline");
}
function estimateBytes(part: TbMimePart): number {
  if (typeof part.size === "number" && part.size >= 0) return part.size;
  const length = typeof part.body === "string" ? part.body.length : 0;
  return Math.floor((length * 3) / 4);
}
function toDataUrl(contentType: string, body: string | undefined): string {
  const trimmed = body?.trim() ?? "";
  if (trimmed.length === 0) return "";
  if (trimmed.startsWith("data:")) return trimmed;
  return `data:${contentType || "application/octet-stream"};base64,${trimmed.replace(/\s+/g, "")}`;
}
export class ThunderbirdAdapter implements MailAdapter {
  private readonly messenger: ThunderbirdMessenger;
  private readonly includedFolderTypes: () => Promise<readonly string[]> | readonly string[];
  private readonly idCache = new Map<string, number>();
  private readonly accountNames = new Map<string, string>();
  constructor(options: ThunderbirdAdapterOptions = {}) {
    const messenger = options.messenger ?? globalMessenger();
    if (messenger === undefined) {
      throw new Error("ThunderbirdAdapter: messenger API unavailable; pass options.messenger or run inside Thunderbird 128+.");
    }
    this.messenger = messenger;
    this.includedFolderTypes = options.getIncludedFolderTypes ?? (() => DEFAULT_FOLDER_TYPES);
  }
  async listNew(cursors: EmailCursor[], limitPerAccount?: number): Promise<EmailMeta[]> {
    const included = new Set((await this.includedFolderTypes()).map((type) => type.toLowerCase()));
    const cursorMap = new Map<string, number>();
    const accountCursors = new Map<string, number>();
    for (const cursor of cursors) {
      const folderKey = cursor.folderId ?? (cursor.folderName ? `name:${cursor.folderName}` : undefined);
      if (folderKey === undefined) {
        const previous = accountCursors.get(cursor.accountId);
        accountCursors.set(cursor.accountId, previous === undefined ? cursor.lastTimestamp : Math.max(previous, cursor.lastTimestamp));
      } else {
        cursorMap.set(`${cursor.accountId}\u0000${folderKey}`, cursor.lastTimestamp);
      }
    }
    const result: EmailMeta[] = [];
    for (const account of await this.messenger.accounts.list()) {
      this.accountNames.set(account.id, account.name);
      const found: EmailMeta[] = [];
      for (const folder of collectFolders(account.folders ?? [])) {
        if (!included.has((folder.type ?? "").toLowerCase())) continue;
        const lastTimestamp = cursorMap.get(`${account.id}\u0000${folder.id}`)
          ?? cursorMap.get(`${account.id}\u0000name:${folder.name}`)
          ?? accountCursors.get(account.id) ?? 0;
        await this.scanFolder(account, folder, lastTimestamp, found);
      }
      found.sort((left, right) => left.receivedAt - right.receivedAt);
      const limited = limitPerAccount !== undefined && limitPerAccount > 0
        ? found.slice(0, limitPerAccount) : found;
      result.push(...limited);
    }
    return result;
  }
  async getRaw(messageId: string): Promise<RawEmail> {
    const numericId = this.resolveNumericId(messageId);
    const header = await this.messenger.messages.get(numericId);
    const full = await this.messenger.messages.getFull(numericId);
    const attachmentsApi = this.messenger.messages.listAttachments;
    const infos: TbAttachmentInfo[] =
      attachmentsApi === undefined ? [] : await attachmentsApi(numericId);
    const htmlParts: string[] = [];
    const textParts: string[] = [];
    const largeImages: LargeImage[] = [];
    const attachments: AttachmentMeta[] = [];
    const names = new Set<string>();
    let inlineImageCount = 0;
    const visit = (part: TbMimePart): void => {
      const type = (part.contentType ?? "").toLowerCase();
      if (type === "text/html" && typeof part.body === "string" && part.body.trim() !== "") {
        htmlParts.push(part.body);
      } else if (type === "text/plain" && typeof part.body === "string" && part.body.trim() !== "") {
        textParts.push(part.body);
      }
      if (type.startsWith("image/") && !disposition(part).startsWith("attachment")) {
        inlineImageCount += 1;
        const estimatedBytes = estimateBytes(part);
        const hasBody = typeof part.body === "string" && part.body.trim() !== "";
        if (estimatedBytes > LARGE_IMAGE_BYTES && hasBody) {
          largeImages.push({ contentType: type, base64DataUrl: toDataUrl(type, part.body), estimatedBytes });
        }
      }
      const name = part.name?.trim() ?? "";
      if (isAttachmentPart(part) && !names.has(name)) {
        names.add(name);
        attachments.push({ name, contentType: type, size: estimateBytes(part) });
      }
      for (const child of part.parts ?? []) visit(child);
    };
    visit(full);
    for (const info of infos) {
      const name = info.name?.trim() ?? "";
      if (name.length === 0 || names.has(name)) continue;
      names.add(name);
      attachments.push({ name, contentType: info.contentType ?? "", size: typeof info.size === "number" ? info.size : 0 });
    }
    const receivedAt = this.normalizeDate(header.date);
    const accountId = header.folder?.accountId ?? "";
    const id = await computeEmailId({
      accountId, headerMessageId: header.headerMessageId,
      sender: header.author, receivedAt, subject: header.subject,
    });
    return {
      id, platformMessageId: String(numericId), headerMessageId: header.headerMessageId,
      accountId, accountName: this.accountNames.get(accountId) ?? header.folder?.name ?? "", folderId: header.folder?.id,
      folderName: header.folder?.name ?? "", folderType: header.folder?.type, subject: header.subject, sender: header.author,
      receivedAt, htmlBody: htmlParts.join("\n"), textBody: textParts.join("\n"),
      inlineImageCount, largeImages, attachments,
    };
  }
  async openInClient(messageId: string): Promise<void> {
    const numericId = this.resolveNumericId(messageId);
    await this.messenger.messageDisplay.open({ messageId: numericId, active: true });
  }
  private async scanFolder(
    account: TbAccount, folder: TbFolder, lastTimestamp: number, out: EmailMeta[],
  ): Promise<void> {
    let page: TbMessagePage | undefined = await this.messenger.messages.list(folder.id);
    let pages = 0;
    while (page !== undefined) {
      pages += 1;
      if (pages > MAX_FOLDER_PAGES) break;
      for (const message of page.messages) {
        const receivedAt = this.normalizeDate(message.date);
        if (receivedAt < lastTimestamp) continue;
        const id = await computeEmailId({
          accountId: account.id, headerMessageId: message.headerMessageId,
          sender: message.author, receivedAt, subject: message.subject,
        });
        this.idCache.set(id, message.id);
        out.push({
          id, platformMessageId: String(message.id), headerMessageId: message.headerMessageId,
          accountId: account.id, accountName: account.name, folderId: folder.id, folderName: folder.name,
          folderType: folder.type, subject: message.subject, sender: message.author, receivedAt,
        });
      }
      const pageId: string | undefined = page.id;
      page = pageId === undefined || pageId.length === 0
        ? undefined : await this.messenger.messages.continueList(pageId);
    }
  }
  private resolveNumericId(messageId: string): number {
    const cached = this.idCache.get(messageId);
    if (cached !== undefined) return cached;
    const parsed = Number(messageId);
    if (!Number.isFinite(parsed)) {
      throw new Error(`ThunderbirdAdapter: unknown message id "${messageId}"; call listNew() first or pass a numeric Thunderbird id.`);
    }
    return parsed;
  }
  private normalizeDate(date: TbMessageHeader["date"]): number {
    if (date instanceof Date) return date.getTime();
    if (typeof date === "string") {
      const num = Number(date);
      return Number.isFinite(num) ? num : Date.parse(date);
    }
    return date;
  }
}