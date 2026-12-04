import { describe, expect, it } from "vitest";
import type { ExtractedItem, StoredEmail } from "../src/index";
import { analyzeRulePatch, buildRulePatchScopeOptions } from "../src/ui/copilot/RulePatchScopeSection";

const NOW = Date.UTC(2026, 11, 4, 12);
const DAY = 24 * 60 * 60 * 1_000;

function email(id: string, ageDays: number): StoredEmail {
  return {
    id,
    accountId: "acct",
    accountName: "Account",
    folderName: "Inbox",
    subject: id,
    sender: "sender@example.com",
    receivedAt: NOW - ageDays * DAY,
    cleanMarkdown: `Body for ${id} ${"x".repeat(400)}`,
    rawPlainText: "raw",
    linkMap: {},
    attachments: [],
    inlineImageCount: 0,
    largeImages: [],
    specialType: "normal",
    status: "tier2_done",
    syncBatchId: "batch",
    isIgnored: false,
  };
}

function item(id: string, emailId: string, ruleId: string | null, ageDays: number): ExtractedItem {
  return {
    id,
    emailId,
    ruleId,
    syncBatchId: "batch",
    receivedAt: NOW - ageDays * DAY,
    title: id,
    summary: "",
    reason: "",
    importanceScore: 5,
    fields: {},
    verifyMap: {},
    isIgnored: false,
    ext: {},
  };
}

function displayPatch() {
  return {
    patch_version: 1,
    summary: "Recolor rule",
    operations: [{ op: "update_rule", rule_id: "rule_a", changes: { name: "Renamed", color: "#2563EB" } }],
  };
}

function conditionPatch() {
  return {
    patch_version: 1,
    summary: "Change condition",
    operations: [{ op: "update_rule", rule_id: "rule_a", changes: { match_hint: "invoices" } }],
  };
}

describe("rule patch impact analysis", () => {
  it("treats name and color updates as zero-token display changes", () => {
    expect(analyzeRulePatch(displayPatch())).toEqual({ requiresRerun: false, affectedRuleIds: ["rule_a"] });
  });

  it("treats condition and extraction-field changes as requiring a rerun", () => {
    expect(analyzeRulePatch(conditionPatch()).requiresRerun).toBe(true);
    expect(analyzeRulePatch({
      operations: [{ op: "add_rule", rule: { id: "rule_new", custom_fields: [] } }],
    })).toEqual({ requiresRerun: true, affectedRuleIds: ["rule_new"] });
  });

  it("follows the operations the user actually checked", () => {
    const mixed = {
      operations: [
        { op: "update_rule", rule_id: "rule_a", changes: { color: "#000000" } },
        { op: "update_rule", rule_id: "rule_a", changes: { match_hint: "invoices" } },
      ],
    };
    expect(analyzeRulePatch(mixed, [0]).requiresRerun).toBe(false);
    expect(analyzeRulePatch(mixed, [0, 1]).requiresRerun).toBe(true);
  });
});

describe("rule patch rerun scope", () => {
  const emails = [
    email("recent", 1),
    email("old20", 20),
    email("old40", 40),
    email("locked", 1),
  ];
  const items = [
    item("i1", "recent", "rule_a", 1),
    item("i2", "recent", "rule_a", 1),
    item("i3", "old20", "rule_a", 20),
    item("i4", "old40", "rule_a", 40),
    item("i5", "locked", "rule_a", 1),
    item("i6", "recent", "rule_other", 1),
  ];
  const locked = new Set(["locked"]);

  it("counts unique matched mail, skips locked mail, and estimates tokens", () => {
    const options = buildRulePatchScopeOptions({
      patch: conditionPatch(),
      emails,
      items,
      lockedEmailIds: locked,
      nowMs: NOW,
    });
    const matched = options.find((option) => option.scope === "matched");
    expect(matched?.emailIds).toEqual(["recent", "old20", "old40"]);
    expect(matched?.count).toBe(3);
    expect(matched?.minTokens).toBeGreaterThan(0);
    expect(matched?.maxTokens).toBeGreaterThanOrEqual(matched?.minTokens ?? 0);
  });

  it("uses exact 7-day and 30-day ranges and excludes locked mail", () => {
    const options = buildRulePatchScopeOptions({
      patch: conditionPatch(),
      emails,
      items,
      lockedEmailIds: locked,
      nowMs: NOW,
    });
    const seven = options.find((option) => option.scope === "7d");
    const thirty = options.find((option) => option.scope === "30d");
    expect(seven?.emailIds).toEqual(["recent"]);
    expect(seven?.count).toBe(1);
    expect(thirty?.emailIds).toEqual(["recent", "old20"]);
    expect(thirty?.count).toBe(2);
  });

  it("reports zero matched mail for a brand-new rule", () => {
    const options = buildRulePatchScopeOptions({
      patch: { operations: [{ op: "add_rule", rule: { id: "rule_new" } }] },
      emails,
      items,
      lockedEmailIds: locked,
      nowMs: NOW,
    });
    expect(options.find((option) => option.scope === "matched")?.count).toBe(0);
  });
});
