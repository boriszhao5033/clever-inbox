export interface DatasetEmail {
  id: string;
  platformMessageId?: string;
  headerMessageId?: string;
  accountId: string;
  accountName?: string;
  folderId?: string;
  folderName?: string;
  folderType?: string;
  subject: string;
  sender: string;
  receivedAt: number;
  cleanMarkdown?: string;
  rawPlainText?: string;
  linkMap?: Record<string, string>;
  attachments?: readonly unknown[];
  inlineImageCount?: number;
  largeImages?: readonly unknown[];
  specialType?: string;
  status?: string;
  syncBatchId?: string;
  isIgnored?: boolean;
  [key: string]: unknown;
}

export interface DatasetBody {
  emailId: string;
  bodyHtml?: string;
  bodyPlain?: string;
  attachmentsMeta?: readonly unknown[];
  calendarEvent?: unknown;
  forwardedMessages?: readonly unknown[];
  cidMap?: Record<string, string>;
  ingestionStatus?: string;
  bodySchemaVersion?: number;
  cleanViewMarkdown?: string;
  telemetry?: unknown;
  updatedAt?: number;
  [key: string]: unknown;
}

export type DatasetBodies = Record<string, DatasetBody>;

export interface HarnessDataset {
  emails: DatasetEmail[];
  bodies: DatasetBodies;
}

export interface CanarySelection {
  emails: DatasetEmail[];
  bodies: DatasetBodies;
  counts: {
    elevatorCluster: number;
    certificateFlow: number;
    otp: number;
    bill: number;
    receipt: number;
    longPromo: number;
  };
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function asStringRecord(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  const result: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === "string") result[key] = entry;
  }
  return result;
}

function buildEmail(record: Record<string, unknown>, index: number): DatasetEmail | null {
  const id = asString(record["id"]).trim();
  if (id.length === 0) return null;
  const email = { ...record } as DatasetEmail;
  email.id = id;
  email.accountId = asString(record["accountId"]);
  email.accountName = asString(record["accountName"]) || email.accountId;
  email.folderName = asString(record["folderName"]) || "Inbox";
  email.folderType = asString(record["folderType"]) || "inbox";
  email.subject = asString(record["subject"]);
  email.sender = asString(record["sender"]);
  email.receivedAt = asNumber(record["receivedAt"]);
  if (email.platformMessageId !== undefined && typeof email.platformMessageId !== "string") {
    email.platformMessageId = String(index + 1001);
  }
  return email;
}

function buildBody(record: Record<string, unknown>, emailId: string): DatasetBody {
  const body = { ...record } as DatasetBody;
  body.emailId = emailId;
  body.bodyHtml = asString(record["bodyHtml"]);
  body.bodyPlain = asString(record["bodyPlain"]);
  body.cleanViewMarkdown = asString(record["cleanViewMarkdown"]);
  body.cidMap = asStringRecord(record["cidMap"]);
  body.updatedAt = asNumber(record["updatedAt"]) || Date.now();
  return body;
}

function fallbackBody(email: DatasetEmail): DatasetBody {
  return {
    emailId: email.id,
    bodyHtml: "",
    bodyPlain: email.rawPlainText ?? email.cleanMarkdown ?? "",
    attachmentsMeta: [],
    calendarEvent: null,
    forwardedMessages: [],
    cidMap: email.linkMap ?? {},
    ingestionStatus: "ok",
    bodySchemaVersion: 2,
    cleanViewMarkdown: email.cleanMarkdown ?? "",
    telemetry: {},
    updatedAt: Date.now(),
  };
}

export function normalizeHarnessDataset(raw: unknown): HarnessDataset | null {
  if (!isRecord(raw)) return null;
  const rawEmails = raw["emails"];
  if (!Array.isArray(rawEmails)) return null;
  const emails: DatasetEmail[] = [];
  for (let index = 0; index < rawEmails.length; index += 1) {
    const entry = rawEmails[index];
    if (!isRecord(entry)) continue;
    const email = buildEmail(entry, index);
    if (email !== null) emails.push(email);
  }
  if (emails.length === 0) return null;
  const bodies: DatasetBodies = {};
  const rawBodies = raw["bodies"];
  if (Array.isArray(rawBodies)) {
    for (let index = 0; index < rawBodies.length; index += 1) {
      const entry = rawBodies[index];
      if (!isRecord(entry)) continue;
      const fallbackId = emails[index]?.id ?? "";
      const emailId = asString(entry["emailId"]) || fallbackId;
      if (emailId.length === 0) continue;
      bodies[emailId] = buildBody(entry, emailId);
    }
  } else if (isRecord(rawBodies)) {
    for (const [key, entry] of Object.entries(rawBodies)) {
      if (!isRecord(entry)) continue;
      const emailId = asString(entry["emailId"]) || key;
      if (emailId.length === 0) continue;
      bodies[emailId] = buildBody(entry, emailId);
    }
  }
  for (const email of emails) {
    if (bodies[email.id] === undefined) bodies[email.id] = fallbackBody(email);
  }
  return { emails, bodies };
}
const ELEVATOR_PATTERN = /elevator|\blift\b|building|strata|outage|maintenance|物业|电梯|停梯|停水|停电/i;
const CERTIFICATE_PATTERN = /cbd college|first aid|\busi\b|police check|crime check|verification|certificate|enrol?ment|考证|无犯罪/i;
const CERTIFICATE_CLUSTER_PATTERN = /cbd college|first aid|\busi\b|police check|crime check|certificate|enrol?ment|考证|无犯罪/i;
const OTP_PATTERN = /\botp\b|verification\s+code|security\s+code|one[-\s]?time|passcode|验证码|校验码|动态码|安全码/i;
const BILL_PATTERN = /\bbill\b|invoice|statement|payment due|direct debit|auto[-\s]?debit|账单|待付|自动扣款/i;
const RECEIPT_PATTERN = /receipt|order confirmation|tax invoice|payment received|收据|已支付|已结清/i;
const PROMO_PATTERN = /sale|offer|discount|promo|deal|newsletter|unsubscribe|促销|优惠|折扣/i;

function haystack(email: DatasetEmail, body: DatasetBody | undefined): string {
  return [
    email.subject,
    email.rawPlainText ?? "",
    body?.bodyPlain ?? "",
    body?.bodyHtml ?? "",
  ].join("\n");
}

function plainHaystack(email: DatasetEmail, body: DatasetBody | undefined): string {
  return [email.subject, email.rawPlainText ?? "", body?.bodyPlain ?? ""].join("\n");
}

function senderOrgKey(sender: string): string {
  const angle = /<([^>]+)>/.exec(sender);
  const address = (angle?.[1] ?? sender).trim().toLowerCase();
  const at = address.lastIndexOf("@");
  return at >= 0 ? address.slice(at + 1) : address;
}

function subjectStem(subject: string): string {
  return subject
    .toLowerCase()
    .replace(/^(re|fwd|fw)\s*:\s*/g, "")
    .replace(/\d+/g, "#")
    .replace(/[^a-z0-9\u4e00-\u9fff#]+/g, " ")
    .trim()
    .slice(0, 80);
}

function clusterKey(email: DatasetEmail): string {
  return `${senderOrgKey(email.sender)}|${subjectStem(email.subject)}`;
}

function isMostlyEnglish(text: string): boolean {
  const cjk = (text.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const latin = (text.match(/[A-Za-z]/g) ?? []).length;
  return cjk === 0 && latin >= 12;
}

function byReceivedAt(left: DatasetEmail, right: DatasetEmail): number {
  return left.receivedAt - right.receivedAt || left.id.localeCompare(right.id);
}

function pickSpread(candidates: readonly DatasetEmail[], count: number): DatasetEmail[] {
  const sorted = [...candidates].sort(byReceivedAt);
  if (sorted.length <= count) return sorted;
  if (count <= 0) return [];
  const picked: DatasetEmail[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < count; index += 1) {
    const position = count === 1
      ? 0
      : Math.round((index * (sorted.length - 1)) / (count - 1));
    const email = sorted[position];
    if (email !== undefined && !seen.has(email.id)) {
      seen.add(email.id);
      picked.push(email);
    }
  }
  for (const email of sorted) {
    if (picked.length >= count) break;
    if (seen.has(email.id)) continue;
    seen.add(email.id);
    picked.push(email);
  }
  return picked;
}

interface Cluster {
  key: string;
  emails: DatasetEmail[];
}

function clustersFor(
  emails: readonly DatasetEmail[],
  hits: readonly DatasetEmail[],
): Cluster[] {
  const hitKeys = new Set(hits.map(clusterKey));
  const groups = new Map<string, DatasetEmail[]>();
  for (const email of emails) {
    const key = clusterKey(email);
    if (!hitKeys.has(key)) continue;
    const bucket = groups.get(key);
    if (bucket === undefined) groups.set(key, [email]);
    else bucket.push(email);
  }
  const clusters: Cluster[] = [];
  for (const [key, members] of groups) {
    members.sort(byReceivedAt);
    clusters.push({ key, emails: members });
  }
  clusters.sort((left, right) => {
    if (left.emails.length !== right.emails.length) return right.emails.length - left.emails.length;
    const leftTs = left.emails[0]?.receivedAt ?? 0;
    const rightTs = right.emails[0]?.receivedAt ?? 0;
    return leftTs - rightTs || left.key.localeCompare(right.key);
  });
  return clusters;
}

function selectOtp(candidates: readonly DatasetEmail[], count: number): DatasetEmail[] {
  const sorted = [...candidates].sort(byReceivedAt);
  const byMonth = new Map<string, DatasetEmail[]>();
  const platformMonths = new Map<string, Set<string>>();
  for (const email of sorted) {
    const month = new Date(email.receivedAt).toISOString().slice(0, 7);
    const platform = senderOrgKey(email.sender);
    const bucket = byMonth.get(month);
    if (bucket === undefined) byMonth.set(month, [email]);
    else bucket.push(email);
    const months = platformMonths.get(platform);
    if (months === undefined) platformMonths.set(platform, new Set([month]));
    else months.add(month);
  }
  const months = [...byMonth.keys()].sort();
  const picked: DatasetEmail[] = [];
  const seen = new Set<string>();
  let round = 0;
  while (picked.length < count && round < months.length + 4) {
    for (const month of months) {
      if (picked.length >= count) break;
      const options = (byMonth.get(month) ?? [])
        .filter((email) => !seen.has(email.id))
        .sort((left, right) => {
          const leftScore = platformMonths.get(senderOrgKey(left.sender))?.size ?? 0;
          const rightScore = platformMonths.get(senderOrgKey(right.sender))?.size ?? 0;
          return rightScore - leftScore || byReceivedAt(left, right);
        });
      const next = options[0];
      if (next === undefined) continue;
      seen.add(next.id);
      picked.push(next);
    }
    round += 1;
  }
  for (const email of sorted) {
    if (picked.length >= count) break;
    if (seen.has(email.id)) continue;
    seen.add(email.id);
    picked.push(email);
  }
  return picked;
}

function addCategory(
  selected: Map<string, DatasetEmail>,
  candidates: readonly DatasetEmail[],
  count: number,
  target: number,
): void {
  const available = candidates.filter((email) => !selected.has(email.id));
  const capacity = Math.max(0, target - selected.size);
  const chosen = pickSpread(available, Math.min(count, capacity));
  for (const email of chosen) selected.set(email.id, email);
}

function addClusters(
  selected: Map<string, DatasetEmail>,
  clusters: readonly Cluster[],
  count: number,
  target: number,
): void {
  let added = 0;
  for (const cluster of clusters) {
    if (added >= count || selected.size >= target) break;
    if (cluster.emails.length < 2) continue;
    const fresh = cluster.emails.filter((email) => !selected.has(email.id));
    if (fresh.length === 0) continue;
    if (selected.size + fresh.length > target) continue;
    for (const email of fresh) selected.set(email.id, email);
    added += 1;
  }
}

function countCategory(
  emails: readonly DatasetEmail[],
  bodies: DatasetBodies,
  pattern: RegExp,
): number {
  let count = 0;
  for (const email of emails) {
    if (pattern.test(haystack(email, bodies[email.id]))) count += 1;
  }
  return count;
}
export function selectCanary50Dataset(
  emails: readonly DatasetEmail[],
  bodies: DatasetBodies,
  target = 50,
): CanarySelection {
  const unique = new Map<string, DatasetEmail>();
  for (const email of emails) {
    if (!unique.has(email.id)) unique.set(email.id, email);
  }
  const all = [...unique.values()].sort(byReceivedAt);
  const selected = new Map<string, DatasetEmail>();
  const wanted = Math.min(target, all.length);

  const elevatorHits = all.filter((email) => ELEVATOR_PATTERN.test(haystack(email, bodies[email.id])));
  const certificateHits = all.filter((email) => CERTIFICATE_CLUSTER_PATTERN.test(haystack(email, bodies[email.id])));
  const otpHits = all.filter((email) => OTP_PATTERN.test(haystack(email, bodies[email.id])));
  const billHits = all.filter((email) => BILL_PATTERN.test(haystack(email, bodies[email.id])));
  const receiptHits = all.filter((email) => RECEIPT_PATTERN.test(haystack(email, bodies[email.id])));
  const promoHits = all.filter((email) => PROMO_PATTERN.test(haystack(email, bodies[email.id])));

  addClusters(selected, clustersFor(all, elevatorHits), 2, wanted);
  addClusters(selected, clustersFor(all, certificateHits), 1, wanted);

  addCategory(selected, selectOtp(otpHits, 8), 8, wanted);

  const englishBills = billHits.filter((email) => isMostlyEnglish(plainHaystack(email, bodies[email.id])));
  addCategory(
    selected,
    pickSpread(englishBills.length >= 6 ? englishBills : billHits, 8),
    8,
    wanted,
  );

  const englishReceipts = receiptHits.filter((email) => isMostlyEnglish(plainHaystack(email, bodies[email.id])));
  addCategory(
    selected,
    pickSpread(englishReceipts.length >= 6 ? englishReceipts : receiptHits, 8),
    8,
    wanted,
  );

  const longestPromos = promoHits
    .filter((email) => !selected.has(email.id))
    .sort((left, right) => {
      const leftLength = (bodies[left.id]?.bodyHtml ?? "").length;
      const rightLength = (bodies[right.id]?.bodyHtml ?? "").length;
      return rightLength - leftLength || byReceivedAt(left, right);
    });
  addCategory(selected, longestPromos, 8, wanted);

  if (selected.size < wanted) {
    const remaining = all.filter((email) => !selected.has(email.id));
    const fill = pickSpread(remaining, wanted - selected.size);
    for (const email of fill) selected.set(email.id, email);
  }
  if (selected.size < wanted) {
    for (const email of all) {
      if (selected.size >= wanted) break;
      selected.set(email.id, email);
    }
  }

  const selectedEmails = [...selected.values()].sort(byReceivedAt);
  const selectedBodies: DatasetBodies = {};
  for (const email of selectedEmails) {
    selectedBodies[email.id] = bodies[email.id] ?? fallbackBody(email);
  }
  return {
    emails: selectedEmails,
    bodies: selectedBodies,
    counts: {
      elevatorCluster: countCategory(selectedEmails, selectedBodies, ELEVATOR_PATTERN),
      certificateFlow: countCategory(selectedEmails, selectedBodies, CERTIFICATE_PATTERN),
      otp: countCategory(selectedEmails, selectedBodies, OTP_PATTERN),
      bill: countCategory(selectedEmails, selectedBodies, BILL_PATTERN),
      receipt: countCategory(selectedEmails, selectedBodies, RECEIPT_PATTERN),
      longPromo: countCategory(selectedEmails, selectedBodies, PROMO_PATTERN),
    },
  };
}

function hasVersionSegment(pathname: string): boolean {
  const segments = pathname.split("/").filter((segment) => segment.length > 0);
  const last = segments[segments.length - 1];
  return last !== undefined && /^v\d+[a-z0-9]*$/i.test(last);
}

function normalizePathText(value: string): string {
  let text = value.trim().replace(/\/+$/g, "");
  text = text.replace(/\/chat\/completions$/i, "").replace(/\/+$/g, "");
  if (!/\/v\d+[a-z0-9]*$/i.test(text)) text = `${text}/v1`;
  return text;
}

export function normalizeOpenAiBaseUrl(rawBaseUrl: string): string {
  const trimmed = rawBaseUrl.trim();
  if (trimmed.length === 0) return "";
  try {
    const url = new URL(trimmed);
    let pathname = url.pathname.replace(/\/+$/g, "");
    pathname = pathname.replace(/\/chat\/completions$/i, "").replace(/\/+$/g, "");
    if (!hasVersionSegment(pathname)) pathname = `${pathname}/v1`;
    url.pathname = pathname;
    url.search = "";
    url.hash = "";
    return url.toString().replace(/\/$/g, "");
  } catch {
    return normalizePathText(trimmed);
  }
}