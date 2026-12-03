import { describe, expect, it } from "vitest";
import { DEFAULT_MOCK_EMAILS } from "../src/adapters/mock";
import { cleanEmail } from "../src/core/cleaner";
import {
  normalizeForVerify,
  restoreLinksInText,
  restoreUrlToken,
  verifyAndRestoreExtraction,
  verifyFieldValue,
  verifyFields,
} from "../src/core/verifier";
import type { RawEmail } from "../src/types/adapter";
import type { CustomField } from "../src/types/config";

function emailAt(index: number): RawEmail {
  const email = DEFAULT_MOCK_EMAILS[index];
  if (!email) throw new Error(`Missing mock email at index ${index}`);
  return email;
}

function makeField(key: string, overrides: Partial<CustomField> = {}): CustomField {
  return {
    key,
    label: key,
    type: "string",
    required: true,
    exact_verify: true,
    hint: "",
    ...overrides,
  };
}

describe("normalizeForVerify", () => {
  it("lowercases and strips whitespace, hyphens, dashes and underscores", () => {
    expect(normalizeForVerify(" HW-2026_8841 ")).toBe("hw20268841");
    expect(normalizeForVerify("a\u2010b\u2015c\u2212d_e f")).toBe("abcdef");
  });
});

describe("verifyFieldValue", () => {
  it("skips null, undefined and empty normalized values", () => {
    expect(verifyFieldValue(null, "anything")).toBe("skipped");
    expect(verifyFieldValue(undefined, "anything")).toBe("skipped");
    expect(verifyFieldValue("   ", "anything")).toBe("skipped");
  });

  it("rejects objects and validates primitive values", () => {
    expect(verifyFieldValue({ code: "839204" }, "839204")).toBe("mismatch");
    expect(verifyFieldValue(["839204"], "839204")).toBe("mismatch");
    expect(verifyFieldValue(839204, "Your code is 839204")).toBe("verified");
    expect(verifyFieldValue(true, "value true here")).toBe("verified");
    expect(verifyFieldValue("839205", "Your code is 839204")).toBe("mismatch");
  });
});

describe("fixture 02 homework genuine vs tampered codes", () => {
  const cleaned = cleanEmail(emailAt(1));
  const code = makeField("assignment_code");

  it("verifies genuine code including case, hyphen and whitespace variations", () => {
    expect(verifyFields({ assignment_code: "HW-2026-8841" }, [code], cleaned.rawPlainText).assignment_code).toBe("verified");
    expect(verifyFields({ assignment_code: "hw 2026_8841" }, [code], cleaned.rawPlainText).assignment_code).toBe("verified");
  });

  it("flags hallucinated and tampered codes", () => {
    expect(verifyFields({ assignment_code: "HW-2026-8842" }, [code], cleaned.rawPlainText).assignment_code).toBe("mismatch");
    expect(verifyFieldValue("HW-2026-9999", cleaned.rawPlainText)).toBe("mismatch");
  });
});

describe("fixture 06 DE/EN notice genuine vs tampered codes", () => {
  const cleaned = cleanEmail(emailAt(5));
  const ref = makeField("registration_reference");
  const deadline = makeField("deadline");

  it("verifies the reference and deadline", () => {
    const map = verifyFields(
      { registration_reference: "TUM-REG-2026-4410", deadline: "15.05.2026" },
      [ref, deadline],
      cleaned.rawPlainText,
    );
    expect(map.registration_reference).toBe("verified");
    expect(map.deadline).toBe("verified");
  });

  it("flags tampered registration references", () => {
    expect(verifyFields({ registration_reference: "TUM-REG-2026-9999" }, [ref], cleaned.rawPlainText).registration_reference).toBe("mismatch");
  });

  it("verifies facts preserved only in the quoted reply chain", () => {
    const quotedFact = "1 March 2026";
    expect(cleaned.cleanMarkdown).not.toContain(quotedFact);
    expect(cleaned.rawPlainText).toContain(quotedFact);
    expect(verifyFieldValue(quotedFact, cleaned.rawPlainText)).toBe("verified");
  });
});

describe("fixture 04 ZH OTP genuine vs tampered codes", () => {
  const cleaned = cleanEmail(emailAt(3));
  const otp = makeField("otp_code");

  it("verifies the genuine OTP and flags tampered digits", () => {
    expect(verifyFields({ otp_code: "839204" }, [otp], cleaned.rawPlainText).otp_code).toBe("verified");
    expect(verifyFields({ otp_code: "839205" }, [otp], cleaned.rawPlainText).otp_code).toBe("mismatch");
  });
});

describe("verifyFields exact_verify and required rules", () => {
  const fields = [
    makeField("free_text", { exact_verify: false }),
    makeField("required_code", { exact_verify: true, required: true }),
    makeField("optional_code", { exact_verify: true, required: false }),
  ];

  it("skips non-exact fields and applies required/optional rules to empty values", () => {
    const map = verifyFields(
      { free_text: "HW-2026-8841", required_code: "", optional_code: null },
      fields,
      "HW-2026-8841",
    );
    expect(map.free_text).toBe("skipped");
    expect(map.required_code).toBe("mismatch");
    expect(map.optional_code).toBe("skipped");
  });

  it("treats missing required fields as mismatch and missing optional as skipped", () => {
    const map = verifyFields({}, fields, "HW-2026-8841");
    expect(map.required_code).toBe("mismatch");
    expect(map.optional_code).toBe("skipped");
  });
});

describe("link restoration", () => {
  const newsletter = cleanEmail(emailAt(0));
  const homework = cleanEmail(emailAt(1));
  const link1 = newsletter.linkMap.LINK_1 ?? "";
  const link2 = newsletter.linkMap.LINK_2 ?? "";
  const moodle = homework.linkMap.LINK_1 ?? "";

  it("restores actionUrl tokens to exact URLs", () => {
    expect(link1).not.toBe("");
    expect(restoreUrlToken("LINK_1", newsletter.linkMap)).toBe(link1);
    expect(restoreUrlToken("[LINK_1]", newsletter.linkMap)).toBe(link1);
  });

  it("restores Markdown links and bare tokens inside summary text", () => {
    expect(restoreLinksInText("[Register](LINK_1)", newsletter.linkMap)).toBe(`[Register](${link1})`);
    expect(restoreLinksInText("[Register]([LINK_1])", newsletter.linkMap)).toBe(`[Register](${link1})`);
    expect(restoreLinksInText("See LINK_2 now", newsletter.linkMap)).toBe(`See ${link2} now`);
    expect(moodle).toContain("moodle.telt.unsw.edu.au");
    expect(restoreUrlToken("[LINK_1]", homework.linkMap)).toBe(moodle);
    expect(restoreLinksInText("[MOODLE](LINK_1)", homework.linkMap)).toBe(`[MOODLE](${moodle})`);
  });

  it("passes through plain http, https and mailto URLs only", () => {
    expect(restoreUrlToken("https://example.com/x", {})).toBe("https://example.com/x");
    expect(restoreUrlToken("mailto:a@example.com", {})).toBe("mailto:a@example.com");
    expect(restoreUrlToken("example.com/x", {})).toBeNull();
  });

  it("resolves unknown placeholders to null and strips them from text", () => {
    expect(restoreUrlToken("LINK_999", newsletter.linkMap)).toBeNull();
    expect(restoreUrlToken("[LINK_999]", newsletter.linkMap)).toBeNull();
    expect(restoreUrlToken("Visit https://x LINK_999", newsletter.linkMap)).toBeNull();
    expect(restoreLinksInText("[Click Here](LINK_999)", newsletter.linkMap)).toBe("Click Here");
    expect(restoreLinksInText("See LINK_999 now", newsletter.linkMap)).toBe("See now");
  });
});

describe("verifyAndRestoreExtraction", () => {
  const newsletter = cleanEmail(emailAt(0));
  const link1 = newsletter.linkMap.LINK_1 ?? "";
  const link2 = newsletter.linkMap.LINK_2 ?? "";

  it("restores summary, actionUrl and fields, then verifies", () => {
    const urlField = makeField("portal", { type: "url", exact_verify: true, required: true });
    const noteField = makeField("note", { exact_verify: false });
    const result = verifyAndRestoreExtraction({
      summary: "Register [Register](LINK_1) and see LINK_2 now",
      actionUrl: "LINK_1",
      fields: { portal: "LINK_1", note: "See LINK_2 now" },
      customFields: [urlField, noteField],
      rawPlainText: `portal ${link1}`,
      linkMap: newsletter.linkMap,
    });
    expect(result.summary).toBe(`Register [Register](${link1}) and see ${link2} now`);
    expect(result.actionUrl).toBe(link1);
    expect(result.fields.portal).toBe(link1);
    expect(result.fields.note).toBe(`See ${link2} now`);
    expect(result.verifyMap.portal).toBe("verified");
  });

  it("never leaks unknown placeholders and flags required url fields", () => {
    const urlField = makeField("portal", { type: "url", exact_verify: true, required: true });
    const refField = makeField("ref", { exact_verify: true, required: false });
    const result = verifyAndRestoreExtraction({
      summary: "[Click Here](LINK_999) See LINK_999 now",
      actionUrl: "LINK_999",
      fields: { portal: "LINK_999", ref: "LINK_999" },
      customFields: [urlField, refField],
      rawPlainText: "nothing here",
      linkMap: newsletter.linkMap,
    });
    expect(result.summary).toBe("Click Here See now");
    expect(result.actionUrl).toBeNull();
    expect(result.fields.portal).toBeNull();
    expect(result.fields.ref).toBeNull();
    expect(result.verifyMap.portal).toBe("mismatch");
    expect(result.verifyMap.ref).toBe("skipped");
    expect(/LINK_\d+/.test(result.summary)).toBe(false);
    expect(/LINK_\d+/.test(result.actionUrl ?? "")).toBe(false);
    expect(/LINK_\d+/.test(JSON.stringify(result.fields))).toBe(false);
  });
});