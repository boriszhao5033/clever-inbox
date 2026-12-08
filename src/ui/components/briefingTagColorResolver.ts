import type { EventChainRecord, ExtractedItem, Rule } from "../../index";
import { normalizeHexColor } from "../theme/accentPalette";
import type { TrackedProject } from "../state/projectStore";

export interface BriefingTagResolverInputs {
  rules: readonly Rule[];
  projects: readonly TrackedProject[];
  items: readonly ExtractedItem[];
  reportItemIds: readonly string[];
  eventChains: readonly EventChainRecord[];
}

export type BriefingTagResolver = (tag: string, fullItemText: string) => string | null;

const COURSE_CODE = /[A-Za-z]{2,8}\s?-?\d{2,5}/g;

function colorOf(value: string | undefined): string | null {
  if (value === undefined) return null;
  return normalizeHexColor(value);
}

function addColor(map: Map<string, string>, key: string, color: string | null): void {
  const normalized = key.trim().toLowerCase();
  if (normalized.length === 0 || color === null) return;
  if (!map.has(normalized)) map.set(normalized, color);
}

function splitKeywords(hint: string): string[] {
  return hint
    .split(/[\s,\uFF0C\u3001;/|]+/)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length >= 2);
}

function collectStrings(value: unknown, out: string[]): void {
  if (typeof value === "string") {
    if (value.trim().length > 0) out.push(value);
    return;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    out.push(String(value));
    return;
  }
  if (Array.isArray(value)) {
    for (const entry of value) collectStrings(entry, out);
    return;
  }
  if (typeof value === "object" && value !== null) {
    for (const entry of Object.values(value as Record<string, unknown>)) collectStrings(entry, out);
  }
}

function fieldText(fields: Record<string, unknown>): string {
  const out: string[] = [];
  collectStrings(fields, out);
  return out.join(" ");
}

function projectColor(project: TrackedProject, ruleColorById: ReadonlyMap<string, string>): string | null {
  const direct = colorOf(project.color);
  if (direct !== null) return direct;
  for (const ruleId of project.linkedRuleIds) {
    const inherited = ruleColorById.get(ruleId);
    if (inherited !== undefined) return inherited;
  }
  return null;
}

export function createBriefingTagResolver(inputs: BriefingTagResolverInputs): BriefingTagResolver {
  const ruleColorById = new Map<string, string>();
  const direct = new Map<string, string>();
  for (const rule of inputs.rules) {
    const color = colorOf(rule.color);
    if (color === null) continue;
    ruleColorById.set(rule.id, color);
    addColor(direct, rule.name, color);
  }

  const attribution = new Map<string, string>();
  for (const project of inputs.projects) {
    const color = projectColor(project, ruleColorById);
    if (color === null) continue;
    addColor(direct, project.name, color);
    for (const keyword of project.keywordFilters) addColor(attribution, keyword, color);
  }

  for (const chain of inputs.eventChains) {
    if (chain.projectId === null) continue;
    const project = inputs.projects.find((entry) => entry.id === chain.projectId);
    if (project === undefined) continue;
    const color = projectColor(project, ruleColorById);
    if (color === null) continue;
    addColor(attribution, chain.topicKey, color);
    addColor(attribution, chain.title, color);
  }

  const reportSet = new Set(inputs.reportItemIds);
  const orderedItems = [...inputs.items].sort((left, right) => {
    const leftRank = reportSet.has(left.id) ? 0 : 1;
    const rightRank = reportSet.has(right.id) ? 0 : 1;
    return leftRank - rightRank || right.receivedAt - left.receivedAt;
  });

  const itemColor = new Map<string, string>();
  for (const item of orderedItems) {
    if (item.ruleId === null) continue;
    const color = ruleColorById.get(item.ruleId);
    if (color === undefined) continue;
    itemColor.set(item.id, color);
    const extraTags = item.ext["extra_tags"];
    if (Array.isArray(extraTags)) {
      for (const entry of extraTags) {
        if (typeof entry === "string") addColor(attribution, entry, color);
      }
    }
    for (const key of ["topic_key", "chain_title"]) {
      const value = item.ext[key];
      if (typeof value === "string") addColor(attribution, value, color);
    }
    const haystack = [item.title, item.summary, fieldText(item.fields)].join(" ");
    for (const match of haystack.matchAll(COURSE_CODE)) {
      addColor(attribution, match[0] ?? "", color);
    }
    const rule = inputs.rules.find((entry) => entry.id === item.ruleId);
    if (rule !== undefined) {
      for (const keyword of splitKeywords(rule.match_hint)) addColor(attribution, keyword, color);
    }
  }

  const reportItems = reportSet.size > 0
    ? orderedItems.filter((item) => reportSet.has(item.id))
    : orderedItems;

  return (tag: string, fullItemText: string): string | null => {
    const key = tag.trim().toLowerCase();
    const directColor = direct.get(key);
    if (directColor !== undefined) return directColor;
    const attributed = attribution.get(key);
    if (attributed !== undefined) return attributed;
    const fullText = fullItemText.toLowerCase();
    for (const item of reportItems) {
      const color = itemColor.get(item.id);
      if (color === undefined) continue;
      const title = item.title.trim().toLowerCase();
      if (title.length >= 3 && (fullText.includes(title) || title.includes(key))) return color;
      const tokens = title.split(/[^a-z0-9\u4e00-\u9fff]+/).filter((token) => token.length >= 3);
      if (tokens.some((token) => fullText.includes(token))) return color;
    }
    return null;
  };
}
