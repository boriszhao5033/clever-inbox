import type {
  EmailCursor,
  EmailMeta,
  MailAccountInfo,
  MailAdapter,
  RawEmail,
} from "../types/adapter";
import { DEFAULT_MOCK_EMAILS } from "./mockFixtures";

export { DEFAULT_MOCK_EMAILS } from "./mockFixtures";

function cloneRawEmail(email: RawEmail): RawEmail {
  return {
    ...email,
    largeImages: email.largeImages.map((image) => ({ ...image })),
    attachments: email.attachments.map((attachment) => ({ ...attachment })),
  };
}

function toEmailMeta(email: RawEmail): EmailMeta {
  return {
    id: email.id,
    platformMessageId: email.platformMessageId,
    headerMessageId: email.headerMessageId,
    accountId: email.accountId,
    accountName: email.accountName,
    folderId: email.folderId,
    folderName: email.folderName,
    folderType: email.folderType,
    subject: email.subject,
    sender: email.sender,
    receivedAt: email.receivedAt,
  };
}

export class MockAdapter implements MailAdapter {
  public readonly openedMessageIds: string[] = [];

  private readonly emails: readonly RawEmail[];

  constructor(emails: readonly RawEmail[] = DEFAULT_MOCK_EMAILS) {
    this.emails = emails;
  }

  async listAccounts(): Promise<MailAccountInfo[]> {
    const accounts: MailAccountInfo[] = [];
    const seen = new Set<string>();
    for (const email of this.emails) {
      const id = email.accountId;
      if (seen.has(id)) continue;
      seen.add(id);
      accounts.push({ id, name: email.accountName || id });
    }
    return accounts;
  }

  async listNew(
    cursors: EmailCursor[],
    limitPerAccount?: number,
  ): Promise<EmailMeta[]> {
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

    const grouped = new Map<string, RawEmail[]>();
    for (const email of this.emails) {
      if ((email.folderType ?? "inbox") !== "inbox") {
        continue;
      }
      const folderKey = email.folderId ?? (email.folderName ? `name:${email.folderName}` : undefined);
      const lastTimestamp = (folderKey === undefined ? undefined : cursorMap.get(`${email.accountId}\u0000${folderKey}`))
        ?? accountCursors.get(email.accountId) ?? 0;
      if (email.receivedAt < lastTimestamp) {
        continue;
      }
      const bucket = grouped.get(email.accountId);
      if (bucket) {
        bucket.push(email);
      } else {
        grouped.set(email.accountId, [email]);
      }
    }

    const result: EmailMeta[] = [];
    for (const bucket of grouped.values()) {
      bucket.sort((a, b) => a.receivedAt - b.receivedAt);
      const limited =
        limitPerAccount !== undefined && limitPerAccount > 0
          ? bucket.slice(0, limitPerAccount)
          : bucket;
      for (const email of limited) {
        result.push(toEmailMeta(email));
      }
    }
    return result;
  }

  async getRaw(messageId: string): Promise<RawEmail> {
    const email = this.findEmail(messageId);
    if (!email) {
      throw new Error(`MockAdapter: email not found for id "${messageId}"`);
    }
    return cloneRawEmail(email);
  }

  async openInClient(messageId: string): Promise<void> {
    const email = this.findEmail(messageId);
    if (!email) {
      throw new Error(`MockAdapter: email not found for id "${messageId}"`);
    }
    this.openedMessageIds.push(messageId);
  }

  private findEmail(messageId: string): RawEmail | undefined {
    return this.emails.find(
      (email) =>
        email.id === messageId || email.platformMessageId === messageId,
    );
  }
}
