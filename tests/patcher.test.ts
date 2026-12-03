import { afterEach, describe, expect, it } from "vitest";
import { CleverInboxStore } from "../src/core/store";
import {
  PatchValidationError, applyPatch, buildExternalAIPack, validateAndDiffPatch,
} from "../src/core/patcher";
import {
  RulesConfigSchema, type ConfigPatch, type Rule, type RulesConfig, type SlotName,
} from "../src/types/config";
import { createDefaultConfig } from "../src/presets/defaultRules";
import { t } from "../src/i18n";

let dbCounter = 0;
const openStores: CleverInboxStore[] = [];

function createStore(): CleverInboxStore {
  dbCounter += 1;
  const store = new CleverInboxStore(`CleverInboxPatcher-${dbCounter}`);
  openStores.push(store);
  return store;
}

afterEach(async () => {
  for (const store of openStores.splice(0)) await store.delete();
});

function sampleRule(id: string, name: string, overrideSpam = false): Rule {
  return {
    id, name, enabled: true, override_spam: overrideSpam, priority: "medium",
    match_hint: `${name} emails`, display_mode: "alert_card", custom_fields: [], color: "#2563EB",
  };
}

function sampleRules(): Rule[] {
  return [
    sampleRule("rule_course_hw", "Course & Homework"),
    sampleRule("rule_rental", "Rental Listings", true),
    sampleRule("rule_internship", "Internships & Career", true),
    sampleRule("rule_bills_otp", "Bills & Security OTP"),
  ];
}

function presetConfig(): RulesConfig {
  return { ...createDefaultConfig({ uiLocale: "en-US" }), rules: sampleRules() };
}

async function seedConfig(store: CleverInboxStore): Promise<void> {
  await store.config.put({ key: "active", config: presetConfig(), updatedAt: Date.now() });
}

function addedRule(): Rule {
  return {
    id: "rule_extra", name: "Newsletter Digest", enabled: true, override_spam: false,
    priority: "low", match_hint: "Newsletter roundups", display_mode: "compact_list",
    custom_fields: [{
      key: "topic", label: "Topic", type: "string",
      required: false, exact_verify: false, hint: "Main topic",
    }],
    color: "#F59E0B",
  };
}

function multiOpPatch(): ConfigPatch {
  return {
    patch_version: 1,
    summary: "Add and adjust rules",
    operations: [
      { op: "add_rule", rule: addedRule() },
      { op: "update_rule", rule_id: "rule_extra", changes: { color: "emerald", priority: "high" } },
      { op: "toggle_rule", rule_id: "rule_rental", enabled: false },
      { op: "delete_rule", rule_id: "rule_bills_otp" },
      { op: "update_global", changes: { tier2_threshold: 8, blocked_senders: ["spam.example.com"] } },
    ],
  };
}

function dirtyMarkdown(patch: ConfigPatch): string {
  const body = JSON.stringify(patch, null, 2).replace(/\n}/, ",\n}");
  return `Here is the patch:\n\n\`\`\`json\n${body}\n\`\`\``;
}

function extractSection(pack: string, heading: string): string {
  const headingIndex = pack.indexOf(heading);
  const contentStart = pack.indexOf("\n", pack.indexOf("```json", headingIndex)) + 1;
  return pack.slice(contentStart, pack.indexOf("```", contentStart)).trim();
}

describe("first-run config", () => {
  it("starts with no preset rules and honors the requested locale", () => {
    expect(createDefaultConfig({ uiLocale: "zh-CN" }).rules).toEqual([]);
    expect(createDefaultConfig({ uiLocale: "zh-CN" }).global.ui_locale).toBe("zh-CN");
    expect(createDefaultConfig({ uiLocale: "en-US" }).rules).toEqual([]);
  });
});

describe("patch operations, diffs, and selective apply", () => {
  it("applies all five operations with colors and localized diff text", () => {
    const current = presetConfig();
    const plan = validateAndDiffPatch(current, dirtyMarkdown(multiOpPatch()));
    expect(plan.diffs.map((diff) => diff.kind)).toEqual([
      "added", "modified", "toggled", "deleted", "global_changed",
    ]);
    const added = plan.diffs[0];
    expect(added?.targetId).toBe("rule_extra");
    expect((added?.after as Rule).color).toBe("#F59E0B");
    const modified = plan.diffs[1];
    expect((modified?.before as Rule).color).toBe("#F59E0B");
    expect((modified?.after as Rule).color).toBe("emerald");
    expect((modified?.after as Rule).priority).toBe("high");
    expect(plan.diffs[4]?.labelParams).toEqual({ fields: "tier2_threshold, blocked_senders" });
    expect(plan.previewConfig.global.tier2_threshold).toBe(8);
    expect(plan.previewConfig.global.blocked_senders).toEqual(["spam.example.com"]);
    expect(plan.previewConfig.rules.some((rule) => rule.id === "rule_bills_otp")).toBe(false);
    expect(plan.previewConfig.rules.some((rule) => rule.id === "rule_extra")).toBe(true);
    const localized = plan.diffs.map((diff) => t("zh-CN", diff.labelKey, diff.labelParams));
    expect(localized[0]).toContain("新增规则");
    expect(localized[0]).toContain("rule_extra");
    expect(localized[1]).toContain("修改规则");
    expect(localized[2]).toContain("切换规则状态");
    expect(localized[3]).toContain("删除规则");
    expect(localized[4]).toContain("更新全局设置");
    for (const line of localized) expect(line).not.toContain("{");
    expect(current.rules).toHaveLength(4);
  });

  it("applies only selected indices and records a rollback snapshot", async () => {
    const store = createStore();
    await seedConfig(store);
    const before = await store.getConfig();
    const result = await applyPatch(store, multiOpPatch(), [0, 2]);
    expect(result.appliedCount).toBe(2);
    const extra = result.newConfig.rules.find((rule) => rule.id === "rule_extra");
    expect(extra?.color).toBe("#F59E0B");
    expect(extra?.priority).toBe("low");
    expect(result.newConfig.rules.find((rule) => rule.id === "rule_rental")?.enabled).toBe(false);
    expect(result.newConfig.rules.some((rule) => rule.id === "rule_bills_otp")).toBe(true);
    expect(result.newConfig.global.tier2_threshold).toBe(6);
    const snapshots = await store.listSnapshots();
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]?.patchSummary).toBe("Add and adjust rules");
    expect(snapshots[0]?.config).toEqual(before);
    expect(await store.rollbackToSnapshot(result.snapshotId)).toEqual(before);
  });
});

async function expectAtomicReject(
  store: CleverInboxStore, patch: unknown, errorKey: string,
): Promise<void> {
  const before = await store.getConfig();
  const snapshotsBefore = (await store.listSnapshots()).length;
  let caught: unknown;
  try {
    await applyPatch(store, patch);
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(PatchValidationError);
  expect((caught as PatchValidationError).errorKey).toBe(errorKey);
  expect(await store.getConfig()).toEqual(before);
  expect((await store.listSnapshots()).length).toBe(snapshotsBefore);
}

describe("invalid patches are rejected atomically", () => {
  it("rejects bad JSON, bad schema, out-of-range values, duplicates, and missing rules", async () => {
    const store = createStore();
    await seedConfig(store);
    const existingRule = (await store.getConfig()).rules[0];
    if (!existingRule) throw new Error("expected a preset rule");
    await expectAtomicReject(store, "this is not json", "patch.error.invalid_json");
    await expectAtomicReject(store,
      { patch_version: 2, summary: "bad", operations: [] }, "patch.error.schema_invalid");
    await expectAtomicReject(store,
      { patch_version: 1, summary: "bad", operations: [
        { op: "update_global", changes: { tier2_threshold: 99 } },
      ] }, "patch.error.schema_invalid");
    await expectAtomicReject(store,
      { patch_version: 1, summary: "dup", operations: [{ op: "add_rule", rule: existingRule }] },
      "patch.error.duplicate_rule_id");
    await expectAtomicReject(store,
      { patch_version: 1, summary: "missing", operations: [
        { op: "delete_rule", rule_id: "rule_ghost" },
      ] }, "patch.error.rule_not_found");
  });
});

describe("buildExternalAIPack physical secret isolation", () => {
  it("never leaks secrets, gateway URLs, or rogue runtime properties", async () => {
    const store = createStore();
    await seedConfig(store);
    const slots: readonly SlotName[] = [
      "tier1", "tier2", "tier3", "vision", "table_organize", "rule_plan", "config_optimize", "chat",
    ];
    const canaries = [
      "sk-SECRET-CANARY-ALPHA-9001", "sk-SECRET-CANARY-ALPHA-9002", "sk-SECRET-CANARY-ALPHA-9003",
      "sk-SECRET-CANARY-ALPHA-9004", "sk-SECRET-CANARY-ALPHA-9005", "sk-SECRET-CANARY-ALPHA-9006",
      "sk-SECRET-CANARY-ALPHA-9007", "sk-SECRET-CANARY-CHAT-9008",
    ];
    const gateway = "https://private-gateway.internal.corp/v1";
    const rogue = "sk-ROGUE-PROPERTY-9999";
    for (let i = 0; i < slots.length; i += 1) {
      const slot = slots[i];
      const apiKey = canaries[i];
      if (!slot || !apiKey) throw new Error("bad slot fixture");
      await store.saveSecret({ slot, baseUrl: gateway, apiKey, model: "gpt-4o-mini" });
    }
    const dirtyConfig = structuredClone(await store.getConfig());
    Reflect.set(dirtyConfig, "leakedApiKey", rogue);
    const packEn = buildExternalAIPack(dirtyConfig, "en-US");
    const packZh = buildExternalAIPack(dirtyConfig, "zh-CN");
    expect(packEn).toContain(t("en-US", "aipack.title"));
    expect(packZh).toContain(t("zh-CN", "aipack.title"));
    expect(packEn).toContain(t("en-US", "aipack.current_config_heading"));
    expect(packZh).toContain(t("zh-CN", "aipack.user_intent_heading"));
    const enConfig = extractSection(packEn, t("en-US", "aipack.current_config_heading"));
    const zhConfig = extractSection(packZh, t("zh-CN", "aipack.current_config_heading"));
    expect(RulesConfigSchema.parse(JSON.parse(enConfig)).rules).toHaveLength(4);
    expect(RulesConfigSchema.parse(JSON.parse(zhConfig)).global.ui_locale).toBe("en-US");
    for (const pack of [packEn, packZh]) {
      for (const forbidden of [...canaries, gateway, rogue]) expect(pack).not.toContain(forbidden);
    }
  });
});