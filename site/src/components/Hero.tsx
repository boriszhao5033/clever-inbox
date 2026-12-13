import { useEffect, useState } from "react";
import { ArrowRight, Check, Copy, Download, ShieldCheck } from "lucide-react";
import type { SiteCopy } from "../i18n/siteCopy";
import { formatFileSize, isRealSha256, useReleaseMeta } from "../lib/releaseMeta";
import { GeometricLatticeCanvas } from "./GeometricLatticeCanvas";
import { WorkspacePreview } from "./WorkspacePreview";
import { GithubIcon } from "./Header";

interface HeroProps {
  copy: SiteCopy;
}

const XPI_PATH = "/downloads/clever-inbox-v1.1.0.xpi";
const MIRROR_URL =
  "https://github.com/Boriszhao5033/clever-inbox/releases/download/v1.1.0/clever-inbox-v1.1.0.xpi";
const UPDATES_URL = "https://clever-inbox.mymemosync.com/downloads/updates.json";
const EXTENSION_ID = "clever-inbox@local.extension";

export function Hero({ copy }: HeroProps): JSX.Element {
  const meta = useReleaseMeta();
  const [copyState, setCopyState] = useState<"idle" | "copied" | "unavailable">("idle");
  const hasSha = isRealSha256(meta.sha256);
  const shortSha = hasSha ? `${meta.sha256.slice(0, 12)}…${meta.sha256.slice(-8)}` : copy.hero.checksumPending;

  useEffect(() => {
    if (copyState === "idle") return undefined;
    const timer = window.setTimeout(() => setCopyState("idle"), 2400);
    return () => window.clearTimeout(timer);
  }, [copyState]);

  async function copySha(): Promise<void> {
    if (!hasSha) {
      setCopyState("unavailable");
      return;
    }
    try {
      await navigator.clipboard.writeText(meta.sha256);
      setCopyState("copied");
    } catch {
      setCopyState("unavailable");
    }
  }

  return (
    <section className="ci-hero" id="top">
      <GeometricLatticeCanvas />
      <div className="ci-hero-mask" aria-hidden="true" />
      <div className="ci-hero-content">
        <div className="ci-shell ci-hero-grid">
          <div>
            <span className="ci-release-badge">
              <strong>
                <span className="ci-dot" />
                v{meta.version}
              </strong>
              {copy.hero.badge.replace(/^v[\d.]+\s*(正式版|Official Release)?\s*·?\s*/, "")}
            </span>
            <h1 className="ci-hero-title">
              {copy.hero.titleLead}
              <span className="ci-accent">{copy.hero.titleAccent}</span>
              <span className="ci-title-tail">{copy.hero.titleTail}</span>
            </h1>
            <p className="ci-hero-sub">{copy.hero.subtitle}</p>
            <div className="ci-hero-chips">
              <span className="ci-pill ci-pill-accent">
                <ShieldCheck size={11} aria-hidden="true" />
                {copy.hero.chipLocal}
              </span>
              <span className="ci-pill ci-pill-green">
                <ShieldCheck size={11} aria-hidden="true" />
                {copy.hero.chipReadonly}
              </span>
              <span className="ci-pill">
                <Check size={11} aria-hidden="true" />
                {copy.hero.chipTools}
              </span>
            </div>
            <div className="ci-hero-actions">
              <div className="ci-download-cluster">
                <a
                  className="ci-btn ci-btn-primary"
                  data-testid="hero-download-xpi"
                  href={XPI_PATH}
                  download="clever-inbox-v1.1.0.xpi"
                >
                  <Download size={15} aria-hidden="true" />
                  {copy.hero.downloadCta}
                </a>
                <span className="ci-download-hint">
                  <span>
                    {copy.hero.downloadSize} · <b className="ci-tabular">{formatFileSize(meta.sizeBytes)}</b>
                  </span>
                  <span className="ci-auto">
                    <span className="ci-dot" />
                    {copy.hero.autoUpdate}
                  </span>
                </span>
              </div>
              <a className="ci-btn ci-btn-ghost" href="#quickstart">
                {copy.hero.installCta}
                <ArrowRight size={14} aria-hidden="true" />
              </a>
              <a
                className="ci-btn ci-btn-secondary"
                href="https://github.com/Boriszhao5033/clever-inbox"
                target="_blank"
                rel="noopener noreferrer"
              >
                <GithubIcon size={15} />
                {copy.hero.githubCta}
              </a>
            </div>
            <div className="ci-verify">
              <div className="ci-verify-row">
                <span className="ci-verify-label">{copy.hero.checksumLabel}</span>
                <span className="ci-verify-value" title={hasSha ? meta.sha256 : undefined}>
                  {shortSha}
                </span>
                <button
                  type="button"
                  className="ci-copy-btn"
                  data-testid="copy-sha256-btn"
                  onClick={() => void copySha()}
                  title={copy.hero.copySha}
                >
                  {copyState === "copied" ? <Check size={10} aria-hidden="true" /> : <Copy size={10} aria-hidden="true" />}
                  {copyState === "copied"
                    ? copy.hero.copied
                    : copyState === "unavailable"
                      ? copy.hero.copyUnavailable
                      : copy.hero.copySha}
                </button>
              </div>
              <div className="ci-verify-row">
                <span className="ci-verify-label">{copy.hero.mirrorLabel}</span>
                <span className="ci-verify-value">
                  <a href={MIRROR_URL} target="_blank" rel="noopener noreferrer">
                    {MIRROR_URL}
                  </a>
                </span>
              </div>
              <div className="ci-verify-row">
                <span className="ci-verify-label">{copy.hero.updatesLabel}</span>
                <span className="ci-verify-value">
                  <a href={UPDATES_URL} target="_blank" rel="noopener noreferrer">
                    {UPDATES_URL}
                  </a>
                </span>
              </div>
              <div className="ci-verify-row">
                <span className="ci-verify-label">{copy.hero.extensionIdLabel}</span>
                <span className="ci-verify-value">{EXTENSION_ID}</span>
              </div>
            </div>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 5,
                marginTop: 9,
                fontSize: 10,
                color: "var(--text-faint)",
              }}
            >
              <ShieldCheck size={11} style={{ color: "var(--green)" }} aria-hidden="true" />
              {copy.hero.securityNote}
            </div>
          </div>
          <WorkspacePreview copy={copy} />
        </div>
      </div>
    </section>
  );
}