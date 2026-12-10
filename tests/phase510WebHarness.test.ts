import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ThunderbirdAdapter } from "../src/index";
import {
  normalizeHarnessDataset,
  normalizeOpenAiBaseUrl,
  selectCanary50Dataset,
  type DatasetBodies,
  type DatasetBody,
  type DatasetEmail,
} from "../scripts/harnessDataset";
import {
  evaluateHarnessActivation,
  expandDatasetToScale,
  HarnessThunderbirdMessenger,
  parseHarnessDataset,
  type HarnessBodyRecord,
  type HarnessEmailRecord,
} from "../src/ui/services/devHarnessClient";

const DAY_MS = 24 * 60 * 60 * 1000;
const BASE_TS = Date.UTC(2026, 0, 1, 9, 0, 0);

function makeEmail(id: string, subject: string, sender: string, receivedAt: number): DatasetEmail {
  return {
    id,
    accountId: `acc-${id.split("-")[0] ?? "x"}`,
    accountName: "Synthetic Account",
    folderId: "folder-inbox",
    folderName: "Inbox",
    folderType: "inbox",
    subject,
    sender,
    receivedAt,
  };
}

function makeBody(id: string, plain: string, html = ""): DatasetBody {
  return {
    emailId: id,
    bodyHtml: html,
    bodyPlain: plain,
    attachmentsMeta: [],
    calendarEvent: null,
    forwardedMessages: [],
    cidMap: {},
    ingestionStatus: "ok",
    bodySchemaVersion: 2,
    cleanViewMarkdown: plain,
    telemetry: {},
    updatedAt: BASE_TS,
  };
}

function buildSyntheticCanaryDataset(): { emails: DatasetEmail[]; bodies: DatasetBodies; elevatorIds: string[]; certificateIds: string[] } {
  const emails: DatasetEmail[] = [];
  const bodies: DatasetBodies = {};
  const elevatorIds: string[] = [];
  const certificateIds: string[] = [];
  const add = (id: string, subject: string, sender: string, plain: string, dayOffset: number, html = ""): void => {
    emails.push(makeEmail(id, subject, sender, BASE_TS + dayOffset * DAY_MS));
    bodies[id] = makeBody(id, plain, html);
  };

  for (let index = 0; index < 4; index += 1) {
    const id = `elevator-a-${index}`;
    elevatorIds.push(id);
    add(id, `Elevator maintenance notice ${index}`, "Building Ops <ops@building.example>", `Elevator outage and maintenance for level ${index}.`, index);
  }
  for (let index = 0; index < 4; index += 1) {
    const id = `elevator-b-${index}`;
    elevatorIds.push(id);
    add(id, `Lift outage building notice ${index}`, "Strata Manager <manager@strata.example>", `Lift outage and building maintenance update ${index}.`, 20 + index);
  }
  for (let index = 0; index < 6; index += 1) {
    const id = `certificate-${index}`;
    certificateIds.push(id);
    add(id, `First aid certificate enrolment ${index}`, "CBD College <admin@cbdcollege.example>", `Police check and certificate enrolment step ${index}.`, 40 + index);
  }
  for (let month = 0; month < 6; month += 1) {
    for (let platform = 0; platform < 2; platform += 1) {
      const id = `otp-${month}-${platform}`;
      const sender = platform === 0 ? "Bank <security@bank.example>" : "Shop <security@shop.example>";
      add(id, `Verification code ${month}${platform}`, sender, `Your verification code is 483920. One time password.`, month * 31 + platform);
    }
  }
  for (let index = 0; index < 10; index += 1) {
    const id = `bill-${index}`;
    add(id, `Invoice ${index} payment due`, "Utility Billing <billing@utility.example>", `Your bill is due. Invoice statement. Payment due by the 15th. Direct debit is enabled.`, 70 + index);
  }
  for (let index = 0; index < 10; index += 1) {
    const id = `receipt-${index}`;
    add(id, `Receipt ${index} payment received`, "Store Billing <receipts@store.example>", `Payment received. Order confirmation and tax invoice receipt.`, 90 + index);
  }
  for (let index = 0; index < 10; index += 1) {
    const id = `promo-${index}`;
    const html = `<html><body><div>${"promo-block ".repeat(80 + index * 10)}</div></body></html>`;
    add(id, `Weekly sale newsletter ${index}`, "Deals <deals@shop.example>", `Sale offer and discount. Unsubscribe from this newsletter.`, 110 + index, html);
  }
  for (let index = 0; index < 60; index += 1) {
    const id = `filler-${index}`;
    add(id, `Random update ${index}`, `Friend ${index} <friend${index}@example.com>`, `Nothing important here. Just a personal note number ${index}.`, 130 + index);
  }
  return { emails, bodies, elevatorIds, certificateIds };
}
describe("phase 5.10 web harness", () => {
  it("selects exactly 50 layered canary emails without splitting required clusters", () => {
    const dataset = buildSyntheticCanaryDataset();
    const selection = selectCanary50Dataset(dataset.emails, dataset.bodies);
    expect(selection.emails).toHaveLength(50);
    expect(new Set(selection.emails.map((email) => email.id)).size).toBe(50);
    const selectedIds = new Set(selection.emails.map((email) => email.id));
    for (const id of dataset.elevatorIds) expect(selectedIds.has(id)).toBe(true);
    for (const id of dataset.certificateIds) expect(selectedIds.has(id)).toBe(true);
    expect(selection.counts.elevatorCluster).toBeGreaterThanOrEqual(2);
    expect(selection.counts.certificateFlow).toBeGreaterThanOrEqual(2);
    expect(selection.counts.otp).toBeGreaterThanOrEqual(2);
    expect(selection.counts.bill).toBeGreaterThanOrEqual(2);
    expect(selection.counts.receipt).toBeGreaterThanOrEqual(2);
    expect(selection.counts.longPromo).toBeGreaterThanOrEqual(2);
    expect(Object.keys(selection.bodies).sort()).toEqual(selection.emails.map((email) => email.id).sort());
    for (const email of selection.emails) {
      expect(selection.bodies[email.id]?.emailId).toBe(email.id);
    }
  });

  it("normalizes body arrays and body records into one aligned dataset", () => {
    const emails = [
      makeEmail("mail-1", "One", "Sender <one@example.test>", BASE_TS),
      makeEmail("mail-2", "Two", "Sender <two@example.test>", BASE_TS + DAY_MS),
    ];
    const fromArray = normalizeHarnessDataset({
      emails,
      bodies: [
        { bodyHtml: "<p>one</p>", bodyPlain: "one" },
        { emailId: "mail-2", bodyHtml: "<p>two</p>", bodyPlain: "two" },
      ],
    });
    expect(fromArray?.emails).toHaveLength(2);
    expect(fromArray?.bodies["mail-1"]?.bodyPlain).toBe("one");
    expect(fromArray?.bodies["mail-2"]?.bodyPlain).toBe("two");
    const fromRecord = normalizeHarnessDataset({
      emails,
      bodies: {
        "mail-1": { bodyHtml: "<p>one</p>", bodyPlain: "one" },
        "mail-2": { bodyHtml: "<p>two</p>", bodyPlain: "two" },
      },
    });
    expect(fromRecord?.bodies["mail-1"]?.emailId).toBe("mail-1");
    expect(fromRecord?.bodies["mail-2"]?.emailId).toBe("mail-2");
  });

  it("expands 400 base emails into 4000 deterministic emails across 190 days", () => {
    const now = Date.UTC(2026, 11, 1, 0, 0, 0);
    const emails: HarnessEmailRecord[] = [];
    const bodies: Record<string, HarnessBodyRecord> = {};
    for (let index = 0; index < 400; index += 1) {
      const id = `base-${index}`;
      emails.push({
        id,
        headerMessageId: `<base-${index}@synthetic.test>`,
        accountId: "account-synthetic",
        accountName: "Synthetic Account",
        folderId: "folder-inbox",
        folderName: "Inbox",
        subject: `Synthetic subject ${index}`,
        sender: "Synthetic Sender <sender@synthetic.test>",
        receivedAt: BASE_TS + index * DAY_MS,
        platformMessageId: String(1001 + index),
      });
      bodies[id] = { emailId: id, bodyHtml: `<p>body ${index}</p>`, bodyPlain: `body ${index}` };
    }
    const expanded = expandDatasetToScale(emails, bodies, { rounds: 10, spanDays: 190, now });
    expect(expanded.emails).toHaveLength(4000);
    expect(new Set(expanded.emails.map((email) => email.id)).size).toBe(4000);
    expect(new Set(expanded.emails.map((email) => email.headerMessageId)).size).toBe(4000);
    expect(new Set(expanded.emails.map((email) => email.platformMessageId)).size).toBe(4000);
    for (const email of expanded.emails) {
      expect(/^\d+$/.test(email.platformMessageId ?? "")).toBe(true);
    }
    expect(Object.keys(expanded.bodies)).toHaveLength(4000);
    for (const [id, body] of Object.entries(expanded.bodies)) expect(body.emailId).toBe(id);
    const timestamps = expanded.emails.map((email) => email.receivedAt ?? 0);
    const newest = Math.max(...timestamps);
    const oldest = Math.min(...timestamps);
    expect(newest).toBeLessThanOrEqual(now);
    expect((newest - oldest) / DAY_MS).toBeGreaterThanOrEqual(185);
    const ageDays = (timestamp: number): number => (now - timestamp) / DAY_MS;
    expect(timestamps.filter((timestamp) => ageDays(timestamp) <= 7).length).toBeGreaterThan(0);
    expect(timestamps.filter((timestamp) => ageDays(timestamp) <= 30).length).toBeGreaterThan(0);
    expect(timestamps.filter((timestamp) => ageDays(timestamp) <= 90).length).toBeGreaterThan(0);
    expect(timestamps.filter((timestamp) => ageDays(timestamp) >= 180).length).toBeGreaterThan(0);
    const again = expandDatasetToScale(emails, bodies, { rounds: 10, spanDays: 190, now });
    expect(again.emails.map((email) => email.id)).toEqual(expanded.emails.map((email) => email.id));
    expect(again.emails.map((email) => email.receivedAt)).toEqual(expanded.emails.map((email) => email.receivedAt));
  });

  it("parses harness payloads into stable browser records", () => {
    const parsed = parseHarnessDataset({
      emails: [{ id: "record-1", accountId: "acc", subject: "Subject", sender: "Sender", receivedAt: BASE_TS }],
      bodies: { "record-1": { bodyHtml: "<p>x</p>", bodyPlain: "x" } },
    });
    expect(parsed.emails).toHaveLength(1);
    expect(parsed.emails[0]?.folderType).toBe("inbox");
    expect(parsed.bodies["record-1"]?.emailId).toBe("record-1");
  });

  it("serves fixture MIME through the real ThunderbirdAdapter list and raw chain", async () => {
    const dataset = parseHarnessDataset({
      emails: [{
        id: "adapter-1",
        headerMessageId: "<adapter-1@synthetic.test>",
        platformMessageId: "1001",
        accountId: "account-adapter",
        accountName: "Adapter Account",
        folderId: "folder-adapter",
        folderName: "Inbox",
        subject: "Adapter subject",
        sender: "Sender <sender@synthetic.test>",
        receivedAt: BASE_TS,
      }],
      bodies: {
        "adapter-1": {
          bodyHtml: "<p>Hello harness</p><img src=\"cid:pic-1\" />",
          bodyPlain: "Hello harness",
          cidMap: { "pic-1": "data:image/png;base64,iVBORw0KGgo=" },
          attachmentsMeta: [{ name: "file.pdf", contentType: "application/pdf", size: 12 }],
        },
      },
    });
    const messenger = new HarnessThunderbirdMessenger(dataset);
    const accounts = (await messenger.accounts.list()) ?? [];
    expect(accounts).toHaveLength(1);
    expect(accounts[0]?.folders?.[0]?.type).toBe("inbox");
    const adapter = new ThunderbirdAdapter({
      messenger,
      getIncludedFolderTypes: () => ["inbox"],
      getExistingEmailIds: () => new Set<string>(),
      getBlockedEmailIds: () => new Set<string>(),
    });
    const metas = await adapter.listNew([]);
    expect(metas).toHaveLength(1);
    const meta = metas[0];
    expect(meta?.platformMessageId).toBe("1001");
    expect(meta?.headerMessageId).toBe("<adapter-1@synthetic.test>");
    expect(meta?.id).toBe("account-adapter::<adapter-1@synthetic.test>");
    if (meta === undefined) throw new Error("missing meta");
    const raw = await adapter.getRaw(meta.id);
    expect(raw.id).toBe(meta.id);
    expect(raw.htmlBody).toContain("Hello harness");
    expect(raw.cidMap?.["pic-1"]?.startsWith("data:image/png")).toBe(true);
    expect(raw.attachments.some((attachment) => attachment.name === "file.pdf")).toBe(true);
  });

  it("normalizes OpenAI base URLs with or without version and chat suffixes", () => {
    const cases: ReadonlyArray<readonly [string, string]> = [
      ["https://api.foo.com", "https://api.foo.com/v1"],
      ["https://api.foo.com/", "https://api.foo.com/v1"],
      ["https://api.foo.com/v1", "https://api.foo.com/v1"],
      ["https://api.foo.com/v1/", "https://api.foo.com/v1"],
      ["https://api.foo.com/v1/chat/completions", "https://api.foo.com/v1"],
      ["https://api.foo.com/chat/completions", "https://api.foo.com/v1"],
      ["https://api.foo.com/api/v3", "https://api.foo.com/api/v3"],
      ["https://api.foo.com/api/v3/", "https://api.foo.com/api/v3"],
      ["https://api.foo.com/api/v3/chat/completions", "https://api.foo.com/api/v3"],
      ["https://api.foo.com/v1beta", "https://api.foo.com/v1beta"],
    ];
    for (const [input, expected] of cases) expect(normalizeOpenAiBaseUrl(input)).toBe(expected);
  });

  it("gates harness activation on dev mode, non-extension protocol, and query flag", () => {
    const base = { isDev: true, hasMailClient: false, protocol: "http:", search: "?harness=1" };
    expect(evaluateHarnessActivation(base)).toBe(true);
    expect(evaluateHarnessActivation({ ...base, search: "?foo=1&harness=1" })).toBe(true);
    expect(evaluateHarnessActivation({ ...base, isDev: false })).toBe(false);
    expect(evaluateHarnessActivation({ ...base, hasMailClient: true })).toBe(false);
    expect(evaluateHarnessActivation({ ...base, protocol: "moz-extension:" })).toBe(false);
    expect(evaluateHarnessActivation({ ...base, search: "?harness=0" })).toBe(false);
    expect(evaluateHarnessActivation({ ...base, search: "" })).toBe(false);
  });

  it("keeps the production build free of harness code", () => {
    const dist = resolve(process.cwd(), "dist");
    const forbidden = ["devHarness", "__ci_harness", ".local-fixtures", "__CI_HARNESS__"];
    const hits: string[] = [];
    if (existsSync(dist)) {
      const walk = (dir: string): string[] => {
        const files: string[] = [];
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          const full = join(dir, entry.name);
          if (entry.isDirectory()) files.push(...walk(full));
          else if (entry.isFile()) files.push(full);
        }
        return files;
      };
      for (const file of walk(dist)) {
        if (!file.endsWith(".js") && !file.endsWith(".html")) continue;
        const text = readFileSync(file, "utf8");
        for (const token of forbidden) {
          if (text.includes(token)) hits.push(`${file}:${token}`);
        }
      }
    }
    expect(hits).toEqual([]);
  });
});