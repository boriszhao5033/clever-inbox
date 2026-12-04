import type { TbAttachmentInfo, TbInlineTextPart, TbMimePart } from "./thunderbirdMime";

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
  hasLocalEmail?: (emailId: string) => Promise<boolean> | boolean;
  getAbortSignal?: () => AbortSignal | undefined;
  shouldRefetchIncompleteEmail?: (emailId: string) => Promise<boolean> | boolean;
}

export function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted !== true) return;
  if (typeof DOMException !== "undefined") throw new DOMException("The operation was aborted.", "AbortError");
  throw Object.assign(new Error("The operation was aborted."), { name: "AbortError" });
}

export function isAbortError(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { name?: unknown }).name === "AbortError";
}

export const asArray = <T>(value: readonly (T | null | undefined)[] | null | undefined): readonly T[] =>
  Array.isArray(value)
    ? (value as readonly (T | null | undefined)[]).filter((item): item is T => item != null)
    : [];
