import { useEffect, useState } from "react";
import { Check, Copy, Download, Eye, EyeOff, ExternalLink, Lock, ShieldCheck } from "lucide-react";
import type { SiteCopy } from "../i18n/siteCopy";
import {
  DEFAULT_DEEPSEEK_BASE_URL,
  DEFAULT_DEEPSEEK_MODEL,
  KEY_CONFIG_FILENAME,
  generateKeyConfigJson,
  generateKeyConfigObject,
  maskApiKeyForPreview,
} from "../lib/keyConfigGenerator";

type OsKey = "windows" | "macos" | "linux";
type Feedback = "idle" | "downloaded" | "copied";

interface QuickStartAndKeyGenProps {
  copy: SiteCopy;
}

function detectOs(): OsKey {
  if (typeof navigator === "undefined") return "windows";
  const agent = navigator.userAgent.toLowerCase();
  if (agent.includes("mac") || agent.includes("iphone") || agent.includes("ipad")) return "macos";
  if (agent.includes("win")) return "windows";
  return "linux";
}

const OS_LABELS: Record<OsKey, string> = {
  windows: "Windows",
  macos: "macOS",
  linux: "Linux",
};

export function QuickStartAndKeyGen({ copy }: QuickStartAndKeyGenProps): JSX.Element {
  const [os, setOs] = useState<OsKey>(() => detectOs());
  const [providerIndex, setProviderIndex] = useState(0);
  const [baseUrl, setBaseUrl] = useState(DEFAULT_DEEPSEEK_BASE_URL);
  const [model, setModel] = useState(DEFAULT_DEEPSEEK_MODEL);
  const [apiKey, setApiKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [usePrimaryForAll, setUsePrimaryForAll] = useState(true);
  const [feedback, setFeedback] = useState<Feedback>("idle");

  useEffect(() => {
    if (feedback === "idle") return undefined;
    const timer = window.setTimeout(() => setFeedback("idle"), 4200);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  const previewObject = generateKeyConfigObject({ baseUrl, model, apiKey: "", usePrimaryForAll });
  previewObject.primary.apiKey =
    apiKey.trim().length > 0 ? maskApiKeyForPreview(apiKey) : copy.quickstart.previewEmptyKey;
  const previewJson = JSON.stringify(previewObject, null, 2);

  function buildConfigJson(): string {
    return generateKeyConfigJson({ baseUrl, model, apiKey, usePrimaryForAll });
  }

  function downloadConfig(): void {
    const json = buildConfigJson();
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = KEY_CONFIG_FILENAME;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    window.setTimeout(() => URL.revokeObjectURL(url), 1200);
    setFeedback("downloaded");
  }

  async function copyConfig(): Promise<void> {
    const json = buildConfigJson();
    try {
      await navigator.clipboard.writeText(json);
      setFeedback("copied");
    } catch {
      setFeedback("idle");
    }
  }

  const activeProvider = copy.quickstart.providers[providerIndex] ?? copy.quickstart.providers[0];

  return (
    <section className="ci-section" id="quickstart">
      <div className="ci-shell">
        <div className="ci-section-head">
          <span className="ci-eyebrow">{copy.quickstart.eyebrow}</span>
          <h2 className="ci-section-title">{copy.quickstart.title}</h2>
          <p className="ci-section-sub">{copy.quickstart.subtitle}</p>
        </div>
        <div className="ci-quickstart">
          <article className="ci-step">
            <div className="ci-step-num">{copy.quickstart.stepOne}</div>
            <div>
              <h3>{copy.quickstart.s1title}</h3>
              <p>{copy.quickstart.s1body}</p>
              <div className="ci-os-row">
                <span className="ci-pill ci-pill-green">
                  <Check size={11} aria-hidden="true" />
                  {copy.quickstart.osDetected}: {OS_LABELS[os]}
                </span>
                <span style={{ fontSize: 10, color: "var(--text-faint)" }}>{copy.quickstart.osManual}</span>
                <div className="ci-seg" role="group" aria-label={copy.quickstart.osManual}>
                  {(Object.keys(OS_LABELS) as OsKey[]).map((key) => (
                    <button
                      key={key}
                      type="button"
                      className="ci-seg-btn"
                      aria-pressed={os === key}
                      data-testid={`os-btn-${key}`}
                      onClick={() => setOs(key)}
                    >
                      {OS_LABELS[key]}
                    </button>
                  ))}
                </div>
                <a
                  className="ci-btn ci-btn-secondary ci-btn-sm"
                  href="https://www.thunderbird.net"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <ExternalLink size={12} aria-hidden="true" />
                  {copy.quickstart.thunderbirdCta}
                </a>
              </div>
              <div className="ci-provider-tabs" role="tablist" aria-label={copy.quickstart.providerTitle}>
                {copy.quickstart.providers.map((provider, index) => (
                  <button
                    key={provider.name}
                    type="button"
                    role="tab"
                    className="ci-provider-tab"
                    aria-selected={providerIndex === index}
                    onClick={() => setProviderIndex(index)}
                  >
                    {provider.name}
                  </button>
                ))}
              </div>
              {activeProvider !== undefined ? (
                <div className="ci-provider-panel" role="tabpanel">
                  <ul>
                    {activeProvider.points.map((point) => (
                      <li key={point}>{point}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
              <p className="ci-provider-hint">
                <ShieldCheck size={10} style={{ verticalAlign: "-1px", marginRight: 3 }} aria-hidden="true" />
                {copy.quickstart.providerHint}
              </p>
            </div>
          </article>

          <article className="ci-step">
            <div className="ci-step-num">{copy.quickstart.stepTwo}</div>
            <div>
              <h3>{copy.quickstart.s2title}</h3>
              <p>{copy.quickstart.s2body}</p>
              <ol className="ci-install-steps">
                {copy.quickstart.s2steps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
              <div className="ci-callout">
                <ShieldCheck size={13} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
                <span>{copy.quickstart.s2warning}</span>
              </div>
              <div className="ci-callout ci-callout-green">
                <Check size={13} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
                <span>{copy.quickstart.s2auto}</span>
              </div>
              <div className="ci-os-row">
                <a
                  className="ci-btn ci-btn-primary ci-btn-sm"
                  href="/downloads/clever-inbox-v1.1.0.xpi"
                  download="clever-inbox-v1.1.0.xpi"
                >
                  <Download size={12} aria-hidden="true" />
                  {copy.hero.downloadCta}
                </a>
                <span className="ci-pill">
                  <Lock size={10} aria-hidden="true" />
                  clever-inbox@local.extension
                </span>
              </div>
            </div>
          </article>

          <article className="ci-step" id="keygen">
            <div className="ci-step-num">{copy.quickstart.stepThree}</div>
            <div>
              <h3>{copy.quickstart.s3title}</h3>
              <p>{copy.quickstart.s3body}</p>
              <div className="ci-callout ci-callout-green" style={{ marginTop: 12 }}>
                <Lock size={13} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
                <span>{copy.quickstart.localBadge}</span>
              </div>
              <div className="ci-keygen">
                <div>
                  <div className="ci-field">
                    <label htmlFor="keygen-baseurl">{copy.quickstart.baseUrlLabel}</label>
                    <input
                      id="keygen-baseurl"
                      className="ci-input"
                      type="text"
                      value={baseUrl}
                      spellCheck={false}
                      onChange={(event) => setBaseUrl(event.target.value)}
                    />
                  </div>
                  <div className="ci-field">
                    <label htmlFor="keygen-model">{copy.quickstart.modelLabel}</label>
                    <input
                      id="keygen-model"
                      className="ci-input"
                      type="text"
                      value={model}
                      spellCheck={false}
                      onChange={(event) => setModel(event.target.value)}
                    />
                  </div>
                  <div className="ci-field">
                    <label htmlFor="keygen-apikey">{copy.quickstart.apiKeyLabel}</label>
                    <div className="ci-input-wrap">
                      <input
                        id="keygen-apikey"
                        className="ci-input"
                        data-testid="keygen-apikey-input"
                        type={showKey ? "text" : "password"}
                        value={apiKey}
                        placeholder={copy.quickstart.apiKeyPlaceholder}
                        autoComplete="off"
                        spellCheck={false}
                        onChange={(event) => setApiKey(event.target.value)}
                      />
                      <button
                        type="button"
                        className="ci-eye-btn"
                        aria-label={showKey ? copy.quickstart.hideKey : copy.quickstart.showKey}
                        onClick={() => setShowKey((previous) => !previous)}
                      >
                        {showKey ? <EyeOff size={12} aria-hidden="true" /> : <Eye size={12} aria-hidden="true" />}
                      </button>
                    </div>
                  </div>
                  <label className="ci-switch-row" style={{ marginTop: 4 }}>
                    <span
                      className="ci-switch"
                      data-on={usePrimaryForAll}
                      onClick={() => setUsePrimaryForAll((previous) => !previous)}
                      role="switch"
                      aria-checked={usePrimaryForAll}
                      tabIndex={0}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          setUsePrimaryForAll((previous) => !previous);
                        }
                      }}
                    />
                    {copy.quickstart.usePrimaryLabel}
                  </label>
                  <div className="ci-keygen-actions">
                    <button
                      type="button"
                      className="ci-btn ci-btn-primary ci-btn-sm"
                      data-testid="keygen-download-btn"
                      onClick={downloadConfig}
                    >
                      <Download size={12} aria-hidden="true" />
                      {copy.quickstart.download}
                    </button>
                    <button type="button" className="ci-btn ci-btn-ghost ci-btn-sm" onClick={() => void copyConfig()}>
                      {feedback === "copied" ? (
                        <Check size={12} aria-hidden="true" />
                      ) : (
                        <Copy size={12} aria-hidden="true" />
                      )}
                      {feedback === "copied" ? copy.quickstart.copied : copy.quickstart.copyText}
                    </button>
                  </div>
                  <p className="ci-provider-hint" style={{ marginTop: 8 }}>
                    {feedback === "downloaded" ? copy.quickstart.downloadSuccess : copy.quickstart.privacyNote}
                  </p>
                </div>
                <div className="ci-preview-pane">
                  <div className="ci-preview-pane-head">
                    <span>{KEY_CONFIG_FILENAME}</span>
                    <span style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: 4 }}>
                      <Lock size={10} aria-hidden="true" />
                      {copy.quickstart.previewTitle}
                    </span>
                  </div>
                  <pre className="ci-preview-code">{previewJson}</pre>
                </div>
              </div>
              <div className="ci-keygen-guide">
                <h4>{copy.quickstart.importTitle}</h4>
                <p>{copy.quickstart.importBody}</p>
                <p>{copy.quickstart.templateHint}</p>
              </div>
            </div>
          </article>
        </div>
      </div>
    </section>
  );
}