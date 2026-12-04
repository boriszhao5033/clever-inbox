import type {
  EmailCursor, EmailMeta, MailAccountInfo, MailAdapter, RawEmail,
} from "../../index";

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted !== true) return;
  if (typeof DOMException !== "undefined") {
    throw new DOMException("The operation was aborted.", "AbortError");
  }
  throw Object.assign(new Error("The operation was aborted."), { name: "AbortError" });
}

export class WindowedAdapter implements MailAdapter {
  private readonly inner: MailAdapter;
  private readonly getSignal?: () => AbortSignal | undefined;
  private minTimestampFloor = 0;
  private includedAccountIds: readonly string[] | null = null;
  private accountMinTimestamps: Readonly<Record<string, number>> = {};

  constructor(inner: MailAdapter, getSignal?: () => AbortSignal | undefined) {
    this.inner = inner;
    this.getSignal = getSignal;
  }

  setMinTimestampFloor(timestamp: number): void {
    this.minTimestampFloor = Number.isFinite(timestamp) && timestamp > 0 ? timestamp : 0;
  }
  getMinTimestampFloor(): number {
    return this.minTimestampFloor;
  }
  setIncludedAccountIds(accountIds: readonly string[] | null): void {
    this.includedAccountIds = accountIds === null ? null : [...accountIds];
  }
  getIncludedAccountIds(): readonly string[] | null {
    return this.includedAccountIds;
  }
  setAccountMinTimestamps(timestamps: Readonly<Record<string, number>>): void {
    const next: Record<string, number> = {};
    for (const [accountId, timestamp] of Object.entries(timestamps)) {
      if (Number.isFinite(timestamp) && timestamp > 0) next[accountId] = timestamp;
    }
    this.accountMinTimestamps = next;
  }
  getAccountMinTimestamps(): Readonly<Record<string, number>> {
    return this.accountMinTimestamps;
  }

  async listAccounts(): Promise<MailAccountInfo[]> {
    return this.inner.listAccounts ? await this.inner.listAccounts() : [];
  }

  async listNew(cursors: EmailCursor[], limitPerAccount?: number): Promise<EmailMeta[]> {
    const signal = this.getSignal?.();
    throwIfAborted(signal);
    if (this.includedAccountIds !== null && this.includedAccountIds.length === 0) return [];
    const metas = await this.inner.listNew(cursors, limitPerAccount);
    throwIfAborted(signal);
    const included = this.includedAccountIds === null ? null : new Set(this.includedAccountIds);
    return metas.filter((meta) => {
      if (this.minTimestampFloor > 0 && meta.receivedAt < this.minTimestampFloor) return false;
      if (included !== null && !included.has(meta.accountId)) return false;
      const floor = this.accountMinTimestamps[meta.accountId] ?? 0;
      return meta.receivedAt >= floor;
    });
  }

  async getRaw(messageId: string): Promise<RawEmail> {
    const signal = this.getSignal?.();
    throwIfAborted(signal);
    const raw = await this.inner.getRaw(messageId);
    throwIfAborted(signal);
    return raw;
  }

  async openInClient(messageId: string): Promise<void> {
    return this.inner.openInClient(messageId);
  }
}
