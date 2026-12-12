import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  CleverInboxStore,
  FACTORY_STAGE_DIRECTIVES,
  MockAdapter,
  Tier2OutputSchema,
  buildOutputLanguageLock,
  buildTier1Messages,
  buildTier2Messages,
  buildTier3Messages,
  createCoreEngine,
  createDefaultConfig,
  getFactoryStageDirective,
  isStockFactoryDirective,
  sanitizeStatusLabel,
  type ChatMessage,
  type RulesConfig,
  type StoredEmail,
} from "../src/index";
import { buildDeterministicMicroSummary as buildMicro } from "../src/ui/services/microSummaryService";

const ROOT = process.cwd();
const SRC = join(ROOT, "src");

function readText(path: string): string {
  return readFileSync(path, "utf8");
}

function walk(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) files.push(...walk(full));
    else files.push(full);
  }
  return files;
}

function rel(full: string): string {
  return full.slice(ROOT.length + 1).replace(/\\/g, "/");
}

function systemOf(messages: readonly ChatMessage[]): string {
  return messages
    .filter((message) => message.role === "system")
    .map((message) => (typeof message.content === "string" ? message.content : ""))
    .join("\n");
}

function makeEmail(overrides: Partial<StoredEmail> & { id: string }): StoredEmail {
  return {
    accountId: "acc", accountName: "Acc", folderName: "Inbox",
    subject: "Subject", sender: "sender@example.com",
    receivedAt: Date.parse("2026-03-01T00:00:00Z"),
    cleanMarkdown: "Body text", rawPlainText: "Body text",
    linkMap: {}, attachments: [], inlineImageCount: 0, largeImages: [],
    specialType: "normal", status: "fetched", syncBatchId: "batch", isIgnored: false,
    ...overrides,
  };
}

const stores: CleverInboxStore[] = [];
afterEach(async () => {
  for (const store of stores.splice(0)) await store.delete();
});

const config: RulesConfig = {
  ...createDefaultConfig({ uiLocale: "zh-CN" }),
  global: {
    ...createDefaultConfig({ uiLocale: "zh-CN" }).global,
    output_language: "zh-CN",
    timezone: "Asia/Shanghai",
    user_context: "Prefer concise deadlines.",
  },
};

describe("Phase 5.6 Milestone 2 static backup isolation", () => {
  const srcFiles = walk(SRC);

  it("never references the raw backup filename anywhere under src", () => {
    const offenders = srcFiles.filter((file) => readText(file).includes("factory-prompts.backup.md"));
    expect(offenders.map(rel)).toEqual([]);
  });

  it("never imports, fetches, or reads the readonly backup page from src", () => {
    const codeReference = /(?:import[^\n]*|fetch\s*\([^\n]*|XMLHttpRequest[^\n]*|readFile(?:Sync)?\s*\([^\n]*)readonly-factory-backup\.html/;
    const offenders = srcFiles.filter((file) => codeReference.test(readText(file)));
    expect(offenders.map(rel)).toEqual([]);
  });

  it("ships a complete bilingual raw backup and a static UTF-8 viewer", () => {
    const markdownPath = join(ROOT, "public", "prompts", "factory-prompts.backup.md");
    const htmlPath = join(ROOT, "public", "prompts", "readonly-factory-backup.html");
    const markdown = readText(markdownPath);
    expect(markdown).toContain("简体中文 (zh-CN)");
    expect(markdown).toContain("English (en-US)");
    expect(markdown).toContain("stage1_screening");
    expect(markdown).toContain("stage2_extraction");
    expect(markdown).toContain("stage3_briefing");
    expect(markdown).toContain("mostly_done");
    expect(markdown).toContain("BLUF");
    const html = readText(htmlPath);
    expect(html).toContain('<meta charset="utf-8">');
    expect(html).toContain('href="./factory-prompts.backup.md"');
    expect(html.toLowerCase()).not.toContain("<script");
    expect(html).toContain("只读");
    expect(html).toContain("Read-Only");
  });

  it("renders only a native anchor link to the readonly viewer", () => {
    const section = readText(join(SRC, "ui", "components", "PromptPolicySection.tsx"));
    expect(section).toContain('data-testid="prompt-readonly-backup-link"');
    expect(section).toContain('target="_blank"');
    expect(section).toContain('rel="noopener noreferrer"');
    expect(section).toContain("./prompts/readonly-factory-backup.html");
  });
});

describe("Phase 5.6 language-switching linkage", () => {
  it("switches untouched defaults with output language while preserving customized directives", async () => {
    const store = new CleverInboxStore("Phase56Milestone2Language");
    stores.push(store);
    const base = await store.getConfig("en-US");
    await store.resetPromptPolicy("stage1_screening", "default");
    await store.savePromptPolicy("stage2_extraction", "USER-CUSTOMIZED-EXTRACTION", "manual");

    const enPolicies = await store.listPromptPolicies();
    expect(enPolicies.stage1_screening.directive).toBe(FACTORY_STAGE_DIRECTIVES["en-US"].stage1_screening);
    expect(isStockFactoryDirective("stage1_screening", enPolicies.stage1_screening.directive)).toBe(true);

    const next: RulesConfig = {
      ...base,
      global: { ...base.global, output_language: "zh-CN" },
    };
    await store.saveConfigWithSnapshot(next, "switch output language");

    const zhPolicies = await store.listPromptPolicies();
    expect(zhPolicies.stage1_screening.directive).toBe(FACTORY_STAGE_DIRECTIVES["zh-CN"].stage1_screening);
    expect(zhPolicies.stage3_briefing.directive).toBe(FACTORY_STAGE_DIRECTIVES["zh-CN"].stage3_briefing);
    expect(zhPolicies.stage2_extraction.directive).toBe("USER-CUSTOMIZED-EXTRACTION");
    const storedDefault = await store.prompt_policies.get("stage1_screening");
    expect(storedDefault?.source).toBe("default");
    expect(storedDefault?.directive).toBe(FACTORY_STAGE_DIRECTIVES["zh-CN"].stage1_screening);
    const storedCustom = await store.prompt_policies.get("stage2_extraction");
    expect(storedCustom?.directive).toBe("USER-CUSTOMIZED-EXTRACTION");
  });
});

describe("Phase 5.6 runtime variable injection and language lock", () => {
  const email = makeEmail({ id: "vars-mail", receivedAt: Date.parse("2026-03-01T00:00:00Z") });
  const nowIso = "2026-03-01T00:10:00Z";
  const normalizedNow = new Date(nowIso).toISOString();
  const event = { temp_title: "T", excerpt: "E", importance_score: 8, matched_rule_id: null, link_keys: [] };

  it("injects all seven variables into Stage 1 and locks the output language at the tail", () => {
    const customDirective = "lang={{output_language}} now={{current_time}} tz={{timezone}} recv={{email_received_at}} age={{email_age_minutes}} ctx={{user_context}} chains={{active_event_chains}}";
    const system = systemOf(buildTier1Messages(email, config, {
      directive: customDirective,
      nowIso,
      activeEventChains: "chain-alpha",
    }));
    expect(system).toContain("lang=zh-CN");
    expect(system).toContain(`now=${normalizedNow}`);
    expect(system).toContain("tz=Asia/Shanghai");
    expect(system).toContain("recv=2026-03-01T00:00:00.000Z");
    expect(system).toContain("age=10");
    expect(system).toContain("ctx=Prefer concise deadlines.");
    expect(system).toContain("chains=chain-alpha");
    expect(system).not.toContain("{{");
    expect(system).toContain("Email age (minutes): 10");
    expect(system).toContain("Active event chains: chain-alpha");
    expect(system.trimEnd().endsWith(buildOutputLanguageLock("zh-CN"))).toBe(true);
    expect(system).toContain("Preserve ONLY these tokens");
  });

  it("injects runtime age and chain context into Stage 2 and Stage 3", () => {
    const tier2 = systemOf(buildTier2Messages(email, event, undefined, config, nowIso, {
      activeEventChains: "chain-beta",
    }));
    expect(tier2).toContain("Email age (minutes): 10");
    expect(tier2).toContain("Active event chains: chain-beta");
    expect(tier2.trimEnd().endsWith(buildOutputLanguageLock("zh-CN"))).toBe(true);

    const tier3 = systemOf(buildTier3Messages("[]", config, {
      truncatedCount: 0,
      nowIso,
      activeEventChains: "chain-gamma",
    }));
    expect(tier3).toContain(`Current time: ${normalizedNow}`);
    expect(tier3).toContain("Active event chains: chain-gamma");
    expect(tier3.trimEnd().endsWith(buildOutputLanguageLock("zh-CN"))).toBe(true);
  });
});

describe("Phase 5.6 factory prompt rules and schema", () => {
  it("encodes BLUF, scenario rules, event stages, and no-table briefing rules in both locales", () => {
    for (const locale of ["zh-CN", "en-US"] as const) {
      const stage1 = getFactoryStageDirective("stage1_screening", locale);
      expect(stage1).toContain("BLUF");
      expect(stage1).toContain("这是一封由物业经理发来的关于 A 栋电梯出现故障的通知邮件");
      expect(stage1).toContain("A栋电梯故障停运，预计明天修好。");
      expect(stage1).toMatch(/验证码|Verification Codes/);
      const stage2 = getFactoryStageDirective("stage2_extraction", locale);
      expect(stage2).toContain("mostly_done");
      expect(stage2).toContain("completed");
      expect(stage2).toContain("topic_key");
      const stage3 = getFactoryStageDirective("stage3_briefing", locale);
      expect(stage3).toMatch(/Markdown 表格|Markdown tables/);
      expect(stage3).toContain("topic_key");
    }
  });

  it("sanitizes status labels to crisp localized bounds", () => {
    expect(sanitizeStatusLabel("已修好降速", "mostly_done", "zh-CN")).toBe("已修好降速");
    expect(sanitizeStatusLabel("这是一个特别特别长的状态标签超过七个字", "mostly_done", "zh-CN")).toBe("基本办结");
    expect(sanitizeStatusLabel(null, "urgent", "zh-CN")).toBe("紧急待处理");
    expect(sanitizeStatusLabel("In Repair", "mostly_done", "en-US")).toBe("In Repair");
    expect(sanitizeStatusLabel("Elevator is currently running at reduced speed", "mostly_done", "en-US")).toBe("Mostly Done");
    expect(sanitizeStatusLabel("  ", "completed", "en-US")).toBe("Completed");
  });

  it("parses event-chain fields backward compatibly and tolerates malformed optional stages", () => {
    const full = Tier2OutputSchema.parse({
      title: "Elevator", summary: "Repair update", reason: "Status changed",
      topic_key: "elevator-b", chain_title: "Elevator B", canonical_stage: "mostly_done",
      status_label: "In Repair", residual_note: "Reduced speed",
    });
    expect(full.topic_key).toBe("elevator-b");
    expect(full.canonical_stage).toBe("mostly_done");
    expect(full.residual_note).toBe("Reduced speed");
    const legacy = Tier2OutputSchema.parse({ title: "t", summary: "s", reason: "r" });
    expect(legacy.topic_key).toBeUndefined();
    expect(legacy.status_label).toBeUndefined();
    const malformed = Tier2OutputSchema.parse({ title: "t", summary: "s", reason: "r", canonical_stage: "unknown" });
    expect(malformed.canonical_stage).toBeNull();
  });

  it("persists event-chain fields into item.ext during the real runner", async () => {
    const store = new CleverInboxStore("Phase56Milestone2Runner");
    stores.push(store);
    await store.saveSecret({ slot: "tier1", baseUrl: "https://llm.test/v1", apiKey: "sk-test", model: "test-model" });
    const mail = makeEmail({ id: "runner-mail", subject: "Elevator B update", sender: "manager@building.local", cleanMarkdown: "Elevator B is working but running slower." });
    await store.emails.put(mail);
    const fetchImpl: typeof fetch = async (_input, init) => {
      const raw = typeof init?.body === "string" ? init.body : "";
      let content = "OK";
      const parsed: unknown = JSON.parse(raw);
      const messages = typeof parsed === "object" && parsed !== null && Array.isArray((parsed as { messages?: unknown }).messages)
        ? (parsed as { messages: unknown[] }).messages
        : [];
      const system = messages
        .map((message) => (typeof message === "object" && message !== null && "content" in message && typeof (message as { content?: unknown }).content === "string" ? (message as { content: string }).content : ""))
        .join("\n");
      if (system.includes("Tier 1 catalog router")) {
        content = JSON.stringify({ is_pure_spam: false, atomic_events: [{ temp_title: "Elevator repaired", excerpt: "Elevator B repaired, now slower.", importance_score: 9, matched_rule_id: null, link_keys: [] }] });
      } else if (system.includes("Tier 2 field extractor")) {
        content = JSON.stringify({
          title: "Elevator B repaired", summary: "Elevator B runs at reduced speed.", reason: "Residual restriction.",
          deadline: null, action_url: null, fields: {}, tags: ["Elevator", "Repair"],
          topic_key: "elevator-b", chain_title: "Elevator B recovery", canonical_stage: "mostly_done",
          status_label: "In Repair", residual_note: "Runs at reduced speed",
        });
      }
      return { status: 200, ok: true, text: async () => JSON.stringify({ choices: [{ message: { content } }] }) } as Response;
    };
    const engine = createCoreEngine({
      store,
      adapter: new MockAdapter([]),
      initialLocale: "en-US",
      llmOptions: { fetchImpl },
    });
    await engine.rerunAI([mail.id]);
    const items = await store.items.where("emailId").equals(mail.id).toArray();
    expect(items).toHaveLength(1);
    expect(items[0]?.ext["topic_key"]).toBe("elevator-b");
    expect(items[0]?.ext["chain_title"]).toBe("Elevator B recovery");
    expect(items[0]?.ext["canonical_stage"]).toBe("mostly_done");
    expect(items[0]?.ext["status_label"]).toBe("In Repair");
    expect(items[0]?.ext["residual_note"]).toBe("Runs at reduced speed");
  });
});

describe("Phase 5.6 cross-language micro summaries", () => {
  it("builds a Chinese summary from an all-English bill without dumping English prose", () => {
    const email = makeEmail({
      id: "cross-bill",
      subject: "Your Origin Energy bill is ready",
      sender: "Origin Energy <billing@originenergy.com.au>",
      cleanMarkdown: "Your bill of $128.50 is due on 20 March. Please make a manual payment before the due date.",
    });
    const result = buildMicro(email, undefined, "en-US", undefined, "zh-CN");
    expect(result.summary).toMatch(/[\u4e00-\u9fff]/);
    expect(result.summary).toContain("Origin Energy");
    expect(result.summary).toContain("$128.50");
    expect(result.summary).toContain("账单");
    expect(result.summary).not.toContain("Please make a manual payment");
    expect(result.summary).not.toContain("Your bill of");
  });

  it("preserves course codes in a Chinese forum summary", () => {
    const email = makeEmail({
      id: "cross-forum",
      subject: "COMP2521 new discussion post",
      sender: "COMP2521 Teaching <noreply@unsw.edu.au>",
      cleanMarkdown: "A new discussion post is available. Students can reply on the forum this week.",
    });
    const result = buildMicro(email, undefined, "en-US", undefined, "zh-CN");
    expect(result.summary).toContain("COMP2521");
    expect(result.summary).toContain("课程论坛");
    expect(result.summary).not.toContain("A new discussion post");
  });

  it("produces an English structured fallback for pure Chinese prose", () => {
    const email = makeEmail({
      id: "cross-cn",
      subject: "物业通知",
      sender: "物业中心 <service@building.local>",
      cleanMarkdown: "本邮件通知您，A 栋电梯出现故障，预计明天修复。请住户注意安全。",
    });
    const result = buildMicro(email, undefined, "en-US", undefined, "en-US");
    expect(result.summary).not.toContain("本邮件通知您");
    expect(result.summary).toContain("campus notice");
    expect(result.summary.length).toBeGreaterThan(0);
  });
});
