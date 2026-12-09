import { useMemo, useState } from "react";
import { uiT, type LocaleCode } from "../../index";

const PINNED_TIMEZONES: readonly string[] = [
  "Australia/Sydney",
  "Asia/Shanghai",
  "Asia/Hong_Kong",
  "Asia/Tokyo",
  "Europe/London",
  "America/New_York",
  "America/Los_Angeles",
  "UTC",
];

interface IntlWithSupportedValues {
  supportedValuesOf?: (key: string) => string[];
}

function collectTimeZones(stored: string): string[] {
  const intl = Intl as unknown as IntlWithSupportedValues;
  let available: string[] = [];
  try {
    if (typeof intl.supportedValuesOf === "function") {
      available = intl.supportedValuesOf("timeZone");
    }
  } catch {
    available = [];
  }
  const trimmed = stored.trim();
  const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const extras = [trimmed, detected].filter((zone) => zone.length > 0);
  const seen = new Set<string>();
  const result: string[] = [];
  for (const zone of [...PINNED_TIMEZONES, ...available, ...extras]) {
    if (!seen.has(zone)) {
      seen.add(zone);
      result.push(zone);
    }
  }
  return result;
}

function resolveOffset(zone: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      timeZoneName: "longOffset",
    }).formatToParts(new Date());
    const raw = parts.find((part) => part.type === "timeZoneName")?.value ?? "GMT";
    const normalized = raw.replace("GMT", "UTC");
    if (normalized === "UTC" || normalized === "UTC+00:00" || normalized === "UTC-00:00") {
      return "UTC+00:00";
    }
    return normalized;
  } catch {
    return "UTC+00:00";
  }
}

function optionLabel(zone: string, offset: string): string {
  return `(${offset}) ${zone}`;
}

function optionClass(selected: boolean): string {
  const base = "block w-full px-2 py-1 text-left text-[11px]";
  return selected
    ? `${base} bg-[var(--ci-bg-selected)] font-semibold`
    : `${base} hover:bg-[var(--ci-bg-hover)]`;
}

export interface TimezonePickerProps {
  locale: LocaleCode;
  value: string;
  onChange: (zone: string) => void;
}

export function TimezonePicker({ locale, value, onChange }: TimezonePickerProps) {
  const [search, setSearch] = useState("");
  const zones = useMemo(() => collectTimeZones(value), [value]);
  const entries = useMemo(
    () => zones.map((zone) => ({ zone, label: optionLabel(zone, resolveOffset(zone)) })),
    [zones],
  );
  const query = search.trim().toLowerCase();
  const filtered = query.length === 0
    ? entries
    : entries.filter(
        (entry) => entry.zone.toLowerCase().includes(query) || entry.label.toLowerCase().includes(query),
      );
  const pinned = filtered.filter((entry) => PINNED_TIMEZONES.includes(entry.zone));
  const rest = filtered.filter((entry) => !PINNED_TIMEZONES.includes(entry.zone));
  const selectedEntry = entries.find((entry) => entry.zone === value);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="text"
          data-testid="pref-timezone-search"
          value={search}
          placeholder={uiT(locale, "pref.timezoneSearch")}
          onChange={(event) => setSearch(event.target.value)}
          className="ci-input min-w-0 flex-1 px-2 py-1 text-xs"
        />
        <button
          type="button"
          data-testid="pref-timezone-auto"
          onClick={() => onChange(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC")}
          className="ci-btn ci-btn-xs"
        >
          {uiT(locale, "pref.timezoneAutoDetect")}
        </button>
      </div>
      {selectedEntry !== undefined ? (
        <p className="text-[11px] ci-text-secondary" data-testid="pref-timezone-selected">
          {selectedEntry.label}
        </p>
      ) : null}
      <div
        role="listbox"
        aria-label={uiT(locale, "pref.timezone")}
        className="max-h-48 overflow-y-auto rounded border border-[var(--ci-border-default)]"
      >
        {pinned.length > 0 ? (
          <p className="px-2 pt-1.5 text-[10px] font-semibold uppercase tracking-wide ci-text-muted">
            {uiT(locale, "pref.timezoneCommon")}
          </p>
        ) : null}
        {pinned.map((entry) => (
          <button
            key={entry.zone}
            type="button"
            role="option"
            aria-selected={entry.zone === value}
            onClick={() => onChange(entry.zone)}
            className={optionClass(entry.zone === value)}
          >
            {entry.label}
          </button>
        ))}
        {rest.map((entry) => (
          <button
            key={entry.zone}
            type="button"
            role="option"
            aria-selected={entry.zone === value}
            onClick={() => onChange(entry.zone)}
            className={optionClass(entry.zone === value)}
          >
            {entry.label}
          </button>
        ))}
        {filtered.length === 0 ? (
          <p className="px-2 py-2 text-[11px] ci-text-muted" data-testid="pref-timezone-empty">
            {uiT(locale, "pref.timezoneEmpty")}
          </p>
        ) : null}
      </div>
    </div>
  );
}