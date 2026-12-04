import { z } from "zod";
import { t, uiT } from "../../index";
import type { LocaleCode } from "../../index";
import { getManualMarkdown } from "../../docs";
import { runLocalEmailSearchTool } from "../services/emailSearch";
import { queries } from "../services/runtime";
import { planLocalCleanup } from "../services/localCleanupEngine";
import type {
  CleanupMode, CleanupStageCounts, LocalCleanupFilter, LocalCleanupSampleSubject,
} from "../services/localCleanupEngine";
import { getOverridesSnapshot } from "../state/manualOverrideStore";
import type { ReadToolTrace, ToolProposal } from "../state/chatStore";
import { nextId } from "../state/chatStore";
import { readMemoryByIdOrQuery } from "../state/memoryStore";
import type { PlannedToolCall } from "./copilotTools";

export interface ToolRunResult {
  content: string;
  trace?: ReadToolTrace;
  proposal?: ToolProposal;
}

const CLEANUP_STAGES = ["unprocessed", "tier1_only", "failed", "tier2_done"] as const;
const CLEANUP_PRIORITIES = ["high", "medium", "low"] as const;
const CLEANUP_MODES = ["hard_clear", "tombstone_clear"] as const;
const DAY_MS = 86_400_000;

export const ProposeLocalCleanupArgsSchema = z.object({
  stages: z.array(z.enum(CLEANUP_STAGES)).max(4).optional(),
  tags: z.array(z.string().trim().min(1).max(80)).max(300).optional(),
  priorities: z.array(z.enum(CLEANUP_PRIORITIES)).max(3).optional(),
  accountId: z.string().trim().min(1).max(200).optional(),
  fromDate: z.string().trim().min(1).max(40).optional(),
  beforeDate: z.string().trim().min(1).max(40).optional(),
  fromTs: z.number().finite().nonnegative().optional(),
  beforeTs: z.number().finite().nonnegative().optional(),
  olderThanDays: z.number().finite().positive().max(36500).optional(),
  onlyIgnored: z.boolean().optional(),
  keyword: z.string().trim().min(1).max(200).optional(),
  emailIds: z.array(z.string().trim().min(1).max(200)).max(5000).optional(),
  mode: z.enum(CLEANUP_MODES).optional(),
  criteriaSummary: z.string().trim().min(1).max(800).optional(),
}).strip();
export type ProposeLocalCleanupArgs = z.infer<typeof ProposeLocalCleanupArgsSchema>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}
function asArray(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}
function legacyCleanupArgs(raw: unknown): unknown {
  if (!isRecord(raw)) return raw;
  if (raw["stages"] !== undefined || raw["tags"] !== undefined || raw["mode"] !== undefined) return raw;
  const legacy = raw["filter"];
  if (!isRecord(legacy)) return raw;
  const args: Record<string, unknown> = {};
  if (typeof legacy["beforeTs"] === "number") args["beforeTs"] = legacy["beforeTs"];
  if (Array.isArray(legacy["priorities"])) args["priorities"] = legacy["priorities"];
  if (legacy["onlyIgnored"] === true) args["onlyIgnored"] = true;
  if (Array.isArray(legacy["ruleIds"])) {
    const tags = legacy["ruleIds"].filter((id): id is string => typeof id === "string");
    if (tags.length > 0) args["tags"] = tags;
  }
  if (typeof raw["criteriaLabel"] === "string") args["criteriaSummary"] = raw["criteriaLabel"];
  return args;
}
export function sanitizeCleanupToolArgs(raw: unknown): ProposeLocalCleanupArgs | null {
  const parsed = ProposeLocalCleanupArgsSchema.safeParse(legacyCleanupArgs(raw));
  return parsed.success ? parsed.data : null;
}
function parseDateBoundary(value: string | undefined, endOfDay: boolean): number | undefined {
  if (value === undefined) return undefined;
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T${endOfDay ? "23:59:59.999" : "00:00:00"}` : value;
  const timestamp = new Date(normalized).getTime();
  return Number.isFinite(timestamp) ? timestamp : undefined;
}
function cleanupArgsToFilter(args: ProposeLocalCleanupArgs): LocalCleanupFilter {
  const filter: LocalCleanupFilter = {};
  if (args.stages !== undefined && args.stages.length > 0) filter.stages = args.stages;
  if (args.tags !== undefined && args.tags.length > 0) filter.tags = args.tags;
  if (args.priorities !== undefined && args.priorities.length > 0) filter.priorities = args.priorities;
  if (args.accountId !== undefined) filter.accountId = args.accountId;
  const fromTs = args.fromTs ?? parseDateBoundary(args.fromDate, false);
  let beforeTs = args.beforeTs ?? parseDateBoundary(args.beforeDate, true);
  if (args.olderThanDays !== undefined) beforeTs = Date.now() - args.olderThanDays * DAY_MS;
  if (fromTs !== undefined) filter.fromTs = fromTs;
  if (beforeTs !== undefined) filter.beforeTs = beforeTs;
  if (args.onlyIgnored === true) filter.onlyIgnored = true;
  if (args.keyword !== undefined) filter.keyword = args.keyword;
  if (args.emailIds !== undefined && args.emailIds.length > 0) filter.emailIds = args.emailIds;
  return filter;
}
function cleanupCriteriaLabel(locale: LocaleCode, filter: LocalCleanupFilter, provided: string | undefined): string {
  if (provided !== undefined && provided.trim().length > 0) return provided;
  const zh = locale.startsWith("zh");
  const parts: string[] = [];
  if (filter.stages !== undefined && filter.stages.length > 0) parts.push(zh ? `${filter.stages.length} 个处理阶段` : `${filter.stages.length} stages`);
  if (filter.tags !== undefined && filter.tags.length > 0) parts.push(`${zh ? "标签" : "Tags"}: ${filter.tags.slice(0, 5).join(", ")}`);
  if (filter.priorities !== undefined && filter.priorities.length > 0) parts.push(`${zh ? "优先级" : "Priority"}: ${filter.priorities.join(", ")}`);
  if (filter.accountId !== undefined) parts.push(`${zh ? "账户" : "Account"}: ${filter.accountId}`);
  if (filter.onlyIgnored === true) parts.push(zh ? "仅已忽略邮件" : "Ignored only");
  if (filter.keyword !== undefined) parts.push(`${zh ? "关键词" : "Keyword"}: ${filter.keyword}`);
  if (filter.fromTs !== undefined || filter.beforeTs !== undefined) parts.push(zh ? "指定时间范围" : "Date range");
  if (filter.emailIds !== undefined && filter.emailIds.length > 0) parts.push(zh ? `${filter.emailIds.length} 封指定邮件` : `${filter.emailIds.length} selected messages`);
  return parts.length > 0 ? parts.join(" · ") : (zh ? "全部本地邮件" : "All local messages");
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
const proposalSnapshotMap = new Map<string, readonly string[]>();

export function getProposalSnapshot(proposalId: string): readonly string[] | undefined {
  return proposalSnapshotMap.get(proposalId);
}
export function deleteProposalSnapshot(proposalId: string): void {
  proposalSnapshotMap.delete(proposalId);
}
function newProposal(tool: ToolProposal["tool"], summary: string, payload: Record<string, unknown>): ToolProposal {
  return { id: nextId("proposal"), tool, status: "pending", summary, payload };
}
async function buildCleanupProposal(rawArgs: unknown, locale: LocaleCode): Promise<ToolRunResult> {
  const args = sanitizeCleanupToolArgs(rawArgs);
  if (args === null) {
    return { content: "The cleanup request contained invalid arguments and was ignored." };
  }
  const filter = cleanupArgsToFilter(args);
  const [emails, items, config] = await Promise.all([
    queries.listEmails({ filters: { excludeIgnored: false } }),
    queries.listItems({ filters: { excludeIgnored: false } }),
    queries.getConfig(),
  ]);
  const plan = planLocalCleanup({ emails, items, config, overrides: getOverridesSnapshot(), filter });
  const mode: CleanupMode = args.mode === "tombstone_clear" ? "tombstone_clear" : "hard_clear";
  const stageCounts: CleanupStageCounts = plan.stageCounts;
  const sampleSubjects: LocalCleanupSampleSubject[] = plan.sampleSubjects;
  const snapshotComplete = plan.matchedEmailIds.length <= 500;
  const maxReceivedAt = plan.matchedEmails.reduce((highest, email) => Math.max(highest, email.receivedAt), 0);
  const payload: Record<string, unknown> = {
    filter,
    mode,
    emailCount: plan.matchedEmails.length,
    itemCount: plan.matchedItemCount,
    stageCounts,
    sampleSubjects,
    criteriaLabel: cleanupCriteriaLabel(locale, filter, args.criteriaSummary),
    snapshotComplete,
  };
  if (snapshotComplete) payload["snapshotEmailIds"] = plan.matchedEmailIds;
  else payload["snapshotMaxReceivedAt"] = maxReceivedAt > 0 ? maxReceivedAt : Date.now();
  const proposal = newProposal("propose_local_cleanup", uiT(locale, "tool.purgeTitle"), payload);
  proposalSnapshotMap.set(proposal.id, plan.matchedEmailIds);
  return { content: "Prepared a pending local cleanup proposal for confirmation.", proposal };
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
  return buildCleanupProposal(call.args, locale);
}