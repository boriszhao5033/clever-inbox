import { cleanEmail, uiT } from "../../index";
import type {
  AttachmentMeta, ExtractedItem, LargeImage, LocaleCode, RawEmail, RulesConfig, SpecialEmailType, StoredEmail,
} from "../../index";

export interface ReprocessBackup {
  email: StoredEmail;
  items: ExtractedItem[];
}

export interface ReprocessClean {
  cleanMarkdown: string;
  rawPlainText: string;
  linkMap: Record<string, string>;
  attachments: AttachmentMeta[];
  inlineImageCount: number;
  largeImages: LargeImage[];
  specialType: SpecialEmailType;
  otpCode?: string;
  otpSentence?: string;
}

export function isUsableItem(item: ExtractedItem): boolean {
  return item.isParseFallback !== true && item.ext["tier1Pending"] !== true;
}

export function cleanForReprocess(
  email: StoredEmail,
  raw: RawEmail | null,
  blockedSenders: readonly string[],
): ReprocessClean {
  if (raw === null) {
    return {
      cleanMarkdown: email.cleanMarkdown,
      rawPlainText: email.rawPlainText,
      linkMap: email.linkMap,
      attachments: email.attachments,
      inlineImageCount: email.inlineImageCount,
      largeImages: email.largeImages,
      specialType: email.specialType,
      otpCode: email.otpCode,
      otpSentence: email.otpSentence,
    };
  }
  const cleaned = cleanEmail(raw, { blockedSenders });
  return {
    cleanMarkdown: cleaned.cleanMarkdown,
    rawPlainText: cleaned.rawPlainText,
    linkMap: cleaned.linkMap,
    attachments: cleaned.attachments,
    inlineImageCount: raw.inlineImageCount,
    largeImages: raw.largeImages,
    specialType: cleaned.specialType,
    otpCode: cleaned.otpCode,
    otpSentence: cleaned.otpSentence,
  };
}

export function resetEmailForReprocess(email: StoredEmail, clean: ReprocessClean): StoredEmail {
  return {
    ...email,
    cleanMarkdown: clean.cleanMarkdown,
    rawPlainText: clean.rawPlainText,
    linkMap: clean.linkMap,
    attachments: clean.attachments,
    inlineImageCount: clean.inlineImageCount,
    largeImages: clean.largeImages,
    specialType: clean.specialType,
    otpCode: clean.otpCode,
    otpSentence: clean.otpSentence,
    visionTranscription: undefined,
    status: "fetched",
    errorCode: undefined,
    errorMsg: undefined,
    isIgnored: false,
  };
}

export type ReprocessCheck = { ok: true } | { ok: false; errorCode: string };

export function verifyReprocessedEmail(
  email: StoredEmail | undefined,
  items: readonly ExtractedItem[],
  config: RulesConfig,
  modelSucceeded: boolean,
): ReprocessCheck {
  if (items.some((item) => item.isParseFallback === true)) {
    return { ok: false, errorCode: "StructuredParseError" };
  }
  if (email === undefined) return { ok: false, errorCode: "MissingEmailError" };
  const needsModel =
    email.specialType === "normal" ||
    (email.specialType === "image_only" && config.global.auto_vision_for_image_only);
  if (email.status !== "tier2_done" || email.errorCode !== undefined) {
    const errorCode = email.errorCode ?? (needsModel && !modelSucceeded ? "LLMNotInvokedError" : "IncompleteProcessingError");
    return { ok: false, errorCode };
  }
  if (needsModel && !modelSucceeded) return { ok: false, errorCode: "LLMNotInvokedError" };
  return { ok: true };
}

export function reasonForErrorCode(locale: LocaleCode, errorCode: string, email: StoredEmail | undefined): string {
  switch (errorCode) {
    case "SenderBlockedError":
      return uiT(locale, "detail.reprocessBlocked");
    case "LLMNotInvokedError":
      return uiT(locale, "detail.reprocessNoModel");
    case "StructuredParseError":
      return uiT(locale, "status.reasonResponse");
    case "LLMTimeoutError":
      return uiT(locale, "status.reasonTimeout");
    case "LLMHttpError":
      return uiT(locale, "status.reasonConnection");
    case "CoreEngineError":
      return email?.errorMsg?.toLowerCase().includes("key") === true
        ? uiT(locale, "status.reasonMissingKey")
        : uiT(locale, "status.reasonIncomplete");
    default:
      return uiT(locale, "status.reasonIncomplete");
  }
}