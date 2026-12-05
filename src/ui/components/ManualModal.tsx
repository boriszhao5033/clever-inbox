import { useEffect, useState } from "react";
import { BookOpen, X } from "lucide-react";
import { uiT, type LocaleCode } from "../../index";
import { getManualMarkdown } from "../../docs";
import { SafeMarkdown } from "./SafeMarkdown";

export interface ManualModalProps {
  open: boolean;
  locale: LocaleCode;
  onClose: () => void;
}

export function ManualModal({ open, locale, onClose }: ManualModalProps) {
  const [previewLocale, setPreviewLocale] = useState<LocaleCode>(locale);
  const chinese = previewLocale.trim().toLowerCase().startsWith("zh");

  useEffect(() => {
    if (open) setPreviewLocale(locale);
  }, [open, locale]);

  useEffect(() => {
    if (!open) return undefined;
    function handleKey(event: KeyboardEvent): void {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [open, onClose]);

  if (!open) return null;

  const languageBase = "rounded-sm border px-2 py-1 text-[11px]";
  const activeLanguage = "ci-active";
  const idleLanguage = "border-[var(--ci-border-default)] text-[var(--ci-text-secondary)] hover:bg-[var(--ci-bg-hover)] dark:border-[var(--ci-border-default)] dark:text-[var(--ci-text-secondary)] ";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(0,0,0,0.45)] p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={uiT(locale, "manual.title")}
        className="flex max-h-[85vh] w-[min(920px,100%)] flex-col border border-[var(--ci-border-default)] bg-[var(--ci-bg-canvas)] dark:border-[var(--ci-border-default)] dark:bg-[var(--ci-bg-canvas)]"
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--ci-border-default)] px-4 py-2 dark:border-[var(--ci-border-default)]">
          <div className="flex items-center gap-2 text-sm font-semibold text-[var(--ci-text-primary)]">
            <BookOpen size={15} />
            {uiT(locale, "manual.title")}
          </div>
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => setPreviewLocale("zh-CN")} className={`${languageBase} ${chinese ? activeLanguage : idleLanguage}`}>
              {uiT(locale, "manual.langZh")}
            </button>
            <button type="button" onClick={() => setPreviewLocale("en-US")} className={`${languageBase} ${!chinese ? activeLanguage : idleLanguage}`}>
              {uiT(locale, "manual.langEn")}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={uiT(locale, "common.close")}
              title={uiT(locale, "common.close")}
              className="rounded-sm border border-[var(--ci-border-default)] p-1 text-[var(--ci-text-secondary)] hover:bg-[var(--ci-bg-hover)] dark:border-[var(--ci-border-default)] dark:text-[var(--ci-text-secondary)] "
            >
              <X size={14} />
            </button>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <SafeMarkdown content={getManualMarkdown(previewLocale)} />
        </div>
      </div>
    </div>
  );
}
