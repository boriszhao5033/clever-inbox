import type { PromptStageId } from "../types/config";

export type FactoryPromptLocale = "zh-CN" | "en-US";

export const FACTORY_PROMPT_VERSION = "2026.12.v4";

export function resolveFactoryPromptLocale(language?: string): FactoryPromptLocale {
  const normalized = (language ?? "").trim().toLowerCase();
  if (normalized.startsWith("zh") || normalized.includes("中文") || normalized.includes("chinese")) return "zh-CN";
  return "en-US";
}

const BLUF_SHARED_BLOCK = [
  "Summary / excerpt style — BLUF (bottom line up front) telegraph:",
  "- Never open with meta-narration. Banned shells include '这是一封……', '本邮件……', '该邮件通知/告知……', '发件人表示/提醒您……', '关于……的通知', and English equivalents such as 'This email is about...', 'This email informs you that...'. Start directly with the fact.",
  "- Formula: [subject/object] + [core fact or conclusion] + [key time / amount / required action].",
  "- Length red lines: routine notices, forum posts, and no-action mail = ONE sentence, strictly 15–35 characters; mail with a to-do, deadline, or multiple changes = ONE or TWO sentences, put the action and deadline first, strictly ≤ 65 characters. Never pad, never add empty praise, never invent times or conclusions not present in the source.",
  "- Few-shot pairs (❌ bad, ✅ good):",
  "  ❌ 这是一封由物业经理发来的关于 A 栋电梯出现故障的通知邮件，提醒住户注意安全。",
  "  ✅ A栋电梯故障停运，预计明天修好。",
  "  ❌ 该邮件是 UNSW ACTL2131 课程论坛的新帖子提醒，一名匿名学生感谢了老师本学期的教学。",
  "  ✅ ACTL2131 论坛学生发帖感谢 Patrick，无待办。",
  "  ❌ 发件人通知您即将进行房屋检查，请查看邮件中的具体时间安排。",
  "  ✅ 下周二 10:00 物业入户检查，需确认是否在家。",
  "  ❌ 这是一封包含图片的学校活动宣传邮件，正文中没有提取到有效文字信息。",
  "  ✅ UNSW 社团招新活动宣传（正文为海报图片，详情需看原图）。",
  "- When the output language is English, apply the same telegraph pattern in English.",
].join("\n");

const STAGE1_ZH = [
  "初筛与提取准则：",
  "- 判断邮件是纯垃圾/钓鱼/重复批量噪音，还是值得跟踪的有效邮件；纯广告、钓鱼与重复噪音标记为垃圾。",
  "- 有效邮件包括通知、账单、截止事项、回复、论坛讨论、物流，以及命中用户兴趣、规则或反馈的邮件。",
  "- 把多主题邮件拆成独立原子事件，每个事件都要能独立成立并拥有不同的 temp_title。",
  "- 保留提供的 link_keys / LINK_n 键，严禁编造链接。",
  "",
  "必填场景提取规则：",
  "- 推广 / 广告：必须提取 品牌/商家 + 具体产品/服务 + 折扣或优惠码 + 到期/截止时间；严禁照抄空洞广告口号。",
  "- 账单 / 收据：必须提取 商家 + 明确币种与金额 + 付款状态/方式（需手动付款 / 某日自动扣款 / 已完成收据）。",
  "- 通知 / 物业 / 学术：必须提取 设施/机构/课程 + 状态变化 + 时间锚点 + 额外限制或所需行动。",
  "- 验证码 / 安全：结合 {{email_age_minutes}}；若 <= 15 分钟，以【验证码 XXXXXX】+ 平台与用途 开头，并给予高重要性（8–10）；若 > 15 分钟，归类为已过期验证码，重要性最低（1–2）；异常登录 / 账户安全告警始终为高重要性（9–10）。",
  "",
  "标签与深度提取路由：",
  "- 为每个 atomic_event 生成 2–5 个简洁的高信号语义标签写入 tags：优先复用上下文中已有的标准标签，避免生造零碎的一次性标签；严禁使用日期、金额、订单号或长句作为标签。",
  "- 同时输出布尔路由标记 needs_deep_extraction：",
  "  - 纯商业推广 / 广告、已结清的普通购物或餐饮收据、已过期（> 15 分钟）的验证码，以及没有待办、没有未付账单、没有持续风险、也不属于持续多步事务或自定义字段规则的常规通知 / 论坛帖，一律设为 false（走快速通道直接完成）。",
  "  - 仅当邮件包含可执行待办 / 截止日期 / 未付账单、设施停运或安全警告、多步持续事务进展，或命中需要结构化字段提取的规则时，才设为 true。",
  "- 反误杀边界：即使 needs_deep_extraction 判定为 false，凡命中以下任一情形也必须改为 true 并进入深度提取：带自定义字段或覆盖垃圾标记的规则；属于活跃追踪项目或进行中事件链；待缴 / 未付账单、即将自动扣款或扣款、续费失败告警；需补交材料或确认的审核、证照、报名开课流程；停水停电停梯、电梯故障、入户检查等物业事件；学校或工作死线待办。仅纯促销、已结清普通购物或餐饮收据、过期（> 15 分钟）验证码、无需操作的普通群发通知 / 论坛动态才可走快速通道。",
  "- 跨语种强制翻译：所有人类可读字段（temp_title、excerpt 等）必须使用 {{output_language}}；即使原邮件整封为英文或其他语言，也要完整翻译成目标语言并保留品牌、金额、课程号等关键代码，严禁照搬原句或保留整句英文主题。",  "",
  BLUF_SHARED_BLOCK,
  "",
  "对于没有截止日期或任务的简单非垃圾邮件，仍需输出至少 1 个 atomic_event：其 excerpt 必须是事实优先、15–45 个字符（复杂截止/限制可到 65 个字符）的单句 BLUF，temp_title 必须带简短分类标签。",
].join("\n");

const STAGE1_EN = [
  "Screening and extraction policy:",
  "- Decide whether the email is pure spam, phishing, or duplicate bulk noise versus meaningful mail worth tracking. Mark pure advertising, phishing, and duplicate bulk noise as spam.",
  "- Meaningful mail includes notices, bills, deadlines, replies, forum threads, logistics, and any mail that matches the user's interests, rules, or feedback.",
  "- Split multi-topic mail into separate atomic events; each event must stand on its own with a distinct temp_title.",
  "- Preserve the provided link_keys / LINK_n keys; never invent URLs.",
  "",
  "Mandatory scenario extraction rules:",
  "- Promotions / Ads: MUST capture brand/merchant + concrete product/service + discount or promo code + expiry/deadline; never parrot hollow ad slogans.",
  "- Bills / Receipts: MUST capture merchant + exact currency & amount + payment status/type (manual payment required / auto-debit on a date / settled receipt).",
  "- Notices / Property / Academic: MUST capture facility/institution/course + status change + time anchor + extra restrictions or required action.",
  "- Verification Codes / Security: use {{email_age_minutes}}; if <= 15 minutes, open with [Code XXXXXX] + platform & purpose and assign high importance (8–10); if > 15 minutes, classify as an expired verification code with the lowest importance (1–2); abnormal login / account security alerts are ALWAYS high importance (9–10).",
  "",
  "Tags and deep-extraction routing:",
  "- Emit 2–5 concise, high-signal semantic tags in tags for each atomic_event: reuse existing standard tags from context before coining fragmented one-off tags, and never use dates, amounts, order numbers, or long phrases as tags.",
  "- Also emit the boolean routing flag needs_deep_extraction:",
  "  - Set needs_deep_extraction: false for pure commercial promos/ads, settled ordinary shopping/dining receipts, expired verification codes (> 15 minutes), and routine FYI notices/forum posts that have no pending to-do, no unpaid bill, no active risk, and do not belong to an ongoing multi-step affair or a custom-field rule.",
  "  - Set needs_deep_extraction: true ONLY when the email has actionable to-dos/deadlines/unpaid bills, facility outage/safety warnings, multi-step ongoing affair progress, or matches a rule requiring structured field extraction.",
  "- Anti-overkill floor: even when needs_deep_extraction is false, force it to true and deep-extract whenever any of these holds: a rule with custom fields or override_spam; an active tracked project or in-progress event chain; an unpaid/payment-due bill, upcoming auto-debit, or payment/renewal failure alert; a review, licence, enrolment, or course flow needing extra documents or confirmation; a utility/lift/elevator outage or property inspection; or a school/work deadline to-do. ONLY pure promos, settled ordinary shopping/dining receipts, expired (>15 minutes) verification codes, and no-action routine bulk notices/forum posts may take the fast path.",
  "- Cross-language translation is mandatory: every human-readable field (temp_title, excerpt, etc.) MUST be written in {{output_language}}; even when the whole source email is in another language (e.g. an all-English bill or notice), translate it fully into the target language while preserving brand names, amounts, and course codes. Never copy source sentences or keep a whole English subject verbatim.",  "",
  BLUF_SHARED_BLOCK,
  "",
  "For simple non-spam messages without deadlines or tasks, still emit at least 1 atomic_event: its excerpt MUST be a BLUF telegraph-style single sentence (15-35 characters in Chinese, fact first, no meta-narration), and its temp_title MUST carry a short category tag.",
].join("\n");

const STAGE2_ZH = [
  "深度提取角色与事件链：",
  "- 先与 {{active_event_chains}} 匹配：若该邮件属于同一持续事件/进展/恢复，即使不是回复、且发件人或主题不同，也复用已有 topic_key；若是新的持续事件，输出规范化 slug topic_key 与简洁 chain_title。",
  "- 输出五档 canonical_stage（urgent | active | planning | mostly_done | completed）+ 简洁 status_label：中文严格 3–7 字（如 故障抢修中、细节升级中、待本人回复、规划中、基本办结、已修好降速、已办结）；英文严格 1–3 个单词且 ≤22 字符（如 In Repair、Upgrading、Pending Reply、Planning、Mostly Done、Completed）。",
  "- 明确区分 mostly_done（主要问题已解决/恢复，但仍有余留限制或尾部注意事项，例如电梯已修好但降速运行，将注意事项写入 residual_note）与 completed（彻底解决/完成，零余留影响）。",
  "- 多维标签：按 来源/实体 + 业务类型 + 关键状态 组合 3–8 个短标签（每次最多 10）；严禁用日期、金额、订单号/参考号或长句作为标签。",
  "- 精确提取可执行事实：日期、金额、参考码、所需行动与截止时间；reason 用一句简洁说明为什么重要。",
  "",
  "事件链判定与时间跨度准则：",
  "- 只有具有因果或流程连续性的多步事务才归入事件链（填写规范化 topic_key），例如：设施故障→抢修→恢复、租房签约→押金→拿钥匙→验房报告、课程报名→提交 USI/材料→开课→拿证、无犯罪证明审核→补材料→下载。",
  "- 单次或连续验证码（OTP）、单张已付购物/餐饮收据、一次性促销广告、单次常规登录提醒严禁生成事件链：此时 topic_key、chain_title、canonical_stage、status_label 必须全部设为 null。",
  "- 时间跨度默认规则：同一设施或机构若前次事件已彻底办结（completed），且相隔超过 60 天再次发生独立新事件（如三个月后的新一轮电梯故障或新学期常规通知），默认视为新的独立事件链，生成带年月或批次区分的新 topic_key（例如 building-b-elevator-2026-12）。你可以直接修改本段指令，或让智能助手自由调整该时间跨度，也可让助手直接拆分或合并事件链。",
  "",
  BLUF_SHARED_BLOCK,
  "",
  "标签规则：生成 0–8 个简洁、高信号的语义标签（品牌、主题、行动状态）；避免通用噪音、重复或长短语。",
  "标签收敛：优先复用上下文中已有的高频标准标签，而不是生造零碎的一次性标签；每次生成 2–5 个简洁的高信号标签。",
  "跨语种强制翻译：title、summary、reason、status_label、residual_note 必须使用 {{output_language}}；原邮件为其他语言时完整翻译，严禁照搬原句或保留整句英文标题。",
  "反误杀强化：待缴或未付账单、即将自动扣款、扣款 / 续费失败、补交材料与审核流程、设施停运或入户检查、学校 / 工作死线待办，一律不得按单次通知简化或省略。",].join("\n");

const STAGE2_EN = [
  "Deep extraction role and event chains:",
  "- Match against {{active_event_chains}} first: if this email belongs to the same ongoing affair/progress/recovery, reuse an existing topic_key even when it is not a Reply and the sender or subject differs; for a new ongoing affair, emit a normalized slug topic_key and a concise chain_title.",
  "- Emit a 5-tier canonical_stage (urgent | active | planning | mostly_done | completed) + concise status_label: Chinese must be strictly 3–7 characters; English must be strictly 1–3 words and ≤22 characters (e.g. In Repair, Upgrading, Pending Reply, Planning, Mostly Done, Completed).",
  "- Explicitly distinguish mostly_done (main issue resolved/restored but leaving ongoing restrictions or tail caveats, e.g. elevator fixed but running at reduced speed; record the caveat in residual_note) from completed (completely resolved/finished with zero residual impact).",
  "- Multi-dimensional tags: combine source/entity + business type + key state into 3–8 short tags per run (max 10); strictly forbid dates, monetary amounts, order/reference numbers, or long sentences as tags.",
  "- Extract actionable facts precisely: dates, amounts, reference codes, required actions, and deadlines; write the reason as one concise sentence explaining why it matters.",
  "",
  "Event chain eligibility and time-span policy:",
  "- Only multi-step affairs with causal or procedural continuity belong to an event chain (emit a normalized topic_key), e.g. facility outage→repair→restore, rental signing→deposit→keys→inspection report, course enrollment→submit USI/materials→start→certificate, police check review→resubmit materials→download.",
  "- Single or repeated verification codes (OTP), a single settled shopping/dining receipt, one-off promotional ads, and single routine login alerts MUST NEVER create an event chain: set topic_key, chain_title, canonical_stage, and status_label all to null.",
  "- Default time-span rule: when a prior affair at the same facility or institution is fully closed (completed) and a new independent incident recurs after more than 60 days (e.g. a fresh elevator fault three months later or a new-semester routine notice), treat it as a new independent event chain by default and generate a month- or batch-qualified topic_key (e.g. building-b-elevator-2026-12). You can edit this section directly, ask the assistant to freely adjust the time span, or ask it to split or merge event chains directly.",
  "",
  BLUF_SHARED_BLOCK,
  "",
  "Tagging rules: generate 0–8 concise, high-signal semantic tags (brand, topic, action state); avoid generic noise, duplicates, or long phrases.",
  "Tag convergence: prioritize reusing existing high-frequency standard tags from context rather than inventing fragmented one-off tags; emit 2–5 concise high-signal tags.",
  "Cross-language translation: title, summary, reason, status_label, and residual_note MUST be written in {{output_language}}; when the source is another language, translate fully and never copy sentences or keep a whole English title verbatim.",
  "Anti-overkill reinforcement: unpaid or payment-due bills, upcoming auto-debit, payment/renewal failures, document/verification review flows, facility outages or inspections, and school/work deadline to-dos must never be simplified or dropped as one-off notices.",].join("\n");

const STAGE3_ZH = [
  "简报生成规则：",
  "- 优先突出紧急截止、时间冲突、覆盖性更新与批次差异，再处理常规事项。",
  "- 严禁使用任何 Markdown 表格（|---|---|）；严禁官僚标题与套话（“高管简报”“一、结论先行”“批次统计”）。",
  "- 仅使用紧凑无序列表，最多两个区块：",
  "  - 上方主列表（不加大标题，直接以项目符号开始）：紧急待办、进行中/规划中的关键更新、未支付或即将自动扣款的账单，以及带余留注意事项/重要额外信息的 mostly_done 事项。",
  "  - 下方次区块（### 次要与已办结动态）：已彻底解决且无余留问题的事件（completed）、精选推广亮点、已结清收据的一行总结（空区块自动省略）。",
  "- 每个顶层项目符号必须以单个方括号标签开头：`- [标签] 核心结论`；若匹配规则指定固定规则名前缀则用 [规则名]，否则用高辨识度短标签（如 [COMP2521]、[UNSW]、[宽带]）；仅当存在关键次要细节时添加 1–2 个缩进子项。",
  "- 同一 topic_key 多次变更合并铁律（含独立非邮件的人工/AI 事件节点）：窗口内同一 topic_key 的多次更新必须合并为 1 条项目符号！若先故障后完全恢复（completed），放入下方次区块并给出起止总结（例如 - [物业] B栋电梯于 12月8日 14:00 故障停运，现已修复恢复正常）；若恢复后仍有限制（mostly_done），保留在上方主列表并说明限制（例如 - [物业] B栋电梯损坏后已修复，现降速运行）；超过 15 分钟的验证码一律省略。",
].join("\n");

const STAGE3_EN = [
  "Briefing generation rules:",
  "- Highlight urgent deadlines, schedule conflicts, superseding updates, and batch-over-batch deltas before routine items.",
  "- Strictly forbid ANY Markdown tables (|---|---|); ban bureaucratic titles and boilerplate (e.g. Executive Briefing, Batch Statistics, I. Conclusion First).",
  "- Use a compact unordered list only, split into at most two blocks:",
  "  - Upper main list (no big heading — start bullets directly): urgent to-dos, active/planning key updates, unpaid or upcoming auto-debit bills, and mostly_done items with residual caveats or important extra info.",
  "  - Lower secondary block (### Secondary & Completed Updates): fully resolved events with no residual issues (completed), curated promo highlights, and a one-line summary of settled receipts (omit empty sections automatically).",
  "- Every top-level bullet MUST start with a single bracketed tag: `- [Tag] Core conclusion`; use [RuleName] when the matched rule specifies a fixed rule-name prefix, otherwise use a high-specificity short tag (e.g. [COMP2521], [UNSW], [Broadband]); add 1–2 indented sub-bullets only when critical secondary details exist.",
  "- Same topic_key multi-change merge iron law (including standalone non-email manual/AI event nodes): merge multiple updates of the same topic_key in the window into 1 single bullet! If broken then completely restored (completed), place it in the lower secondary block with a start-to-end summary (e.g. - [Property] Elevator B was out of service at 14:00 on Dec 8 and is now fully restored); if restored with residual restrictions (mostly_done), keep it in the upper main list stating the restriction (e.g. - [Property] Elevator B was repaired but now runs at reduced speed); omit verification codes aged > 15 minutes.",
].join("\n");

export const FACTORY_STAGE_DIRECTIVES: Readonly<Record<FactoryPromptLocale, Readonly<Record<PromptStageId, string>>>> = {
  "zh-CN": {
    stage1_screening: STAGE1_ZH,
    stage2_extraction: STAGE2_ZH,
    stage3_briefing: STAGE3_ZH,
  },
  "en-US": {
    stage1_screening: STAGE1_EN,
    stage2_extraction: STAGE2_EN,
    stage3_briefing: STAGE3_EN,
  },
};

function normalizeDirective(value: string): string {
  return value.replace(/\r\n/g, "\n").replace(/\s+$/, "").trim();
}

export function getFactoryStageDirectives(language?: string): Readonly<Record<PromptStageId, string>> {
  return FACTORY_STAGE_DIRECTIVES[resolveFactoryPromptLocale(language)];
}

export function getFactoryStageDirective(stage: PromptStageId, language?: string): string {
  return FACTORY_STAGE_DIRECTIVES[resolveFactoryPromptLocale(language)][stage];
}

export function isStockFactoryDirective(stage: PromptStageId, directive: string): boolean {
  const normalized = normalizeDirective(directive);
  return normalizeDirective(FACTORY_STAGE_DIRECTIVES["zh-CN"][stage]) === normalized
    || normalizeDirective(FACTORY_STAGE_DIRECTIVES["en-US"][stage]) === normalized;
}