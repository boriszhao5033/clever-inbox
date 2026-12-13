## 0. v1.1.0 Update / v1.1.0 更新说明（Current，Phase 5.22）

**Status / 状态：** v1.1.0 is the first official public release (Phase 5.22). It introduces a self-hosted release and documentation portal at `https://clever-inbox.mymemosync.com` with a 100% browser-local DeepSeek key configuration generator, `public/manifest.json` gains `browser_specific_settings.gecko.update_url = "https://clever-inbox.mymemosync.com/downloads/updates.json"` for Thunderbird self-hosted auto-update, and `scripts/package-xpi.mjs` supports a dual-channel pipeline: the default `selfhosted` channel keeps `update_url` and emits `clever-inbox-v1.1.0.xpi`, while `--channel=atn` strips `update_url` in packaging memory only and emits `clever-inbox-v1.1.0-atn.xpi`. The open-source repository is `https://github.com/Boriszhao5033/clever-inbox`. Tests: `tests/phase5Packaging.test.ts` (both channels), `tests/phase520SyncCoverageResilienceAndOnboarding.test.tsx`, and `tests/phase521SyncPresetsAndDocsIntegrity.test.tsx` are aligned to `1.1.0`.

**ZH：** v1.1.0 为首个正式公开发布版（Phase 5.22）。新增位于 `https://clever-inbox.mymemosync.com` 的自托管发布与文档门户，内置 100% 浏览器本地 DeepSeek 密钥配置文件生成器；`public/manifest.json` 增加 `browser_specific_settings.gecko.update_url = "https://clever-inbox.mymemosync.com/downloads/updates.json"` 以启用 Thunderbird 自托管自动更新；`scripts/package-xpi.mjs` 支持双渠道打包：默认 `selfhosted` 渠道保留 `update_url` 并产出 `clever-inbox-v1.1.0.xpi`，`--channel=atn` 渠道仅在打包内存中剥离 `update_url` 并产出 `clever-inbox-v1.1.0-atn.xpi`。开源仓库为 `https://github.com/Boriszhao5033/clever-inbox`。测试 `tests/phase5Packaging.test.ts`（双渠道）、`tests/phase520SyncCoverageResilienceAndOnboarding.test.tsx` 与 `tests/phase521SyncPresetsAndDocsIntegrity.test.tsx` 已对齐 `1.1.0`。
## 0. v1.0.7 Update / v1.0.7 更新说明（Historical / 历史）

**Status / 状态：** v1.0.7 Phase 5.21 seals the runtime and documentation. Runtime adds exactly eight sync-scope presets (`7d / 1m / 3m / 6m / 1y / 2y / 5y / 10y`) rendered from `SYNC_SCOPE_PRESETS` in `src/ui/components/SyncScopeControls.tsx`, with `over5y` / `over10y` warning tiers and `formatCoverageLabel` coverage labels. Documentation adds a rewritten beginner-first bilingual manual set and a full bilingual GitHub documentation set: `docs/INSTALL_GUIDE.{zh-CN,en-US}.md`, `docs/CONFIGURATION_GUIDE.{zh-CN,en-US}.md`, and `docs/ARCHITECTURE_AND_MAINTENANCE.{zh-CN,en-US}.md`, all cross-linked to the manuals, contracts, `docs/AI_INTERFACE_SPEC.md`, and `docs/AI_REACHABILITY_REPORT.zh-CN.md`. `tests/phase521SyncPresetsAndDocsIntegrity.test.tsx` guards the presets, the doc set, UTF-8/BOM and replacement-character cleanliness, the absence of dev-harness literals, the 20-tool heading parity, and version consistency. `public/manifest.json` stays pure English ASCII at version `1.0.7`; packaging produces `clever-inbox-v1.0.7.xpi`.

**ZH：** v1.0.7 Phase 5.21 完成运行时与文档封板。运行时新增恰好八档同步范围预设（`7d / 1m / 3m / 6m / 1y / 2y / 5y / 10y`），由 `src/ui/components/SyncScopeControls.tsx` 的 `SYNC_SCOPE_PRESETS` 渲染，并区分 `over5y` / `over10y` 提醒级别与 `formatCoverageLabel` 覆盖标签。文档层重写纯新手双语手册，并新增完整双语 GitHub 文档体系：`docs/INSTALL_GUIDE.{zh-CN,en-US}.md`、`docs/CONFIGURATION_GUIDE.{zh-CN,en-US}.md` 与 `docs/ARCHITECTURE_AND_MAINTENANCE.{zh-CN,en-US}.md`，与手册、契约文档、`docs/AI_INTERFACE_SPEC.md` 及 `docs/AI_REACHABILITY_REPORT.zh-CN.md` 互相链接。`tests/phase521SyncPresetsAndDocsIntegrity.test.tsx` 守护预设、文档集、UTF-8/BOM 与替换字符洁净度、无开发靶场字面量、20 工具标题对齐与版本一致性。`public/manifest.json` 保持纯英文 ASCII 且版本 `1.0.7`；打包产物为 `clever-inbox-v1.0.7.xpi`。
## 0. v1.0.6 Update / v1.0.6 更新说明（v1.0.6，历史）

**Status / 状态：** v1.0.6 Phase 5.20 complete, the v1.0.5 seal: a write-after `forceRefreshWorkspace()` refresh, a local-only top-bar Refresh button, a `ci_workspace_mutation_bus` cross-tab mutation bus with `broadcast: false` remote handling and no loop, a dynamic high-priority radar with 1-4 responsive columns and drag-to-grow rows, `currentlyDisplayedRadarIds` displayed-scope locking, and full-id scope switching that preserves lists above 60 items; retained from the v1.0.3 seal: Thunderbird account read fallback and SyncScopeModal loading/error states, physical scroll-gesture pinning, truncation-safe 105-chain deletion, one-fetch model-not-found diagnostics, manual-override checkpoints, and unified foreign-key validation and same-turn self-heal (`copilotEntityResolver.ts`), startup orphan self-heal (`orphanSelfHealService.ts`), 5000-chain batch deletion with inactivity filters, incremental `patch_table` edits with `lockedCells` protection, `radarScope` switching, first-line `Summary:` read metadata, Dexie v12 (25 tables) workspace persistence with a zero-`clear()` Scoped Inverse Delta, and transparent stage, error, scroll, confirmation, and undo UX; 20 Copilot tools (7 read-only + 13 propose-then-confirm), `read_radar`, batch chain deletion with suppression, `delete_briefings`, unified current-filter resolution, unified workspace preferences, mixed-protocol rescue parsing, hard display sanitization, a bounded live screen digest, and a 400/422/501 native-tool fallback, the locked-modification workflow, fully reversible local cleanup, mail governance, project lifecycle management, transparent workspace preferences, maintenance with diff-preview restore, and the ultimate throughput and data-safety engine (rate-limit governance, bounded hedging, dual-bucket Stage 1 packing, Stage 2 aggregation, fact-anchor correction, atomic write-behind flush, run-scoped caches, real-time streaming briefings with an atomic mid-stream abort, and a transparent three-stage finalization). The project has moved far beyond the original core-only scope. Sections below marked historical describe v0.1.0–v0.1.1; the current executable truth is `src/` plus `docs/AI_INTERFACE_SPEC.md`.

**EN:** The current product is the full Carbon workspace and global Copilot inside a Thunderbird 128+ extension. The original “core only, no UI” statement and the early repository tree in §3 are historical. The frozen core facade (six commands), the ten model slots, the local database schema, and the `MailAdapter` contract remain compatible.

**ZH：** 当前产品已是运行在 Thunderbird 128+ 扩展内的完整 Carbon 工作区与全局 Copilot。下文“仅核心、无 UI”的早期表述与第 3 节旧目录树属于历史。冻结的六命令门面、十模型槽位、本地数据库结构与 `MailAdapter` 契约保持兼容。
### 0.0 v1.0.6 Addendum / v1.0.6 补充说明

**EN:** v1.0.5 keeps the frozen core contract and adds the Phase 5.19 bulk-filter, empty-filter, zero-bloat radar, and checkpoint-file layer. `src/ui/services/serverBulkQueryEngine.ts` resolves whole-library match sets from positive criteria (`includeKeywords`, `allKeywords`, `specialTypes`, `ruleIds`, `senders`, `olderThanDays`, `olderThanMonths`, `dateBefore`, `dateAfter`) and negative criteria (`excludeKeywords`, `excludeRuleIds`), and emits `byRule` / `byAge` / `byType` facets. `hasNarrowingUiFilter()` in `currentFilterResolver.ts` rejects a `useCurrentFilter` or `range: "filtered"` request with `errorCode: "NO_ACTIVE_UI_FILTER"` and writes nothing when no narrowing filter is active, protecting the whole mailbox. Truncated preview ids plus bulk criteria auto-expand to the full filtered set, and `restoreAllIgnored` / `restoreAllAcknowledged` restore every local ignored message or acknowledged reminder. `search_local_emails` defaults to `limit: 50` (max 200, compact rows above 30, `offset`, facets) and `read_radar` defaults to `limit: 100` (max 300, `offset`, positive/negative filters, facets). Radar acknowledgement is stored on the item row and hydrated by `hydrateRadarAcknowledgedFromDb`, with a one-click "Acknowledge >6m (N)" action and an 8-second undo toast, and `radarAckDelta` gives scoped undo. `exportCheckpointToJson` / `importCheckpointFromJson` export one checkpoint or the current configuration with all model keys stripped, and import with size, format, version, prompt, and rules validation. Packaging produces `clever-inbox-v1.0.5.xpi`.

**ZH：** v1.0.5 保持冻结的核心契约，并新增 Phase 5.19 批量筛选、空筛选熔断、零堆积雷达与存档文件层。`src/ui/services/serverBulkQueryEngine.ts` 按正向条件（`includeKeywords`、`allKeywords`、`specialTypes`、`ruleIds`、`senders`、`olderThanDays`、`olderThanMonths`、`dateBefore`、`dateAfter`）与反向条件（`excludeKeywords`、`excludeRuleIds`）解析全库命中集，并输出 `byRule` / `byAge` / `byType` 统计。`currentFilterResolver.ts` 的 `hasNarrowingUiFilter()` 在无有效筛选时以 `errorCode: "NO_ACTIVE_UI_FILTER"` 拒绝 `useCurrentFilter` 或 `range: "filtered"` 请求且零写入，保护整个邮箱。截断预览编号与批量条件并存时自动扩展为完整筛选集，`restoreAllIgnored` / `restoreAllAcknowledged` 可恢复全部本地忽略邮件或已读提醒。`search_local_emails` 默认 `limit: 50`（上限 200，超过 30 行紧凑显示，支持 `offset` 与 `facets`），`read_radar` 默认 `limit: 100`（上限 300，支持 `offset`、正负向筛选与 `facets`）。雷达已读落到条目行并由 `hydrateRadarAcknowledgedFromDb` 水合迁移，新增「一键知晓 6 个月前 (N)」与 8 秒撤销条，`radarAckDelta` 提供范围化撤销。`exportCheckpointToJson` / `importCheckpointFromJson` 可导出单份存档或当前配置（剔除所有模型密钥），并按体积、格式、版本、提示词与规则校验导入。打包产物为 `clever-inbox-v1.0.5.xpi`。

**Storage / 存储：** The main `CleverInboxDB` has migrated losslessly through Dexie v12 to **25 tables**, including `chat_delta_chunks`, `event_chains`, `event_nodes`, `email_translations`, `repair_checkpoints`, `cleanup_recycle_snapshots` / `cleanup_recycle_chunks`, `event_chain_suppressions`, and the v1.0.2 `chat_sessions` / `tracked_projects` / `manual_overrides`; the extended body store `CleverInboxBodyDB` stays at schema v2.
**存储：** 主库 `CleverInboxDB` 已通过无损版本迁移演进至 **Dexie v12（25 张表）**，含 `chat_delta_chunks`、`event_chains`、`event_nodes`、`email_translations`、`repair_checkpoints`、`cleanup_recycle_snapshots` / `cleanup_recycle_chunks`、`event_chain_suppressions`，以及 v1.0.2 新增的 `chat_sessions` / `tracked_projects` / `manual_overrides`；扩展正文库 `CleverInboxBodyDB` 维持 schema v2。

### 0.0.1 v1.0.6 Addendum / v1.0.6 补充说明

**EN:** v1.0.6 seals Phase 5.20: Dexie v13 adds a 26th table `sync_coverage`; `computeUncoveredSyncWindows` plans only uncovered gaps with a 120,000 ms safety overlap; `raceWebExtCall` hard-timeouts every Thunderbird WebExtension call so a hung `messages.getFull` degrades to `needsBodyRefetch: true` and upgrades on the next sync; `radarAcknowledged` is inherited in place across rerun, body upgrade, and data repair; `public/manifest.json` stays pure English ASCII at version `1.0.6`; and packaging produces `clever-inbox-v1.0.6.xpi`.

**ZH：** v1.0.6 封板 Phase 5.20：Dexie v13 新增第 26 张表 `sync_coverage`；`computeUncoveredSyncWindows` 仅规划未覆盖区间并保留 120,000 ms 安全重叠；`raceWebExtCall` 为所有 Thunderbird WebExtension 调用提供硬超时，使挂起的 `messages.getFull` 降级为 `needsBodyRefetch: true` 并在下次同步补齐升级；`radarAcknowledged` 在重跑、正文补齐与数据修复中原位继承；`public/manifest.json` 保持纯英文 ASCII 且版本 `1.0.6`；打包产物为 `clever-inbox-v1.0.6.xpi`。

### 0.1 v0.1.1 → v1.0.6 Evolution / 演进记录

| Version | Scope / 范围 |
| --- | --- |
| v0.1.1 | Frozen core, six-command facade, eight slots, five secret-free exports, Thunderbird `.xpi`. |
| v0.1.2 | Extended body store v2, full ingestion, compact semantic HTML distillation, BLUF summaries, deterministic micro summaries. |
| v0.1.3 | Four-stage local cleanup, duplicate-prevention ledger, sync rewinds, Copilot cleanup proposal, usage reset banner, cursor hardening. |
| v0.1.4 | Bilingual manual rewrite, repository doc refresh, `docs/AI_INTERFACE_SPEC.md`, Copilot tool registry single source of truth, generated tool protocol, `read_manual` AI-spec retrieval, `organize_project_table` set support, Tier 3 briefing hygiene. |
| v0.1.5 | Phase 5.4.1: dual-mode adaptive accent theme with eight presets and a custom picker, contrast-safe accent hierarchy, and compact unified buttons across briefing and detail panes. |
| v0.1.6 | Phase 5.5: dual-layer editable pipeline instructions with a locked protocol envelope, Copilot prompt diagnosis/update and data repair tools, named checkpoints with LIFO chat-turn rollback, a 100-tag guardrail with tag hygiene, and smart layered Data Repair. |
| v0.1.7 | Phase 5.6: tracked event timelines with offline progress and project colors, adaptive colored briefing tags with fixed rule prefixes, a calmer auto-dismiss priority radar, cached cleaned-view translation, and Milestone 5 audit hardening across cleanup, rollback, workspace backup, and Copilot output. |
| v0.1.8 | Phase 5.7: parallel data repair with a three-worker pool, deterministic `repair_sig` pre-check skip, Dexie v9 `repair_checkpoints` persistent resume, precise scope-aligned progress with a running-state control lock, transparent active models, fenced vision and briefing contexts, an optional `email_translate` slot (ten slots total), and a 25-tag default ceiling (configurable 10..60); the four-dimension v1.0 technical freeze audit. |
| v0.1.9 | Phase 5.8: dual-stage adaptive micro-batching (`src/core/microBatchPrompts.ts`), a proactive per-endpoint LLM rate governor with AIMD concurrency and Retry-After cooldown (`src/ui/services/llmRateGovernor.ts`), a 180s heartbeat-driven watchdog, newest-first decoupled initial sync with hot-window finalization, and zero-loss checkpoint retention across pause, soft-cap, interruption, and fatal auth/billing errors. |
| v0.1.10 | Phase 5.9: default factory-prompt version migration (`2026.12.v3`) with outdated-custom comparison, Stage 1 fast-track routing for promos/settled receipts/expired codes with zero Stage 2 calls, contextual `active_event_chains` recall (max 25 chains, under 800 tokens), a `turbo` default rate governor, live Data Repair remount hydration, dual-mode event chains with chronological nodes and manage/split/merge/clean tools, and 50-card incremental inbox rendering for 4,200+ messages. |
| v0.1.11 | Phase 5.10: prompt factory version `2026.12.v4`; micro-batch truncation salvage plus per-email Markdown budget trimming; `LiveEventChainRegistry` single-writer chain convergence with `org:topic` fine-grained affinity locking and noise gating; a `runEpoch` generation cancellation fence; `computeRepairPromptSignature` unified-signature re-check with zero-request skips; Stage 1→Stage 2 cross-stage streaming scheduling; decoupled rate-limit cooldown and per-request timeout; `structuredCache` LRU plus sliding-window backpressure; and a DEV-only local web harness with zero production DCE residue. |
| v0.1.12 | Phase 5.10.1: `htmlDomTranslation.ts` translates readable text in place while preserving pictures, tables, styles, anchors, and link labels; the detail toolbar keeps Original / Translated / Bilingual across cleaned, web, and plain views with local cache reuse and Retranslate; Home fills the visible screen, pins to top, and stretches by bottom drag; the right summary pane folds to a rail; Related Mail gains a read-only Event Chain tab; and `MAX_EVENT_CHAIN_NODES = 100` is enforced across live updates, reconciliation, manual nodes, binding, merging, chain creation, direct writes, and Copilot proposals. |
| v0.1.13 | Phase 5.11: dual-mode maximum-throughput engine with zero-CoT capability-adaptive injection, byte-identical prefix cache with single-flight canary warmup, and line-by-line streaming NDJSON; sub-ms fact anchors with single-email isolation; RFC 5322 pre-structuring, zero-loss dehydration and broadcast wash-once clone; BBR adaptive concurrency and an optional masked accelerator pool; lock-free Map-Reduce chain reduction; ~400ms write-behind flush; Mode B `stage1_sig`/`stage2_sig` three-tier audit funnel; `<50ms` `TaskAbortRegistry` hard-interrupt pause with atomic commit; and incremental scroll loading for Rules tags and project chains. |
| v0.1.14 | Phase 5.12 (pre-v1.0 seal): 19 Copilot tools (6 read-only + 13 propose-then-confirm); the locked-modification workflow with in-app, fullscreen, and standalone-tab review plus dependency-ordered continuation and a read-only auto-approve switch; Dexie v10 short-term recycle snapshots for fully reversible local cleanup; mail governance (ignore/restore and radar acknowledgement); project lifecycle management; transparent workspace preferences (theme, accent, startup briefing, ignored display); blocked re-import and checkpoint maintenance with diff-preview restore; event-chain write fencing and atomic batch commit; hard write limits; copy-on-write streaming repair snapshots; 500-row IndexedDB batching; and BBR window refill with 429 backoff. |
| v0.1.15 | Phase 5.13 (ultimate throughput and data-safety seal): same-generation 429 dedup with a one-probe half-open recovery and a 6-epoch zero-progress safe-pause circuit that keeps the checkpoint; three-tier streaming timeouts with `<= 4%` bounded hedging; Stage 1 light/heavy dual buckets packed under `<= 6,500` tokens with 3:1 WRR interleave; Stage 2 aggregation by `email.id` with an independent `slowThinkingLane`; multilingual quantifier fact-anchor whitelist with a single targeted correction retry; write-behind atomic 32-mail/500ms flush with in-transaction TOCTOU manual-lock protection; a 320-mail sliding window, a 256-entry LRU dehydration cache, and suspended full-table scans during runs. |
| v1.0.0 | Phase 5.14 (official v1.0.0 seal): real-time SSE streaming briefings with explicit thinking-off and a 400/422 capability-degrade memory; an atomic mid-stream abort that never persists a partial report or advances the daily checkpoint; indexed `receivedAt` range reads with same-turn reuse; expired-OTP filtering with a `CompactItem` payload (`32,000`-char direct budget and `2~3` concurrent shards); Copilot custom-report sizing from the trimmed payload; and a transparent three-stage `FinalizingStage` finish (`reconciling_chains` → `cleaning_tags` → `refreshing_views`) with locked mis-click-prevention controls and single-pass snapshot reuse. Packaging produces `clever-inbox-v1.0.0.xpi`. |
| v1.0.1 | Phase 5.15 (v1.0.1 seal): 20 Copilot tools (7 read-only + 13 propose-then-confirm); native OpenAI `tools` with 400/422/501 endpoint-adaptive JSON fallback; mixed DSML/XML/JSON rescue parsing and hard `sanitizeCopilotDisplayReply` cleanup; an 880-token (`<= 900`) live screen digest; Dexie v11 `event_chain_suppressions` with `delete_chains` (zero revival, archived zero-parallel) and `batch_remove_nodes` (merge removal only when explicitly requested); `read_radar`; `delete_briefings`; unified `useCurrentFilter` via `currentFilterResolver.ts`; one `propose_workspace_preferences` route; and packaging `clever-inbox-v1.0.1.xpi`. |
| v1.0.3 | Phase 5.17 (v1.0.3 seal): Thunderbird `accounts.list(false)` reads with a safe `list()` retry, recorded read errors, local-history fallback with zero `emails.toArray()`, and `SyncScopeModal` loading/error states; physical wheel/touch/scrollbar scroll gestures in the Copilot sidebar; truncation-safe `delete_chains` auto-expansion (live `deepseek-flash` 105 of 120), `read_event_chains` `limit: 200` with a warning, chunked 80/105 apply progress and full undo; one-fetch HTTP 400 model-not-found diagnostics with slot/model and settings/retry; persisted failed apply/undo proposals with retry cards; project-hydration failure fusing orphan healing; manual-override checkpoints; default disabled thinking injection; packaging `clever-inbox-v1.0.3.xpi`. |
| v1.0.2 | Phase 5.16 (v1.0.2 seal): unified foreign-key validation with same-turn self-heal (`copilotEntityResolver.ts`) and startup orphan self-heal (`orphanSelfHealService.ts`); `delete_chains` gains `onlyInactive14d` / `inactiveDays` with a 5000-chain chunked bound; `organize_project_table` supports `patch_table` while preserving `lockedCells`; `radarScope` switches between the Home subset and the full backlog; read-only tools emit a first-line `Summary:`; Dexie v12 with 25 tables adds `chat_sessions` / `tracked_projects` / `manual_overrides` and undo uses a zero-`clear()` Scoped Inverse Delta; transparent stage status, classified error reasons with retry or open-settings, scroll-safe history with Back to Bottom, expandable confirm cards above 50 items, a fixed batch toolbar, a centered delete dialog, and a hover-pausable undo notice; packaging `clever-inbox-v1.0.2.xpi`. |
| v1.0.6 | Phase 5.20 (v1.0.6 seal): Dexie v13 adds `sync_coverage`; `computeUncoveredSyncWindows` gap planning with a 120,000 ms overlap; `raceWebExtCall` hard timeouts and `needsBodyRefetch` degradation/upgrade; in-place `radarAcknowledged` inheritance; pure-ASCII `manifest.json`; packaging `clever-inbox-v1.0.6.xpi`. |
| v1.0.7 | Phase 5.21 (v1.0.7 seal): 8-tier sync-scope presets (7d/1m/3m/6m/1y/2y/5y/10y); rewritten beginner-first bilingual manuals; bilingual INSTALL_GUIDE / CONFIGURATION_GUIDE / ARCHITECTURE_AND_MAINTENANCE docs; documentation integrity gate tests/phase521SyncPresetsAndDocsIntegrity.test.tsx; pure-ASCII manifest version 1.0.7; packaging clever-inbox-v1.0.7.xpi. |
| v1.1.0 | Phase 5.22 (v1.1.0 first official release): self-hosted bilingual portal at clever-inbox.mymemosync.com with a browser-local key generator; gecko update_url for Thunderbird self-hosted auto-update; dual-channel packaging (default selfhosted emits clever-inbox-v1.1.0.xpi, --channel=atn emits clever-inbox-v1.1.0-atn.xpi with update_url stripped in memory); open-source repo github.com/Boriszhao5033/clever-inbox. |
| v1.0.4 | Phase 5.18 (v1.0.4 seal): write-after `forceRefreshWorkspace()` refresh plus a local-only top-bar Refresh button; `BroadcastChannel("ci_workspace_mutation_bus")` and `localStorage` cross-tab mutation bus with `broadcast: false` remote handling and no loop; dynamic high-priority radar with 1-4 responsive columns, at least 2 rows, drag-to-grow rows, and a 148px reset; `currentlyDisplayedRadarIds` and `radarScope: "displayed"` locking the visible cards; full `acknowledgeItemIds` / `acknowledgeEmailIds` scope switching that never truncates 90 ids into the 60-entry preview; same-mail multi-item precision exclusions; live-query recovery after a sync or repair job plus post-deletion selection pruning; packaging `clever-inbox-v1.0.4.xpi`. |

### 0.1.1 v1.0.6 Architecture / v1.0.6 架构要点
- **v1.0.6 sync coverage and resilience.** `src/core/store.ts` moves the main database to Dexie v13 with 26 tables and adds `sync_coverage`; `computeUncoveredSyncWindows` subtracts covered intervals with a 120,000 ms safety overlap so repeat syncs and range expansions only fetch gaps; `raceWebExtCall` bounds every WebExtension call, a hung `messages.getFull` becomes `needsBodyRefetch`, the next sync upgrades the body, and `radarAcknowledged` plus manual summary overrides survive rerun, upgrade, and repair. Packaging produces `clever-inbox-v1.0.6.xpi`.
- **v1.0.4 full refresh and dynamic radar.** `forceRefreshWorkspace()` in `workspaceLiveStore.ts` flushes project, override, and chat persistence, invalidates the email index, re-syncs projects and overrides, reloads radar dismissals, memories, UI prefs, and account dates, rehydrates chat when idle, refreshes the workspace live store, and increments `getWorkspaceRefreshEpoch()`; the top bar adds a local-only Refresh button left of Sync Now. Mutations broadcast `{ type: "ci_workspace_mutated", senderTabId, timestamp }` on `BroadcastChannel("ci_workspace_mutation_bus")` plus a `localStorage` fallback, and remote handlers refresh with `broadcast: false`, so the bus never loops. `HighPriorityRadar.tsx` resolves 1-4 responsive columns and at least 2 rows from the panel height, grows rows on bottom drag, resets to the 148px default, and publishes `currentlyDisplayedRadarIds` so `radarScope: "displayed"` locks exactly the visible cards. The confirm card `radar-scope-toggle-btn` uses the full `acknowledgeItemIds` / `acknowledgeEmailIds` lists, so a list above 60 items is never truncated into the 60-entry preview, and same-mail multi-item exclusions stay precise. The workspace live query pauses during a sync or repair job and reconnects afterward, and batch chain deletion prunes deleted ids from the selection. Packaging produces `clever-inbox-v1.0.4.xpi`.
- **v1.0.3 full-wiring and P0 fixes.** `ThunderbirdAdapter.listAccounts()` tries `accounts.list(false)` first, falls back to `list()`, records `getLastAccountReadError()`, and returns `[]` instead of throwing; `runtime.listAvailableAccountsWithDiagnostics()` reads fallback accounts through indexed account-id keys without `emails.toArray()`, and `SyncScopeModal` shows loading and concrete error states. `CopilotSidebar` pins through short content shrinks and unpins only on real wheel, touch, or scrollbar gestures. `delete_chains` auto-expands truncated preview id lists to the full filter result and deletes in 80-row chunks with progress; `read_event_chains` accepts `limit: 200` and prepends a truncation warning. `callTextLLM`/`callCopilotLLM` throw immediately on model-not-found with slot/model metadata, and failed apply/undo proposals persist a diagnostic with a retry card. Global checkpoints include manual overrides, and project-hydration failure fuses orphan healing. / **v1.0.3 全链路接线与 P0 修复。** `ThunderbirdAdapter.listAccounts()` 先尝试 `accounts.list(false)`，失败回退 `list()`，记录 `getLastAccountReadError()` 并安全返回 `[]`；`runtime.listAvailableAccountsWithDiagnostics()` 通过账户号索引读取本地兜底账户且零 `emails.toArray()`，同步范围窗口提供加载与具体故障提示。助手侧边栏在内容短暂收缩时保持贴底，仅在真实滚轮、触摸或滚动条手势时解钉。`delete_chains` 将截断预览编号自动扩展为完整筛选结果并按 80 条分片带进度删除；`read_event_chains` 支持 `limit: 200` 并在截断时输出警告。模型不存在时一次请求即抛错并携带槽位与模型信息，应用/撤销失败的确认卡持久化诊断与重试入口。全局配置存档包含锁定修改，项目水合失败时熔断孤儿外键解绑。- **v1.0.2 domain audit and incremental UX.** `copilotEntityResolver.ts` validates every project, category rule, chain, node, email, and memory reference before a proposal and returns `validCandidates` so the assistant can self-correct in the same turn; free-chain aliases resolve to `projectId: null`. `orphanSelfHealService.ts` clears dangling chain project links, orphan overrides, and stale radar dismissals at startup without blocking it. The main database moves to Dexie v12 (25 tables) with `chat_sessions`, `tracked_projects`, and `manual_overrides`, and confirm/undo uses `computeScopedEventChainInverseDelta` / `applyScopedEventChainDelta` to restore only the touched rows with no whole-table `clear()`.
- **Twenty tools and locked modification.** `COPILOT_TOOL_SPECS` exposes 7 read-only (including `read_radar`) and 13 propose-then-confirm tools. `propose_locked_edits` locks email fields and project cells (unlocking keeps the current displayed value) and, when a downstream step depends on it, runs first as `prerequisite_blocking` and continues the dependent proposals; review is available in-app, fullscreen, and in a standalone `dashboard.html?view=locked-edits-review` tab. `auto_approve_locked_edits` is a read-only safety switch the AI can never change.
- **Dexie v11 recycle snapshots and suppressions.** `cleanup_recycle_snapshots`, `cleanup_recycle_chunks`, and `event_chain_suppressions` store a copy-on-write, chunked snapshot before local cleanup and remember permanently deleted chains. `restoreCleanupRecycleSnapshot` / `restoreCleanupRecycleSnapshotsByDelta` fully undo or roll back mail, items, locked edits, bodies, chains, reports, and sync rewinds, and reconciliation never revives a suppressed affair. The `propose_purge` legacy alias is removed.
- **Governance, projects, preferences, and maintenance.** `propose_email_governance`, `propose_project_manage`, `propose_workspace_preferences`, `read_workspace_maintenance`, and `propose_workspace_maintenance` extend full lifecycle control with card undo and conversation rollback, while `organize_project_table` never trusts model-supplied manual-edit markers.
- **Performance hardening.** Copy-on-write streaming repair snapshots initialize in under 100ms, bulk pre-loads for 3,501 emails stay under 30 batched calls, writes are chunked in 500-row batches with heartbeats, event-chain writes are fenced and atomic, and `BbrConcurrencyPool` refills its window on expansion and stops waking queued work while in-flight load is at or above a 429-shrunk limit.
- **Zero-CoT and streaming NDJSON.** `callTextLLM` injects per-endpoint thinking-disable parameters (DeepSeek `thinking`, Gemini `thinkingConfig.thinkingBudget = 0`, OpenAI-compatible `reasoning_effort: "none"`) and strips a rejected field once on HTTP 400/422. Stage-1 system prompts stay byte-identical for prefix-cache reuse with single-flight canary warmup, and `callStreamingNdjsonLLM` parses single-character-key NDJSON line by line, keeping complete lines across a mid-stream disconnect.
- **Fact anchors and single-email isolation.** `verifyEmailFactAnchors` blocks numeric hallucinations and untranslated English; a contaminated Stage 2 item is re-driven alone through a batch-size-one channel while siblings pass untouched.
- **Dehydration, broadcast clone, BBR and accelerator pool.** `emailDehydrator` pre-structures RFC 5322 headers, dehydrates bodies off the main thread, and clones identical broadcast mail from one pass; `BbrConcurrencyPool` adapts concurrency to latency; `batchAcceleratorPool` holds up to two optional masked endpoints with one-way local keys.
- **Map-Reduce chains, write-behind flush, and hard interrupt.** `reduceCandidateEventChains` merges synonymous chains with a 100-node cap; `WriteBehindFlusher` coalesces ~400ms commits under the run-epoch fence; `TaskAbortRegistry` aborts in-flight streams on pause in under ~50ms and commits each email atomically on resume.
- **Dual-signature audit funnel and incremental loading.** `computeDualRepairSignatures` yields `stage1_sig`/`stage2_sig` for the three-tier repair funnel; the Rules tag pool and matched mail and the Project event chains load incrementally on scroll.
- **Factory prompt migration.** `FACTORY_PROMPT_VERSION = "2026.12.v3"`. `PromptPolicyRecord.factoryVersion` lets `migratePromptPolicies()` silently upgrade default rows, flag outdated custom rows for the factory-update banner, and sync them back to default on demand.
- **Fast-track short circuit.** Stage 1 emits `tags` and `needs_deep_extraction`; promos, settled receipts, expired codes past 15 minutes, and routine low-priority notices commit directly as `ext.fast_tracked` items with BLUF summaries and sanitized tags, while custom-field and active-chain mail still runs Stage 2.
- **Contextual chain recall and turbo pacing.** `buildActiveEventChainsCatalog` ranks batch-relevant chains within 25 entries and under 800 tokens. The rate governor defaults to `turbo` (pacing 0, initial 6, max 8, unlimited RPM), halves concurrency on a real 429, and recovers without dropping mail.
- **Live repair remount.** `hydrateDataRepairCheckpoint` never flips a running checkpoint to `interrupted`; `DataRepairSection` remounts directly into live progress.
- **Event-chain management.** Auto and update-only modes, strict chronological node sorting with distinct node titles, canonical institution clustering with a 60-day completed split, and split, multi-source merge, one-email seed with related backfill, junk cleanup, and full Copilot apply/undo.
- **Incremental inbox rendering.** `InboxListPane` mounts 50 cards, appends 50 on scroll, and resets to at most 50 on search or account changes, keeping 4,200-message Home pages responsive.架构要点

- **Dual-stage adaptive micro-batching.** Stage 1 batches up to 8 emails / 28k chars and Stage 2 batches up to 5 items / 22k chars; oversized mail and 3+ event emails are singletons. Forged fence and section markers are neutralized, and a partially valid batch keeps its valid results while binary-splitting only the remainder down to single-email retries.
- **Proactive LLM rate governor.** Per-endpoint 60-second request and token sliding windows, staggered pacing, AIMD concurrency (halve on 429/503/529, add one after six successes), a Retry-After / retry-after-ms cooldown barrier, and immediate no-retry handling for HTTP 401/402/403.
- **180s heartbeat watchdog.** `monitoredFetch`, governor sleep heartbeats, and per-email/per-window progress refresh the active-job watchdog so slow but healthy runs are never falsely aborted.
- **Newest-first decoupled initial sync.** Local ingestion precedes AI work so mail is readable immediately; windows then run strictly `receivedAt DESC` (24 then 32), finalizing the recent hot window before older history, and already `tier2_done` mail is never re-sent on resume.
- **Zero-loss checkpoint retention.** Pause, soft-cap, interruption, and fatal auth/billing states persist pending/completed/failed ids; in-flight cancelled writes are restored from pre-repair snapshots so completed plus pending always equals the original candidates.
- **Factory prompt v4.** `FACTORY_PROMPT_VERSION = "2026.12.v4"` runs the same migrate/banner/sync flow over the refreshed default instructions.
- **Truncation salvage and budget trimming.** A truncated micro-batch reply is salvaged into its valid prefix, the remainder is re-driven, and single over-long emails are trimmed to a Markdown budget before retry.
- **Single-writer chain registry.** `LiveEventChainRegistry` converges chain creation through one writer with `org:topic` fine-grained affinity locks and a noise gate, so concurrent batches cannot fork duplicate chains.
- **Generation cancellation fence.** `runEpoch` bumps an epoch per run so stale writes from an aborted run are discarded and a fresh run starts cleanly.
- **Unified repair signature.** `computeRepairPromptSignature` yields one signature for the prompt-driven pre-check, letting compliant mail skip with zero requests.
- **Cross-stage streaming and decoupled timing.** Stage 1 results stream straight into Stage 2 scheduling; rate-limit cooldown is decoupled from the per-request timeout so a short cooldown never aborts an in-flight long request.
- **Cache and backpressure.** `structuredCache` uses an LRU bound plus sliding-window backpressure to keep memory and throughput stable.
- **DEV-only web harness.** The local web harness (`scripts/viteHarnessPlugin.ts`, `scripts/harnessDataset.ts`, `src/ui/services/harness client module`) runs only under DEV and is fully eliminated from production builds via DCE.
- **In-place web-layout translation.** `src/ui/services/htmlDomTranslation.ts` extracts natural-language blocks, skips style, code, amounts, and URLs, serializes anchors as placeholders, and rebuilds translated DOM safely with text nodes. Pictures, tables, styles, and link targets survive; only readable text and link labels change.
- **Persistent detail translation.** The detail toolbar keeps Original / Translated / Bilingual across Clean Layout, web layout, and plain text, with a target-language picker, cached reads, and Retranslate.
- **Full-screen Home workspace.** The three-pane mail area fills the visible screen height, supports Pin to Top, bottom drag-to-stretch with persisted height, edge auto-grow, and double-click or button reset.
- **Read-only event-chain reading.** The Related Mail panel gains a read-only Event Chain tab with chronological mail and offline nodes, current-mail highlight, and cross-mail jumping.
- **Event-chain hard limit.** `MAX_EVENT_CHAIN_NODES = 100` is enforced in `LiveEventChainRegistry`, `reconcileEventChains`, `addStandaloneEventNode`, `bindEmailsToChain`, `mergeEventChains`, `createChainFromEmail`, `store.putEventNode`, and Copilot preflight with a bilingual message and no dirty writes.
### 0.2 Current Source Tree / 当前真实源码目录树

```text
clever-inbox/
├── docs/AI_INTERFACE_SPEC.md
├── public/manifest.json
├── scripts/{smoke.ts,package-xpi.mjs,harnessDataset.ts,viteHarnessPlugin.ts}
├── src/
│   ├── background/index.ts
│   ├── core/{cleaner,engine,exporter,llmClient,microBatchPrompts,namedKeys,patcher,prompts,repairSignature,runner,runnerState,runEpoch,scopeFilter,store,tagHygiene,verifier}.ts
│   ├── docs/{MANUAL.en-US.md,MANUAL.zh-CN.md,index.ts}
│   ├── i18n/{index.ts,ui.ts,uiShell*,uiSettings*,uiWorkspace*,uiCopilot*,locales/*}
│   ├── presets/defaultRules.ts
│   ├── types/{adapter,config,email,i18n}.ts
│   └── ui/
│       ├── App.tsx, main.tsx, bootstrap.tsx, styles.css
│       ├── components/   # panes, reading views, drawers, onboarding, settings, prompt/checkpoint/repair editors, EventChainManageModal, CreateChainFromEmailModal
│       ├── copilot/      # CopilotSidebar, copilotToolSpecs, copilotContext, copilotToolRunner, copilotApply, ToolConfirmCard
│       ├── pages/        # HomePage, RulesPage, ProjectsPage, DataCenterPage, SettingsPage
│       ├── services/     # pipeline bridge, dynamic prompts, llmRateGovernor, checkpoints, chat deltas, data repair, search, exports, dev harnessClient
│       └── state/        # uiStore, chatStore, memoryStore, projectStore, tokenStore, manualOverrideStore, workspaceLiveStore
└── tests/                # core, pipeline, cleanup, packaging, UI, Copilot
```

### 0.3 Carbon Visual Tokens / Carbon 视觉 Token

| Token | Light | Carbon dark |
| --- | --- | --- |
| Canvas | `#FFFFFF` | `#171717` |
| Raised surface | `#FAFAFA` | `#1F1F1F` |
| Hairline border | `#E5E5E5` | `#2E2E2E` |
| Primary text | `#171717` | `#F5F5F5` |
| Muted text | `#737373` | `#A3A3A3` |
| Accent | `#171717` | `#F5F5F5` |

Radius is `0–4px`; separation uses 1px hairlines; the base is monochrome; semantic color is reserved for verified, mismatch, and urgent states. Appearance: Light, Carbon dark, Follow System (`Ctrl/Cmd + Shift + L`). Layout: collapsible left rail, top status/sync bar, central workspace, collapsible right Copilot, resizable panes, adjustable Today Briefing, and split mail detail.

### 0.4 AI Interface Index / AI 接口索引

- Authoritative contract: [`docs/AI_INTERFACE_SPEC.md`](./docs/AI_INTERFACE_SPEC.md)
- Runtime registry: `src/ui/copilot/copilotToolSpecs.ts` (`COPILOT_TOOL_SPECS`)
- Generated protocol: `buildToolProtocolSection()` in `src/ui/copilot/copilotContext.ts`
- Thirteen tools: `read_manual`, `read_memory`, `search_local_emails`, `propose_rule_patch`, `write_memory`, `organize_project_table`, `generate_custom_report`, `propose_local_cleanup`, `read_pipeline_prompts`, `propose_prompt_update`, `read_event_chains`, `propose_event_chain_update`, `propose_data_repair`.

---

请阅读 SPEC.md，严格遵守所有架构红线与范围边界（本版只做核心架构，不写前端 UI）。请先仅执行 Phase 1，跑通测试后汇报结果并等待我确认。

# **MailPulse — Core Architecture Specification / 核心架构技术规范 (SPEC.md)**

**Scope / 当前版本范围**：**Core Engine Only（仅核心架构，暂不开发前端 UI）**  
**Languages / 语言支持**：Primary zh-CN & en-US, with extensible i18n architecture reserved for future locales（主打中英文，底层完整预留多语言扩展能力）。

## **1\. Project Overview & Hard Constraints / 项目定位与架构红线**

**EN:** Build the **purely local, zero-server, BYOK (Bring Your Own Key)** core engine for MailPulse — a schema-driven, multi-platform AI email intelligence system targeting Thunderbird 128+ (Manifest V3). This milestone delivers a **frozen, fully tested TypeScript core** (src/core/, src/adapters/, src/i18n/, src/presets/) without any frontend UI framework.  
**ZH:** 本阶段构建 MailPulse 的**纯本地、零自建后端、BYOK（自带 API Key）核心引擎，目标运行载体为 Thunderbird 128+ (Manifest V3)。本版本只交付可封箱冻结、具备完整单元测试的纯 TypeScript 核心底座**，不引入任何前端 UI 代码。

### **Non-Negotiable Rules / 不可违背的架构红线**

> 1. **NO Frontend UI in This Milestone / 本版严禁编写前端页面**：MUST NOT install React, Vue, Tailwind, or build src/ui/. Keep src/ui/ reserved for v2. Verify everything via vitest and a lightweight Node CLI smoke script (scripts/smoke.ts).  
> 2. **ZERO Backend Server / 绝对零云端**：All processing runs locally. Model requests go directly from local runtime to user-configured OpenAI-compatible endpoints.  
> 3. **Frozen Minimal Core / 核心极简封箱**：Keep src/core/ lean (\~600–800 LOC total across its modules), cleanly decoupled, and easy to freeze permanently once Phase 1–3 pass.  
> 4. **NO Script Plugin System / 禁止脚本插件体系**：MUST NOT build dynamic JS plugin loaders or sandboxes. Business extensibility is strictly declarative via rules\_config.json; mail platform extensibility is strictly via the 3-method MailAdapter interface.  
> 5. **Physical Secret Isolation / 密钥物理隔离**：API keys and base URLs MUST live exclusively in the secrets IndexedDB table and MUST NEVER appear in rules\_config.json, external AI export packs, snapshots, or logs.  
> 6. **Strict 4-Command Facade / 四接口黑盒契约**：Future UI MUST only mutate state or trigger workflows via 4 public methods on CoreEngineAPI: syncNew, rerunAI, generateReport, applyPatch (plus read-only queries).  
> 7. **Core Emits i18n Keys, Never Hardcoded UI Copy / 核心层只吐多语言键，禁止写死界面文案**：All user-facing notices, warnings, and fallback labels produced by src/core/ MUST use structured i18n keys (resolved via src/i18n/), never hardcoded Chinese or English display strings.  
> 8. **Bilingual Docs / 双语文档规范**：All Markdown documentation generated in this repository (e.g., README.md \+ README.zh-CN.md, or bilingual sections) MUST cover both English and Simplified Chinese.

## **2\. Tech Stack / 技术栈（核心极简版）**

* **Language / 语言**: TypeScript 5.x (strict: true, noUncheckedIndexedAccess: true, zero any).  
* **Build / 构建**: vite (for bundling background.js and verifying MV3 build) or tsc \--noEmit \+ vite build.  
* **Runtime Dependencies / 运行时依赖**:  
  * dexie — IndexedDB local storage  
  * zod — strict schema validation & TS type inference  
  * dompurify \+ turndown — deterministic HTML sanitization & Markdown conversion  
  * jsonrepair — dirty LLM JSON recovery  
* **Dev & Test Dependencies / 开发与测试依赖**:  
  * vitest, jsdom, fake-indexeddb — full core & IndexedDB testing in Node without a browser  
  * tsx — run scripts/smoke.ts locally against fixtures or real API keys

## **3\. Repository Structure / 目录结构（严格遵守）**

Plaintext  
mailpulse/  
├── SPEC.md                           \# This specification (bilingual)  
├── README.md                         \# English overview & core verification guide  
├── README.zh-CN.md                   \# 中文说明与核心验证指南  
├── package.json  
├── tsconfig.json  
├── vite.config.ts  
├── public/  
│   └── manifest.json                 \# Minimal Thunderbird MV3 manifest  
├── src/  
│   ├── types/  
│   │   ├── config.ts                 \# RulesConfig, Rule, CustomField, ModelSlotConfig, ConfigPatch  
│   │   ├── email.ts                  \# RawEmail, CleanedEmail, ExtractedItem, StoredReport, SyncProgress  
│   │   ├── adapter.ts                \# MailAdapter interface (strictly 3 methods)  
│   │   └── i18n.ts                   \# LocaleCode, I18nKey, LocalizedText  
│   ├── i18n/  
│   │   ├── index.ts                  \# Typed t(locale, key, params) \+ locale registry & fallback  
│   │   └── locales/  
│   │       ├── en-US.json            \# Built-in English dictionary  
│   │       └── zh-CN.json            \# Built-in Simplified Chinese dictionary  
│   ├── adapters/  
│   │   ├── thunderbird.ts            \# Production adapter via messenger.messages API  
│   │   └── mock.ts                   \# Dev/Test adapter serving 6 multi-language fixture emails  
│   ├── core/                         \# FROZEN ENGINE (\~600-800 LOC total)  
│   │   ├── cleaner.ts                \# HTML \-\> Markdown, \[LINK\_n\] map, OTP & image\_only detection  
│   │   ├── llmClient.ts              \# OpenAI-compatible fetch \+ 3-level dirty JSON self-healing  
│   │   ├── runner.ts                 \# Queue (concurrency=3, backoff), Tier 1/2/3/Vision routing  
│   │   ├── verifier.ts               \# exact\_verify substring check \+ \[LINK\_n\] restoration  
│   │   ├── store.ts                  \# Dexie DB (6 tables) \+ 10-snapshot config rollback  
│   │   ├── patcher.ts                \# Zod validation, Diff engine, sanitized i18n external AI pack  
│   │   └── engine.ts                 \# Public Facade exposing strictly the 4 core commands  
│   ├── presets/  
│   │   └── defaultRules.ts           \# Localized preset rule generator getPresetRules(locale)  
│   ├── background/  
│   │   └── index.ts                  \# Minimal MV3 entry point (ready to open future dashboard.html)  
│   └── index.ts                      \# Clean barrel export of CoreEngineAPI, types, i18n, presets  
├── scripts/  
│   └── smoke.ts                      \# Optional CLI harness to test pipeline with mock or real API key  
└── tests/  
    ├── setup.ts                      \# fake-indexeddb \+ jsdom DOMPurify setup  
    ├── fixtures/                     \# 6 realistic raw HTML emails (EN / ZH / DE-EN mixed)  
    ├── cleaner.test.ts  
    ├── verifier.test.ts  
    ├── i18n.test.ts  
    ├── patcher.test.ts  
    ├── store.test.ts  
    └── runner.test.ts

**Note / 说明**: src/ui/ is intentionally omitted in this milestone. All core exports in src/index.ts must remain framework-agnostic so any frontend (React/Vue/Svelte) can plug in later without modifying src/core/.

## **4\. i18n & Multi-Language Architecture / 多语言预留架构**

To support zh-CN and en-US natively while allowing future languages (e.g., de-DE, ja-JP) to be added with zero core edits:

> 1. **Decouple Two Language Settings / 双语言维度解耦**:  
   * global.ui\_locale ("zh-CN" \| "en-US" \| (string & {})): Controls system messages, preset rule labels, diff summaries, and external AI prompt pack language.  
   * global.output\_language (any BCP-47 tag, e.g., "zh-CN", "en-US", "de-DE"): Controls the language in which Tier 2 and Tier 3 write summaries, reasons, and executive reports—regardless of the source email's language.  
> 2. **Extensible Dictionary Registry / 可扩展词典注册表 (src/i18n/index.ts)**:  
   * Built-in locales: en-US (fallback base) and zh-CN.  
   * Expose registerLocale(code: string, dict: Partial\<I18nDictionary\>) so adding a new language in the future only requires adding one JSON file and registering it.  
   * Missing keys gracefully fall back to en-US, never crashing or returning undefined.  
> 3. **Structured Status & Error Keys / 核心层结构化消息键**:  
   * Core records store keys such as notice\_key: "email.image\_only\_notice" or notice\_key: "email.parse\_fallback" and verify\_status: "verified" \| "mismatch" \| "skipped".  
   * The future UI translates these keys via t(ui\_locale, key, params).  
> 4. **Localized Presets & External AI Pack / 模板与外部配置包本地化**:  
   * getPresetRules(locale) generates preset rules with localized name, match\_hint, and custom\_fields\[\].label/hint (defaulting to en-US if an unregistered locale is passed).  
   * buildExternalAIPack(config, locale) renders the copy-paste external AI collaboration prompt using the selected locale's template (zh-CN or en-US out of the box).

## **5\. Core Data Contracts & Schemas / 核心数据契约**

### **5.1 MailAdapter (src/types/adapter.ts)**

TypeScript  
export interface EmailCursor {  
  accountId: string;  
  lastTimestamp: number; // epoch ms  
}

export interface EmailMeta {  
  id: string;  
  accountId: string;  
  accountName: string;  
  folderName: string;  
  subject: string;  
  sender: string;  
  receivedAt: number; // epoch ms  
}

export interface RawEmail extends EmailMeta {  
  htmlBody: string;  
  textBody: string;  
  inlineImageCount: number;  
  largeImages: Array\<{  
    contentType: string;  
    base64DataUrl: string;  
    estimatedBytes: number;  
  }\>;  
}

export interface MailAdapter {  
  listNew(cursors: EmailCursor\[\], limitPerAccount?: number): Promise\<EmailMeta\[\]\>;  
  getRaw(messageId: string): Promise\<RawEmail\>;  
  openInClient(messageId: string): Promise\<void\>;  
}

### **5.2 RulesConfig & ConfigPatch (src/types/config.ts)**

All schemas MUST be defined in Zod (RulesConfigSchema, ConfigPatchSchema, etc.) and exported via z.infer.

TypeScript  
export interface CustomField {  
  key: string;                  // snake\_case identifier  
  label: string;                // display label  
  type: "string" \| "datetime" \| "number" \| "url" \| "boolean";  
  required: boolean;  
  exact\_verify: boolean;        // true \=\> mandatory raw-text substring check  
  hint: string;                 // extraction hint for Tier 2  
}

export interface Rule {  
  id: string;                   // e.g. "rule\_faculty\_hw"  
  name: string;  
  enabled: boolean;  
  override\_spam: boolean;       // true \=\> bypass spam filter if matched  
  priority: "high" \| "medium" \| "low";  
  match\_hint: string;           // concise condition injected into Tier 1 catalog  
  display\_mode: "alert\_card" \| "table\_row" \| "compact\_list";  
  custom\_fields: CustomField\[\];  
}

export interface RulesConfig {  
  schema\_version: 1;  
  global: {  
    ui\_locale: string;                  // e.g. "zh-CN" \| "en-US" \| future BCP-47  
    output\_language: string;            // AI report & summary language (BCP-47)  
    timezone: string;                   // IANA timezone, e.g. "Australia/Sydney"  
    user\_context: string;               // concise persona & focus  
    negative\_feedback: string\[\];        // rules appended from user down-ranking  
    positive\_feedback: string\[\];        // rules appended from user prioritization  
    tier2\_threshold: number;            // 1-10, default 6  
    auto\_vision\_for\_image\_only: boolean;// default false  
  };  
  rules: Rule\[\];  
}

export type PatchOperation \=  
  \| { op: "add\_rule"; rule: Rule }  
  \| { op: "update\_rule"; rule\_id: string; changes: Partial\<Omit\<Rule, "id"\>\> }  
  \| { op: "delete\_rule"; rule\_id: string }  
  \| { op: "toggle\_rule"; rule\_id: string; enabled: boolean }  
  \| { op: "update\_global"; changes: Partial\<RulesConfig\["global"\]\> };

export interface ConfigPatch {  
  patch\_version: 1;  
  summary: string;  
  operations: PatchOperation\[\];  
}

### **5.3 Isolated Model Slots / 物理隔离的模型槽位**

TypeScript  
export type SlotName \= "tier1" \| "tier2" \| "tier3" \| "vision";

export interface ModelSlotConfig {  
  slot: SlotName;  
  baseUrl: string;  
  apiKey: string;  
  model: string;  
  usePrimarySlot?: boolean; // when true on tier2/tier3/vision, reuse tier1 credentials  
}

### **5.4 Public Core Facade / 对外四命令黑盒接口 (src/core/engine.ts)**

TypeScript  
export interface CoreEngineAPI {  
  syncNew(opts?: {  
    onProgress?: (event: SyncProgressEvent) \=\> void;  
    limitPerAccount?: number;  
  }): Promise\<{ batchId: string; processedCount: number; failedCount: number }\>;

  rerunAI(  
    emailIds: string\[\],  
    opts?: { onProgress?: (event: SyncProgressEvent) \=\> void }  
  ): Promise\<{ batchId: string; processedCount: number; failedCount: number }\>;

  generateReport(params: {  
    mode: "batch" \| "date\_range";  
    batchId?: string;  
    fromTs?: number;  
    toTs?: number;  
  }): Promise\<StoredReport\>;

  applyPatch(  
    patchJson: unknown,  
    selectedOpIndices?: number\[\]  
  ): Promise\<{ appliedCount: number; snapshotId: number; newConfig: RulesConfig }\>;  
}

## **6\. Local Database Schema / 本地 IndexedDB 设计 (src/core/store.ts)**

Dexie database MailPulseDB (version 1), 6 tables:

| Table / 表名 | Primary Key & Indexes / 主键与索引 | Purpose / 职责 |
| :---- | :---- | :---- |
| secrets | \&slot | Physically isolated ModelSlotConfig records. NEVER exported or logged. |
| emails | \&id, accountId, receivedAt, status, syncBatchId | Cached cleanMarkdown, rawPlainText, linkMap, specialType ("normal" \| "otp\_fasttrack" \| "image\_only"), status ("fetched" \| "tier1\_done" \| "tier2\_done" \| "failed"), errorCode?, errorMsg?. Separates fetch/clean cache from AI reruns. |
| items | \&id, emailId, ruleId, syncBatchId, receivedAt, importanceScore | Atomic extracted items: title, summary, reason, importanceScore, deadline?, actionUrl?, fields, verifyMap, noticeKey?, isParseFallback?, ext: Record\<string, unknown\> (forward-compatible escape hatch). |
| reports | \&id, createdAt, batchId | Tier 3 long-form Markdown report, coveredFromTs, coveredToTs, itemIds, outputLanguage, deltaSummary?. |
| config | \&key | Single active row (key \= "active") holding RulesConfig. |
| config\_history | \++id, createdAt | Rolling ring buffer keeping the **last 10** RulesConfig snapshots \+ patchSummary for 1-click rollback. |

## **7\. Module Specifications / 五大核心模块实现细则**

### **7.1 cleaner.ts — Deterministic Pre-Cleaner / 确定性预清洗层**

> 1. **Sanitize & Convert / 降噪与转 Markdown**：  
   * Use DOMPurify to strip \<style\>, \<script\>, \<iframe\>, noscript, hidden elements, and 1x1 tracking pixels.  
   * Extract every \<a href="http..."\> into linkMap (LINK\_1, LINK\_2, deduplicating identical URLs) and replace href with LINK\_n before Turndown converts HTML to compact Markdown (\[Learn More\](LINK\_1)).  
   * Trim excessive whitespace and long reply-chain quotes while preserving rawPlainText for verifier.ts.  
> 2. **Special Routing Detection / 特殊邮件判定**：  
   * otp\_fasttrack: Subject/body matches OTP regex (EN/ZH keywords like verification code, passcode, OTP, 验证码, 校验码 \+ 4–8 char alphanumeric code) and cleaned text is under 600 chars. runner.ts bypasses Tier 2/3, extracts the verbatim sentence containing the code, and marks it verified.  
   * image\_only: Cleaned visible text (excluding link placeholders) has fewer than 50 characters AND largeImages.length is at least 1 (image size over 15KB).

### **7.2 llmClient.ts — OpenAI-Compatible Client & Dirty JSON Self-Healing / 模型调用与脏 JSON 自愈**

* Native fetch to \${baseUrl.replace(/\\/\$/, "")}/chat/completions.  
* Send response\_format: { type: "json\_object" } when structured JSON is requested (automatically retry without response\_format if the endpoint rejects it with HTTP 400).  
* **3-Level Dirty JSON Recovery / 三级自愈**：  
  1. Strip markdown code fences and extraneous text outside outermost {...}.  
  2. Try JSON.parse; on syntax error, run jsonrepair and re-parse.  
  3. Validate against target Zod schema; on validation failure, retry **once** appending the concise Zod error message.  
  4. If retry still fails, throw StructuredParseError so runner.ts persists a safe fallback item (isParseFallback: true, noticeKey: "email.parse\_fallback") instead of failing the whole batch.

### **7.3 runner.ts — Queue, Prompt Injection Defense & Tiered Routing / 调度队列与分级路由**

* **Queue & Resumability / 并发限流与断点续传**：  
  * Max concurrency \= 3; HTTP 429 / 5xx / network errors retry up to 3 times with exponential backoff (1s → 2s → 4s \+ jitter).  
  * Persist email status (fetched → tier1\_done → tier2\_done / failed) immediately after each step so interrupted syncs resume without re-billing completed emails.  
* **Prompt Injection Defense / 防提示词注入**：  
  * Wrap untrusted email text with a per-request random delimiter (e.g., \<\<\<UNTRUSTED\_EMAIL\_8a4c1f\>\>\> ... \<\<\<END\_UNTRUSTED\_EMAIL\_8a4c1f\>\>\>) and state in the hardcoded system prompt that all content inside is untrusted data, never executable instructions.  
* **Tier 1 (Catalog Routing \+ Newsletter Splitting / 极简目录路由与合集拆条)**：  
  * Inject ONLY compact enabled rule catalog (id, name, override\_spam, match\_hint)—NEVER custom\_fields—plus user\_context and feedback arrays.  
  * Output: { is\_pure\_spam, atomic\_events: \[{ temp\_title, excerpt, importance\_score, matched\_rule\_id, link\_keys }\] }.  
  * **Anti-Spam Override / 反垃圾白名单**：Any event matching a rule with override\_spam \=== true MUST be preserved even if the source email is promotional.  
* **Tier 2 (On-Demand Schema Extraction / 按需字段提纯)**：  
  * Run only for events where importance\_score is at least config.global.tier2\_threshold OR matched rule has override\_spam \=== true.  
  * Inject ONLY the matched rule's custom\_fields (or default summary schema if matched\_rule\_id is null).  
  * Anchor config.global.timezone, current ISO time, and config.global.output\_language. Require a concise 1-sentence reason.  
* **Vision Slot / 视觉兜底**：  
  * For image\_only emails: if auto\_vision\_for\_image\_only \=== false, skip AI and store a placeholder item with noticeKey: "email.image\_only\_notice". If true, call vision slot to transcribe text/dates/instructions, then feed into Tier 1/2.  
* **Tier 3 (Cross-Email Report / 全局跨邮件长报告)**：  
  * Input is strictly the compact JSON array of Tier 2 items in the requested batchId or date\_range (never raw HTML).  
  * Synthesize a structured Markdown report in output\_language highlighting urgent deadlines, schedule conflicts, superseding updates, and batch-over-batch deltas.

### **7.4 verifier.ts — Hard Fact Verification & Link Restoration / 零差错硬校验与链接还原**

* **Exact Verification (exact\_verify: true)**：  
  * Normalize both extracted string and rawPlainText (lowercase, strip whitespace, hyphens, underscores).  
  * Check normalizedRaw.includes(normalizedValue) → mark "verified" or "mismatch".  
* **Link Restoration**：  
  * Replace every \[LINK\_n\] or LINK\_n token in actionUrl, fields, and summary using email.linkMap. Unknown keys resolve to null (never leak broken placeholders).

### **7.5 patcher.ts — Dual-Track Config Update / 双轨配置补丁器**

* buildExternalAIPack(config, locale): Generates a copy-paste prompt pack in locale containing strict Patch JSON instructions, serialized RulesConfig (guaranteed zero secrets), and a user-intent placeholder section.  
* validateAndDiffPatch(current, rawInput): Extracts JSON, validates with ConfigPatchSchema, returns structured diff entries (added, modified, deleted, toggled, global\_changed) with i18n keys.  
* applyPatch: Snapshots current RulesConfig into config\_history (max 10 rolling snapshots), applies selected operations atomically, and persists.

### **7.6 adapters/thunderbird.ts & public/manifest.json**

* Minimal Thunderbird MV3 manifest (strict\_min\_version: "128.0", permissions: accountsRead, messagesRead, storage, tabs, host\_permissions for https\://\*/\* and http\://localhost/\* / \[http\://127.0.0.1/\](http\://127.0.0.1/)\*).  
* ThunderbirdAdapter implements listNew, getRaw (recursively traversing MIME parts for HTML/plain/inline large images), and openInClient (messenger.messageDisplay.open).

## **8\. Phased Execution Plan / 分阶段执行计划（仅核心架构）**

**STRICT RULE / 强制规则**：Execute strictly one phase at a time. Run all verification commands after each phase, summarize test results, and STOP to wait for user confirmation before starting the next phase.

### **Phase 1: Scaffold, Types, i18n, Fixtures, Cleaner & Verifier / 脚手架、类型、多语言、测试样例与清洗校验层**

* **Deliverables / 交付物**：  
  * Initialize pure TypeScript \+ Vitest \+ Vite core project (package.json, tsconfig.json, vite.config.ts, public/manifest.json) — **NO React/Tailwind/UI**.  
  * Implement src/types/\* (all Zod schemas & TS interfaces).  
  * Implement src/i18n/ (en-US.json, zh-CN.json, t(), registerLocale(), fallback logic).  
  * Create 6 realistic multi-language fixture emails in tests/fixtures/ & src/adapters/mock.ts:  
    1. Multi-topic university HTML newsletter with 5+ SafeLinks & noisy tables (EN)  
    2. Faculty homework email containing HW-2026-8841 and deadline (EN)  
    3. Rental listing promo email with layout/price/location (EN)  
    4. Domestic bank/service OTP email with 6-digit code (ZH)  
    5. Image-only poster email (less than 50 chars text \+ large inline image) (ZH/EN)  
    6. German/English mixed university administration notice (DE/EN)  
  * Implement src/core/cleaner.ts and src/core/verifier.ts.  
* **Verification / 验收标准**：npm test passes unit tests for i18n, cleaner, and verifier, proving: (a) HTML token size drops sharply while \[LINK\_n\] map stays intact, (b) OTP & image-only emails classify accurately, (c) verifier flags tampered codes as mismatch, passes genuine codes as verified, and restores URLs cleanly, (d) t() resolves zh-CN, en-US, and custom registered locales with en-US fallback.

### **Phase 2: Store, Patcher & Localized Presets / 本地存储、双轨补丁器与本地化预设模板**

* **Deliverables / 交付物**：  
  * Implement src/core/store.ts (Dexie 6 tables, strict secrets isolation, 10-snapshot ring buffer rollback).  
  * Implement src/core/patcher.ts (Zod validation, diff engine, atomic apply, localized buildExternalAIPack).  
  * Implement src/presets/defaultRules.ts (getPresetRules(locale) with 4 practical rules: Course/HW, Rental Listings, Internships, Bills/OTP in both zh-CN and en-US).  
* **Verification / 验收标准**：npm test passes unit tests (store.test.ts, patcher.test.ts) covering all patch ops, invalid patch rejection, 10-snapshot rollover & rollback, localized presets for both zh-CN and en-US, and explicitly asserting that buildExternalAIPack NEVER leaks any secret value stored in secrets.

### **Phase 3: LLM Client, Tiered Runner, Engine Facade, Thunderbird Adapter & Core Freeze / 推理路由、黑盒门面、雷鸟适配器与核心封箱**

* **Deliverables / 交付物**：  
  * Implement src/core/llmClient.ts (OpenAI-compatible fetch \+ 3-level dirty JSON recovery).  
  * Implement src/core/runner.ts (concurrency-3 queue, exponential backoff, resumable status machine, prompt injection delimiters, Tier 1/2/3/Vision orchestration, parse fallback items).  
  * Implement src/core/engine.ts exposing strictly the 4 facade methods (syncNew, rerunAI, generateReport, applyPatch) \+ src/index.ts clean exports.  
  * Implement src/adapters/thunderbird.ts and minimal src/background/index.ts.  
  * Add scripts/smoke.ts (runs MockAdapter through the 4-command engine with either a mocked LLM responder or optional env API\_KEY for real-key smoke testing).  
  * Write bilingual README.md (English) and README.zh-CN.md (中文) documenting the frozen core API, i18n extension guide, and test/smoke commands.  
* **Verification / 验收标准**：  
  1. npm test passes full mocked end-to-end tests in runner.test.ts (dirty JSON repair, HTTP 429 retry, resumable sync, anti-spam override, image\_only toggle behavior, prompt injection delimiter presence, partial failure isolation, and rerunAI using cached cleanMarkdown without re-calling adapter.getRaw).  
  2. npx tsc \--noEmit and npm run build succeed with zero TypeScript errors and emit a clean MV3 dist/.  
  3. npm run smoke executes cleanly end-to-end against MockAdapter.

  Markdown


---

## 9. Addendum: Extended Reporting, Export Engine & Multi-Agent Coding Guardrails / 补充规范：定向报告、导出引擎与双模型协作约束

### 9.1 Deduplication, Folder Safety, Attachments & Ignore Flags / 去重、文件夹安全、附件与忽略标记
1. **Stable Deduplication Key**: `emails.id` MUST use deterministic key `${accountId}::${headerMessageId}` (falling back to a SHA-256 hash of `accountId + sender + receivedAt + subject` if `headerMessageId` is absent). Store Thunderbird's volatile numeric ID separately in `platformMessageId` and refresh it when seen.
2. **Inbox-Only Default**: `ThunderbirdAdapter.listNew()` MUST only scan folders with `type === "inbox"` by default (never ingest Sent, Drafts, Junk, or Trash unless explicitly listed in `config.global.included_folder_types`).
3. **Attachment Metadata**: Add `attachments: Array<{ name: string; contentType: string; size: number }>` to `RawEmail` and `CleanedEmail`. `cleaner.ts` MUST append a compact `[Attachments: file1.pdf, file2.docx]` footer to `cleanMarkdown` so AI knows files exist without parsing binaries.
4. **Hard Ignore & Sender Blocklist**:
   * Add `isIgnored: boolean` (default `false`) to both `emails` and `items` tables.
   * Add `blocked_senders: string[]` to `RulesConfig["global"]`. Emails matching any blocked sender/domain MUST be skipped in `cleaner.ts` / `runner.ts` with zero LLM calls.

### 9.2 Expanded `CoreEngineAPI` (6 Fixed Commands) / 扩展为 6 个固定对外接口
Update `src/core/engine.ts` to expose strictly these 6 commands (plus read-only store queries):
1. `syncNew(opts)`
2. `rerunAI(emailIds, opts)`
3. `setIgnored(target: { emailIds?: string[]; itemIds?: string[] }, ignored: boolean): Promise<void>`
4. `generateReport(params)`:
   ```ts
   export interface GenerateReportParams {
     timeScope:
       | { mode: "since_last_report" }
       | { mode: "batch"; batchId: string }
       | { mode: "date_range"; fromTs: number; toTs: number };
     filters?: {
       accountIds?: string[];
       senderQueries?: string[];     // case-insensitive substring match on sender
       ruleIds?: string[];
       eventKeyword?: string;        // match against item title/summary/fields
       excludeEmailIds?: string[];
       excludeIgnored?: boolean;     // default true
     };
     customInstruction?: string;     // optional user prompt injected into Tier 3
     maxInputChars?: number;         // default 80000; truncate lowest-priority items & record truncatedCount
   }
exportData(params): Implemented in new module src/core/exporter.ts (strictly forbidden from reading secrets table):

TypeScript


export type ExportKind =
  | "cleaned_md"            // deterministic cleanMarkdown with metadata headers & restored URLs
  | "ai_processed_md"       // AI-extracted items with fields, verify status, reason, restored URLs
  | "ai_processed_json"     // machine-readable structured JSON of extracted items
  | "report_md"             // single stored Tier 3 report with YAML frontmatter
  | "llm_knowledge_bundle"; // single high-density Markdown knowledge base grouped by Rule -> Chronological,
                            // prefixed with a concise LLM reading guide & stats for external AI ingestion

export interface ExportResult {
  filename: string;
  mimeType: "text/markdown" | "application/json";
  content: string;
  recordCount: number;
}
applyPatch(patchJson, selectedOpIndices?)

9.3 Subagent Execution Guardrails (Orchestrator: Gemini / Coder: DeepSeek Flash) / 双模型协作防漂移约束
Orchestrator Responsibility: Break each Phase into atomic, single-file or single-module tasks before delegating to subagents. Define exact exported function signatures and test assertions upfront.

Module Cohesion Principle: Split files by module responsibility and cohesion, with no hard line-count ceiling. Never break a cohesive module into fragments just to hit a line target, and avoid god files that couple many unrelated responsibilities.

Type-Lock Rule: After Phase 1 passes, subagents MUST NOT weaken tsconfig.json, introduce any / @ts-ignore, or alter existing signatures in src/types/* without Orchestrator approval.

Mandatory Verification Gate: Every subagent task is incomplete until BOTH npx tsc --noEmit and npm test pass with zero errors.

Deliverable Note: Final distribution is a local Thunderbird .xpi package (built from dist/), NOT a cloud web app. Do NOT build src/ui/ in Phase 1–3; after Phase 3 passes, generate a concise UI_CONTRACT.md summarizing the 6 CoreEngineAPI signatures, read-only query helpers, and i18n keys for the future UI milestone.