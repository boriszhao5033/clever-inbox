import { t, uiT } from "../../index";
import type { LocaleCode, PurgeFilter, RulePriority } from "../../index";
import { getManualMarkdown } from "../../docs";
import { runLocalEmailSearchTool } from "../services/emailSearch";
import { queries } from "../services/runtime";
import type { ReadToolTrace, ToolProposal } from "../state/chatStore";
import { nextId } from "../state/chatStoreHelpers";
import { readMemoryByIdOrQuery } from "../state/memoryStore";
import type { PlannedToolCall } from "./copilotTypes";

export interface ToolRunResult {
  content: string;
  trace?: ReadToolTrace;
  proposal?: ToolProposal;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}
function asArray(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}
function stringArray(value: unknown): string[] {
  return asArray(value).filter((entry): entry is string => typeof entry === "string");
}
function priorityArray(value: unknown): RulePriority[] {
  return asArray(value).filter((entry): entry is RulePriority => entry === "high" || entry === "medium" || entry === "low");
}
function asPurgeFilter(value: unknown): PurgeFilter {
  if (!isRecord(value)) return {};
  const filter: PurgeFilter = {};
  if (typeof value["beforeTs"] === "number") filter.beforeTs = value["beforeTs"];
  const ruleIds = asArray(value["ruleIds"]).filter((entry) => typeof entry === "string" || entry === null);
  if (ruleIds.length > 0) filter.ruleIds = ruleIds as Array<string | null>;
  const priorities = priorityArray(value["priorities"]);
  if (priorities.length > 0) filter.priorities = priorities;
  if (value["onlyIgnored"] === true) filter.onlyIgnored = true;
  return filter;
}
function extractManual(markdown: string, query: string): string {
  const lines = markdown.split(/\r?\n/);
  const tokens = query.toLowerCase().split(/[^a-z0-9\u4e00-\u9fff]+/).filter((token) => token.length > 2);
  let start = lines.findIndex((line) => line.startsWith("#"));
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (!line.startsWith("#")) continue;
    const lower = line.toLowerCase();
    if (tokens.some((token) => lower.includes(token))) { start = index; break; }
  }
  if (start < 0) start = 0;
  return lines.slice(start, start + 28).join("\n").trim().slice(0, 1_400);
}
function newProposal(tool: ToolProposal["tool"], summary: string, payload: Record<string, unknown>): ToolProposal {
  return { id: nextId("proposal"), tool, status: "pending", summary, payload };
}
async function countPurge(filter: PurgeFilter): Promise<{ emailCount: number; itemCount: number }> {
  const [emails, items, config] = await Promise.all([
    queries.listEmails({ filters: { excludeIgnored: false } }),
    queries.listItems({ filters: { excludeIgnored: false } }),
    queries.getConfig(),
  ]);
  const isBefore = (ts: number): boolean => filter.beforeTs === undefined || ts < filter.beforeTs;
  const priorityRuleIds = new Set(config.rules
    .filter((rule) => filter.priorities?.includes(rule.priority) === true)
    .map((rule) => rule.id));
  const hasRule = filter.ruleIds !== undefined && filter.ruleIds.length > 0;
  const hasPriority = priorityRuleIds.size > 0;
  if (!hasRule && !hasPriority) {
    const targets = emails.filter((email) => isBefore(email.receivedAt) && (filter.onlyIgnored !== true || email.isIgnored));
    const targetIds = new Set(targets.map((email) => email.id));
    const itemIds = new Set<string>();
    for (const item of items) {
      if (targetIds.has(item.emailId) && isBefore(item.receivedAt)) itemIds.add(item.id);
      if (filter.onlyIgnored === true && item.isIgnored && isBefore(item.receivedAt)) itemIds.add(item.id);
    }
    return { emailCount: targets.length, itemCount: itemIds.size };
  }
  const emailById = new Map(emails.map((email) => [email.id, email] as const));
  const matchedIds = new Set<string>();
  const matchedEmails = new Set<string>();
  for (const item of items) {
    if (!isBefore(item.receivedAt)) continue;
    if (hasRule && filter.ruleIds?.includes(item.ruleId) !== true) continue;
    if (hasPriority && (item.ruleId === null || !priorityRuleIds.has(item.ruleId))) continue;
    if (filter.onlyIgnored === true && !item.isIgnored && emailById.get(item.emailId)?.isIgnored !== true) continue;
    matchedIds.add(item.id);
    matchedEmails.add(item.emailId);
  }
  let emailCount = 0;
  for (const emailId of matchedEmails) {
    const email = emailById.get(emailId);
    if (email === undefined || !isBefore(email.receivedAt)) continue;
    if (filter.onlyIgnored === true && !email.isIgnored) continue;
    if (items.some((item) => item.emailId === emailId && !matchedIds.has(item.id))) continue;
    emailCount += 1;
  }
  return { emailCount, itemCount: matchedIds.size };
}
function criteriaText(locale: LocaleCode, filter: PurgeFilter, provided: string): string {
  if (provided.length > 0) return provided;
  if (filter.onlyIgnored === true) return locale.startsWith("zh") ? "已忽略的邮件" : "Ignored messages";
  if (filter.priorities !== undefined && filter.priorities.length > 0) return filter.priorities.join(", ");
  return locale.startsWith("zh") ? "30 天以前的邮件" : "Messages older than 30 days";
}
export async function executeToolCall(call: PlannedToolCall, locale: LocaleCode): Promise<ToolRunResult> {
  if (call.tool === "search_local_emails") {
    const result = await runLocalEmailSearchTool(call.args, locale);
    return { content: result.content, trace: { tool: "search_local_emails", detail: uiT(locale, "tool.searchEmailsTrace", { count: result.count }) } };
  }
  if (call.tool === "read_manual") {
    const query = asString(call.args["query"]);
    const excerpt = extractManual(getManualMarkdown(locale), query);
    return { content: excerpt, trace: { tool: "read_manual", detail: uiT(locale, "tool.readManualTrace") } };
  }
  if (call.tool === "read_memory") {
    const query = asString(call.args["idOrQuery"]);
    const note = readMemoryByIdOrQuery(query);
    const title = note?.title ?? query;
    return {
      content: note?.content ?? "No matching memory note was found.",
      trace: { tool: "read_memory", detail: uiT(locale, "tool.readMemoryTrace", { title }) },
    };
  }
  if (call.tool === "propose_rule_patch") {
    const patch = call.args["patch"];
    const plan = await queries.previewPatch(patch);
    const diffs = plan.diffs.map((diff) => ({ index: diff.index, label: t(locale, diff.labelKey, diff.labelParams) }));
    const summary = isRecord(patch) && asString(patch["summary"]).length > 0
      ? asString(patch["summary"]) : diffs.map((diff) => diff.label).join("; ");
    const proposal = newProposal("propose_rule_patch", summary, {
      patch, diffs, selectedOpIndices: diffs.map((diff) => diff.index),
    });
    return { content: "Prepared a pending rule change for confirmation.", proposal };
  }
  if (call.tool === "generate_custom_report") {
    const payload = {
      timeScope: call.args["timeScope"] ?? { mode: "since_last_report" },
      filters: call.args["filters"],
      customInstruction: asString(call.args["customInstruction"]),
      scopeLabel: asString(call.args["scopeLabel"], "Since the last briefing"),
    };
    const proposal = newProposal("generate_custom_report", payload.customInstruction || payload.scopeLabel, payload);
    return { content: "Prepared a pending briefing job for confirmation.", proposal };
  }
  if (call.tool === "organize_project_table") {
    const columns = asArray(call.args["columns"]);
    const rows = asArray(call.args["rows"]);
    const projectName = asString(call.args["projectName"], "Assistant Comparison");
    const payload = {
      projectId: asString(call.args["projectId"]).length > 0 ? asString(call.args["projectId"]) : null,
      projectName, columns, rows,
    };
    const proposal = newProposal("organize_project_table", projectName, payload);
    return { content: "Prepared a pending project table for confirmation.", proposal };
  }
  if (call.tool === "write_memory") {
    const payload = {
      id: asString(call.args["id"]).length > 0 ? asString(call.args["id"]) : undefined,
      title: asString(call.args["title"], "Assistant note"),
      content: asString(call.args["content"]),
      scope: asString(call.args["scope"], "global"),
      pinned: call.args["pinned"] === true,
    };
    const proposal = newProposal("write_memory", payload.title, payload);
    return { content: "Prepared a pending memory note for confirmation.", proposal };
  }
  const filter = asPurgeFilter(call.args["filter"]);
  const counts = await countPurge(filter);
  const payload = {
    filter,
    emailCount: counts.emailCount,
    itemCount: counts.itemCount,
    criteriaLabel: criteriaText(locale, filter, asString(call.args["criteriaLabel"])),
  };
  const proposal = newProposal("propose_purge", uiT(locale, "tool.purgeTitle"), payload);
  return { content: "Prepared a pending local cleanup proposal for confirmation.", proposal };
}



