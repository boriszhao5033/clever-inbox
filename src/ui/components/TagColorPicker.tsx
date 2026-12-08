import { uiT, type LocaleCode } from "../../index";
import { deriveTagPillPalette, normalizeHexColor } from "../theme/accentPalette";
import { SWATCHES } from "./ruleFormHelpers";

export interface TagColorPickerProps {
  locale: LocaleCode;
  value: string;
  onChange: (value: string) => void;
  allowClear?: boolean;
}

function detectDark(): boolean {
  try {
    return typeof document !== "undefined" && document.documentElement.classList.contains("dark");
  } catch {
    return false;
  }
}

export function TagColorPicker({ locale, value, onChange, allowClear = false }: TagColorPickerProps) {
  const normalized = normalizeHexColor(value);
  const current = normalized ?? "#737373";
  const palette = deriveTagPillPalette(current, detectDark());
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-1">
        <input
          type="color"
          value={current}
          onChange={(event) => onChange(event.target.value.toUpperCase())}
          aria-label={uiT(locale, "projects.tagColor")}
          className="h-6 w-8 rounded-sm border border-[var(--ci-border-default)]"
        />
        {SWATCHES.map((swatch) => (
          <button
            key={swatch}
            type="button"
            aria-label={swatch}
            title={swatch}
            aria-pressed={normalized === swatch.toUpperCase()}
            onClick={() => onChange(swatch.toUpperCase())}
            className="h-5 w-5 rounded-sm border border-[var(--ci-border-default)]"
            style={{ backgroundColor: swatch }}
          />
        ))}
        {allowClear ? (
          <button type="button" onClick={() => onChange("")} className="ci-btn ci-btn-xs">
            {uiT(locale, "projects.tagColorClear")}
          </button>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <span
          data-testid="tag-color-preview"
          className={normalized === null ? "ci-pill-badge ci-badge-neutral" : "ci-pill-badge"}
          style={normalized === null ? undefined : palette}
        >
          {normalized === null ? uiT(locale, "projects.tagColorInherit") : normalized}
        </span>
      </div>
    </div>
  );
}
