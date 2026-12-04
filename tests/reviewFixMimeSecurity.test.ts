import { describe, expect, it } from "vitest";
import {
  extractFullMimeData,
  type RawEmail, type TbMimePart, type ThunderbirdMessenger,
} from "../src/index";
import { ThunderbirdAdapter } from "../src/adapters/thunderbird";
import { cleanEmailStructured } from "../src/ui/services/emailContentCleaner";
import { distillCompactHtml } from "../src/ui/services/compactHtmlDistiller";
import { buildSrcDoc, stripUnsafe } from "../src/ui/components/EmailOriginalIframe";

function rawEmail(overrides: Partial<RawEmail>): RawEmail {
  return {
    id: "raw-1", accountId: "acct", accountName: "Account", folderName: "Inbox",
    subject: "Subject", sender: "Sender <sender@test.local>",
    receivedAt: Date.parse("2026-03-01T00:00:00Z"),
    htmlBody: "", textBody: "", inlineImageCount: 0, largeImages: [], attachments: [],
    ...overrides,
  };
}

describe("review fix #1 hidden content stripping", () => {
  it("removes stylesheet class/id hidden nodes while keeping visible text", () => {
    const html = `<html><head><style>
      .secret-class { display: none; }
      #secret-id { visibility: hidden; }
    </style></head><body>
      <p>Visible paragraph text.</p>
      <span class="secret-class">SECRET CLASS TEXT</span>
      <div id="secret-id">SECRET ID TEXT</div>
    </body></html>`;
    const structured = cleanEmailStructured(rawEmail({ htmlBody: html }));
    expect(structured.cleanMarkdown).toContain("Visible paragraph text.");
    expect(structured.cleanMarkdown).not.toContain("SECRET CLASS TEXT");
    expect(structured.cleanMarkdown).not.toContain("SECRET ID TEXT");
    const distilled = distillCompactHtml(html);
    expect(distilled).toContain("Visible paragraph text.");
    expect(distilled).not.toContain("SECRET CLASS TEXT");
    expect(distilled).not.toContain("SECRET ID TEXT");
  });

  it("removes off-screen inline hidden text", () => {
    const html = `<html><body>
      <p>Visible inline text.</p>
      <span style="position:absolute;left:-9999px">OFFSCREEN SECRET</span>
      <span style="text-indent:-9999px">INDENT SECRET</span>
      <span style="height:0;overflow:hidden">COLLAPSED SECRET</span>
    </body></html>`;
    const output = distillCompactHtml(html);
    expect(output).toContain("Visible inline text.");
    expect(output).not.toContain("OFFSCREEN SECRET");
    expect(output).not.toContain("INDENT SECRET");
    expect(output).not.toContain("COLLAPSED SECRET");
    const structured = cleanEmailStructured(rawEmail({ htmlBody: html }));
    expect(structured.cleanMarkdown).toContain("Visible inline text.");
    expect(structured.cleanMarkdown).not.toContain("OFFSCREEN SECRET");
  });
});

describe("review fix #2 remote resource hints", () => {
  const html = `<html><head>
      <link rel="preconnect" href="https://mail.example.com">
      <link rel="dns-prefetch" href="//cdn.example.com">
      <link rel="prefetch" href="https://cdn.example.com/prefetch.js">
      <link rel="preload" href="https://cdn.example.com/font.woff">
      <style>.normal{color:#123456}</style>
    </head><body><p>Visible paragraph</p></body></html>`;

  it("strips resource hint links but keeps normal markup and styles", () => {
    const output = buildSrcDoc(html, false);
    expect(output.toLowerCase()).not.toContain("<link");
    expect(output).toContain("Visible paragraph");
    expect(output).toContain(".normal{color:#123456}");
  });

  it("stripUnsafe removes link elements directly", () => {
    const doc = new DOMParser().parseFromString(html, "text/html");
    stripUnsafe(doc);
    expect(doc.querySelector("link")).toBeNull();
    expect(doc.querySelector("p")?.textContent).toBe("Visible paragraph");
  });
});

describe("review fix #3 attached rfc822 handling", () => {
  it("collects an attached .eml without leaking its inner parts", () => {
    const attached: TbMimePart = {
      contentType: "message/rfc822",
      name: "fwd.eml",
      size: 4096,
      headers: {
        "Content-Disposition": ['attachment; filename="fwd.eml"'],
        "Content-Type": ['message/rfc822; name="fwd.eml"'],
      },
      parts: [
        { contentType: "text/html", body: "<p>Inner forwarded body</p>" },
        {
          contentType: "image/png",
          name: "inner.png",
          size: 2048,
          headers: {
            "Content-Disposition": ['attachment; filename="inner.png"'],
            "Content-ID": ["<inner-img>"],
          },
          body: "aW1n",
        },
      ],
    };
    const full: TbMimePart = {
      contentType: "multipart/mixed",
      parts: [{ contentType: "text/plain", body: "Outer body text" }, attached],
    };
    const result = extractFullMimeData(full, []);
    expect(result.attachments).toEqual([{ name: "fwd.eml", contentType: "message/rfc822", size: 4096 }]);
    expect(result.attachments.some((entry) => entry.name === "inner.png")).toBe(false);
    expect(result.textBody).toContain("Outer body text");
    expect(result.htmlBody).not.toContain("Inner forwarded body");
    expect(result.inlineImageCount).toBe(0);
    expect(result.bodySchemaVersion).toBe(2);
  });
});

describe("review fix #5 stale id cache eviction", () => {
  it("evicts the cached id when the fetched header mismatches", async () => {
    const headerMessageId = "<expected@test.local>";
    const target = { id: "email-1", platformMessageId: "5", headerMessageId, accountId: "acct" };
    const matchingHeader = {
      id: 5, author: "Sender <sender@test.local>", subject: "Subject",
      date: Date.parse("2026-03-01T00:00:00Z"), headerMessageId,
      folder: { id: "folder-1", name: "Inbox", type: "inbox", accountId: "acct" },
    };
    const mismatchedHeader = { ...matchingHeader, headerMessageId: "<wrong@test.local>" };
    let calls = 0;
    const messenger: ThunderbirdMessenger = {
      accounts: { list: async () => [] },
      messages: {
        list: async () => ({ messages: [] }),
        continueList: async () => ({ messages: [] }),
        get: async () => {
          calls += 1;
          return calls === 1 ? matchingHeader : mismatchedHeader;
        },
        getFull: async () => ({ contentType: "text/plain", body: "outer body" }),
      },
      messageDisplay: { open: async () => undefined },
    };
    const adapter = new ThunderbirdAdapter({ messenger });
    const result = await adapter.refetchRawEmail(target);
    expect(result).toBeNull();
    const cache = (adapter as unknown as { idCache: Map<string, number> }).idCache;
    expect(cache.has("email-1")).toBe(false);
  });
});
