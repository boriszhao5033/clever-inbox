export interface EmailCursor {
  accountId: string;
  folderId?: string;
  folderName?: string;
  lastTimestamp: number; // epoch ms
}

export interface AttachmentMeta {
  name: string;
  contentType: string;
  size: number;
}

export interface LargeImage {
  contentType: string;
  base64DataUrl: string;
  estimatedBytes: number;
}

export interface MailAccountInfo {
  id: string;
  name: string;
  type?: string;
}

export interface EmailMeta {
  id: string; // Deterministic "${accountId}::${headerMessageId}" or fallback sha256
  platformMessageId?: string;
  headerMessageId?: string;
  accountId: string;
  accountName: string;
  folderId?: string;
  folderName: string;
  folderType?: string;
  subject: string;
  sender: string;
  receivedAt: number; // epoch ms
}

export type IngestionStatus = "ok" | "encrypted" | "partial_error";

export interface CalendarEventMeta {
  summary: string;
  dtStart: string;
  dtEnd: string;
  location: string;
  organizer: string;
}

export interface ForwardedMessageSummary {
  sender: string;
  subject: string;
  snippet: string;
}

export interface RawEmail extends EmailMeta {
  htmlBody: string;
  textBody: string;
  inlineImageCount: number;
  largeImages: LargeImage[];
  attachments: AttachmentMeta[];
  calendarEvent?: CalendarEventMeta | null;
  forwardedMessages?: ForwardedMessageSummary[];
  cidMap?: Record<string, string>;
  ingestionStatus?: IngestionStatus;
  bodySchemaVersion?: number;
  inReplyTo?: string;
  references?: readonly string[];
  listUnsubscribe?: boolean;
  autoSubmitted?: boolean;
  threadRootKey?: string;
  dehydratedHash?: string;
  needsBodyRefetch?: boolean;
}

export interface MailAdapter {
  listNew(cursors: EmailCursor[], limitPerAccount?: number): Promise<EmailMeta[]>;
  getRaw(messageId: string): Promise<RawEmail>;
  openInClient(messageId: string): Promise<void>;
  listAccounts?(): Promise<MailAccountInfo[]>;
  refetchRawEmail?(target: {
    id: string;
    platformMessageId?: string;
    headerMessageId?: string;
    accountId?: string;
    folderId?: string;
  }): Promise<RawEmail | null>;
}
