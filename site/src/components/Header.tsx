import { Monitor, Moon, Sun } from "lucide-react";
import type { SiteCopy } from "../i18n/siteCopy";
import type { SitePreferences, ThemeMode } from "../lib/themeAndLocale";

interface HeaderProps {
  copy: SiteCopy;
  preferences: SitePreferences;
}

export function GithubIcon({ size = 16 }: { size?: number }): JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M9 19c-4.3 1.4-4.3-2.5-6-3m12 5v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.2 4.2 0 0 0-.1-3.2s-1.1-.3-3.5 1.3a12.3 12.3 0 0 0-6.2 0C6.5 2.8 5.4 3.1 5.4 3.1a4.2 4.2 0 0 0-.1 3.2A4.6 4.6 0 0 0 4 9.5c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21" />
    </svg>
  );
}

export function PrismLogo({ size = 32 }: { size?: number }): JSX.Element {
  return (
    <svg
      className="ci-logo-mark"
      width={size}
      height={size}
      viewBox="0 0 64 64"
      role="img"
      aria-label="Clever Inbox"
    >
      <defs>
        <linearGradient id="ci-prism-top" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#7db4ff" />
          <stop offset="1" stopColor="#3d8bff" />
        </linearGradient>
        <linearGradient id="ci-prism-left" x1="0" y1="0" x2="0.7" y2="1">
          <stop offset="0" stopColor="#1d7afc" />
          <stop offset="1" stopColor="#0f4fb8" />
        </linearGradient>
        <linearGradient id="ci-prism-right" x1="0" y1="0" x2="1" y2="0.8">
          <stop offset="0" stopColor="#1a6ef0" />
          <stop offset="1" stopColor="#0a3f96" />
        </linearGradient>
      </defs>
      <rect x="1" y="1" width="62" height="62" rx="15" fill="#0a0e15" />
      <rect x="1.5" y="1.5" width="61" height="61" rx="14.5" fill="none" stroke="rgba(148,163,184,0.24)" />
      <path d="M32 11 51 22.5 32 34 13 22.5Z" fill="url(#ci-prism-top)" />
      <path d="M13 22.5 32 34v19L13 41.5Z" fill="url(#ci-prism-left)" />
      <path d="M51 22.5 32 34v19l19-11.5Z" fill="url(#ci-prism-right)" />
      <path d="M32 15.5 45.5 23.5 32 31.5 18.5 23.5Z" fill="none" stroke="rgba(255,255,255,0.34)" strokeWidth="1" />
    </svg>
  );
}

const THEME_OPTIONS: readonly { mode: ThemeMode; icon: typeof Monitor; testId: string }[] = [
  { mode: "auto", icon: Monitor, testId: "theme-btn-auto" },
  { mode: "light", icon: Sun, testId: "theme-btn-light" },
  { mode: "dark", icon: Moon, testId: "theme-btn-dark" },
];

export function Header({ copy, preferences }: HeaderProps): JSX.Element {
  const themeLabels: Record<ThemeMode, string> = {
    auto: copy.theme.auto,
    light: copy.theme.light,
    dark: copy.theme.dark,
  };
  return (
    <header className="ci-header">
      <div className="ci-shell ci-header-inner">
        <a className="ci-brand" href="#top" aria-label={`${copy.brand.name} ${copy.brand.sub}`}>
          <PrismLogo />
          <span>
            <span className="ci-brand-name">{copy.brand.name}</span>
            <span className="ci-brand-sub">{copy.brand.sub}</span>
          </span>
        </a>
        <span className="ci-version-pill">
          <span className="ci-dot" />v1.1.0
        </span>
        <nav className="ci-nav" aria-label="Primary">
          <a className="ci-nav-link" href="#benchmarks">
            {copy.nav.benchmarks}
          </a>
          <a className="ci-nav-link" href="#capabilities">
            {copy.nav.capabilities}
          </a>
          <a className="ci-nav-link" href="#quickstart">
            {copy.nav.quickstart}
          </a>
          <a className="ci-nav-link" href="#docs">
            {copy.nav.docs}
          </a>
        </nav>
        <div className="ci-header-tools">
          <div className="ci-seg" data-testid="theme-switcher" role="group" aria-label={copy.theme.label}>
            {THEME_OPTIONS.map((option) => {
              const Icon = option.icon;
              return (
                <button
                  key={option.mode}
                  type="button"
                  className="ci-seg-btn"
                  data-testid={option.testId}
                  aria-pressed={preferences.themeMode === option.mode}
                  aria-label={themeLabels[option.mode]}
                  title={themeLabels[option.mode]}
                  onClick={() => preferences.setThemeMode(option.mode)}
                >
                  <Icon size={13} aria-hidden="true" />
                  <span>{themeLabels[option.mode]}</span>
                </button>
              );
            })}
          </div>
          <div className="ci-seg" data-testid="locale-switcher" role="group" aria-label={copy.locale.label}>
            <button
              type="button"
              className="ci-seg-btn"
              aria-pressed={preferences.locale === "zh-CN"}
              onClick={() => preferences.setLocale("zh-CN")}
            >
              {copy.locale.zh}
            </button>
            <button
              type="button"
              className="ci-seg-btn"
              aria-pressed={preferences.locale === "en-US"}
              onClick={() => preferences.setLocale("en-US")}
            >
              {copy.locale.en}
            </button>
          </div>
          <a
            className="ci-icon-btn"
            href="https://github.com/Boriszhao5033/clever-inbox"
            target="_blank"
            rel="noopener noreferrer"
            aria-label={copy.nav.github}
            title={copy.nav.github}
          >
            <GithubIcon size={16} />
          </a>
        </div>
      </div>
    </header>
  );
}