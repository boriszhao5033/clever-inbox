import {
  asArray, isAbortError, throwIfAborted,
  type TbAccount, type TbFolder, type TbMessagePage, type ThunderbirdMessenger,
} from "./thunderbirdTypes";
import { accountFolders } from "./thunderbirdFolders";
import {
  baseContentType, blobToDataUrl, normalizeCid, type TbAttachmentInfo, type TbInlineTextPart,
} from "./thunderbirdMime";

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
): Promise<readonly T[]> {
  throwIfAborted(signal);
  if (call === undefined) return [];
  try {
    return asArray(await call(messageId));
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
  return safeList(fn === undefined ? undefined : (id) => fn(id), messageId, signal);
}

export function safeListInlineTextParts(
  messenger: ThunderbirdMessenger,
  messageId: number,
  signal: AbortSignal | undefined,
): Promise<readonly TbInlineTextPart[]> {
  const fn = messenger.messages.listInlineTextParts;
  return safeList(fn === undefined ? undefined : (id) => fn(id), messageId, signal);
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
      const blob = await getFile(messageId, partName);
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
