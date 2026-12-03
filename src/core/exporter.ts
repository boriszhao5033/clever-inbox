import type { ExportParams, ExportResult, ExtractedItem, StoredEmail, StoredReport } from "../types/email";
import type { Rule, RulesConfig } from "../types/config";
import type { LocaleCode } from "../types/i18n";
import { CoreEngineError, selectScopedData, type ScopedSelection } from "./scopeFilter";
import type { CleverInboxStore } from "./store";
import { t } from "../i18n";
import { restoreLinksInText } from "./verifier";
const UNMATCHED = Symbol("unmatched");
type GroupKey = string | typeof UNMATCHED;
function iso(ts: number): string { return new Date(ts).toISOString(); }
function byReceived(a: { receivedAt: number }, b: { receivedAt: number }): number { return a.receivedAt - b.receivedAt; }
function restore(text: string, email: StoredEmail | undefined): string { return restoreLinksInText(text, email?.linkMap ?? {}); }
function ruleById(config: RulesConfig, ruleId: string | null): Rule | undefined {
  return ruleId === null ? undefined : config.rules.find((rule) => rule.id === ruleId);
}
function formatValue(value: unknown, email: StoredEmail | undefined): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return restore(value, email);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value) ?? "";
}
function statusLabel(locale: LocaleCode, item: ExtractedItem, key: string): string {
  return t(locale, `verify.${item.verifyMap[key] ?? "skipped"}`);
}
async function buildReport(store: CleverInboxStore, reportId: string | undefined): Promise<{ content: string; report: StoredReport }> {
  let report: StoredReport | undefined;
  if (reportId !== undefined) report = await store.reports.get(reportId);
  else for (const candidate of await store.reports.toArray()) if (report === undefined || candidate.createdAt > report.createdAt) report = candidate;
  if (report === undefined) throw new CoreEngineError("engine.error.report_empty");
  const frontmatter = `---
report_id: "${report.id}"
created_at: "${iso(report.createdAt)}"
batch_id: "${report.batchId ?? ""}"
covered_from: "${iso(report.coveredFromTs)}"
covered_to: "${iso(report.coveredToTs)}"
output_language: "${report.outputLanguage}"
item_count: ${report.itemIds.length}
truncated_count: ${report.truncatedCount ?? 0}
---`;
  return { content: `${frontmatter}\n\n${report.markdown.trim()}\n`, report };
}
function emailSection(email: StoredEmail): string {
  return [`## ${email.subject}`, `- From: ${email.sender}`, `- Account: ${email.accountName} (${email.accountId})`, `- Received: ${iso(email.receivedAt)}`, "", restoreLinksInText(email.cleanMarkdown, email.linkMap)].join("\n");
}
function buildCleaned(scoped: ScopedSelection): string {
  const emails = [...scoped.emails].sort(byReceived);
  return emails.length === 0 ? "" : `${emails.map(emailSection).join("\n\n---\n\n")}\n`;
}
function itemSection(item: ExtractedItem, scoped: ScopedSelection, config: RulesConfig, locale: LocaleCode): string {
  const email = scoped.emailMap.get(item.emailId);
  const rule = ruleById(config, item.ruleId);
  const ruleLabel = rule ? `${rule.name} (${rule.id})` : t(locale, "export.unmatched_rule_group");
  const lines = [`## ${restore(item.title, email)}`, `- Rule: ${ruleLabel}`, `- Importance: ${item.importanceScore}`, `- Received: ${iso(item.receivedAt)}`, `- Sender: ${email?.sender ?? ""}`];
  if (item.deadline) lines.push(`- Deadline: ${restore(item.deadline, email)}`);
  if (item.actionUrl) lines.push(`- Action URL: ${restore(item.actionUrl, email)}`);
  if (item.noticeKey) lines.push(`- Notice: ${t(locale, item.noticeKey)}`);
  lines.push("", restore(item.summary, email), "", `Reason: ${restore(item.reason, email)}`);
  const fields = Object.entries(item.fields).map(([key, value]) => `- ${key}: ${formatValue(value, email)} [${statusLabel(locale, item, key)}]`);
  if (fields.length > 0) lines.push("", "Fields:", ...fields);
  return lines.join("\n");
}
function buildItemsMd(scoped: ScopedSelection, config: RulesConfig, locale: LocaleCode): string {
  const items = [...scoped.items].sort(byReceived);
  return items.length === 0 ? "" : `${items.map((item) => itemSection(item, scoped, config, locale)).join("\n\n---\n\n")}\n`;
}
function jsonItem(item: ExtractedItem, scoped: ScopedSelection, config: RulesConfig): Record<string, unknown> {
  const email = scoped.emailMap.get(item.emailId);
  const rule = ruleById(config, item.ruleId);
  const fields: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(item.fields)) fields[key] = typeof value === "string" ? restore(value, email) : value;
  return {
    id: item.id,
    emailId: item.emailId,
    ruleId: item.ruleId,
    ruleName: rule?.name ?? null,
    receivedAt: item.receivedAt,
    title: restore(item.title, email),
    summary: restore(item.summary, email),
    reason: restore(item.reason, email),
    importanceScore: item.importanceScore,
    deadline: item.deadline ? restore(item.deadline, email) : null,
    actionUrl: item.actionUrl ? restore(item.actionUrl, email) : null,
    fields,
    verifyMap: item.verifyMap,
    noticeKey: item.noticeKey ?? null,
    subject: email?.subject ?? "",
    sender: email?.sender ?? "",
    accountId: email?.accountId ?? "",
  };
}
function buildItemsJson(scoped: ScopedSelection, config: RulesConfig, nowIso: string): { content: string; count: number } {
  const items = [...scoped.items].sort(byReceived).map((item) => jsonItem(item, scoped, config));
  const payload = { schema_version: 1, generated_at: nowIso, record_count: items.length, items };
  return { content: JSON.stringify(payload, null, 2), count: items.length };
}
function groupItems(items: readonly ExtractedItem[], config: RulesConfig): Map<GroupKey, ExtractedItem[]> {
  const known = new Set(config.rules.map((rule) => rule.id));
  const groups = new Map<GroupKey, ExtractedItem[]>();
  for (const rule of config.rules) groups.set(rule.id, []);
  groups.set(UNMATCHED, []);
  for (const item of items) {
    const key: GroupKey = item.ruleId !== null && known.has(item.ruleId) ? item.ruleId : UNMATCHED;
    const bucket = groups.get(key) ?? [];
    bucket.push(item);
    groups.set(key, bucket);
  }
  return groups;
}
function bundleEntry(item: ExtractedItem, scoped: ScopedSelection, locale: LocaleCode): string {
  const email = scoped.emailMap.get(item.emailId);
  const lines = [`- ${iso(item.receivedAt)} | ${restore(item.title, email)}`, `  - importance=${item.importanceScore} | sender=${email?.sender ?? ""}`];
  if (item.deadline) lines.push(`  - deadline=${restore(item.deadline, email)}`);
  if (item.actionUrl) lines.push(`  - action=${restore(item.actionUrl, email)}`);
  if (item.summary) lines.push(`  - summary: ${restore(item.summary, email)}`);
  if (item.reason) lines.push(`  - reason: ${restore(item.reason, email)}`);
  const fields = Object.entries(item.fields).map(([key, value]) => `${key}=${formatValue(value, email)}[${statusLabel(locale, item, key)}]`);
  if (fields.length > 0) lines.push(`  - fields: ${fields.join("; ")}`);
  return lines.join("\n");
}
function buildKnowledgeBundle(scoped: ScopedSelection, config: RulesConfig, locale: LocaleCode, nowIso: string): string {
  const items = [...scoped.items].sort(byReceived);
  const groups = groupItems(items, config);
  const ordered: Array<{ title: string; items: ExtractedItem[] }> = [];
  for (const rule of config.rules) {
    const bucket = groups.get(rule.id) ?? [];
    if (bucket.length > 0) ordered.push({ title: `${rule.name} (${rule.id})`, items: bucket.sort(byReceived) });
  }
  const unmatched = groups.get(UNMATCHED) ?? [];
  if (unmatched.length > 0) ordered.push({ title: t(locale, "export.unmatched_rule_group"), items: unmatched.sort(byReceived) });
  const sections = [
    `# ${t(locale, "export.guide_title")}`,
    t(locale, "export.guide_intro"),
    t(locale, "export.stats_line", { count: items.length, generatedAt: nowIso }),
    `Verification status key: [${t(locale, "verify.verified")} / ${t(locale, "verify.mismatch")} / ${t(locale, "verify.skipped")}]`,
  ];
  if (ordered.length > 0) sections.push("Rule counts:", ...ordered.map((group) => `- ${group.title}: ${group.items.length}`));
  sections.push("");
  for (const group of ordered) sections.push(`## ${group.title}`, group.items.map((item) => bundleEntry(item, scoped, locale)).join("\n"));
  return `${sections.join("\n")}\n`;
}
export async function exportData(store: CleverInboxStore, params: ExportParams, initialLocale?: LocaleCode): Promise<ExportResult> {
  const config = await store.getConfig(initialLocale);
  const locale = config.global.ui_locale;
  const nowIso = new Date().toISOString();
  const dateTag = nowIso.slice(0, 10);
  if (params.kind === "report_md") {
    const { content, report } = await buildReport(store, params.reportId);
    return { filename: `clever-inbox-report-${report.id}.md`, mimeType: "text/markdown", content, recordCount: 1 };
  }
  const scoped = await selectScopedData(store, params.timeScope, params.filters);
  if (params.kind === "cleaned_md") {
    return { filename: `clever-inbox-cleaned-${dateTag}.md`, mimeType: "text/markdown", content: buildCleaned(scoped), recordCount: scoped.emails.length };
  }
  if (params.kind === "ai_processed_md") {
    return { filename: `clever-inbox-items-${dateTag}.md`, mimeType: "text/markdown", content: buildItemsMd(scoped, config, locale), recordCount: scoped.items.length };
  }
  if (params.kind === "ai_processed_json") {
    const { content, count } = buildItemsJson(scoped, config, nowIso);
    return { filename: `clever-inbox-items-${dateTag}.json`, mimeType: "application/json", content, recordCount: count };
  }
  return { filename: `clever-inbox-knowledge-bundle-${dateTag}.md`, mimeType: "text/markdown", content: buildKnowledgeBundle(scoped, config, locale, nowIso), recordCount: scoped.items.length };
}
