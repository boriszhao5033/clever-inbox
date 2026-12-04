import { uiT } from "../../index";
import type { LocaleCode, PurgeFilter, StoredEmail } from "../../index";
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
  return { tool: "read_manual", args: { query: prompt } };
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
function purgeCall(prompt: string, locale: LocaleCode): PlannedToolCall {
  const text = prompt.toLowerCase();
  let filter: PurgeFilter;
  let criteriaLabel: string;
  if (has(text, /ignored|spam|忽略|垃圾/)) {
    filter = { onlyIgnored: true };
    criteriaLabel = locale.startsWith("zh") ? "已忽略的邮件" : "Ignored messages";
  } else if (has(text, /low|低优先级|低重要/)) {
    filter = { priorities: ["low"] };
    criteriaLabel = locale.startsWith("zh") ? "低优先级邮件" : "Low-priority messages";
  } else {
    filter = { beforeTs: Date.now() - 30 * 24 * 60 * 60 * 1000 };
    criteriaLabel = locale.startsWith("zh") ? "30 天以前的邮件" : "Messages older than 30 days";
  }
  return { tool: "propose_purge", args: { filter, criteriaLabel } };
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
function callForPrompt(input: DemoInput): PlannedToolCall | null {
  const prompt = input.userPrompt.toLowerCase();
  if (has(prompt, /manual|help|how to|how do|guide|手册|怎么用|使用说明|帮助/)) return manualCall(input.userPrompt);
  if (has(prompt, /search|find mail|look up mail|搜索邮件|查找邮件|找一下.*邮件/)) return searchCall(input.userPrompt);
  if (has(prompt, /read memory|view memory|查看记忆|读取记忆/)) return memoryReadCall(input.userPrompt, input);
  if (has(prompt, /remember|preference|save note|记住|偏好|保存.*(笔记|记忆)|记忆/)) return memoryWriteCall(input.userPrompt);
  if (has(prompt, /rule|category|tag|filter|规则|分类|标签|筛选/)) return ruleCall(input.userPrompt);
  if (has(prompt, /table|compare|project|表格|对比|专项|项目/)) return tableCall(input);
  if (has(prompt, /briefing|report|summary|简报|报告|汇总/)) return reportCall(input.userPrompt);
  if (has(prompt, /clean|purge|delete old|archive|清理|归档|删除旧/)) return purgeCall(input.userPrompt, input.locale);
  return null;
}
function finalReply(input: DemoInput): string {
  if (input.lastResult === null) return fallbackReply(input, input.locale);
  if (input.lastResult.tool === "read_manual") {
    return `From the built-in manual:\n\n${input.lastResult.content}`;
  }
  if (input.lastResult.tool === "search_local_emails") return input.lastResult.content;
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


