import type {
  EmailCursor, EmailMeta, MailAccountInfo, MailAdapter, RawEmail, StoredEmail, SyncTimeInterval,
} from "../../index";

export interface RawFetchedContext {
  emailId?: string;
  existingEmail?: StoredEmail;
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted !== true) return;
  if (typeof DOMException !== "undefined") {
    throw new DOMException("The operation was aborted.", "AbortError");
  }
  throw Object.assign(new Error("The operation was aborted."), { name: "AbortError" });
}

function isAbortError(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { name?: unknown }).name === "AbortError";
}

export class WindowedAdapter implements MailAdapter {
  private readonly inner: MailAdapter;
  private readonly getSignal?: () => AbortSignal | undefined;
  private minTimestampFloor = 0;
  private includedAccountIds: readonly string[] | null = null;
  private accountMinTimestamps: Readonly<Record<string, number>> = {};
  private onRawFetched?: (raw: RawEmail, context?: RawFetchedContext) => void | Promise<void>;
  private getBlockedEmailIds?: () => ReadonlySet<string> | Promise<ReadonlySet<string>>;
  private readonly pendingRaw = new Map<string, Promise<void>>();
  private uncoveredWindowsByAccount: ReadonlyMap<string, readonly SyncTimeInterval[]> | null = null;
  private readonly folderWarningAccounts = new Set<string>();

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
  setOnRawFetched(hook?: (raw: RawEmail, context?: RawFetchedContext) => void | Promise<void>): void {
    this.onRawFetched = hook;
  }
  setBlockedEmailIdsProvider(provider?: () => ReadonlySet<string> | Promise<ReadonlySet<string>>): void {
    this.getBlockedEmailIds = provider;
  }
  setUncoveredWindows(map: ReadonlyMap<string, readonly SyncTimeInterval[]> | null): void {
    if (map === null) { this.uncoveredWindowsByAccount = null; return; }
    this.uncoveredWindowsByAccount = new Map(map);
  }
  getUncoveredWindowsForAccount(accountId: string): readonly SyncTimeInterval[] | undefined {
    return this.uncoveredWindowsByAccount?.get(accountId);
  }
  recordFolderWarning(accountId: string): void {
    const id = typeof accountId === "string" ? accountId.trim() : "";
    if (id.length > 0) this.folderWarningAccounts.add(id);
  }
  getFolderWarningAccounts(): ReadonlySet<string> {
    return this.folderWarningAccounts;
  }

  async listAccounts(): Promise<MailAccountInfo[]> {
    return this.inner.listAccounts ? await this.inner.listAccounts() : [];
  }

  async listNew(cursors: EmailCursor[], limitPerAccount?: number): Promise<EmailMeta[]> {
    const signal = this.getSignal?.();
    throwIfAborted(signal);
    if (this.includedAccountIds !== null && this.includedAccountIds.length === 0) return [];
    const scopedCursors = this.buildScopedCursors(cursors);
    if (scopedCursors !== null && scopedCursors.length === 0) return [];
    const metas = await this.inner.listNew(scopedCursors ?? cursors, limitPerAccount);
    throwIfAborted(signal);
    const blockedSet = this.getBlockedEmailIds ? await this.getBlockedEmailIds() : undefined;
    const included = this.includedAccountIds === null ? null : new Set(this.includedAccountIds);
    const windowsMap = this.uncoveredWindowsByAccount;
    return metas.filter((meta) => {
      if (blockedSet?.has(meta.id) === true) return false;
      if (this.minTimestampFloor > 0 && meta.receivedAt < this.minTimestampFloor) return false;
      if (included !== null && !included.has(meta.accountId)) return false;
      const floor = this.accountMinTimestamps[meta.accountId] ?? 0;
      if (meta.receivedAt < floor) return false;
      if (windowsMap !== null) {
        const windows = windowsMap.get(meta.accountId);
        if (windows === undefined || windows.length === 0) return false;
        return windows.some((win) => meta.receivedAt >= win.fromTs && meta.receivedAt <= win.toTs);
      }
      return true;
    });
  }

  private buildScopedCursors(_cursors: EmailCursor[]): EmailCursor[] | null {
    const map = this.uncoveredWindowsByAccount;
    if (map === null) return null;
    const result: EmailCursor[] = [];
    for (const [accountId, windows] of map) {
      if (windows.length === 0) continue;
      let minFrom = Number.POSITIVE_INFINITY;
      for (const win of windows) {
        if (Number.isFinite(win.fromTs) && win.fromTs < minFrom) minFrom = win.fromTs;
      }
      if (!Number.isFinite(minFrom)) continue;
      result.push({ accountId, lastTimestamp: Math.max(0, Math.floor(minFrom)) });
    }
    return result;
  }

  async getRaw(messageId: string): Promise<RawEmail> {
    const signal = this.getSignal?.();
    throwIfAborted(signal);
    const raw = await this.inner.getRaw(messageId);
    throwIfAborted(signal);
    this.trackRaw(raw, { emailId: raw.id });
    return raw;
  }

  async awaitRawPersistence(emailId: string): Promise<void> {
    const pending = this.pendingRaw.get(emailId);
    if (pending !== undefined) await pending;
  }

  async flushRawPersistence(): Promise<void> {
    await Promise.all([...this.pendingRaw.values()]);
  }

  async refetchRawEmail(target: {
    id: string;
    platformMessageId?: string;
    headerMessageId?: string;
    accountId?: string;
    folderId?: string;
  }): Promise<RawEmail | null> {
    const signal = this.getSignal?.();
    throwIfAborted(signal);
    const blockedSet = this.getBlockedEmailIds ? await this.getBlockedEmailIds() : undefined;
    if (blockedSet?.has(target.id) === true) return null;
    let raw: RawEmail | null;
    try {
      raw = this.inner.refetchRawEmail !== undefined
        ? await this.inner.refetchRawEmail(target)
        : await this.inner.getRaw(target.platformMessageId ?? target.id);
    } catch (error) {
      if (signal?.aborted === true || isAbortError(error)) throw error;
      return null;
    }
    throwIfAborted(signal);
    if (raw === null) return null;
    const scoped: RawEmail = { ...raw, id: target.id };
    await this.notifyRaw(scoped, { emailId: target.id });
    return scoped;
  }

  private trackRaw(raw: RawEmail, context?: RawFetchedContext): void {
    const key = (context?.emailId ?? raw.id).trim();
    if (key.length === 0) {
      void this.notifyRaw(raw, context);
      return;
    }
    const pending = this.notifyRaw(raw, context).finally(() => {
      if (this.pendingRaw.get(key) === pending) this.pendingRaw.delete(key);
    });
    this.pendingRaw.set(key, pending);
  }

  private async notifyRaw(raw: RawEmail, context?: RawFetchedContext): Promise<void> {
    if (this.onRawFetched === undefined) return;
    try {
      await this.onRawFetched(raw, context);
    } catch {
      return;
    }
  }

  async openInClient(messageId: string): Promise<void> {
    return this.inner.openInClient(messageId);
  }
}