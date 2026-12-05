import { useState } from "react";
import type { LocaleCode, Rule } from "../../index";

export interface TagBadgeGroupProps {
  rules: readonly Rule[];
  ruleIds: readonly (string | null)[];
  extraTags?: readonly string[];
  maxVisible?: number;
  locale: LocaleCode;
}

interface TagEntry {
  key: string;
  label: string;
  color: string;
}

const HEX_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const BADGE_CLASS =
  "inline-flex items-center gap-1 rounded-sm border border-[var(--ci-border-default)] px-1.5 py-0.5 text-[11px] text-[var(--ci-text-secondary)] dark:border-[var(--ci-border-default)] dark:text-[var(--ci-text-secondary)]";
const TOGGLE_CLASS =
  "rounded-sm border border-[var(--ci-border-default)] px-1.5 py-0.5 text-[11px] text-[var(--ci-text-secondary)] hover:bg-[var(--ci-bg-hover)] dark:border-[var(--ci-border-default)] dark:text-[var(--ci-text-secondary)] ";

function safeColor(value: string | undefined): string {
  const color = value?.trim() ?? "";
  return HEX_COLOR.test(color) ? color : "#737373";
}

function priorityRank(priority: Rule["priority"]): number {
  return priority === "high" ? 0 : priority === "medium" ? 1 : 2;
}

export function TagBadgeGroup({ rules, ruleIds, extraTags, maxVisible, locale }: TagBadgeGroupProps) {
  const [expanded, setExpanded] = useState(false);
  const seen = new Set<string>();
  const matched = ruleIds
    .map((ruleId) => (ruleId === null ? undefined : rules.find((rule) => rule.id === ruleId)))
    .filter((rule): rule is Rule => rule !== undefined && rule.enabled)
    .filter((rule) => {
      if (seen.has(rule.id)) return false;
      seen.add(rule.id);
      return true;
    })
    .sort((left, right) => priorityRank(left.priority) - priorityRank(right.priority));
  const tags: TagEntry[] = [
    ...matched.map((rule) => ({ key: `r:${rule.id}`, label: rule.name, color: safeColor(rule.color) })),
    ...(extraTags ?? []).map((tag, index) => ({ key: `e:${index}`, label: tag, color: "#737373" })),
  ];
  if (tags.length === 0) return null;
  const limit = Math.max(0, maxVisible ?? 2);
  const visible = expanded ? tags : tags.slice(0, limit);
  const hidden = tags.length - limit;
  const chinese = locale.toLowerCase().startsWith("zh");
  const toggleLabel = expanded ? (chinese ? "收起" : "Collapse") : chinese ? `还有 ${hidden} 个` : `${hidden} more`;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {visible.map((tag) => (
        <span key={tag.key} className={BADGE_CLASS}>
          <span className="h-2 w-2 shrink-0 border border-[var(--ci-border-default)]" style={{ backgroundColor: tag.color }} />
          {tag.label}
        </span>
      ))}
      {tags.length > limit ? (
        <button type="button" onClick={() => setExpanded((value) => !value)} aria-label={toggleLabel} title={toggleLabel} className={TOGGLE_CLASS}>
          {expanded ? "−" : `+${hidden}`}
        </button>
      ) : null}
    </span>
  );
}