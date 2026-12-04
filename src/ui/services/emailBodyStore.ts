import Dexie, { type Table } from "dexie";
import type {
  AttachmentMeta,
  CalendarEventMeta,
  ForwardedMessageSummary,
  IngestionStatus,
  StoredEmail,
} from "../../index";
import type { CleaningTelemetry } from "./emailContentCleaner";

export const CURRENT_BODY_SCHEMA_VERSION = 2;

export interface StoredEmailBodyExt {
  emailId: string;
  bodyHtml: string;
  bodyPlain: string;
  attachmentsMeta: AttachmentMeta[];
  calendarEvent: CalendarEventMeta | null;
  forwardedMessages: ForwardedMessageSummary[];
  cidMap: Record<string, string>;
  ingestionStatus: IngestionStatus;
  bodySchemaVersion: number;
  cleanViewMarkdown: string;
  telemetry: CleaningTelemetry;
  compactHtml?: string;
  updatedAt: number;
}

export class CleverInboxBodyDB extends Dexie {
  bodies!: Table<StoredEmailBodyExt, string>;
  constructor(dbName = "CleverInboxBodyDB") {
    super(dbName);
    this.version(1).stores({ bodies: "&emailId, bodySchemaVersion, ingestionStatus, updatedAt" });
  }
}

export const bodyStore = new CleverInboxBodyDB();

export async function saveEmailBodyExt(record: StoredEmailBodyExt): Promise<void> {
  await bodyStore.bodies.put(record);
}

export async function getEmailBodyExt(emailId: string): Promise<StoredEmailBodyExt | undefined> {
  return bodyStore.bodies.get(emailId);
}

export async function getEmailBodyExtMap(
  emailIds?: readonly string[],
): Promise<Map<string, StoredEmailBodyExt>> {
  const rows = emailIds === undefined
    ? await bodyStore.bodies.toArray()
    : (await bodyStore.bodies.bulkGet([...emailIds]))
      .filter((row): row is StoredEmailBodyExt => row !== undefined);
  const map = new Map<string, StoredEmailBodyExt>();
  for (const row of rows) map.set(row.emailId, row);
  return map;
}

export async function clearEmailBodyExts(): Promise<void> {
  await bodyStore.bodies.clear();
}
export async function bulkDeleteEmailBodyExts(
  emailIds: readonly string[],
  db: CleverInboxBodyDB = bodyStore,
): Promise<void> {
  if (emailIds.length === 0) return;
  await db.bodies.bulkDelete([...emailIds]);
}

export async function estimateBodyStoreBytes(
  db: CleverInboxBodyDB = bodyStore,
): Promise<{ count: number; approxBytes: number }> {
  let count = 0;
  let approxBytes = 0;
  await db.bodies.each((row) => {
    count += 1;
    approxBytes += row.bodyHtml.length
      + row.bodyPlain.length
      + row.cleanViewMarkdown.length
      + (row.compactHtml?.length ?? 0);
  });
  return { count, approxBytes };
}

export async function isEmailPartialError(emailId: string): Promise<boolean> {
  return (await getEmailBodyExt(emailId))?.ingestionStatus === "partial_error";
}

export function needsLegacyBodyBackfill(email: StoredEmail, ext: StoredEmailBodyExt | undefined): boolean {
  if (ext === undefined) return true;
  if (ext.bodySchemaVersion !== CURRENT_BODY_SCHEMA_VERSION) return true;
  if (ext.ingestionStatus === "partial_error") return true;
  return ext.bodyHtml.trim().length === 0
    && ext.bodyPlain.trim().length === 0
    && ext.cleanViewMarkdown.trim().length === 0
    && email.rawPlainText.trim().length < 120
    && ext.ingestionStatus !== "encrypted";
}
export async function countLegacyBackfillCandidates(
  emails: readonly StoredEmail[],
  db: CleverInboxBodyDB = bodyStore,
): Promise<number> {
  const batchSize = 200;
  let count = 0;
  for (let start = 0; start < emails.length; start += batchSize) {
    const batch = emails.slice(start, start + batchSize);
    const rows = await db.bodies.bulkGet(batch.map((email) => email.id));
    for (let index = 0; index < batch.length; index += 1) {
      const email = batch[index];
      if (email === undefined) continue;
      if (needsLegacyBodyBackfill(email, rows[index])) count += 1;
    }
  }
  return count;
}