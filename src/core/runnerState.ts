import type { ExtractedItem, StoredEmail } from "../types/email";
import type { CleverInboxStore } from "./store";

export interface RerunSnapshot { email: StoredEmail; items: ExtractedItem[]; }

export function withVision(email: StoredEmail): StoredEmail {
  if (email.visionTranscription === undefined) return email;
  const suffix = `\n\n${email.visionTranscription}`;
  return { ...email, cleanMarkdown: `${email.cleanMarkdown}${suffix}`.trim(), rawPlainText: `${email.rawPlainText}${suffix}`.trim() };
}

export async function markFailure(
  store: CleverInboxStore,
  latest: StoredEmail,
  failure: Error,
  snapshot?: RerunSnapshot,
): Promise<void> {
  if (snapshot !== undefined && (snapshot.items.length > 0 || snapshot.email.status === "tier2_done")) {
    await store.emails.put({ ...snapshot.email, errorCode: failure.name, errorMsg: failure.message });
    await store.saveEmailItems(latest.id, snapshot.items);
  } else if (latest.status !== "fetched") {
    await store.emails.put({ ...latest, errorCode: failure.name, errorMsg: failure.message });
  } else {
    await store.emails.put({ ...latest, status: "failed", errorCode: failure.name, errorMsg: failure.message });
  }
}
