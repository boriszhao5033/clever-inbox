import { describe, expect, it } from "vitest";
import enUS from "../src/i18n/locales/en-US.json";
import zhCN from "../src/i18n/locales/zh-CN.json";
import {
  FALLBACK_LOCALE,
  getRegisteredLocales,
  registerLocale,
  resolveLocale,
  t,
} from "../src/i18n";
import type { I18nDictionary } from "../src/types/i18n";

const EN: I18nDictionary = enUS;
const ZH: I18nDictionary = zhCN;

function expectNonEmptyStrings(dict: I18nDictionary): void {
  for (const [key, value] of Object.entries(dict)) {
    expect(typeof value, key).toBe("string");
    expect(value.trim().length, key).toBeGreaterThan(0);
  }
}

describe("i18n dictionaries", () => {
  it("en-US and zh-CN expose identical key sets", () => {
    expect(Object.keys(EN).sort()).toEqual(Object.keys(ZH).sort());
  });

  it("every dictionary value is a non-empty string", () => {
    expectNonEmptyStrings(EN);
    expectNonEmptyStrings(ZH);
  });

  it("registers the built-in locales initially", () => {
    expect(getRegisteredLocales()).toEqual(["en-US", "zh-CN"]);
  });
});

describe("t() localized copy", () => {
  it("returns localized values for en-US and zh-CN", () => {
    expect(t("en-US", "app.name")).toBe("Clever Inbox");
    expect(t("zh-CN", "app.name")).toBe("Clever Inbox 智件箱");
    expect(t("en-US", "verify.verified")).toBe("Verified");
    expect(t("zh-CN", "verify.verified")).toBe("已核验");
    expect(t("en-US", "app.description")).toBe(
      "Local-first AI email intelligence engine",
    );
    expect(t("zh-CN", "app.description")).toBe("纯本地、零云端的 AI 智能邮件引擎");
  });

  it("interpolates {name}, {id}, and {count} parameters", () => {
    expect(
      t("en-US", "patch.diff.added", { name: "Homework", id: "rule_hw" }),
    ).toBe("Added rule: Homework (rule_hw)");
    expect(t("zh-CN", "patch.diff.added", { name: "作业", id: "rule_hw" })).toBe(
      "新增规则：作业 (rule_hw)",
    );
    expect(t("en-US", "patch.diff.toggled", { id: "rule_hw", enabled: "true" })).toBe(
      "Toggled rule rule_hw -> true",
    );
    expect(
      t("en-US", "export.stats_line", {
        count: 5,
        generatedAt: "2026-01-01T00:00:00Z",
      }),
    ).toBe("Total items: 5 | Generated at: 2026-01-01T00:00:00Z");
    expect(
      t("zh-CN", "export.stats_line", {
        count: 5,
        generatedAt: "2026-01-01T00:00:00Z",
      }),
    ).toBe("条目总数：5 | 生成时间：2026-01-01T00:00:00Z");
  });

  it("preserves placeholders whose params are missing", () => {
    expect(t("en-US", "patch.diff.added", { name: "Only" })).toBe(
      "Added rule: Only ({id})",
    );
  });
});

describe("registerLocale and fallback", () => {
  it("registers a custom locale and falls back to en-US for missing keys", () => {
    registerLocale("de-DE", {
      "app.name": "Clever Posteingang",
      "verify.verified": "Verifiziert",
    });

    expect(getRegisteredLocales()).toContain("de-DE");
    expect(resolveLocale("de-DE")).toBe("de-DE");
    expect(t("de-DE", "app.name")).toBe("Clever Posteingang");
    expect(t("de-DE", "verify.verified")).toBe("Verifiziert");
    expect(t("de-DE", "email.image_only_notice")).toBe(
      EN["email.image_only_notice"],
    );
  });

  it("merges a dictionary when the same locale is re-registered", () => {
    registerLocale("de-DE", { "app.description": "Lokale KI-Post" });
    expect(t("de-DE", "app.name")).toBe("Clever Posteingang");
    expect(t("de-DE", "app.description")).toBe("Lokale KI-Post");
  });

  it("resolves language-prefix and case-insensitive tags", () => {
    expect(resolveLocale("zh")).toBe("zh-CN");
    expect(resolveLocale("zh-cn")).toBe("zh-CN");
    expect(resolveLocale("ZH-CN")).toBe("zh-CN");
    expect(resolveLocale("de-AT")).toBe("de-DE");
    expect(t("zh-cn", "app.name")).toBe("Clever Inbox 智件箱");
  });
});

describe("unregistered locales", () => {
  it("falls back to en-US without throwing or returning undefined", () => {
    expect(resolveLocale("ja-JP")).toBe(FALLBACK_LOCALE);
    const value = t("ja-JP", "app.name");
    expect(value).toBe("Clever Inbox");
    expect(typeof value).toBe("string");
    expect(value).not.toBeUndefined();
  });
});