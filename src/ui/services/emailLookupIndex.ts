import type { CleverInboxStore, ExtractedItem, StoredEmail } from "../../index";

export interface EmailIndex {
  byId: Map<string, StoredEmail>;
  byMeta: Map<string, StoredEmail[]>;
  all: StoredEmail[];
}

const emailCache = new Map<object, Promise<EmailIndex>>();
const resolvedEmailCache = new Map<object, EmailIndex>();
const itemCache = new Map<object, Promise<ExtractedItem[]>>();

function metaKey(subject: string, sender: string): string {
  return `${subject.trim()}\u0000${sender.trim()}`;
}

async function buildEmailIndex(store: CleverInboxStore): Promise<EmailIndex> {
  const all = await store.emails.toArray();
  const byId = new Map<string, StoredEmail>();
  const byMeta = new Map<string, StoredEmail[]>();
  for (const email of all) {
    byId.set(email.id, email);
    const key = metaKey(email.subject, email.sender);
    const bucket = byMeta.get(key);
    if (bucket === undefined) byMeta.set(key, [email]);
    else bucket.push(email);
  }
  return { byId, byMeta, all };
}

export function getEmailIndex(store: CleverInboxStore): Promise<EmailIndex> {
  const cached = emailCache.get(store);
  if (cached !== undefined) return cached;
  const pending = buildEmailIndex(store)
    .then((index) => {
      resolvedEmailCache.set(store, index);
      return index;
    })
    .catch((error: unknown) => {
      emailCache.delete(store);
      resolvedEmailCache.delete(store);
      throw error;
    });
  emailCache.set(store, pending);
  return pending;
}

export function updateEmailInIndex(store: CleverInboxStore, updated: StoredEmail): void {
  const index = resolvedEmailCache.get(store);
  if (index === undefined) return;
  const previous = index.byId.get(updated.id);
  if (previous !== undefined) {
    const previousKey = metaKey(previous.subject, previous.sender);
    const previousBucket = index.byMeta.get(previousKey);
    if (previousBucket !== undefined) {
      const at = previousBucket.findIndex((email) => email.id === updated.id);
      if (at >= 0) previousBucket.splice(at, 1);
      if (previousBucket.length === 0) index.byMeta.delete(previousKey);
    }
  }
  index.byId.set(updated.id, updated);
  const nextKey = metaKey(updated.subject, updated.sender);
  const nextBucket = index.byMeta.get(nextKey);
  if (nextBucket === undefined) index.byMeta.set(nextKey, [updated]);
  else if (!nextBucket.some((email) => email.id === updated.id)) nextBucket.push(updated);
  const at = index.all.findIndex((email) => email.id === updated.id);
  if (at >= 0) index.all[at] = updated;
  else index.all.push(updated);
}

async function buildItemIndex(store: CleverInboxStore): Promise<ExtractedItem[]> {
  return store.items.toArray();
}

export function getItemIndex(store: CleverInboxStore): Promise<ExtractedItem[]> {
  const cached = itemCache.get(store);
  if (cached !== undefined) return cached;
  const pending = buildItemIndex(store).catch((error: unknown) => {
    itemCache.delete(store);
    throw error;
  });
  itemCache.set(store, pending);
  return pending;
}

export function invalidateEmailIndex(store?: CleverInboxStore): void {
  if (store === undefined) {
    emailCache.clear();
    resolvedEmailCache.clear();
    itemCache.clear();
    return;
  }
  emailCache.delete(store);
  resolvedEmailCache.delete(store);
  itemCache.delete(store);
}

export function candidateEmails(index: EmailIndex, subject: string, from: string): StoredEmail[] {
  if (subject.trim().length === 0) return [];
  const exact = index.byMeta.get(metaKey(subject, from));
  if (exact !== undefined && exact.length > 0) return [...exact];
  const normalized = subject.trim();
  const bySubject: StoredEmail[] = [];
  for (const email of index.all) {
    if (email.subject.trim() === normalized) bySubject.push(email);
  }
  return bySubject;
}
