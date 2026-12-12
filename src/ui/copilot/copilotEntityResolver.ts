import { normalizeTopicKey } from "../../index";
import type { EventChainRecord, EventNodeRecord, Rule, StoredEmail } from "../../index";
import type { ToolName } from "../state/chatStore";
import type { MemoryScope } from "../state/memoryStore";
import type { ProjectColumn, ProjectTableRow, TrackedProject } from "../state/projectStore";
import type { MailAccountInfo } from "../../index";

export interface ToolValidationCandidate {
  id: string;
  name: string;
  extra?: string;
}

export interface ToolValidationFailure {
  ok: false;
  errorCode: string;
  field?: string;
  message: string;
  userFriendlyMessage: string;
  validCandidates?: readonly ToolValidationCandidate[];
}

export interface ToolValidationErrorPayload extends ToolValidationFailure {
  tool: ToolName;
}

export function toToolValidationPayload(failure: ToolValidationFailure, tool: ToolName): ToolValidationErrorPayload {
  return { ...failure, tool };
}

const FREE_BILINGUAL = "自由事件链（未归入项目） / Free event chain (not assigned to a project)";

const FREE_PROJECT_ALIASES: ReadonlySet<string> = new Set<string>([
  "", "null", "none", "nil", "free", "unassigned", "free_chains", "__free__", "__free_chains__",
  "free event chains", "free event chain", "free event chains (unassigned)",
  "自由事件链", "自由事件链（未归入项目）", "自由事件链(未归入项目)", "自由链", "无项目", "无项目归属", "未归入项目", "不属于任何项目",
].map((entry) => entry.trim().toLowerCase()));

function fail(
  errorCode: string,
  message: string,
  userFriendlyMessage: string,
  field?: string,
  validCandidates?: readonly ToolValidationCandidate[],
): ToolValidationFailure {
  return {
    ok: false,
    errorCode,
    field,
    message,
    userFriendlyMessage,
    ...(validCandidates !== undefined ? { validCandidates } : {}),
  };
}

export interface ProjectAffiliation {
  projectId: string | null;
  projectName: string | null;
  isFreeAlias: boolean;
}

export type ProjectAffiliationResult = ({ ok: true } & ProjectAffiliation) | ToolValidationFailure;

export function isFreeProjectAlias(rawValue: unknown): boolean {
  if (rawValue === undefined || rawValue === null) return true;
  if (typeof rawValue !== "string") return false;
  return FREE_PROJECT_ALIASES.has(rawValue.trim().toLowerCase());
}

function projectSuccess(project: TrackedProject): ProjectAffiliationResult {
  return { ok: true, projectId: project.id, projectName: project.name, isFreeAlias: false };
}

function freeProject(): ProjectAffiliationResult {
  return { ok: true, projectId: null, projectName: null, isFreeAlias: true };
}

function projectCandidates(projects: readonly TrackedProject[]): ToolValidationCandidate[] {
  return projects.map((project) => ({ id: project.id, name: project.name, extra: project.setName ?? undefined }));
}

export function resolveProjectAffiliation(rawValue: unknown, projects: readonly TrackedProject[]): ProjectAffiliationResult {
  if (rawValue === undefined || rawValue === null || typeof rawValue !== "string") return freeProject();
  const text = rawValue.trim();
  if (text.length === 0 || FREE_PROJECT_ALIASES.has(text.toLowerCase())) return freeProject();
  const byId = projects.find((project) => project.id === text);
  if (byId !== undefined) return projectSuccess(byId);
  const lowered = text.toLowerCase();
  const exact = projects.filter((project) => project.name.trim().toLowerCase() === lowered);
  if (exact.length === 1) return projectSuccess(exact[0] as TrackedProject);
  if (exact.length > 1) {
    return fail(
      "PROJECT_AMBIGUOUS",
      `Multiple projects share the name "${text}"; choose one by its projectId.`,
      `多个项目同名，请从候选里选择具体项目。 / Several projects share this name; choose a specific project.`,
      "projectId",
      exact.map((project) => ({ id: project.id, name: project.name })),
    );
  }
  const partial = projects.filter((project) => project.name.trim().toLowerCase().includes(lowered));
  if (partial.length === 1) return projectSuccess(partial[0] as TrackedProject);
  if (partial.length > 1) {
    return fail(
      "PROJECT_AMBIGUOUS",
      `The project name "${text}" matches several projects; choose one by its projectId.`,
      `多个匹配的项目，请从候选里选择一个。 / Several projects match; choose one from the candidates.`,
      "projectId",
      partial.map((project) => ({ id: project.id, name: project.name })),
    );
  }
  return fail(
    "PROJECT_NOT_FOUND",
    `No project matched "${text}".`,
    `没有找到该项目，请从候选列表中选择。 / Project not found; choose one from the candidates.`,
    "projectId",
    projectCandidates(projects),
  );
}

export interface RuleReference {
  ruleId: string | null;
  ruleName: string | null;
}

export type RuleReferenceResult = ({ ok: true } & RuleReference) | ToolValidationFailure;

function ruleCandidates(rules: readonly Rule[]): ToolValidationCandidate[] {
  return rules.map((rule) => ({ id: rule.id, name: rule.name }));
}

export function resolveRuleReference(rawValue: unknown, rules: readonly Rule[]): RuleReferenceResult {
  if (rawValue === undefined || rawValue === null || typeof rawValue !== "string") {
    return { ok: true, ruleId: null, ruleName: null };
  }
  const text = rawValue.trim();
  if (text.length === 0) return { ok: true, ruleId: null, ruleName: null };
  const byId = rules.find((rule) => rule.id === text);
  if (byId !== undefined) return { ok: true, ruleId: byId.id, ruleName: byId.name };
  const lowered = text.toLowerCase();
  const exact = rules.filter((rule) => rule.name.trim().toLowerCase() === lowered);
  if (exact.length === 1) return { ok: true, ruleId: exact[0]?.id ?? null, ruleName: exact[0]?.name ?? null };
  if (exact.length > 1) {
    return fail(
      "RULE_AMBIGUOUS",
      `Multiple rules share the name "${text}"; choose one by its rule id.`,
      `多个规则同名，请从候选里选择具体规则。 / Several rules share this name; choose a specific rule.`,
      "ruleId",
      exact.map((rule) => ({ id: rule.id, name: rule.name })),
    );
  }
  const partial = rules.filter((rule) => rule.name.trim().toLowerCase().includes(lowered));
  if (partial.length === 1) return { ok: true, ruleId: partial[0]?.id ?? null, ruleName: partial[0]?.name ?? null };
  if (partial.length > 1) {
    return fail(
      "RULE_AMBIGUOUS",
      `The rule name "${text}" matches several rules; choose one by its rule id.`,
      `多个匹配的规则，请从候选里选择一个。 / Several rules match; choose one from the candidates.`,
      "ruleId",
      partial.map((rule) => ({ id: rule.id, name: rule.name })),
    );
  }
  return fail(
    "RULE_NOT_FOUND",
    `No rule matched "${text}".`,
    `没有找到该分类规则，请从候选列表中选择。 / Rule not found; choose one from the candidates.`,
    "ruleId",
    ruleCandidates(rules),
  );
}

export interface EventChainReferenceParams {
  chainId?: string;
  title?: string;
  topicKey?: string;
  requireExplicitIdMatch?: boolean;
}

export type EventChainReferenceResult = { ok: true; chain: EventChainRecord | null } | ToolValidationFailure;

function chainCandidates(chains: readonly EventChainRecord[]): ToolValidationCandidate[] {
  return chains.map((chain) => ({
    id: chain.id,
    name: chain.title,
    extra: chain.projectId === null ? FREE_BILINGUAL : chain.projectId,
  }));
}

function uniqueTitleMatch(text: string, chains: readonly EventChainRecord[]): EventChainRecord | null {
  const lowered = text.trim().toLowerCase();
  if (lowered.length === 0) return null;
  const exact = chains.filter((chain) => chain.title.trim().toLowerCase() === lowered);
  return exact.length === 1 ? exact[0] as EventChainRecord : null;
}

export function resolveEventChainReference(
  params: EventChainReferenceParams,
  chains: readonly EventChainRecord[],
): EventChainReferenceResult {
  const explicitId = (params.chainId ?? "").trim();
  const topicRaw = (params.topicKey ?? "").trim();
  const titleRaw = (params.title ?? "").trim();
  if (explicitId.length > 0) {
    const byId = chains.find((chain) => chain.id === explicitId);
    if (byId !== undefined) return { ok: true, chain: byId };
    const normalized = normalizeTopicKey(explicitId);
    const byTopic = chains.find((chain) => chain.topicKey === normalized || chain.topicKey === explicitId);
    if (byTopic !== undefined) return { ok: true, chain: byTopic };
    const byTitle = uniqueTitleMatch(explicitId, chains);
    if (byTitle !== null) return { ok: true, chain: byTitle };
    return fail(
      "CHAIN_NOT_FOUND",
      `No event chain matched id, topic key, or title "${explicitId}".`,
      `没有找到该事件链，请从候选列表中选择。 / Event chain not found; choose one from the candidates.`,
      "chainId",
      chainCandidates(chains),
    );
  }
  if (topicRaw.length > 0) {
    const normalized = normalizeTopicKey(topicRaw);
    const byTopic = chains.find((chain) => chain.topicKey === normalized || chain.topicKey === topicRaw);
    if (byTopic !== undefined) return { ok: true, chain: byTopic };
  }
  if (titleRaw.length > 0) {
    const byTitle = uniqueTitleMatch(titleRaw, chains);
    if (byTitle !== null) return { ok: true, chain: byTitle };
  }
  return { ok: true, chain: null };
}

export type NodeValidationResult = { ok: true; nodes: EventNodeRecord[] } | ToolValidationFailure;

export function validateNodesBelongToChain(
  nodeIds: readonly string[],
  targetChainId: string | null | undefined,
  allNodes: readonly EventNodeRecord[],
): NodeValidationResult {
  const wanted = [...new Set(nodeIds.map((id) => id.trim()).filter((id) => id.length > 0))];
  if (wanted.length === 0) {
    return fail(
      "INVALID_ARGUMENTS",
      "At least one node id is required.",
      `请至少选择一个进展节点。 / Choose at least one progress entry.`,
      "nodeIds",
    );
  }
  const byId = new Map(allNodes.map((node) => [node.id, node] as const));
  const missing = wanted.filter((id) => !byId.has(id));
  if (missing.length > 0) {
    return fail(
      "NODE_NOT_FOUND",
      `These node ids were not found: ${missing.join(", ")}.`,
      `部分进展节点不存在，请从候选列表中选择。 / Some progress entries were not found; choose from the candidates.`,
      "nodeIds",
      allNodes.slice(0, 60).map((node) => ({ id: node.id, name: node.title, extra: node.chainId })),
    );
  }
  const nodes = wanted.map((id) => byId.get(id) as EventNodeRecord);
  if (targetChainId !== null && targetChainId !== undefined && targetChainId.trim().length > 0) {
    const mismatched = nodes.filter((node) => node.chainId !== targetChainId);
    if (mismatched.length > 0) {
      return fail(
        "NODE_CHAIN_MISMATCH",
        `These nodes do not belong to chain ${targetChainId}: ${mismatched.map((node) => `${node.id} (chain ${node.chainId})`).join(", ")}.`,
        `部分进展节点不属于目标事件链。 / Some progress entries belong to a different event chain.`,
        "nodeIds",
        mismatched.map((node) => ({ id: node.id, name: node.title, extra: node.chainId })),
      );
    }
  }
  return { ok: true, nodes };
}

export interface MergeChainsValidation {
  target: EventChainRecord;
  sources: EventChainRecord[];
}

export type MergeChainsResult = ({ ok: true } & MergeChainsValidation) | ToolValidationFailure;

export function validateMergeChains(
  targetChainId: string,
  sourceChainIds: readonly string[],
  allChains: readonly EventChainRecord[],
): MergeChainsResult {
  const targetId = targetChainId.trim();
  if (targetId.length === 0) {
    return fail("CHAIN_NOT_FOUND", "merge_chains requires a targetChainId.", `请指定要合并到的目标事件链。 / Choose a target event chain to merge into.`, "targetChainId", chainCandidates(allChains));
  }
  const target = allChains.find((chain) => chain.id === targetId);
  if (target === undefined) {
    return fail("CHAIN_NOT_FOUND", `Target chain ${targetId} was not found.`, `没有找到目标事件链，请从候选列表中选择。 / Target event chain not found; choose one from the candidates.`, "targetChainId", chainCandidates(allChains));
  }
  const sourceIds = [...new Set(sourceChainIds.map((id) => id.trim()).filter((id) => id.length > 0))];
  if (sourceIds.includes(targetId)) {
    return fail(
      "CHAIN_SELF_MERGE",
      `The target chain ${targetId} cannot also appear in sourceChainIds.`,
      `不能把事件链合并到它自己，请去掉重复的目标链。 / A chain cannot be merged into itself; remove the duplicate target.`,
      "sourceChainIds",
    );
  }
  const sources: EventChainRecord[] = [];
  const missing: string[] = [];
  for (const sourceId of sourceIds) {
    const source = allChains.find((chain) => chain.id === sourceId);
    if (source === undefined) missing.push(sourceId);
    else sources.push(source);
  }
  if (missing.length > 0) {
    return fail("CHAIN_NOT_FOUND", `Source chains were not found: ${missing.join(", ")}.`, `部分待合并事件链不存在，请从候选列表中选择。 / Some source event chains were not found; choose from the candidates.`, "sourceChainIds", chainCandidates(allChains));
  }
  return { ok: true, target, sources };
}

export type EmailValidationResult = { ok: true; emails: StoredEmail[] } | ToolValidationFailure;

export function validateEmailsExist(
  emailIds: readonly string[],
  emailsById: ReadonlyMap<string, StoredEmail>,
  recentEmails: readonly StoredEmail[],
): EmailValidationResult {
  const wanted = [...new Set(emailIds.map((id) => id.trim()).filter((id) => id.length > 0))];
  if (wanted.length === 0) return { ok: true, emails: [] };
  const missing = wanted.filter((id) => !emailsById.has(id));
  if (missing.length > 0) {
    return fail(
      "EMAIL_NOT_FOUND",
      `These message ids were not found locally: ${missing.join(", ")}.`,
      `部分邮件在本地不存在，请重新选择邮件。 / Some messages are not available locally; please reselect them.`,
      "emailIds",
      recentEmails.slice(0, 20).map((email) => ({ id: email.id, name: email.subject || email.id, extra: email.sender })),
    );
  }
  return { ok: true, emails: wanted.map((id) => emailsById.get(id) as StoredEmail) };
}

export interface AccountReference {
  accountId: string | null;
  accountName: string | null;
}

export type AccountReferenceResult = ({ ok: true } & AccountReference) | ToolValidationFailure;

export function resolveAccountReference(rawAccountId: unknown, knownAccounts: readonly MailAccountInfo[]): AccountReferenceResult {
  if (rawAccountId === undefined || rawAccountId === null || typeof rawAccountId !== "string") {
    return { ok: true, accountId: null, accountName: null };
  }
  const text = rawAccountId.trim();
  if (text.length === 0) return { ok: true, accountId: null, accountName: null };
  const lowered = text.toLowerCase();
  const byId = knownAccounts.find((account) => account.id === text);
  if (byId !== undefined) return { ok: true, accountId: byId.id, accountName: byId.name };
  const byName = knownAccounts.filter((account) => account.name.trim().toLowerCase() === lowered);
  if (byName.length === 1) return { ok: true, accountId: byName[0]?.id ?? null, accountName: byName[0]?.name ?? null };
  if (byName.length > 1) {
    return fail("ACCOUNT_AMBIGUOUS", `Several accounts match "${text}".`, `多个账户匹配，请从候选里选择。 / Several accounts match; choose one from the candidates.`, "accountId", byName.map((account) => ({ id: account.id, name: account.name })));
  }
  if (knownAccounts.length === 0) return { ok: true, accountId: text, accountName: text };
  return fail("ACCOUNT_NOT_FOUND", `No account matched "${text}".`, `没有找到该邮件账户，请从候选列表中选择。 / Account not found; choose one from the candidates.`, "accountId", knownAccounts.map((account) => ({ id: account.id, name: account.name })));
}

export interface MemoryScopeResolution {
  scope: MemoryScope;
  scopeDisplayLabel: string;
}

export type MemoryScopeResult = ({ ok: true } & MemoryScopeResolution) | ToolValidationFailure;

export function resolveMemoryScope(
  rawScope: unknown,
  projects: readonly TrackedProject[],
  rules: readonly Rule[],
): MemoryScopeResult {
  if (rawScope === undefined || rawScope === null) {
    return { ok: true, scope: "global", scopeDisplayLabel: "Global / 全局" };
  }
  if (typeof rawScope !== "string") {
    return fail("INVALID_ARGUMENTS", "scope must be a string such as global, chat_only, project:<name>, or rule:<name>.", `记忆范围格式不正确，请使用全局、仅本对话、项目或规则。 / Invalid memory scope.`, "scope");
  }
  const text = rawScope.trim();
  if (text.length === 0 || text.toLowerCase() === "global") {
    return { ok: true, scope: "global", scopeDisplayLabel: "Global / 全局" };
  }
  if (text.toLowerCase() === "chat_only") {
    return { ok: true, scope: "chat_only", scopeDisplayLabel: "This chat / 仅本对话" };
  }
  if (text.startsWith("project:")) {
    const rest = text.slice("project:".length).trim();
    if (rest.length === 0) {
      return fail("INVALID_ARGUMENTS", "project: scope requires a project id or name.", `请选择要关联的项目。 / Choose the related project.`, "scope", projectCandidates(projects));
    }
    const resolved = resolveProjectAffiliation(rest, projects);
    if (!resolved.ok) return resolved;
    if (resolved.projectId === null) {
      return fail("PROJECT_NOT_FOUND", `No real project matched "${rest}" for a memory scope.`, `记忆范围必须指向真实项目，请从候选列表中选择。 / The memory scope must point to a real project; choose one from the candidates.`, "scope", projectCandidates(projects));
    }
    return { ok: true, scope: `project:${resolved.projectId}`, scopeDisplayLabel: resolved.projectName ?? resolved.projectId };
  }
  if (text.startsWith("rule:")) {
    const rest = text.slice("rule:".length).trim();
    if (rest.length === 0) {
      return fail("INVALID_ARGUMENTS", "rule: scope requires a rule id or name.", `请选择要关联的分类规则。 / Choose the related rule.`, "scope", ruleCandidates(rules));
    }
    const resolved = resolveRuleReference(rest, rules);
    if (!resolved.ok) return resolved;
    if (resolved.ruleId === null) {
      return fail("RULE_NOT_FOUND", `No rule matched "${rest}" for a memory scope.`, `记忆范围必须指向真实分类规则，请从候选列表中选择。 / The memory scope must point to a real rule; choose one from the candidates.`, "scope", ruleCandidates(rules));
    }
    return { ok: true, scope: `rule:${resolved.ruleId}`, scopeDisplayLabel: resolved.ruleName ?? resolved.ruleId };
  }
  if (!text.includes(":")) {
    return { ok: true, scope: "global", scopeDisplayLabel: "Global / 全局" };
  }
  return fail(
    "INVALID_ARGUMENTS",
    "Unsupported scope prefix. Use global, chat_only, project:<id or name>, or rule:<id or name>.",
    `记忆范围格式不正确，请使用全局、仅本对话、项目或规则。 / Unsupported memory scope; use global, chat only, project, or rule.`,
    "scope",
    [...projectCandidates(projects), ...ruleCandidates(rules)],
  );
}

export interface ProjectCellTarget {
  project: TrackedProject;
  row: ProjectTableRow;
  column: ProjectColumn;
}

export type ProjectCellTargetResult = ({ ok: true } & ProjectCellTarget) | ToolValidationFailure;

function columnCandidates(project: TrackedProject): ToolValidationCandidate[] {
  return project.columns.map((column) => ({ id: column.key, name: column.label }));
}

function rowCandidates(project: TrackedProject): ToolValidationCandidate[] {
  return project.rows.slice(0, 80).map((row) => ({ id: row.id, name: row.emailId ?? row.id, extra: row.emailId }));
}

export function resolveProjectCellTarget(
  rawProjectId: unknown,
  rawRowId: unknown,
  rawColKey: unknown,
  projects: readonly TrackedProject[],
): ProjectCellTargetResult {
  const projectText = typeof rawProjectId === "string" ? rawProjectId.trim() : "";
  if (projectText.length === 0) {
    return fail("PROJECT_NOT_FOUND", "projectId is required for a project cell target.", `请先选择项目表格。 / Choose a project table first.`, "projectId", projectCandidates(projects));
  }
  const byId = projects.find((project) => project.id === projectText);
  const byName = projects.filter((project) => project.name.trim().toLowerCase() === projectText.toLowerCase());
  const project = byId ?? (byName.length === 1 ? byName[0] as TrackedProject : undefined);
  if (project === undefined) {
    return fail("PROJECT_NOT_FOUND", `No project matched "${projectText}".`, `没有找到该项目表格，请从候选列表中选择。 / Project table not found; choose one from the candidates.`, "projectId", projectCandidates(projects));
  }
  const rowText = typeof rawRowId === "string" ? rawRowId.trim() : "";
  if (rowText.length === 0) {
    return fail("PROJECT_ROW_NOT_FOUND", "rowId is required for a project cell target.", `请先选择表格中的一行。 / Choose a table row first.`, "rowId", rowCandidates(project));
  }
  const row = project.rows.find((entry) => entry.id === rowText) ?? project.rows.find((entry) => entry.emailId !== undefined && entry.emailId === rowText);
  if (row === undefined) {
    return fail("PROJECT_ROW_NOT_FOUND", `No row matched "${rowText}" in project ${project.id}.`, `没有找到该表格行，请从候选列表中选择。 / Table row not found; choose one from the candidates.`, "rowId", rowCandidates(project));
  }
  const colText = typeof rawColKey === "string" ? rawColKey.trim() : "";
  if (colText.length === 0) {
    return fail("PROJECT_COLUMN_NOT_FOUND", "colKey is required for a project cell target.", `请先选择表格中的一个字段。 / Choose a table column first.`, "colKey", columnCandidates(project));
  }
  const column = project.columns.find((entry) => entry.key === colText)
    ?? project.columns.find((entry) => entry.label.trim().toLowerCase() === colText.toLowerCase());
  if (column === undefined) {
    return fail("PROJECT_COLUMN_NOT_FOUND", `No column matched "${colText}" in project ${project.id}.`, `没有找到该表格字段，请从候选列表中选择。 / Table column not found; choose one from the candidates.`, "colKey", columnCandidates(project));
  }
  return { ok: true, project, row, column };
}
