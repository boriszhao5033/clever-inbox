import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DEFAULT_MOCK_EMAILS } from "../src/adapters/mock";
import type { RawEmail } from "../src/types/adapter";
import { cleanEmail, computeEmailId, isSenderBlocked } from "../src/core/cleaner";

const fixtureDir = resolve(dirname(fileURLToPath(import.meta.url)), "fixtures");
const fixtureNames = [
  "01-university-newsletter.html",
  "02-faculty-homework.html",
  "03-rental-promo.html",
  "04-bank-otp-zh.html",
  "05-image-poster.html",
  "06-admin-notice-de-en.html",
];

function emailAt(index: number): RawEmail {
  const email = DEFAULT_MOCK_EMAILS[index];
  if (!email) throw new Error(`Missing mock email at index ${index}`);
  return email;
}

function makeRaw(overrides: Partial<RawEmail>): RawEmail {
  return { ...emailAt(3), id: "acc_test::otp-en", accountId: "acc_test", ...overrides };
}

describe("fixtures", () => {
  it("all six html fixtures exist and match MockAdapter htmlBody", () => {
    fixtureNames.forEach((name, index) => {
      const path = resolve(fixtureDir, name);
      expect(existsSync(path), name).toBe(true);
      expect(readFileSync(path, "utf8").trim()).toBe(emailAt(index).htmlBody.trim());
    });
  });
});

describe("fixture 01 university newsletter", () => {
  const email = emailAt(0);
  const cleaned = cleanEmail(email);

  it("drops more than 60% of the HTML and strips noise", () => {
    expect(cleaned.cleanMarkdown.length).toBeLessThan(email.htmlBody.length * 0.4);
    const noise = ["inside this edition", "window.__digest", ".wrapper{width:100%", "This newsletter is best viewed", "pixel.gif"];
    for (const token of noise) expect(cleaned.cleanMarkdown).not.toContain(token);
  });

  it("deduplicates links to five keys and reuses LINK_1 twice", () => {
    expect(Object.keys(cleaned.linkMap).sort()).toEqual(["LINK_1", "LINK_2", "LINK_3", "LINK_4", "LINK_5"]);
    expect(cleaned.linkMap.LINK_1).toBeDefined();
    expect((cleaned.cleanMarkdown.match(/\(LINK_1\)/g) ?? []).length).toBe(2);
    expect(cleaned.cleanMarkdown).not.toContain("safelinks.protection.outlook.com");
    expect(cleaned.specialType).toBe("normal");
  });
});

describe("fixture 02 faculty homework", () => {
  const cleaned = cleanEmail(emailAt(1));

  it("preserves the code and deadline in markdown and plain text", () => {
    for (const token of ["HW-2026-8841", "2026-04-15 23:59 AEST"]) {
      expect(cleaned.cleanMarkdown).toContain(token);
      expect(cleaned.rawPlainText).toContain(token);
    }
  });

  it("appends the attachments footer", () => {
    expect(cleaned.cleanMarkdown).toContain("[Attachments: COMP9417_HW1_Spec.pdf]");
  });
});

describe("OTP fast-track routing", () => {
  it("detects the Chinese bank OTP", () => {
    const cleaned = cleanEmail(emailAt(3));
    expect(cleaned.specialType).toBe("otp_fasttrack");
    expect(cleaned.otpCode).toBe("839204");
    expect(cleaned.otpSentence).toContain("839204");
  });

  it("extracts an English alphanumeric code instead of the year 2026", () => {
    const raw = makeRaw({
      headerMessageId: undefined,
      subject: "Account notice 2026",
      sender: "Bank <security@bank.example.com>",
      htmlBody:
        "<html><head><title>2026</title></head><body><p>Header year 2026.</p><p>Your verification code is <strong>G7X92K</strong>.</p><p>Footer reference 2026.</p></body></html>",
      textBody: "Header year 2026. Your verification code is G7X92K. Footer reference 2026.",
      largeImages: [],
      attachments: [],
    });
    const cleaned = cleanEmail(raw);
    expect(cleaned.specialType).toBe("otp_fasttrack");
    expect(cleaned.otpCode).toBe("G7X92K");
    expect(cleaned.otpSentence).toContain("G7X92K");
  });
});

describe("image-only routing", () => {
  it("classifies a short poster with a large image as image_only", () => {
    expect(cleanEmail(emailAt(4)).specialType).toBe("image_only");
  });

  it("stays normal when no large image is present", () => {
    expect(cleanEmail({ ...emailAt(4), largeImages: [] }).specialType).toBe("normal");
  });
});

describe("fixture 06 quoted reply chain", () => {
  const cleaned = cleanEmail(emailAt(5));

  it("trims quoted history from markdown but keeps it in rawPlainText", () => {
    const quoted = [
      "Please confirm the registration reference",
      "The re-registration window opens on 1 March 2026",
      "-----Original Message-----",
    ];
    for (const token of quoted) {
      expect(cleaned.cleanMarkdown).not.toContain(token);
      expect(cleaned.rawPlainText).toContain(token);
    }
  });

  it("keeps the main notice body", () => {
    expect(cleaned.cleanMarkdown).toContain("TUM-REG-2026-4410");
    expect(cleaned.cleanMarkdown).toContain("15.05.2026");
  });
});

describe("computeEmailId", () => {
  it("uses the trimmed headerMessageId deterministically", async () => {
    const input = {
      accountId: "acc",
      headerMessageId: " <abc@example.com> ",
      sender: "Sender <s@example.com>",
      receivedAt: 1,
      subject: "Subject",
    };
    expect(await computeEmailId(input)).toBe("acc::<abc@example.com>");
    expect(await computeEmailId(input)).toBe(await computeEmailId(input));
  });

  it("hashes the fallback payload with SHA-256 deterministically", async () => {
    const input = {
      accountId: "acc",
      sender: "Sender <s@example.com>",
      receivedAt: 1710000000000,
      subject: "Hello",
    };
    const hash = createHash("sha256").update(`acc\n${input.sender}\n${input.receivedAt}\n${input.subject}`).digest("hex");
    const expected = `acc::sha256:${hash}`;
    expect(await computeEmailId(input)).toBe(expected);
    expect(await computeEmailId(input)).toBe(expected);
  });
});

describe("isSenderBlocked", () => {
  const sender = "Alerts Robot <Alerts@Spam.Example.COM>";

  it("matches exact email, @domain and bare domain patterns", () => {
    expect(isSenderBlocked(sender, [])).toBe(false);
    expect(isSenderBlocked(sender, ["alerts@spam.example.com"])).toBe(true);
    expect(isSenderBlocked(sender, ["@spam.example.com"])).toBe(true);
    expect(isSenderBlocked(sender, ["spam.example.com"])).toBe(true);
  });

  it("matches subdomains without false-positives", () => {
    expect(isSenderBlocked("user@mail.spam.example.com", ["spam.example.com"])).toBe(true);
    expect(isSenderBlocked("user@mail.spam.example.com", ["@spam.example.com"])).toBe(true);
    expect(isSenderBlocked("user@notspam.example.com", ["spam.example.com"])).toBe(false);
    expect(isSenderBlocked("user@notspam.example.com", ["@spam.example.com"])).toBe(false);
    expect(isSenderBlocked("user@notdomain.com", ["spam.com"])).toBe(false);
  });

  it("marks blocked senders on cleaned emails", () => {
    const cleaned = cleanEmail(emailAt(2), { blockedSenders: ["domain-rentals.example.com"] });
    expect(cleaned.isBlockedSender).toBe(true);
  });
});