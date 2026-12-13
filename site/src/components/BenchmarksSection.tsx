import { Gauge, Mail, ShieldCheck, Zap } from "lucide-react";
import type { SiteCopy } from "../i18n/siteCopy";

interface BenchmarksSectionProps {
  copy: SiteCopy;
}

const ICONS = [Gauge, Zap, Gauge, ShieldCheck] as const;

export function BenchmarksSection({ copy }: BenchmarksSectionProps): JSX.Element {
  return (
    <section className="ci-section" id="benchmarks">
      <div className="ci-shell">
        <div className="ci-section-head">
          <span className="ci-eyebrow">{copy.benchmarks.eyebrow}</span>
          <h2 className="ci-section-title">{copy.benchmarks.title}</h2>
          <p className="ci-section-sub">{copy.benchmarks.subtitle}</p>
        </div>
        <div className="ci-bench-grid">
          {copy.benchmarks.cards.map((card, index) => {
            const Icon = ICONS[index] ?? Mail;
            return (
              <article className="ci-bench-card" key={card.label}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                  <div className="ci-bench-value">
                    <strong>{card.value}</strong>
                    <span>{card.unit}</span>
                  </div>
                  <Icon size={15} style={{ color: "var(--text-faint)", opacity: 0.7 }} aria-hidden="true" />
                </div>
                <div className="ci-bench-label">{card.label}</div>
                <div className="ci-bench-detail">{card.detail}</div>
                <div className="ci-bench-extra">{card.extra}</div>
              </article>
            );
          })}
        </div>
        <div className="ci-rate-strip">
          <span className="ci-rate-title">{copy.benchmarks.rateTitle}</span>
          {copy.benchmarks.rates.map((rate) => (
            <span className="ci-rate" key={rate.name}>
              {rate.name}
              <b>{rate.price}</b>
            </span>
          ))}
          <span className="ci-rate-note">{copy.benchmarks.rateNote}</span>
        </div>
      </div>
    </section>
  );
}