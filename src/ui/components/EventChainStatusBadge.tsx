import { defaultStageLabel, uiT } from "../../index";
import type { CanonicalEventStage, LocaleCode } from "../../index";

export interface EventChainStatusBadgeProps {
  locale: LocaleCode;
  stage: CanonicalEventStage;
  label?: string;
  onClick?: () => void;
  testId?: string;
  title?: string;
}

const STAGE_CLASS: Readonly<Record<CanonicalEventStage, string>> = {
  urgent: "ci-status-urgent",
  active: "ci-status-active",
  planning: "ci-status-planning",
  mostly_done: "ci-status-mostly_done",
  completed: "ci-status-completed",
};

export function EventChainStatusBadge({ locale, stage, label, onClick, testId, title }: EventChainStatusBadgeProps) {
  const text = label !== undefined && label.trim().length > 0 ? label : defaultStageLabel(stage, locale);
  const className = `ci-status-pill ${STAGE_CLASS[stage]}${onClick === undefined ? "" : " ci-status-pill-btn"}`;
  const hint = title ?? uiT(locale, "chains.changeStatus");
  if (onClick === undefined) {
    return <span data-testid={testId} className={className} title={hint}>{text}</span>;
  }
  return (
    <button type="button" data-testid={testId} className={className} title={hint} onClick={onClick}>
      {text}
    </button>
  );
}