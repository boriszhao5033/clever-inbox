import { useEffect, useState } from "react";
import { Check, Lock, Play, RefreshCw, ShieldCheck, Sparkles, Undo2 } from "lucide-react";
import type { SiteCopy } from "../i18n/siteCopy";

type PreviewTab = "radar" | "briefing" | "chains" | "copilot";

interface WorkspacePreviewProps {
  copy: SiteCopy;
}

const TAB_ORDER: readonly PreviewTab[] = ["radar", "briefing", "chains", "copilot"];

export function WorkspacePreview({ copy }: WorkspacePreviewProps): JSX.Element {
  const [tab, setTab] = useState<PreviewTab>("radar");
  const [acknowledged, setAcknowledged] = useState<ReadonlySet<number>>(() => new Set<number>());
  const [batchCleared, setBatchCleared] = useState(false);
  const [toastVisible, setToastVisible] = useState(false);
  const [briefProgress, setBriefProgress] = useState(1);
  const [briefStreaming, setBriefStreaming] = useState(false);
  const [copilotState, setCopilotState] = useState<"proposed" | "applied" | "reverted">("proposed");

  const radar = copy.preview.radar;
  const briefing = copy.preview.briefing;
  const chains = copy.preview.chains;
  const copilot = copy.preview.copilot;

  useEffect(() => {
    if (!toastVisible) return undefined;
    const timer = window.setTimeout(() => {
      setToastVisible(false);
    }, 8000);
    return () => {
      window.clearTimeout(timer);
    };
  }, [toastVisible]);

  useEffect(() => {
    if (!briefStreaming) return undefined;
    const started = performance.now();
    const timer = window.setInterval(() => {
      const elapsed = performance.now() - started;
      const next = Math.min(1, elapsed / 1500);
      setBriefProgress(next);
      if (next >= 1) {
        window.clearInterval(timer);
        setBriefStreaming(false);
      }
    }, 28);
    return () => {
      window.clearInterval(timer);
    };
  }, [briefStreaming]);

  function acknowledge(index: number): void {
    setAcknowledged((previous) => {
      const next = new Set(previous);
      next.add(index);
      return next;
    });
    setToastVisible(true);
  }

  function batchAcknowledge(): void {
    setBatchCleared(true);
    setToastVisible(true);
  }

  function undoLast(): void {
    setAcknowledged(new Set<number>());
    setBatchCleared(false);
    setToastVisible(false);
  }

  function resetRadar(): void {
    setAcknowledged(new Set<number>());
    setBatchCleared(false);
    setToastVisible(false);
  }

  function startStream(): void {
    setBriefProgress(0);
    setBriefStreaming(true);
  }

  const radarVisible = radar.items
    .map((item, index) => ({ item, index }))
    .filter(({ item, index }) => !acknowledged.has(index) && !(batchCleared && item.ageMonths >= 6));

  const totalBriefChars = briefing.sections.reduce((total, section) => total + section.body.length, 0);
  const displayProgress = briefStreaming ? briefProgress : 1;
  let remainingChars = Math.floor(totalBriefChars * displayProgress);

  return (
    <div className="ci-window" data-testid="workspace-preview">
      <div className="ci-window-bar">
        <div className="ci-traffic" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
        <span className="ci-window-title">{copy.preview.windowTitle}</span>
        <span className="ci-window-status">
          <span className="ci-dot ci-dot-live" />
          {copy.preview.connected}
        </span>
      </div>
      <div className="ci-preview-body">
        <div className="ci-preview-rail" aria-hidden="true">
          {copy.preview.sidebar.map((label, index) => (
            <button
              key={label}
              type="button"
              tabIndex={-1}
              className="ci-rail-btn"
              data-active={TAB_ORDER[index] === tab}
              onClick={() => {
                const nextTab = TAB_ORDER[index];
                if (nextTab !== undefined) setTab(nextTab);
              }}
            >
              <span
                style={{
                  width: 15,
                  height: 15,
                  borderRadius: 4,
                  border: "1px solid currentColor",
                  opacity: 0.75,
                  display: "inline-block",
                }}
              />
              {label}
            </button>
          ))}
        </div>
        <div className="ci-preview-main">
          <div className="ci-preview-top">
            <span className="ci-pill ci-pill-green">
              <ShieldCheck size={11} aria-hidden="true" />
              {copy.preview.connected}
            </span>
            <span className="ci-preview-model">{copy.preview.modelState}</span>
          </div>
          <div className="ci-preview-tabs" role="tablist" aria-label={copy.preview.windowTitle}>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "radar"}
              className="ci-preview-tab"
              data-testid="preview-tab-radar"
              onClick={() => setTab("radar")}
            >
              {copy.preview.tabs.radar}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "briefing"}
              className="ci-preview-tab"
              data-testid="preview-tab-briefing"
              onClick={() => setTab("briefing")}
            >
              {copy.preview.tabs.briefing}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "chains"}
              className="ci-preview-tab"
              data-testid="preview-tab-chains"
              onClick={() => setTab("chains")}
            >
              {copy.preview.tabs.chains}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "copilot"}
              className="ci-preview-tab"
              data-testid="preview-tab-copilot"
              onClick={() => setTab("copilot")}
            >
              {copy.preview.tabs.copilot}
            </button>
          </div>
          <div className="ci-preview-stage">
            {tab === "radar" ? (
              <div>
                <h4 className="ci-mini-title">{radar.title}</h4>
                <p className="ci-mini-sub">{radar.subtitle}</p>
                <div style={{ display: "flex", gap: 6, marginBottom: 9, flexWrap: "wrap" }}>
                  <button type="button" className="ci-mini-btn" onClick={batchAcknowledge}>
                    <Check size={10} aria-hidden="true" />
                    {radar.batchAck}
                  </button>
                  {radarVisible.length === 0 ? (
                    <button type="button" className="ci-mini-btn" onClick={resetRadar}>
                      <RefreshCw size={10} aria-hidden="true" />
                      {radar.restore}
                    </button>
                  ) : null}
                </div>
                {radarVisible.length === 0 ? (
                  <div className="ci-empty">{radar.empty}</div>
                ) : (
                  <div className="ci-radar-grid">
                    {radarVisible.map(({ item, index }) => (
                      <article key={`${item.title}-${index}`} className="ci-radar-card">
                        <div className="ci-radar-card-top">
                          <span
                            className={`ci-tag ${
                              item.tag.toLowerCase().includes("code") ||
                              item.tag.includes("验证码")
                                ? "ci-tag-green"
                                : "ci-tag-amber"
                            }`}
                          >
                            {item.tag}
                          </span>
                          <span className="ci-radar-meta">{item.meta}</span>
                        </div>
                        <h4>{item.title}</h4>
                        <p>{item.body}</p>
                        <button type="button" className="ci-mini-btn" onClick={() => acknowledge(index)}>
                          <Check size={10} aria-hidden="true" />
                          {radar.ack}
                        </button>
                      </article>
                    ))}
                  </div>
                )}
                {toastVisible ? (
                  <div className="ci-toast" role="status">
                    <span>
                      {radar.cleared} · {radar.undo} (8s)
                    </span>
                    <button type="button" onClick={undoLast}>
                      {radar.undo}
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}

            {tab === "briefing" ? (
              <div>
                <h4 className="ci-mini-title">{briefing.title}</h4>
                <p className="ci-mini-sub">{briefing.subtitle}</p>
                <div className="ci-brief-cats">
                  {briefing.categories.map((category, index) => (
                    <span key={category} className={`ci-tag ${index === 0 ? "ci-tag-amber" : index === 3 ? "" : "ci-tag-green"}`}>
                      {category}
                    </span>
                  ))}
                </div>
                {briefing.sections.map((section, index) => {
                  const quota = Math.max(0, Math.min(section.body.length, remainingChars));
                  remainingChars -= section.body.length;
                  const visible = briefStreaming ? displayProgress > index * 0.16 : true;
                  if (!visible) return null;
                  const body = briefStreaming ? section.body.slice(0, quota) : section.body;
                  const isLast = index === briefing.sections.length - 1 && briefStreaming;
                  return (
                    <div key={section.heading} className="ci-brief-card">
                      <h4>{section.heading}</h4>
                      <p>
                        {body}
                        {isLast ? <span className="ci-stream-caret" aria-hidden="true" /> : null}
                      </p>
                    </div>
                  );
                })}
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
                  <button type="button" className="ci-mini-btn" onClick={startStream} disabled={briefStreaming}>
                    <Play size={10} aria-hidden="true" />
                    {briefStreaming ? briefing.replaying : briefing.replay}
                  </button>
                  <span className="ci-radar-meta">{briefStreaming ? briefing.replaying : briefing.done}</span>
                </div>
              </div>
            ) : null}

            {tab === "chains" ? (
              <div>
                <h4 className="ci-mini-title">{chains.title}</h4>
                <p className="ci-mini-sub">{chains.subtitle}</p>
                <div className="ci-shield">
                  <ShieldCheck size={11} aria-hidden="true" />
                  {chains.shield}
                </div>
                <ul className="ci-chain-list">
                  {chains.nodes.map((node) => (
                    <li key={node.title}>
                      <span className="ci-chain-date">{node.date}</span>
                      <strong>{node.title}</strong>
                      <span>{node.note}</span>
                    </li>
                  ))}
                </ul>
                <div style={{ display: "flex", alignItems: "center", gap: 6, margin: "0 0 5px" }}>
                  <span className="ci-mini-title" style={{ fontSize: 10.5 }}>
                    {chains.tableTitle}
                  </span>
                  <span className="ci-cell-locked">
                    <Lock size={9} aria-hidden="true" />
                    {chains.locked}
                  </span>
                </div>
                <table className="ci-mini-table">
                  <thead>
                    <tr>
                      {chains.headers.map((header) => (
                        <th key={header}>{header}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {chains.rows.map((row) => (
                      <tr key={row[0] ?? row.join("-")}>
                        {row.map((cell, cellIndex) => (
                          <td key={`${cell}-${cellIndex}`}>
                            {cellIndex === 0 ? cell : (
                              <span className="ci-cell-locked">
                                <Lock size={8} aria-hidden="true" />
                                {cell}
                              </span>
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}

            {tab === "copilot" ? (
              <div>
                <h4 className="ci-mini-title">{copilot.title}</h4>
                <p className="ci-mini-sub">{copilot.subtitle}</p>
                <div className="ci-copilot-grid">
                  <div className="ci-chat-bubble">
                    <span className="ci-chat-label">{copilot.userLabel}</span>
                    {copilot.userInstruction}
                  </div>
                  <div className="ci-proposal">
                    <div className="ci-proposal-head">
                      <Sparkles size={11} aria-hidden="true" />
                      {copilot.proposalTitle}
                    </div>
                    <dl className="ci-proposal-rows">
                      <div className="ci-proposal-row">
                        <dt>{copilot.scopeLabel}</dt>
                        <dd>{copilot.scopeValue}</dd>
                      </div>
                      <div className="ci-proposal-row">
                        <dt>{copilot.changesLabel}</dt>
                        <dd>{copilot.changesValue}</dd>
                      </div>
                      <div className="ci-proposal-row">
                        <dt>{copilot.safetyLabel}</dt>
                        <dd>{copilot.safetyValue}</dd>
                      </div>
                    </dl>
                    <div className="ci-proposal-foot">
                      <span className="ci-safety">
                        <ShieldCheck size={10} aria-hidden="true" />
                        {copilot.safetyValue}
                      </span>
                      <span style={{ marginLeft: "auto", display: "inline-flex", gap: 4 }}>
                        {copilotState === "applied" ? (
                          <button type="button" className="ci-mini-btn" onClick={() => setCopilotState("reverted")}>
                            <Undo2 size={10} aria-hidden="true" />
                            {copilot.undo}
                          </button>
                        ) : (
                          <button type="button" className="ci-mini-btn" onClick={() => setCopilotState("applied")}>
                            <Check size={10} aria-hidden="true" />
                            {copilotState === "reverted" ? copilot.confirm : copilot.confirm}
                          </button>
                        )}
                      </span>
                    </div>
                  </div>
                </div>
                <div style={{ marginTop: 8 }}>
                  <span className={`ci-pill ${copilotState === "applied" ? "ci-pill-green" : "ci-pill-accent"}`}>
                    {copilotState === "applied"
                      ? copilot.applied
                      : copilotState === "reverted"
                        ? copilot.reverted
                        : copilot.proposed}
                  </span>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}