import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { Check } from "lucide-react";
import { uiT, type LocaleCode } from "../../index";
import {
  ACCENT_PRESETS,
  buildAccentShadeSteps,
  contrastRatio,
  deriveAccentVariables,
  hexToRgb,
  hsvToRgb,
  normalizeHexColor,
  resolveSafeAccentHex,
  rgbToHex,
  rgbToHsv,
  type AccentCssVariables,
  type HsvColor,
} from "../theme/accentPalette";
import { uiActions, useUiState } from "../state/uiStore";

export interface AccentColorPickerCardProps {
  locale: LocaleCode;
}

const labelClass = "text-[11px] font-medium uppercase tracking-wide ci-text-muted";
const smallButtonClass = "ci-btn ci-btn-xs";
const HUE_TRACK = "linear-gradient(to right, #ff0000 0%, #ffff00 17%, #00ff00 33%, #00ffff 50%, #0000ff 67%, #ff00ff 83%, #ff0000 100%)";

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function previewCard(vars: AccentCssVariables, isDark: boolean, locale: LocaleCode): JSX.Element {
  const surface = isDark ? "#1a1e24" : "#ffffff";
  const border = isDark ? "#2f3640" : "#d5dce6";
  const heading = isDark ? "#eceff4" : "#111418";
  const primaryStyle: CSSProperties = {
    backgroundColor: vars["--accent-primary"],
    color: vars["--accent-on-primary"],
  };
  const tabStyle: CSSProperties = {
    backgroundColor: vars["--accent-subtle-bg"],
    borderColor: vars["--accent-border"],
    color: vars["--accent-text"],
  };
  return (
    <div className="rounded border p-2" style={{ backgroundColor: surface, borderColor: border }}>
      <p className="text-[10px] font-semibold uppercase tracking-wide" style={{ color: heading }}>
        {uiT(locale, isDark ? "pref.accentPreviewDark" : "pref.accentPreviewLight")}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span className="rounded px-2 py-1 text-[11px] font-medium" style={primaryStyle}>
          {uiT(locale, "pref.accentPreviewPrimaryBtn")}
        </span>
        <span className="rounded border px-2 py-1 text-[11px] font-medium" style={tabStyle}>
          {uiT(locale, "pref.accentPreviewActiveTab")}
        </span>
      </div>
    </div>
  );
}

export function AccentColorPickerCard({ locale }: AccentColorPickerCardProps) {
  const uiState = useUiState();
  const activeHex = resolveSafeAccentHex(uiState.accentColor);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(activeHex);
  const [hexInvalid, setHexInvalid] = useState(false);
  const [hsv, setHsv] = useState<HsvColor>(() => rgbToHsv(hexToRgb(activeHex)));
  const [dragging, setDragging] = useState(false);
  const hueRef = useRef(hsv.h);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const hexInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const inputFocused = typeof document !== "undefined" && document.activeElement === hexInputRef.current;
    if (!inputFocused) {
      setDraft(activeHex);
      setHexInvalid(false);
    }
    const next = rgbToHsv(hexToRgb(activeHex));
    if (next.s < 0.02 || next.v < 0.02) {
      setHsv({ h: hueRef.current, s: next.s, v: next.v });
      return;
    }
    hueRef.current = next.h;
    setHsv(next);
  }, [activeHex]);

  const applyHsv = useCallback((next: HsvColor): void => {
    hueRef.current = next.h;
    setHsv(next);
    uiActions.setAccentColor(rgbToHex(hsvToRgb(next)));
  }, []);

  const updateFromPointer = useCallback((clientX: number, clientY: number): void => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const saturation = clamp01((clientX - rect.left) / rect.width);
    const value = 1 - clamp01((clientY - rect.top) / rect.height);
    applyHsv({ h: hueRef.current, s: saturation, v: value });
  }, [applyHsv]);

  useEffect(() => {
    if (!dragging) return;
    const handleMove = (event: MouseEvent): void => {
      updateFromPointer(event.clientX, event.clientY);
    };
    const handleUp = (): void => {
      setDragging(false);
    };
    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
    return () => {
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
    };
  }, [dragging, updateFromPointer]);

  function handleCanvasMouseDown(event: ReactMouseEvent<HTMLDivElement>): void {
    event.preventDefault();
    setDragging(true);
    updateFromPointer(event.clientX, event.clientY);
  }

  function handleHueChange(event: ChangeEvent<HTMLInputElement>): void {
    const hue = Number(event.target.value);
    applyHsv({
      h: hue,
      s: hsv.s < 0.02 ? 0.85 : hsv.s,
      v: hsv.v < 0.02 ? 0.75 : hsv.v,
    });
  }

  function handleHexChange(event: ChangeEvent<HTMLInputElement>): void {
    const value = event.target.value;
    setDraft(value);
    const normalized = normalizeHexColor(value);
    if (normalized === null) {
      setHexInvalid(value.trim().length > 0);
      return;
    }
    setHexInvalid(false);
    uiActions.setAccentColor(normalized);
  }

  function handleHexBlur(): void {
    setDraft(activeHex);
    setHexInvalid(false);
  }

  const shadeSteps = buildAccentShadeSteps(activeHex);
  const lightVars = deriveAccentVariables(activeHex, false);
  const darkVars = deriveAccentVariables(activeHex, true);
  const canvasStyle: CSSProperties = {
    backgroundImage: `linear-gradient(to top, #000000, transparent), linear-gradient(to right, #ffffff, transparent), linear-gradient(hsl(${Math.round(hsv.h)}, 100%, 50%), hsl(${Math.round(hsv.h)}, 100%, 50%))`,
    touchAction: "none",
  };
  const markerStyle: CSSProperties = {
    left: `${hsv.s * 100}%`,
    top: `${(1 - hsv.v) * 100}%`,
    backgroundColor: activeHex,
    borderRadius: "50%",
    boxShadow: "0 0 0 1px rgba(0, 0, 0, 0.55)",
  };

  return (
    <div className="border-t border-[var(--ci-border-default)] pt-3" data-testid="accent-color-card">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-xs font-semibold uppercase tracking-wide">{uiT(locale, "pref.accentColor")}</h3>
          <p className="mt-0.5 text-[11px] ci-text-muted">{uiT(locale, "pref.accentColorHint")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <button type="button" data-testid="accent-reset-default" onClick={() => uiActions.resetAccentColor()} className={smallButtonClass}>
            {uiT(locale, "pref.accentResetDefault")}
          </button>
          <button
            type="button"
            data-testid="accent-picker-toggle"
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
            className={smallButtonClass}
          >
            {uiT(locale, open ? "pref.accentPickerCollapse" : "pref.accentCustomToggle")}
          </button>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-4 gap-2" role="group" aria-label={uiT(locale, "pref.accentColor")}>
        {ACCENT_PRESETS.map((preset) => {
          const selected = normalizeHexColor(activeHex) === preset.hex;
          const label = uiT(locale, preset.labelKey);
          const checkColor = contrastRatio(preset.hex, "#ffffff") >= 3 ? "#ffffff" : "#0f1216";
          return (
            <button
              key={preset.id}
              type="button"
              data-testid={`accent-preset-${preset.id}`}
              aria-label={label}
              title={label}
              aria-pressed={selected}
              onClick={() => uiActions.setAccentColor(preset.hex)}
              className="flex min-w-0 flex-col items-center gap-1"
            >
              <span
                className="flex h-7 w-full items-center justify-center rounded"
                style={{
                  backgroundColor: preset.hex,
                  boxShadow: selected
                    ? "0 0 0 2px var(--ci-bg-elevated), 0 0 0 3px var(--ci-text-primary)"
                    : "inset 0 0 0 1px rgba(0, 0, 0, 0.14)",
                }}
              >
                {selected ? <Check size={13} color={checkColor} /> : null}
              </span>
              <span className="w-full truncate text-center text-[10px] ci-text-secondary">{label}</span>
            </button>
          );
        })}
      </div>

      {open ? (
        <div className="mt-3 space-y-3 rounded border border-[var(--ci-border-default)] p-3" data-testid="accent-picker-card">
          <div
            ref={canvasRef}
            data-testid="accent-sv-canvas"
            role="presentation"
            onMouseDown={handleCanvasMouseDown}
            className="relative h-32 w-full cursor-crosshair overflow-hidden rounded border border-[var(--ci-border-default)]"
            style={canvasStyle}
          >
            <span
              className="pointer-events-none absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 border-2 border-white"
              style={markerStyle}
            />
          </div>

          <label className="flex items-center gap-2">
            <span className={`${labelClass} shrink-0`}>{uiT(locale, "pref.accentHueLabel")}</span>
            <input
              type="range"
              min={0}
              max={360}
              step={1}
              value={Math.round(hsv.h)}
              onChange={handleHueChange}
              data-testid="accent-hue-slider"
              aria-label={uiT(locale, "pref.accentHueLabel")}
              className="h-2 min-w-0 flex-1 cursor-pointer appearance-none rounded"
              style={{ backgroundImage: HUE_TRACK }}
            />
            <span className="w-8 text-right text-[10px] ci-text-muted">{Math.round(hsv.h)}°</span>
          </label>

          <div>
            <label className="flex flex-wrap items-center gap-2">
              <span className={`${labelClass} shrink-0`}>{uiT(locale, "pref.accentHexLabel")}</span>
              <input
                type="text"
                value={draft}
                onChange={handleHexChange}
                onBlur={handleHexBlur}
                ref={hexInputRef}
                data-testid="accent-hex-input"
                aria-label={uiT(locale, "pref.accentHexLabel")}
                aria-invalid={hexInvalid}
                spellCheck={false}
                className="ci-input w-28 px-2 py-1 text-xs"
              />
            </label>
            {hexInvalid ? (
              <p data-testid="accent-hex-error" className="mt-1 text-[10px] ci-text-muted">
                {uiT(locale, "pref.accentHexInvalid")}
              </p>
            ) : null}
          </div>

          <div data-testid="accent-shade-steps">
            <p className={labelClass}>{uiT(locale, "pref.accentShadesLabel")}</p>
            <div className="mt-1 flex gap-1">
              {shadeSteps.map((shade, index) => (
                <button
                  key={shade}
                  type="button"
                  data-testid={`accent-shade-${index}`}
                  aria-label={`${uiT(locale, "pref.accentShadesLabel")} ${index + 1}`}
                  title={shade}
                  onClick={() => uiActions.setAccentColor(shade)}
                  className="h-6 flex-1 rounded border border-[var(--ci-border-default)]"
                  style={{ backgroundColor: shade }}
                />
              ))}
            </div>
          </div>

          <div data-testid="accent-dual-preview">
            <p className={labelClass}>{uiT(locale, "pref.accentPreviewLabel")}</p>
            <div className="mt-1 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {previewCard(lightVars, false, locale)}
              {previewCard(darkVars, true, locale)}
            </div>
          </div>

          <div className="flex justify-end">
            <button type="button" data-testid="accent-reset-default-card" onClick={() => uiActions.resetAccentColor()} className={smallButtonClass}>
              {uiT(locale, "pref.accentResetDefault")}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}