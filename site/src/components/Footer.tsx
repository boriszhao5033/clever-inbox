import { ExternalLink, ShieldCheck } from "lucide-react";
import type { SiteCopy } from "../i18n/siteCopy";
import { GithubIcon, PrismLogo } from "./Header";

interface FooterProps {
  copy: SiteCopy;
}

export function Footer({ copy }: FooterProps): JSX.Element {
  return (
    <footer className="ci-footer">
      <div className="ci-shell">
        <div className="ci-footer-grid">
          <div>
            <a className="ci-brand" href="#top" aria-label={`${copy.brand.name} ${copy.brand.sub}`}>
              <PrismLogo size={28} />
              <span>
                <span className="ci-brand-name">{copy.brand.name}</span>
                <span className="ci-brand-sub">{copy.brand.sub}</span>
              </span>
            </a>
            <p className="ci-footer-tag">{copy.footer.tagline}</p>
            <p className="ci-footer-tag" style={{ marginTop: 8 }}>
              <span className="ci-pill ci-pill-green">
                <ShieldCheck size={10} aria-hidden="true" />
                {copy.footer.safety}
              </span>
            </p>
          </div>
          <div>
            <h4>{copy.footer.product}</h4>
            <div className="ci-footer-links">
              <a href="#docs">{copy.footer.docs}</a>
              <a href="#quickstart">{copy.footer.install}</a>
              <a href="#benchmarks">{copy.nav.benchmarks}</a>
              <a href="#capabilities">{copy.nav.capabilities}</a>
            </div>
          </div>
          <div>
            <h4>{copy.footer.resources}</h4>
            <div className="ci-footer-links">
              <a href="https://clever-inbox.mymemosync.com/downloads/updates.json" target="_blank" rel="noopener noreferrer">
                {copy.footer.updates}
                <ExternalLink size={9} style={{ marginLeft: 4, verticalAlign: "-1px" }} aria-hidden="true" />
              </a>
              <a
                href="https://github.com/Boriszhao5033/clever-inbox/releases"
                target="_blank"
                rel="noopener noreferrer"
              >
                {copy.footer.releases}
                <ExternalLink size={9} style={{ marginLeft: 4, verticalAlign: "-1px" }} aria-hidden="true" />
              </a>
              <a href="https://github.com/Boriszhao5033/clever-inbox" target="_blank" rel="noopener noreferrer">
                {copy.footer.source}
                <ExternalLink size={9} style={{ marginLeft: 4, verticalAlign: "-1px" }} aria-hidden="true" />
              </a>
            </div>
          </div>
          <div>
            <h4>{copy.hero.chipReadonly}</h4>
            <div className="ci-footer-links">
              <span style={{ fontSize: 11, color: "var(--text-muted)", lineHeight: 1.6 }}>{copy.hero.chipLocal}</span>
              <span style={{ fontSize: 11, color: "var(--text-muted)", lineHeight: 1.6 }}>{copy.hero.chipTools}</span>
              <span className="ci-mono" style={{ fontSize: 10, color: "var(--text-faint)" }}>
                clever-inbox@local.extension
              </span>
              <a
                href="https://github.com/Boriszhao5033/clever-inbox"
                target="_blank"
                rel="noopener noreferrer"
                style={{ display: "inline-flex", alignItems: "center", gap: 5 }}
              >
                <GithubIcon size={13} />
                {copy.nav.github}
              </a>
            </div>
          </div>
        </div>
        <div className="ci-footer-bottom">
          <span className="ci-mono">Clever Inbox v1.1.0</span>
          <span>·</span>
          <span>{copy.footer.copyright}</span>
          <span className="ci-safety">
            <ShieldCheck size={10} aria-hidden="true" />
            {copy.footer.safety}
          </span>
          <span className="ci-footer-disclaimer">{copy.footer.disclaimer}</span>
        </div>
      </div>
    </footer>
  );
}