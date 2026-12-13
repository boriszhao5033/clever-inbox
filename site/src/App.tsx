import { useSitePreferences } from "./lib/themeAndLocale";
import { SITE_COPY } from "./i18n/siteCopy";
import { Header } from "./components/Header";
import { Hero } from "./components/Hero";
import { BenchmarksSection } from "./components/BenchmarksSection";
import { BentoCapabilities } from "./components/BentoCapabilities";
import { QuickStartAndKeyGen } from "./components/QuickStartAndKeyGen";
import { DocsCenter } from "./DocsCenter";
import { Footer } from "./components/Footer";

export function App(): JSX.Element {
  const preferences = useSitePreferences();
  const copy = SITE_COPY[preferences.locale];

  return (
    <div>
      <a
        href="#benchmarks"
        style={{
          position: "absolute",
          left: -9999,
          top: 8,
          zIndex: 100,
          padding: "8px 12px",
          borderRadius: 8,
          background: "var(--surface-solid)",
          border: "1px solid var(--border-strong)",
        }}
      >
        Skip
      </a>
      <Header copy={copy} preferences={preferences} />
      <main>
        <Hero copy={copy} />
        <BenchmarksSection copy={copy} />
        <BentoCapabilities copy={copy} />
        <QuickStartAndKeyGen copy={copy} />
        <DocsCenter copy={copy} locale={preferences.locale} onSelectLocale={preferences.setLocale} />
      </main>
      <Footer copy={copy} />
    </div>
  );
}