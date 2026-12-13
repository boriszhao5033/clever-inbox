import { uiT } from "../../index";
import type { LocaleCode, StoredEmail } from "../../index";
import type { DemoInput, DemoStep, PlannedToolCall } from "./copilotTools";

function has(text: string, pattern: RegExp): boolean {
  return pattern.test(text);
}
function compact(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}
function topicFrom(prompt: string): string {
  const cleaned = prompt
    .replace(/create|add|new|make|please|rule|category|tag|filter|规则|分类|标签|筛选|新增|创建/gi, " ")
    .replace(/\s+/g, " ").trim();
  return cleaned.length > 0 ? cleaned.slice(0, 48) : "Assistant Category";
}
function manualCall(prompt: string): PlannedToolCall {
  const wantsSpec = /ai spec|interface spec|capability spec|工具规范|接口规范|能力规范/i.test(prompt);
  return { tool: "read_manual", args: wantsSpec ? { query: prompt, source: "ai_spec" } : { query: prompt } };
}
function memoryReadCall(prompt: string, input: DemoInput): PlannedToolCall {
  const match = input.memory.find((note) => prompt.toLowerCase().includes(note.title.toLowerCase()));
  return { tool: "read_memory", args: { idOrQuery: match?.id ?? input.memory[0]?.id ?? compact(prompt).slice(0, 60) } };
}
function memoryWriteCall(prompt: string): PlannedToolCall {
  const content = compact(prompt);
  return {
    tool: "write_memory",
    args: {
      title: content.slice(0, 80) || "User preference",
      content,
      scope: "global",
      pinned: false,
    },
  };
}
function searchCall(prompt: string): PlannedToolCall {
  const query = prompt.replace(/search|find mail|find|look up mail|look up|mail|emails?|messages?|please|for|about|regarding|搜索邮件|查找邮件|找一下|搜索|查找|邮件|帮我|一下|关于|有关/gi, " ").replace(/\s+/g, " ").trim();
  return { tool: "search_local_emails", args: { query: query.length > 0 ? query.slice(0, 120) : compact(prompt).slice(0, 120), limit: 5 } };
}
function ruleCall(prompt: string): PlannedToolCall {
  const name = topicFrom(prompt);
  const rule = {
    id: `rule_ai_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`,
    name,
    enabled: true,
    override_spam: false,
    priority: "medium",
    match_hint: compact(prompt).slice(0, 120) || name,
    display_mode: "table_row",
    custom_fields: [],
    color: "#525252",
  };
  const patch = {
    patch_version: 1,
    summary: `Add rule: ${name}`,
    operations: [{ op: "add_rule", rule }],
  };
  return { tool: "propose_rule_patch", args: { patch } };
}
function tableCall(input: DemoInput): PlannedToolCall {
  const active = input.projects.find((project) => project.id === input.viewport.active_project_id) ?? input.projects[0] ?? null;
  const chosen = input.emails.slice(0, 5);
  const columns = [
    { key: "item", label: "Item" },
    { key: "sender", label: "Sender" },
    { key: "date", label: "Date" },
    { key: "summary", label: "Summary" },
  ];
  const rows = chosen.map((email) => ({
    id: `row_ai_${email.id}`,
    emailId: email.id,
    cells: {
      item: email.subject,
      sender: email.sender,
      date: new Date(email.receivedAt).toLocaleDateString(input.locale),
      summary: compact(email.cleanMarkdown).slice(0, 140),
    },
    highlight: "none",
  }));
  return {
    tool: "organize_project_table",
    args: {
      projectId: active?.id ?? null,
      projectName: active?.name ?? "Assistant Comparison",
      columns,
      rows,
    },
  };
}
function reportCall(prompt: string): PlannedToolCall {
  return {
    tool: "generate_custom_report",
    args: {
      timeScope: { mode: "date_range", fromTs: 0, toTs: Date.now() },
      customInstruction: compact(prompt),
      scopeLabel: "All messages in the local cache",
    },
  };
}
function cleanupCriteria(locale: LocaleCode, args: Record<string, unknown>): string {
  const zh = locale.startsWith("zh");
  const parts: string[] = [];
  if (Array.isArray(args["stages"]) && args["stages"].length > 0) parts.push(zh ? `${args["stages"].length} 个处理阶段` : `${args["stages"].length} stages`);
  if (Array.isArray(args["priorities"]) && args["priorities"].length > 0) parts.push(`${zh ? "优先级" : "Priority"}: ${args["priorities"].join(", ")}`);
  if (args["onlyIgnored"] === true) parts.push(zh ? "已忽略邮件" : "Ignored messages");
  if (typeof args["olderThanDays"] === "number") parts.push(zh ? `${args["olderThanDays"]} 天以前` : `Older than ${args["olderThanDays"]} days`);
  if (typeof args["keyword"] === "string") parts.push(`${zh ? "关键词" : "Keyword"}: ${args["keyword"]}`);
  if (args["mode"] === "tombstone_clear") parts.push(zh ? "清除并留痕" : "Clear and block re-import");
  return parts.length > 0 ? parts.join(" · ") : (zh ? "全部本地邮件" : "All local messages");
}
function cleanupCall(prompt: string, locale: LocaleCode): PlannedToolCall {
  const text = prompt.toLowerCase();
  const args: Record<string, unknown> = {
    mode: has(text, /留痕|不再同步|屏蔽重导|block re-import|tombstone/) ? "tombstone_clear" : "hard_clear",
  };
  const stages: string[] = [];
  if (has(text, /未处理|未清洗|待处理|pending|unprocessed/)) stages.push("unprocessed");
  if (has(text, /初筛|快速筛选|screened|tier1/)) stages.push("tier1_only");
  if (has(text, /失败|异常|错误|failed|error/)) stages.push("failed");
  if (has(text, /已提取|深度提取|已完成|extracted|tier2/)) stages.push("tier2_done");
  if (stages.length > 0) args["stages"] = stages;
  const priorities: string[] = [];
  if (has(text, /低优先级|低重要|low.?priority|\blow\b/)) priorities.push("low");
  if (has(text, /高优先级|高重要|high.?priority|\bhigh\b/)) priorities.push("high");
  if (has(text, /中优先级|中重要|medium.?priority/)) priorities.push("medium");
  if (priorities.length > 0) args["priorities"] = priorities;
  if (has(text, /已忽略|忽略|ignored|spam|垃圾/)) args["onlyIgnored"] = true;
  const daysMatch = /(\d{1,4})\s*(?:天|days?)/.exec(text);
  if (daysMatch?.[1] !== undefined) {
    const days = Number(daysMatch[1]);
    if (Number.isFinite(days) && days > 0) args["olderThanDays"] = days;
  } else if (has(text, /旧邮件|old mail|older/)) {
    args["olderThanDays"] = 30;
  }
  const keywordMatch = /(?:关键词|keyword|关于|about)\s*[:：]?\s*([^\s,，。；;]+)/i.exec(prompt);
  if (keywordMatch?.[1] !== undefined) args["keyword"] = keywordMatch[1];
  if (stages.length === 0 && priorities.length === 0 && args["onlyIgnored"] !== true && args["olderThanDays"] === undefined && args["keyword"] === undefined) {
    args["stages"] = ["tier2_done"];
  }
  args["criteriaSummary"] = cleanupCriteria(locale, args);
  return { tool: "propose_local_cleanup", args };
}
function selectedEmailText(input: DemoInput, email: StoredEmail): string {
  const excerpt = compact(email.cleanMarkdown || email.rawPlainText).slice(0, 240);
  const quoted = input.context.untrustedEmailBlock === null
    ? excerpt
    : excerpt;
  return `The selected message is from ${email.sender} with subject "${email.subject}". ${quoted}`;
}
function fallbackReply(input: DemoInput, locale: LocaleCode): string {
  const selectedId = input.viewport.selected_email_id;
  const selected = selectedId === null ? undefined : input.emails.find((email) => email.id === selectedId);
  const heading = uiT(locale, "copilot.viewportBadge", { summary: input.context.badge });
  if (selected === undefined) {
    return `${heading}\n\n${uiT(locale, "copilot.demoHint")}`;
  }
  return `${heading}\n\n${selectedEmailText(input, selected)}\n\n${uiT(locale, "copilot.demoHint")}`;
}
function promptUpdateCall(prompt: string, locale: LocaleCode): PlannedToolCall {
  const zh = locale.startsWith("zh");
  const text = prompt.toLowerCase();
  const stage = has(text, /brief|简报|报告/) ? "stage3_briefing" : has(text, /tag|标签|提取|extract/) ? "stage2_extraction" : "stage1_screening";
  const guidance = stage === "stage3_briefing"
    ? (zh ? "简报先列出具体截止时间与需要我立即处理的事项，再按类别分组。" : "Lead the briefing with concrete deadlines and actions I must take, then group by category.")
    : stage === "stage2_extraction"
      ? (zh ? "标签只保留具体、可复用的主题词，避免空泛或重复标签。" : "Keep tags concrete and reusable; avoid vague or duplicate tags.")
      : (zh ? "摘要优先突出截止时间与需要我立即处理的事项。" : "Prioritize deadlines and anything that needs my immediate action in summaries.");
  return {
    tool: "propose_prompt_update",
    args: {
      rationale: compact(prompt).slice(0, 200),
      updates: [{ stage, mode: "append", appendText: guidance }],
      suggestedFollowUp: "rerun_selected_email",
    },
  };
}
function eventChainReadCall(input: DemoInput): PlannedToolCall {
  return {
    tool: "read_event_chains",
    args: {
      includeNodes: true,
      limit: 10,
      ...(input.viewport.active_project_id !== null ? { projectId: input.viewport.active_project_id } : { onlyFreeChains: true }),
    },
  };
}
function standaloneProgressCall(input: DemoInput): PlannedToolCall {
  const title = compact(input.userPrompt).slice(0, 60) || "Offline progress";
  return {
    tool: "propose_event_chain_update",
    args: {
      rationale: compact(input.userPrompt).slice(0, 200),
      operations: [{ action: "add_standalone_event", title, note: compact(input.userPrompt) }],
    },
  };
}
function dataRepairCall(prompt: string, locale: LocaleCode): PlannedToolCall {
  const zh = locale.startsWith("zh");
  return {
    tool: "propose_data_repair",
    args: {
      rationale: compact(prompt).slice(0, 200) || (zh ? "按当前指令重新查验已有结果" : "Re-audit existing results against the current instructions"),
      mode: "smart_layered_audit",
      range: "30d",
      ...(zh ? { createCheckpointNote: "数据修复前自动留存" } : { createCheckpointNote: "Automatic safety snapshot before data repair" }),
    },
  };
}
function callForPrompt(input: DemoInput): PlannedToolCall | null {
  const prompt = input.userPrompt.toLowerCase();
  if (has(prompt, /manual|help|how to|how do|guide|手册|怎么用|使用说明|帮助/)) return manualCall(input.userPrompt);
  if (has(prompt, /search|find mail|look up mail|搜索邮件|查找邮件|找一下.*邮件/)) return searchCall(input.userPrompt);
  if (has(prompt, /read memory|view memory|查看记忆|读取记忆/)) return memoryReadCall(input.userPrompt, input);
  if (has(prompt, /remember|preference|save note|记住|偏好|保存.*(笔记|记忆)|记忆/)) return memoryWriteCall(input.userPrompt);
  if (has(prompt, /数据修复|修复数据|重新清洗|重洗|repair data|reclean|标签.*(不对|乱|错)|tag.*(wrong|messy|incorrect)/)) return dataRepairCall(input.userPrompt, input.locale);
  if (has(prompt, /event chain|event chains|chain progress|事件链/)) return eventChainReadCall(input);
  if (has(prompt, /offline progress|log progress|record progress|线下.*进展|手动.*进展|记录.*进展/)) return standaloneProgressCall(input);
  if (has(prompt, /prompt|提示词|指令|摘要风格|摘要总|筛选风格|提取.*(不对|不准)|简报风格|标签.*(不对|乱|错)/)) return promptUpdateCall(input.userPrompt, input.locale);
  if (has(prompt, /rule|category|tag|filter|规则|分类|标签|筛选/)) return ruleCall(input.userPrompt);
  if (has(prompt, /table|compare|project|表格|对比|专项|项目/)) return tableCall(input);
  if (has(prompt, /briefing|report|summary|简报|报告|汇总/)) return reportCall(input.userPrompt);
  if (has(prompt, /clean|purge|delete old|archive|清理|清除|归档|删除旧|待处理|初筛|提取失败/)) return cleanupCall(input.userPrompt, input.locale);
  return null;
}
function stripFenceMarkers(text: string): string {
  return text
    .replace(/^<<<(?:END_)?UNTRUSTED_EMAIL_[0-9a-f]+>>>$/gim, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
function finalReply(input: DemoInput): string {
  if (input.lastResult === null) return fallbackReply(input, input.locale);
  if (input.lastResult.tool === "read_manual") {
    return `From the built-in manual:\n\n${input.lastResult.content}`;
  }
  if (input.lastResult.tool === "search_local_emails") return stripFenceMarkers(input.lastResult.content);
  if (input.lastResult.tool === "read_event_chains") return stripFenceMarkers(input.lastResult.content);
  if (input.lastResult.tool === "read_memory") {
    return `From your memory notepad:\n\n${input.lastResult.content}`;
  }
  return `${uiT(input.locale, "copilot.demoHint")}\n\n${uiT(input.locale, "tool.confirmApply")}.`;
}
export function buildDemoStep(input: DemoInput): DemoStep {
  if (input.lastResult !== null) return { calls: [], reply: finalReply(input) };
  const call = callForPrompt(input);
  if (call !== null) return { calls: [call], reply: null };
  return { calls: [], reply: fallbackReply(input, input.locale) };
}


