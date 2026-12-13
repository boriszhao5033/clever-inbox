# Clever Inbox (智件箱)

[简体中文](./README.zh-CN.md) | [AI Interface Spec](./docs/AI_INTERFACE_SPEC.md) | [UI Contract](./UI_CONTRACT.md)

**Version:** v1.0.6 · **Runtime:** Thunderbird 128+ Manifest V3 · **Mode:** local-first, zero-server, BYOK

## Overview

**Clever Inbox (智件箱)** is a local-first, zero-server, BYOK (Bring Your Own Key) AI email intelligence workspace. It ships the complete React + Tailwind workspace UI, the global Copilot sidebar, and a Thunderbird 128+ Manifest V3 extension packaged as a local `.xpi`. The UI runs against a built-in `MockAdapter` for an offline browser demo and switches to the real Thunderbird adapter automatically inside the extension.

Every email is fetched, cleaned, classified, and extracted on the local machine. Model requests go directly from the local runtime to the OpenAI-compatible endpoints configured by the user. There is no backend service, no telemetry pipeline, and no cloud database.

## What changed from v0.1.1 to v1.0.6

| Version | Milestone |
| --- | --- |
| v0.1.1 | Frozen core, six-command facade, eight model slots, five secret-free exports, Thunderbird packaging. |
| v0.1.2 | Full email-ingestion overhaul: extended body store v2, compact semantic HTML distillation, BLUF telegraph summaries, deterministic micro summaries, safer original-mail rendering. |
| v0.1.3 | Four-stage local cleanup engine, duplicate-prevention ledger, sync rewinds, Copilot cleanup tool, usage banner reset, cursor hardening, packaging tests. |
| v0.1.4 | **Milestone 2:** bilingual manuals rewritten, repository documentation refreshed, `docs/AI_INTERFACE_SPEC.md` added, Copilot tool registry unified as one source of truth, tool protocol generated from specs, `read_manual` AI-spec retrieval, `organize_project_table` set support, and Tier 3 briefing hygiene rules. |
| v0.1.5 | **Phase 5.4.1:** dual-mode adaptive accent theme with eight presets, a custom picker, a contrast-safe accent hierarchy, and compact unified buttons across briefing and detail panes. |
| v0.1.6 | **Phase 5.5:** dual-layer editable pipeline instructions with a locked safety envelope, Copilot prompt diagnosis and update tools, named global checkpoints with chat-turn rollback, a 100-tag per-message guardrail with tag cleanup, and smart layered Data Repair. |
| v0.1.7 | **Phase 5.6:** tracked event timelines with offline progress and project colors, adaptive colored briefing tags with fixed rule prefixes, a calmer auto-dismiss priority radar, cached cleaned-view translation, and Milestone 5 audit hardening for cleanup, rollback, backup, and Copilot output. |
| v0.1.8 | **Phase 5.7:** parallel data repair with a three-worker pool and deterministic pre-check skip, Dexie v9 persistent resume checkpoints, precise scope-aligned progress with a running-state control lock, transparent active models, fenced vision and briefing contexts, and the four-dimension v1.0 technical freeze audit across code, interaction, AI reachability, and docs. |
| v0.1.9 | **Phase 5.8:** dual-stage adaptive micro-batching (`src/core/microBatchPrompts.ts`) that batches up to 8 emails / 28k chars in Stage 1 and 5 items / 22k chars in Stage 2 with binary-split fallback, a proactive per-endpoint LLM rate governor (`src/ui/services/llmRateGovernor.ts`) with sliding request/token windows, AIMD concurrency, `Retry-After` cooldown and fatal 401/402/403 pause, a 180s heartbeat-driven watchdog, newest-first decoupled initial sync with hot-window finalization, and zero-loss checkpoint retention across pause, soft-cap, interruption and fatal errors. |
| v0.1.10 | **Phase 5.9:** factory prompt migration (`2026.12.v3`) with a factory-update banner and one-click sync, Stage 1 `tags` and `needs_deep_extraction` fast-track routing with zero Stage 2 calls for promos, settled receipts, expired codes, and routine notices, contextual `active_event_chains` recall within 25 chains and under 800 tokens, a `turbo` default rate governor, live Data Repair remount hydration, dual-mode event chains with strict chronological nodes, manage/split/merge/clean tools, and full Copilot undo, and 50-card incremental inbox rendering for 4,200+ messages. |
| v0.1.11 | **Phase 5.10:** factory prompt v4 (`2026.12.v4`), micro-batch truncation salvage with per-email Markdown budget trimming, a single-writer `LiveEventChainRegistry` with `org:topic` affinity locks and noise gating, a `runEpoch` generation cancellation fence, unified `computeRepairPromptSignature` zero-request skips, Stage 1→Stage 2 cross-stage streaming, decoupled rate-limit cooldown and per-request timeout, `structuredCache` LRU and sliding-window backpressure, and a DEV-only local web harness with zero production DCE residue. |
| v0.1.12 | **Phase 5.10.1:** in-place HTML DOM translation (`src/ui/services/htmlDomTranslation.ts`) that preserves pictures, tables, styles, and links while translating labels safely; a persistent Original / Translated / Bilingual toolbar across Clean Layout, web layout, and plain text with local cache reuse and Retranslate; full-screen Home mail workspace height with Pin to Top, bottom drag-to-stretch, and reset; a collapsible right summary rail; a read-only Event Chain tab in Related Mail; and a hard `MAX_EVENT_CHAIN_NODES = 100` cap across live updates, reconciliation, manual nodes, binding, merging, chain creation, direct writes, and Copilot proposals, plus `docs/AI_REACHABILITY_REPORT.zh-CN.md`. |
| v0.1.13 | **Phase 5.11:** a dual-mode maximum-throughput engine with zero-CoT capability-adaptive parameter injection, byte-identical prefix cache with single-flight canary warmup, and line-by-line streaming NDJSON; sub-millisecond fact-anchor verification with single-email isolation reruns; RFC 5322 pre-structuring, zero-loss Web-Worker dehydration, and broadcast wash-once clone; a BBR adaptive concurrency pool and an optional masked batch accelerator pool; lock-free Map-Reduce event-chain reduction; ~400ms write-behind flush; Mode B `stage1_sig`/`stage2_sig` dual-signature three-tier audit funnel; `<50ms` `TaskAbortRegistry` hard-interrupt pause with atomic per-email commit; and scroll-based incremental loading for the Rules tag pool and Project event chains. |
| v0.1.14 | **Phase 5.12 (pre-v1.0 seal):** 19 Copilot tools (6 read-only + 13 propose-then-confirm); the locked-modification workflow with in-app, fullscreen, and standalone-tab review, dependency-ordered continuation, and a read-only auto-approve switch; Dexie v10 short-term recycle snapshots for fully reversible local cleanup; mail governance (ignore/restore and high-priority radar acknowledgement); project lifecycle management; transparent workspace preferences (theme, accent, startup briefing, ignored display); blocked re-import and checkpoint maintenance with diff-preview restore; event-chain write fencing and atomic batch commit; hard write limits; copy-on-write streaming repair snapshots; 500-row IndexedDB batching; and BBR window refill with 429 backoff. |
| v0.1.15 | **Phase 5.13 (ultimate throughput and data-safety seal):** same-generation 429 dedup with a one-probe half-open recovery and a 6-epoch zero-progress safe-pause circuit that keeps the checkpoint; three-tier streaming timeouts with `<= 4%` bounded hedging; Stage 1 light/heavy dual buckets packed under `<= 6,500` tokens with 3:1 WRR interleave; Stage 2 aggregation by `email.id` with an independent `slowThinkingLane`; multilingual quantifier fact-anchor whitelist with a single targeted correction retry; atomic 32-mail/500ms write-behind flush with in-transaction TOCTOU manual-lock protection; a 320-mail sliding window, a 256-entry LRU dehydration cache, and suspended full-table scans during runs. |
| v1.0.0 | **Phase 5.14 (v1.0.0 official seal):** real-time SSE streaming briefings with an explicit thinking-off request and a 400/422 capability-degrade memory; atomic mid-stream abort that never persists a partial report or advances the daily checkpoint; indexed `receivedAt` range reads with same-turn result reuse; expired-OTP filtering and a compact-item payload (`32,000`-char direct budget plus `2~3` concurrent shards for very large ranges); Copilot `generate_custom_report` sizing from the trimmed payload; and a transparent three-stage `FinalizingStage` finish (`reconciling_chains` → `cleaning_tags` → `refreshing_views`) with locked mis-click-prevention controls and single-pass snapshot reuse. |
| v1.0.1 | **Phase 5.15 (v1.0.1 seal):** 20 Copilot tools (7 read-only + 13 propose-then-confirm); native OpenAI `tools` with endpoint-adaptive 400/422/501 JSON fallback; mixed DSML/XML/JSON rescue parsing and hard `sanitizeCopilotDisplayReply` display cleanup; a bounded 880-token live screen digest; Dexie v11 (22 tables) `event_chain_suppressions` with batch chain deletion that never auto-revives and archived chains that never spawn parallels; `read_radar`; `delete_chains` / `batch_remove_nodes` with merge removal only when explicitly requested; `delete_briefings`; unified `useCurrentFilter` current-filter resolution; one `propose_workspace_preferences` route; and `clever-inbox-v1.0.1.xpi`. |
| v1.0.3 | **Phase 5.17 (v1.0.3 seal):** Thunderbird account reads prefer `accounts.list(false)` with a safe `list()` retry, a recorded read error, local-history account fallback with zero `emails.toArray()`, and loading/error states in `SyncScopeModal`; the Copilot sidebar uses physical wheel, touch, and scrollbar gestures so a short content shrink never unpins while new proposals still follow the bottom and Back to Bottom returns; `delete_chains` auto-expands truncated 20/50 preview id lists to the full filtered set (105 of 120 live `deepseek-flash` verified), `read_event_chains` supports `limit: 200` with a truncation warning, and 105-chain apply streams 80/105 progress with full undo; HTTP 400 model-not-found fails in one fetch with slot/model diagnostics and a settings/retry card; apply/undo failures persist a `failed` proposal with a retry card; project hydration failure fuses orphan healing; global checkpoints include manual overrides; `callTextLLM` injects `thinking: { type: "disabled" }` by default; and `clever-inbox-v1.0.3.xpi`. |
| v1.0.2 | **Phase 5.16 (v1.0.2 seal):** unified foreign-key validation and same-turn self-heal through `copilotEntityResolver.ts`; startup orphan self-heal (`orphanSelfHealService.ts`); `delete_chains` with `onlyInactive14d` / `inactiveDays` and a 5000-chain chunked bound; incremental `patch_table` updates with `lockedCells` protection; `radarScope` switching between the Home subset and the full backlog; first-line `Summary:` metadata on read-only tools; Dexie v12 with **25 tables** adding `chat_sessions` / `tracked_projects` / `manual_overrides` and a zero-`clear()` Scoped Inverse Delta; transparent stage status, classified error reasons with retry or open-settings, scroll-safe history with Back to Bottom, expandable confirm cards above 50 items, a fixed Project Tracking batch toolbar, a centered delete dialog, and a hover-pausable undo notice; and `clever-inbox-v1.0.2.xpi`. |
| v1.0.6 | **Phase 5.20 (v1.0.6 seal):** Dexie v13 adds the 26th table `sync_coverage`; `computeUncoveredSyncWindows` queries only uncovered gaps with a 120,000 ms overlap; `raceWebExtCall` hard timeouts turn a hung `messages.getFull` into `needsBodyRefetch` that upgrades on the next sync; `radarAcknowledged` and manual summary locks survive rerun, upgrade, and repair; `public/manifest.json` is pure English ASCII; and packaging produces `clever-inbox-v1.0.6.xpi`. |
| v1.0.5 | **Phase 5.19 (v1.0.5 seal):** a `serverBulkQueryEngine.ts` local bulk matcher with positive and negative server filters (`includeKeywords` / `allKeywords` / `specialTypes` / `ruleIds` / `senders` / `olderThanDays` / `olderThanMonths` / `dateBefore` / `dateAfter` / `excludeKeywords` / `excludeRuleIds`) and `facets`; a `hasNarrowingUiFilter()` empty-filter circuit breaker that rejects a `useCurrentFilter` / `filtered` request with `NO_ACTIVE_UI_FILTER` and writes nothing so the whole mailbox is protected; anti-truncation auto-expand, `restoreAllIgnored` / `restoreAllAcknowledged`, `search_local_emails` (default 50, max 200, compact rows above 30, `offset`) and `read_radar` (default 100, max 300, `offset`, positive/negative filters) contract updates; zero-bloat radar acknowledgement stored on the item row with legacy migration, a one-click "Acknowledge >6m (N)" action with an 8-second undo toast, and scoped `radarAckDelta`; checkpoint file export/import (`exportCheckpointToJson` / `importCheckpointFromJson`) with model keys stripped; and `clever-inbox-v1.0.6.xpi`. |
| v1.0.4 | **Phase 5.18 (v1.0.4 seal):** a `forceRefreshWorkspace()` write-after refresh that flushes project, override, and chat persistence, re-reads radar dismissals, memories, UI prefs, and account dates, rehydrates chat when idle, refreshes the workspace live store, and increments `getWorkspaceRefreshEpoch()`; a top-bar Refresh button (local data only, no network or quota) placed left of Sync Now; a `BroadcastChannel("ci_workspace_mutation_bus")` plus `localStorage` cross-tab mutation bus that refreshes with `broadcast: false` so it never loops; a dynamic high-priority radar with 1-4 responsive columns, at least 2 visible rows, drag-to-grow rows, and a Restore Default Height action; `currentlyDisplayedRadarIds` and the `radarScope: "displayed"` scope locked to the cards actually on screen; full `acknowledgeItemIds` / `acknowledgeEmailIds` scope switching that never truncates a list above 60 items into the 60-entry preview; same-mail multi-item precision exclusions; live-query recovery after a sync or repair job plus post-deletion selection pruning; and `clever-inbox-v1.0.4.xpi`. |

## Workspace & Copilot Capabilities

- **Home** — Adjustable Today Briefing with collapse, fit-content, and drag-to-resize; smooth whole-page scrolling; three-pane mail workspace; split mail detail with left/right and top/bottom resizing. A calmer priority radar auto-collapses when nothing urgent is waiting and remembers dismissed items. Lists load 50 cards at a time and append on scroll, so mailboxes with thousands of messages stay responsive.
- **Reading** — Clean Layout with tables, calendar invites, attachments, and folded quotes; Original Mail safe sandbox with remote images blocked by default and a plain-text fallback. Cleaned-view translation is available on demand and cached locally.
- **Items** — BLUF summaries, verified/mismatch field pills with copy, micro summaries for ordinary notices, and manual correction with user locks.
- **Search & Filters** — Local multi-word fuzzy search plus combined rule, category, priority, sender, date, attachment, and manual-lock filters.
- **Rules** — Form-based rule CRUD, colors, priorities, display modes, extraction fields, historical impact preview, and one-step rollback. Briefing tags use adaptive rule or project colors, with an optional fixed prefix.
- **Projects** — Project-set tree grouping, ignored-project folding, timeline and comparison-table views, protected inline edits, and manual column/email management. Event chains support auto and update-only modes, strict chronological order, one-email seed with related backfill, a detailed manage window, split/merge, batch selection with batch delete/archive and one-click undo, permanent-delete suppression that stops automatic revival, archived-chain viewing with unarchive, bulk node removal, and one-click junk cleanup.
- **Data Center** — Secret-free exports, body backfill, briefing history read and keep-latest-N cleanup, four-stage local cleanup, duplicate-prevention records, workspace backup, smart layered or full Data Repair (including the current filter set), and one-click tag cleanup.
- **Settings** — Kilo-style two-column searchable settings across seven modules: keys, models, appearance, account AI scope, usage guard, local rerun maintenance, and Cleaning & Briefing Instructions.
- **Global Copilot** — Multi-session chat, context watermark and compression, scoped long-term memory, twenty registered tools (7 read-only + 13 propose-then-confirm), instruction diagnosis with visual diffs, configuration checkpoints, chat-turn rollback, confirmation cards, domain-checked proposals with same-turn self-heal, live stage status, scroll-safe history, and undo.

## Visual Tokens & Layout

The v1.0.0 theme keeps a sharp editorial workspace with a neutral dark base:

| Token | Light | Dark |
| --- | --- | --- |
| Canvas | `#FFFFFF` | `#171717` |
| Raised surface | `#FAFAFA` | `#1F1F1F` |
| Hairline border | `#E5E5E5` | `#2E2E2E` |
| Primary text | `#171717` | `#F5F5F5` |
| Muted text | `#737373` | `#A3A3A3` |
| Accent interaction | `#171717` | `#F5F5F5` |

- Radius stays `0–4px`; panes and tables are square, and buttons, inputs, and badges use at most a small radius.
- Separation uses 1px hairline borders and typography, not shadows or gradients.
- The platform stays monochrome. Category colors come from user configuration; only verified, mismatch, and urgent states use semantic colors.
- Appearance supports Light, Dark, and Follow System. `Ctrl/Cmd + Shift + L` cycles them.

## Real Source Tree (v1.0.6)

```text
clever-inbox/
├── docs/
│   └── AI_INTERFACE_SPEC.md          # Authoritative AI tool, data, pipeline and export contract
├── public/
│   └── manifest.json                 # Thunderbird MV3 manifest
├── scripts/
│   ├── smoke.ts                      # Offline/live CLI smoke run
│   ├── package-xpi.mjs               # Builds clever-inbox-v1.0.6.xpi
│   ├── harnessDataset.ts             # DEV-only synthetic dataset for the local web harness
│   └── viteHarnessPlugin.ts          # DEV-only Vite plugin for the local web harness
├── src/
│   ├── background/
│   │   └── index.ts                  # MV3 entry, binds store, adapter, engine, queries
│   ├── core/
│   │   ├── cleaner.ts                # Deterministic HTML cleaning + link map + special routing
│   │   ├── engine.ts                 # Frozen six-command facade + read queries
│   │   ├── exporter.ts               # Five secret-free export modes
│   │   ├── llmClient.ts              # OpenAI-compatible client + dirty-output recovery
│   │   ├── microBatchPrompts.ts       # Dual-stage adaptive batching + section/fence marker neutralization
│   │   ├── namedKeys.ts              # Named-key helpers
│   │   ├── patcher.ts                # Patch validation, diff, apply, external AI pack
│   │   ├── prompts.ts                # Tier 1/2/3 and vision prompts
│   │   ├── repairSignature.ts        # Unified repair prompt signature for zero-request pre-check
│   │   ├── runner.ts                 # Queue, status machine, tier routing, reports
│   │   ├── runnerState.ts            # Rerun snapshots and failure settlement
│   │   ├── runEpoch.ts               # Generation-based cancellation fence
│   │   ├── scopeFilter.ts            # Time/filter scoping and checkpoint eligibility
│   │   ├── store.ts                  # Main local database + snapshots + cleanup ledger
│   │   ├── tagHygiene.ts             # 25-tag default ceiling (configurable 10..60), tag sanitizer, orphan/dirty tag cleanup
│   │   ├── bbrConcurrencyPool.ts     # BBR-inspired adaptive concurrency pool for batch requests
│   │   ├── emailDehydrator.ts        # RFC 5322 pre-structuring, zero-loss body dehydration, broadcast clone
│   │   ├── factAnchorVerifier.ts     # Sub-ms fact-anchor check for numeric hallucinations and untranslated English
│   │   ├── writeBehindFlusher.ts     # ~400ms coalesced write-behind flush under the run-epoch fence
│   │   └── verifier.ts               # exact_verify checks + link restoration
│   ├── docs/
│   │   ├── MANUAL.en-US.md           # Built-in English manual
│   │   ├── MANUAL.zh-CN.md           # Built-in Chinese manual
│   │   └── index.ts                  # Manual + AI-spec markdown readers
│   ├── i18n/                         # Core dictionaries and UI copy (zh-CN / en-US)
│   ├── presets/                      # Localized default rules
│   ├── types/                        # Config, email, adapter and i18n contracts
│   └── ui/
│       ├── App.tsx / main.tsx        # Workspace shell and entry
│       ├── components/               # Panes, reading views, drawers, settings, prompt/checkpoint/repair editors, EventChainManageModal, CreateChainFromEmailModal, BatchAcceleratorPoolSection, ActionFeedbackOverlay, finalizingStageLabel.ts
│       ├── copilot/                  # Sidebar, tool specs, tool runner, apply/undo, confirm card, reply sanitizer, entity resolver
│       │   ├── copilotToolSpecs.ts   # Single source of truth: COPILOT_TOOL_SPECS
│       │   ├── copilotContext.ts     # System prompt + generated tool protocol
│       │   ├── copilotToolRunner.ts  # Executes read-only tools and builds proposals
│       │   ├── copilotApply.ts       # Applies confirmed proposals and supports undo
│       │   ├── LockedEditsReviewModal.tsx    # Locked-edit review window (fullscreen + standalone tab)
│       │   ├── LockedEditsStandalonePage.tsx # Standalone wide-screen locked-edit review page
│       │   ├── lockedEditsReviewBus.ts       # Cross-window review open/resolution bus
│       │   ├── copilotReplySanitizer.ts      # Strips DSML/XML/JSON tool debris from rendered replies
│       │   └── copilotEntityResolver.ts      # Unified foreign-key validation and same-turn self-heal
│       ├── pages/                    # Home, Rules, Projects, Data Center, Settings
│       ├── services/                 # Pipeline bridge, micro-batch prompt enrichment, rate governor, checkpoints, chat deltas, repair, search, exports, htmlDomTranslation, BBR batch pool, batch accelerator pool, cleanup recycle snapshots, radar selector, current-filter resolver, orphan self-heal, serverBulkQueryEngine, checkpoint file I/O, dev harness client
│       └── state/                    # UI, chat, memory, project, token, override, radar, and workspaceLiveStore
└── tests/                            # Vitest: core, pipeline, cleanup, packaging, UI, Copilot, Phase 5.12 locked edits, governance, performance, Phase 5.14 briefing stream and finalize (tests/phase514BriefingStreamAndFinalize.test.tsx), and Phase 5.15 chains and reachability (tests/phase515CopilotChainsAndReachability.test.tsx), and Phase 5.16 domain audit and incremental UX (tests/phase516DomainAuditAndIncrementalUx.test.tsx, tests/phase516LiveDeepSeekGate.test.ts), Phase 5.18 full refresh and dynamic radar (tests/phase518FullRefreshAndDynamicRadar.test.tsx), and Phase 5.19 bulk filter, radar, and checkpoint I/O (tests/phase519BulkFilterRadarAndCheckpointIo.test.tsx)
```

## Quickstart: Browser Offline Demo Mode

```bash
npm install
npm run dev
```

Open `http://localhost:5173/dashboard.html`. The built-in `MockAdapter` and offline Demo Responder work immediately: no API keys, no network calls, and no Thunderbird required. To try live models, open **Settings** and add your own keys through the write-only key manager.

## Thunderbird 128+ `.xpi` Packaging & Installation

```bash
npm run package:xpi
```

This builds `dist/` and writes `clever-inbox-v1.0.6.xpi` to the project root. Install it in Thunderbird:

1. Open **Add-ons and Themes**.
2. Open the gear menu and choose **Install Add-on From File...**.
3. Select `clever-inbox-v1.0.6.xpi`.
4. Click the toolbar button **Clever Inbox (智件箱)** to open `dashboard.html`.

Inside Thunderbird the UI uses the real `ThunderbirdAdapter`; in a normal browser it falls back to the offline demo adapter.

## Non-Negotiable Architectural Guarantees

1. **Original mail is never modified** — the extension never calls `messenger.messages.delete`, `move`, or `update`. All cleanup is limited to plugin-local storage.
2. **Physical secret isolation across 10 model slots** — keys and base URLs live only in the local `secrets` table and never appear in config, snapshots, exports, reports, logs, or prompts. Slots: `tier1`, `tier2`, `tier3`, `vision`, `table_organize`, `rule_plan`, `config_optimize`, `chat`, `data_repair`, `email_translate`.
3. **Deterministic cleaning with a `[LINK_n]` map** — models receive compact cleaned text, never noisy raw HTML; URLs are restored only after extraction.
4. **Hard-fact `exact_verify`** — normalized substring checks return `verified`, `mismatch`, or `skipped`. Unsupported or tampered values are never silently trusted.
5. **Prompt-injection delimiters** — every untrusted body is wrapped in fresh `<<<UNTRUSTED_EMAIL_<token>>>` fences, and tool calls triggered by fenced content are forbidden.
6. **Untrusted content never writes silently** — state-changing Copilot tools are propose-then-confirm; rule snapshots, memory, and project tables support undo.
7. **Ignore gate with zero-cost skips** — ignored mail, blocked senders, ignored projects/sets, and mail older than an account's earliest AI date consume no model requests.
8. **Two local databases** — `CleverInboxDB` is Dexie v12 with 25 tables holding mail metadata, items, reports, config, snapshots, chat sessions, tracked projects, manual overrides, and duplicate-prevention records; `CleverInboxBodyDB` holds the schema-v2 extended body. Both are local-only.
9. **Ten-snapshot configuration rollback** — every applied patch snapshots the previous config, keeping the newest 10 for atomic rollback.
10. **Five secret-free exports** — `cleaned_md`, `ai_processed_md`, `ai_processed_json`, `report_md`, and `llm_knowledge_bundle`.

## Frozen Core API

`createCoreEngine(deps)` returns a frozen `CoreEngineAPI` with exactly six state-changing commands. Future UI code must not mutate core state through any other path.

```ts
syncNew(opts?: {
  onProgress?: (event: SyncProgressEvent) => void;
  limitPerAccount?: number;
}): Promise<{ batchId: string; processedCount: number; failedCount: number }>;

rerunAI(
  emailIds: string[],
  opts?: { onProgress?: (event: SyncProgressEvent) => void },
): Promise<{ batchId: string; processedCount: number; failedCount: number }>;

setIgnored(
  target: { emailIds?: string[]; itemIds?: string[] },
  ignored: boolean,
): Promise<void>;

generateReport(params: GenerateReportParams): Promise<StoredReport>;

exportData(params: ExportParams): Promise<ExportResult>;

applyPatch(
  patchJson: unknown,
  selectedOpIndices?: number[],
): Promise<{ appliedCount: number; snapshotId: number; newConfig: RulesConfig }>;
```

Bulk maintenance is exposed separately as `store.purgeByFilter(filter)`. Read-only UI data comes from `createCoreQueries(store)`, which returns `CoreReadQueries` (`getConfig`, `listSnapshots`, `listMaskedSlots`, `listEmails`, `listItems`, `listReports`, `previewPatch`, `buildAIPack`).

## AI Interface and Tool Registry

`docs/AI_INTERFACE_SPEC.md` is the authoritative contract for the built-in Copilot, the local AI pipeline, and external knowledge-base consumers. It documents:

- the original-mail zero-mutation rule and untrusted email fence;
- the `read-only` and `propose-then-confirm` permission model and the five-call circuit breaker;
- all twenty registered tools with exact input shapes and return behavior;
- every core data entity the AI may read or change;
- Tier 1, Tier 2, Tier 3, compact-HTML, micro-summary, and export-bundle schemas.

The runtime registry is `src/ui/copilot/copilotToolSpecs.ts` (`COPILOT_TOOL_SPECS`). The Copilot system prompt and the tool-name allowlist are generated from it, so the UI and the contract cannot drift independently.

## i18n Extension Guide

Two locale settings are intentionally independent:

- **`global.ui_locale`** controls UI copy and structured notices emitted by the core (`noticeKey`, `labelKey`, `errorKey`).
- **`global.output_language`** controls the language the AI model is asked to use for summaries and briefings.

Built-in locales are `en-US` and `zh-CN`. Register a new locale with a partial dictionary; missing keys fall back to `en-US`:

```ts
import { registerLocale, t } from "./src/index";

registerLocale("fr-FR", {
  "app.name": "Boîte intelligente",
  "app.description": "Moteur local d'intelligence des e-mails",
});

t("fr-FR", "app.name");        // "Boîte intelligente"
t("fr-FR", "verify.verified"); // falls back to the en-US string
```

## Verification and CLI Smoke Testing

```bash
npm install
npm run typecheck
npm test
npm run build
npm run package:xpi
npm run smoke
```

- `npm run typecheck` enforces strict TypeScript with zero errors.
- `npm test` runs the full Vitest suite, including UI static compliance, cleanup, pipeline, Copilot, and `.xpi` packaging checks.
- `npm run build` emits a clean MV3 `dist/` directory.
- `npm run package:xpi` builds and writes `clever-inbox-v1.0.6.xpi` to the project root.
- `npm run smoke` runs the CLI smoke test with the `MockAdapter` and an offline mock responder by default.

For live BYOK smoke testing against an OpenAI-compatible endpoint:

```powershell
$env:API_KEY="sk-..."; $env:BASE_URL="https://api.openai.com/v1"; $env:MODEL="gpt-4o-mini"; npm run smoke
```

`BASE_URL` defaults to `https://api.openai.com/v1` and `MODEL` defaults to `gpt-4o-mini`; the smoke test switches to live mode only when `API_KEY` is non-empty. Keys are read from the environment for that process and are never written into configuration, snapshots, exports, or logs.

## Documentation Index

- [docs/AI_INTERFACE_SPEC.md](./docs/AI_INTERFACE_SPEC.md) — AI tool, data, pipeline, and export contract.
- [SPEC.md](./SPEC.md) — original architecture specification plus the v1.0.5 update notes.
- [UI_SPEC.md](./UI_SPEC.md) — workspace, dark tokens, pages, onboarding, and phases.
- [UI_CONTRACT.md](./UI_CONTRACT.md) — frozen core/UI integration contract plus v0.1.5 through v1.0.5 addenda.
- [HANDOVER.md](./HANDOVER.md) — maintainer handover and freeze notes.
- [AGENTS.md](./AGENTS.md) — engineering red lines and documentation index.
