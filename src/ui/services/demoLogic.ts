import { MAX_TAGS_PER_EMAIL } from "../../index";

type DemoCategory = "course" | "rental" | "internship" | "bills" | "poster" | "exam" | "other";

interface CatalogRule {
  id: string;
  name: string;
  override_spam: boolean;
  match_hint: string;
}

interface DemoExtraction {
  title: string;
  summary: string;
  reason: string;
  deadline: string | null;
  action_url: string | null;
  fields: Record<string, string>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseCatalog(system: string): CatalogRule[] {
  const raw = /Enabled rules catalog:\s*(\[[^\n]*\])/.exec(system)?.[1];
  if (raw === undefined) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const rules: CatalogRule[] = [];
    for (const entry of parsed) {
      if (!isRecord(entry) || typeof entry["id"] !== "string") continue;
      rules.push({
        id: entry["id"],
        name: typeof entry["name"] === "string" ? entry["name"] : "",
        override_spam: entry["override_spam"] === true,
        match_hint: typeof entry["match_hint"] === "string" ? entry["match_hint"] : "",
      });
    }
    return rules;
  } catch {
    return [];
  }
}

function detectCategory(text: string): DemoCategory {
  const body = text.toLowerCase();
  if (body.includes("query code") || body.includes("final assessment")) return "exam";
  if (body.includes("comp9417") || body.includes("homework")) return "course";
  if (body.includes("rental") || body.includes("anzac parade")) return "rental";
  if (body.includes("tum-reg") || body.includes("rückmeldung") || body.includes("rueckmeldung") || body.includes("immatrikulation") || body.includes("invoice") || body.includes("electricity bill") || body.includes("bill-2026")) return "bills";
  if (body.includes("hackathon") || body.includes("黑客松") || body.includes("poster")) return "poster";
  if (body.includes("career") || body.includes("workshop") || body.includes("digest") || body.includes("grant-writing") || body.includes("internship") || body.includes("novatech")) return "internship";
  return "other";
}

const PREFERRED_RULE: Record<DemoCategory, string | null> = {
  course: "rule_course_hw",
  rental: "rule_rental",
  internship: "rule_internship",
  bills: "rule_bills_otp",
  poster: null,
  exam: "rule_exam_ddl",
  other: null,
};

function matchRule(category: DemoCategory, catalog: readonly CatalogRule[]): CatalogRule | undefined {
  const preferred = PREFERRED_RULE[category];
  if (preferred !== null) {
    const exact = catalog.find((rule) => rule.id === preferred);
    if (exact !== undefined) return exact;
    if (catalog.length === 0) return { id: preferred, name: "", override_spam: false, match_hint: "" };
    return undefined;
  }
  const pattern = category === "poster" ? /poster|hackathon/i : /general|other|misc/i;
  return catalog.find((rule) => pattern.test(`${rule.name} ${rule.match_hint}`));
}

const TITLES: Record<DemoCategory, string> = {
  course: "COMP9417 Homework 1",
  rental: "Rental alert: 18 Anzac Parade",
  internship: "UNSW Weekly Digest: Career Fair",
  bills: "TUM Re-registration Notice",
  poster: "2026 Hackathon Poster",
  exam: "COMP9417 Final Assessment Query Code",
  other: "Message",
};

const SCORES: Record<DemoCategory, number> = { course: 9, rental: 6, internship: 7, bills: 8, poster: 6, exam: 9, other: 5 };

function tier1(system: string, user: string): string {
  const category = detectCategory(user);
  const rule = matchRule(category, parseCatalog(system));
  const spam = (category === "rental" || category === "internship") && rule?.override_spam === true;
  return JSON.stringify({
    is_pure_spam: spam,
    atomic_events: [
      {
        temp_title: TITLES[category],
        excerpt: TITLES[category],
        importance_score: SCORES[category],
        matched_rule_id: rule?.id ?? null,
        link_keys: category === "other" ? [] : ["LINK_1"],
      },
    ],
  });
}

function ruleCategory(system: string): DemoCategory | undefined {
  const id = /Matched rule: [^(]*\((rule_[a-z0-9_]+)\)/i.exec(system)?.[1];
  if (id === "rule_course_hw") return "course";
  if (id === "rule_rental") return "rental";
  if (id === "rule_internship") return "internship";
  if (id === "rule_bills_otp") return "bills";
  if (id === "rule_exam_ddl") return "exam";
  return undefined;
}

function extraction(category: DemoCategory, zh: boolean): DemoExtraction {
  switch (category) {
    case "exam":
      return {
        title: zh ? "COMP9417 期末评估查询码" : "COMP9417 Final Assessment Query Code",
        summary: zh ? "COMP9417 期末评估查询码 EXAM-2027-5591 已验证，截止时间 2026-12-18 23:59 AEDT。" : "COMP9417 final assessment query code EXAM-2027-5591 is verified with deadline 2026-12-18 23:59 AEDT.",
        reason: zh ? "期末评估查询码需要精确核验。" : "Final assessment query code requires exact verification.",
        deadline: "2026-12-18 23:59 AEDT",
        action_url: "LINK_1",
        fields: { course_code: "COMP9417", query_code: "EXAM-2027-5591", deadline_text: "2026-12-18 23:59 AEDT", exam_url: "LINK_1" },
      };
    case "course":
      return {
        title: zh ? "COMP9417 作业 1" : "COMP9417 Homework 1",
        summary: zh ? "COMP9417 机器学习作业 1 已发布，请通过 Moodle 提交。" : "Homework 1 for COMP9417 Machine Learning is available for submission on Moodle.",
        reason: zh ? "检测到作业发布与明确的提交截止时间。" : "An assignment release with a clear submission deadline.",
        deadline: "2026-04-15 23:59 AEST",
        action_url: "LINK_1",
        fields: { course_code: "COMP9417", assignment_code: "HW-2026-8841", deadline_text: "2026-04-15 23:59 AEST", submit_url: "LINK_1" },
      };
    case "rental":
      return {
        title: zh ? "看房机会：18 Anzac Parade" : "Rental viewing: 18 Anzac Parade",
        summary: zh ? "Kensington 两房两卫公寓，周租 $780，可预约看房。" : "Two-bedroom Kensington apartment at $780 per week with inspection booking.",
        reason: zh ? "符合租房关注条件，即使属于推广也会保留。" : "Matches the rental interest and is kept even though it looks promotional.",
        deadline: null,
        action_url: "LINK_1",
        fields: { address: "12 Barker St, Kensington NSW 2033", rent: "$720/week", distance: "900 m to UNSW", utilities: "Water included; electricity extra", available: "2026-12-12", inspection_url: "LINK_1" },
      };
    case "internship":
      return {
        title: zh ? "招聘会与工作坊汇总" : "Career Fair and Workshops",
        summary: zh ? "本周简报包含招聘会、图书馆维护与研究工作坊信息。" : "This week's digest covers the career fair, library maintenance, and a research workshop.",
        reason: zh ? "包含实习与活动机会，值得关注。" : "Contains career and event opportunities worth tracking.",
        deadline: "17 March 2026",
        action_url: "LINK_1",
        fields: { company: "NovaTech Australia", role: "Software Engineering Intern", stage: "Applied", deadline: "2026-10-14 23:59 AEDT", salary: "", location: "Sydney, NSW", next_action: "Wait for the online assessment invitation." },
      };
    case "bills":
      return {
        title: zh ? "TUM 夏季学期注册" : "TUM Summer Semester Re-registration",
        summary: zh ? "请在 2026 年 5 月 15 日前完成注册缴费。" : "Please complete the re-registration payment by 15 May 2026.",
        reason: zh ? "官方注册通知，包含参考号与缴费截止日期。" : "Official registration notice with a reference number and payment deadline.",
        deadline: "15.05.2026",
        action_url: "LINK_1",
        fields: { reference: "BILL-2026-1188", due_date: "2026-12-10", amount: "AUD 248.60", otp_or_ref: "839204", portal_url: "LINK_1" },
      };
    case "poster":
      return {
        title: zh ? "2026 智创黑客松" : "2026 Hackathon",
        summary: zh ? "黑客松海报信息已识别，包含日期、地点与报名链接。" : "Poster details recognized with date, venue, and registration link.",
        reason: zh ? "图片中的活动信息已转写。" : "Event details were transcribed from the image.",
        deadline: "2026-03-20",
        action_url: "https://hackathon.unsw.club/register",
        fields: { event_name: "2026 智创黑客松", date: "2026-03-20", venue: "UNSW Roundhouse", register_url: "https://hackathon.unsw.club/register" },
      };
    default:
      return {
        title: zh ? "邮件摘要" : "Message summary",
        summary: zh ? "已整理该邮件的主要信息。" : "The main details of this message were organized.",
        reason: zh ? "常规信息提取。" : "Routine detail extraction.",
        deadline: null,
        action_url: null,
        fields: {},
      };
  }
}

interface DataRepairDigest {
  emailId: string;
  items: readonly unknown[];
  matchedRule: { custom_fields: readonly unknown[] } | null;
}

function parseDataRepairDigests(user: string): DataRepairDigest[] {
  const start = user.indexOf("{");
  const end = user.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      const parsed: unknown = JSON.parse(user.slice(start, end + 1));
      if (isRecord(parsed) && Array.isArray(parsed["emails"])) {
        const digests: DataRepairDigest[] = [];
        for (const entry of parsed["emails"]) {
          if (!isRecord(entry) || typeof entry["emailId"] !== "string") continue;
          const items = Array.isArray(entry["items"]) ? entry["items"] : [];
          const rawRule = entry["matchedRule"];
          const rule = isRecord(rawRule)
            ? { custom_fields: Array.isArray(rawRule["custom_fields"]) ? rawRule["custom_fields"] : [] }
            : null;
          digests.push({ emailId: entry["emailId"], items, matchedRule: rule });
        }
        return digests;
      }
    } catch {
      return parseDigestIdsByScan(user);
    }
  }
  return parseDigestIdsByScan(user);
}

function parseDigestIdsByScan(user: string): DataRepairDigest[] {
  const ids = new Set<string>();
  for (const match of user.matchAll(/"(?:emailId|email_id)"\s*:\s*"([^"]+)"/g)) {
    const id = match[1];
    if (id !== undefined) ids.add(id);
  }
  return [...ids].map((id) => ({ emailId: id, items: [], matchedRule: null }));
}

function summaryOf(value: unknown): string {
  if (!isRecord(value)) return "";
  return typeof value["summary"] === "string" ? value["summary"] : "";
}

function passesLayer1(digest: DataRepairDigest): boolean {
  const summaries = digest.items.map(summaryOf).filter((summary) => summary.trim().length > 0);
  return !summaries.some((summary) =>
    summary.trim().startsWith("\u8FD9\u662F\u4E00\u5C01") || /^this email is about/i.test(summary.trim()));
}

function isBlankValue(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === "string") return value.trim().length === 0;
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

function passesLayer2(digest: DataRepairDigest): boolean {
  const requiredKeys: string[] = [];
  for (const field of digest.matchedRule?.custom_fields ?? []) {
    if (!isRecord(field) || field["required"] !== true || typeof field["key"] !== "string") continue;
    if (field["key"].trim().length > 0) requiredKeys.push(field["key"]);
  }
  let tagCount = 0;
  for (const item of digest.items) {
    if (!isRecord(item)) continue;
    if (Array.isArray(item["tags"])) tagCount += item["tags"].length;
    const fields = isRecord(item["fields"]) ? item["fields"] : {};
    for (const key of requiredKeys) {
      if (isBlankValue(fields[key])) return false;
    }
  }
  return tagCount <= MAX_TAGS_PER_EMAIL;
}

function buildDataRepairCompletion(system: string, user: string): string | null {
  const layer1 = system.includes("[DATA_REPAIR_LAYER1_AUDIT]");
  const layer2 = system.includes("[DATA_REPAIR_LAYER2_AUDIT]");
  if (!layer1 && !layer2) return null;
  const digests = parseDataRepairDigests(user);
  if (layer1) {
    return JSON.stringify({
      verdicts: digests.map((digest) => ({ email_id: digest.emailId, pass_stage1: passesLayer1(digest) })),
    });
  }
  return JSON.stringify({
    verdicts: digests.map((digest) => ({ email_id: digest.emailId, pass_stage2: passesLayer2(digest) })),
  });
}

function wantsChinese(system: string): boolean {
  return /Output language:\s*zh|report in\s+zh/i.test(system);
}

function tier3(system: string): string {
  if (wantsChinese(system)) {
    return [
      "# 今日简报",
      "## 高优先级",
      "- COMP9417 作业 1 将于 2026-04-15 23:59 AEST 截止，请尽快提交。",
      "- TUM 夏季学期注册缴费截止 2026-05-15，参考号 TUM-REG-2026-4410。",
      "## 需要留意",
      "- 租房看房机会：18 Anzac Parade, Kensington NSW 2033，$780/周。",
      "- 招聘会与研究工作坊信息已整理，可按需报名。",
      "## 建议",
      "- 先完成作业提交，再处理注册缴费与看房预约。",
    ].join("\n");
  }
  return [
    "# Today's Briefing",
    "## High Priority",
    "- COMP9417 Homework 1 is due 2026-04-15 23:59 AEST; submit soon.",
    "- TUM summer semester payment is due 2026-05-15; reference TUM-REG-2026-4410.",
    "## Worth Noting",
    "- Rental viewing: 18 Anzac Parade, Kensington NSW 2033 at $780/week.",
    "- Career fair and research workshop details are ready for review.",
    "## Suggested Next Steps",
    "- Submit the assignment first, then handle the registration payment and inspection booking.",
  ].join("\n");
}

function categoryFromRuleId(ruleId: string): DemoCategory | undefined {
  if (ruleId === "rule_course_hw") return "course";
  if (ruleId === "rule_rental") return "rental";
  if (ruleId === "rule_internship") return "internship";
  if (ruleId === "rule_bills_otp") return "bills";
  if (ruleId === "rule_exam_ddl") return "exam";
  return undefined;
}

interface DemoTier1BatchBlock { emailId: string; body: string; }

function parseTier1BatchBlocks(user: string): DemoTier1BatchBlock[] {
  const blocks: DemoTier1BatchBlock[] = [];
  const pattern = /=== \[EMAIL #\d+ \| email_id: ([^|\]\n]+)[^\n]*\] ===([\s\S]*?)(?:=== \[END EMAIL[^\n]*===)/g;
  for (const match of user.matchAll(pattern)) {
    const emailId = match[1]?.trim() ?? "";
    if (emailId.length === 0) continue;
    blocks.push({ emailId, body: match[2] ?? "" });
  }
  return blocks;
}

function tier1Batch(system: string, user: string): string {
  const catalog = parseCatalog(system);
  const results = parseTier1BatchBlocks(user).map((block) => {
    const category = detectCategory(block.body);
    const rule = matchRule(category, catalog);
    const spam = (category === "rental" || category === "internship") && rule?.override_spam === true;
    return {
      email_id: block.emailId,
      is_pure_spam: spam,
      atomic_events: [{
        temp_title: TITLES[category],
        excerpt: TITLES[category],
        importance_score: SCORES[category],
        matched_rule_id: rule?.id ?? null,
        link_keys: category === "other" ? [] : ["LINK_1"],
      }],
    };
  });
  return JSON.stringify({ results });
}

interface DemoTier2BatchBlock { itemKey: string; emailId: string; ruleId: string | null; body: string; }

function parseTier2BatchBlocks(user: string): DemoTier2BatchBlock[] {
  const blocks: DemoTier2BatchBlock[] = [];
  const pattern = /=== \[ITEM #\d+ \| item_key: ([^|\]\n]+) \| email_id: ([^|\]\n]+) \| matched_rule_id: ([^|\]\n]+)[^\n]*\] ===([\s\S]*?)(?:=== \[END ITEM[^\n]*===)/g;
  for (const match of user.matchAll(pattern)) {
    const itemKey = match[1]?.trim() ?? "";
    const emailId = match[2]?.trim() ?? "";
    const rawRule = match[3]?.trim() ?? "";
    if (itemKey.length === 0) continue;
    blocks.push({ itemKey, emailId, ruleId: rawRule === "none" || rawRule.length === 0 ? null : rawRule, body: match[4] ?? "" });
  }
  return blocks;
}

function tier2Batch(system: string, user: string): string {
  const zh = wantsChinese(system);
  const results = parseTier2BatchBlocks(user).map((block) => {
    const category = (block.ruleId === null ? undefined : categoryFromRuleId(block.ruleId)) ?? detectCategory(block.body);
    return { item_key: block.itemKey, ...extraction(category, zh) };
  });
  return JSON.stringify({ results });
}

export function buildDemoCompletion(system: string, user: string): string {
  if (/^Reply with OK\.?$/i.test(user.trim())) return "OK";
  const dataRepair = buildDataRepairCompletion(system, user);
  if (dataRepair !== null) return dataRepair;
  if (/vision transcription assistant/i.test(system) || /Transcribe ALL visible text/i.test(user)) {
    return "2026 智创黑客松 / Hackathon Poster\nDate: 2026-03-20\nVenue: UNSW Roundhouse\nRegister: https://hackathon.unsw.club/register";
  }
  if (system.includes("[STAGE1_MICRO_BATCH]")) return tier1Batch(system, user);
  if (system.includes("[STAGE2_MICRO_BATCH]")) return tier2Batch(system, user);
  if (system.includes("Tier 1 catalog router")) return tier1(system, user);
  if (system.includes("Tier 2 field extractor")) return JSON.stringify(extraction(ruleCategory(system) ?? detectCategory(user), wantsChinese(system)));
  if (system.includes("Tier 3 executive report writer")) return tier3(system);
  return "OK";
}