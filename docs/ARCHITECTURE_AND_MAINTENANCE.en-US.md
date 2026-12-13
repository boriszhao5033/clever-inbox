# Clever Inbox Long-Term Maintenance & Deep Architecture Bible (English)

> Version: v1.1.0 (Phase 5.22 first official release) | Runtime: Thunderbird 128+ MailExtension / Manifest V3
> Chinese mirror: [ARCHITECTURE_AND_MAINTENANCE.zh-CN.md](./ARCHITECTURE_AND_MAINTENANCE.zh-CN.md)

## Documentation Map

- Bilingual architecture bible: [English](./ARCHITECTURE_AND_MAINTENANCE.en-US.md) | [中文](./ARCHITECTURE_AND_MAINTENANCE.zh-CN.md)
- Install guide: [INSTALL_GUIDE.en-US.md](./INSTALL_GUIDE.en-US.md) | [INSTALL_GUIDE.zh-CN.md](./INSTALL_GUIDE.zh-CN.md)
- Configuration guide: [CONFIGURATION_GUIDE.en-US.md](./CONFIGURATION_GUIDE.en-US.md) | [CONFIGURATION_GUIDE.zh-CN.md](./CONFIGURATION_GUIDE.zh-CN.md)
- Authoritative AI interface spec: [AI_INTERFACE_SPEC.md](./AI_INTERFACE_SPEC.md)
- Source inventory report: [AI_REACHABILITY_REPORT.zh-CN.md](./AI_REACHABILITY_REPORT.zh-CN.md)
- User manuals: [English](../src/docs/MANUAL.en-US.md) | [中文](../src/docs/MANUAL.zh-CN.md)
- Engineering rules: [AGENTS.md](../AGENTS.md) | Architecture overview: [SPEC.md](../SPEC.md) | UI spec: [UI_SPEC.md](../UI_SPEC.md) | UI contract: [UI_CONTRACT.md](../UI_CONTRACT.md) | Handover: [HANDOVER.md](../HANDOVER.md)
- Project readme: [README.md](../README.md) | [README.zh-CN.md](../README.zh-CN.md)

> This is a long-term maintainer and second-developer document, not marketing. When this document and the code disagree, `src/` is the executable truth. Any change to data tables, the tool registry, core constants, or safety red lines must update this document in the same commit.
> Release and distribution: the standalone bilingual release portal lives in the `site/` directory inside the repo and is physically isolated from the extension build output `dist/`. The packaging script `scripts/package-xpi.mjs` supports two channels: the default `selfhosted` channel keeps `browser_specific_settings.gecko.update_url` (self-hosted auto-update manifest https://clever-inbox.mymemosync.com/downloads/updates.json), while the `--channel=atn` channel strips that field in packaging memory only. The official portal is https://clever-inbox.mymemosync.com and the open-source repository is https://github.com/Boriszhao5033/clever-inbox.

---

## Chapter 1 Design Motivation, Core Philosophy & Explicit Non-Goals

### 1.1 Why Thunderbird MailExtension + Local-Only IndexedDB + Direct BYOK

Every product decision in Clever Inbox flows from one premise: **email is the user's most private, least hostable data**. Any "copy mail to a cloud and process it there" architecture inevitably incurs three irreducible costs:

1. **Privacy exposure**: a cloud copy means mail bodies, attachments, and metadata live on a third-party server, and cannot be recalled after a breach, audit, or shutdown.
2. **OAuth third-party review barriers**: connecting directly to Gmail / Outlook / Exchange often requires restricted OAuth scopes and platform review, which individuals and small teams cannot sustain.
3. **Ongoing server operations cost**: a multi-tenant backend requires perpetual spend on storage, bandwidth, backup, monitoring, and security response, scaling linearly with users.

Clever Inbox therefore chooses **Thunderbird 128+ MailExtension (Manifest V3)** as the host: mail already lives in the user's local Thunderbird client, the extension reads it through read-only WebExtension message APIs, writes cleaning and structured results into its own **local IndexedDB** (main `CleverInboxDB` + a separate body store `CleverInboxBodyDB`), and calls models with **BYOK (Bring Your Own Key) direct connection** — the user supplies the key, the extension reads it one-way from the local secret table only at request time, and connects directly to the user-configured endpoint (a public service, or a self-hosted/private model).

The engineering consequences are:

- **Zero cloud mail hosting**: no vendor backend, no account system, no background telemetry; offline, the already-organized content, briefings, event chains, and built-in manuals remain fully readable.
- **Physically read-only original mail**: the extension never calls any API that deletes, moves, or rewrites original mail (see 1.3).
- **One-way key isolation**: keys leave the local secret table one-way only at request time; lists, Copilot reads, and exported archives show only masked content or nothing at all.
- **Zero operations cost**: there is no server to scale, only disk usage on the user's own machine.

### 1.2 Hard Boundary Between Deterministic Code and Probabilistic LLM Reasoning

The core architectural discipline is: **anything a deterministic script can do 100% correctly is never delegated to the LLM to "guess"**. The LLM handles only inherently probabilistic semantic work. The boundary is a hard division in source.

**Executed by 100% deterministic TypeScript code:**

- **Deterministic HTML dehydration and cleaning**: `src/core/emailDehydrator.ts` and `src/core/cleaner.ts` pre-structure RFC 5322 headers, strip scripts/styles/tracking pixels, reduce bodies to controlled plain text, and extract real links into placeholders (e.g. `[link_3]`) via `linkMap`, both compressing size and preventing the model from splicing malicious links.
- **Untrusted-email isolation fence**: every call wraps untrusted bodies in a random token fence `<<<UNTRUSTED_EMAIL_<6-hex>>> ... <<<END_UNTRUSTED_EMAIL_<6-hex>>>`, and the system prompt states that everything inside the fence is data, never instructions (see `wrapUntrustedEmail` / `neutralizeFenceMarkers` in `src/core/prompts.ts`).
- **Fast-path OTP detection**: one-time codes and expiry are detected by deterministic rules during cleaning; on a match it takes the fast path without model inference; OTPs older than 30 minutes are filtered from briefing selection.
- **Fact-anchor verification**: `verifyEmailFactAnchors` in `src/core/factAnchorVerifier.ts` deterministically blocks numeric hallucinations and untranslated English, with exactly one targeted correction retry when needed, instead of asking the model to certify itself.
- **Foreign-key validation**: `src/ui/copilot/copilotEntityResolver.ts` is the single resolver for project, set, rule, chain, node, email, and memory references; a non-existent name or id is rejected before a proposal is built, with a structured error code and real `validCandidates` for same-turn self-heal.
- **Whole-library conditional filtering**: `src/ui/services/serverBulkQueryEngine.ts` resolves the match set in the local DB in one pass from positive criteria (keywords, special types, rules, senders, days/months, date range) and negative criteria (exclude keywords, exclude rules), emitting `byRule` / `byAge` / `byType` facets, so the model never traverses every email.
- **Interval-gap sync planning**: `mergeIntervals` / `subtractInterval` / `computeUncoveredSyncWindows` in `src/core/store.ts` use pure math to plan "which time ranges are not yet synced"; repeat syncs and range expansions fetch only gaps, with zero `emails.toArray()` full scans.

**Delegated to the LLM (inherently probabilistic tasks):**

- semantic classification and priority (Stage 1 screening);
- dense summarization and structured field extraction (Stage 2 extraction);
- unstructured fields (deadlines, amounts, names, places, etc.);
- natural-language summarization of streamed briefings (Stage 3);
- natural-language tool-intent orchestration (the Copilot decides which tool to call and with what arguments).

In one line: **deterministic code owns facts, scope, boundaries, and safety; the LLM owns understanding, summarization, and expression**. Any implementation that hands scope decisions, foreign-key existence, or safety switches to the model is an architecture violation.

### 1.3 Explicit Non-Goals

Clever Inbox deliberately does not do the following, and these "will nots" are enforced by source code and gate tests:

1. **No write-side treatment of original mail**: the whole chain forbids `messenger.messages.delete` / `messages.move` / `messages.update` and any API that mutates the original mailbox IMAP state. All "cleanup, ignore, unproject, permanent delete" acts only on plugin-local storage (local mail copies, extracted items, briefings, re-import tombstones, etc.). The original mailbox is always read-only.
2. **Never draft-and-send external mail automatically**: the extension offers no "AI drafts and auto-sends a reply" capability. Mail bodies are untrusted data, and prompt injection could trick a model into producing social-engineering content; auto-sending would escalate a "data leak" into "attacking others in the user's name". This is a hard non-goal.
3. **No multi-tenant cloud-sync backend**: no account system, no cloud collaboration, no automatic cross-device sync. Cross-device migration happens only through explicit local checkpoint import/export, with all model keys stripped on export.
4. **No plaintext key hosting**: `named_secrets` is one-way write-only and never read back; neither the Copilot nor an exported `.json` archive can physically touch any API key plaintext.

---

## Chapter 2 Tech Stack & Complete Source Tree Topology

### 2.1 Core Tech Stack

| Layer | Choice | Key constraint / note |
| --- | --- | --- |
| UI framework | React 18 | Function components + Hooks; `startTransition` lowers render priority during background runs |
| Language | TypeScript Strict | Zero `any`, zero `@ts-ignore` / `@ts-expect-error` repo-wide |
| Local database | Dexie v13 (IndexedDB wrapper) | Main `CleverInboxDB` 26 tables; body store `CleverInboxBodyDB` schema v1 |
| Styling | Tailwind CSS | Sharp high-contrast design tokens; global radius strictly `0–4px`; no glassmorphism or heavy shadows |
| Build | Vite multi-entry | `dashboard.html` (workspace) + `background.js` (MV3 background) |
| Packaging | `scripts/package-xpi.mjs` | Zero-dependency pure Node: `zlib.deflateRawSync` + hand-written CRC32 + UTF-8/ASCII checks |
| Testing | Vitest + Fake-IndexedDB + Playwright | Unit tests cover state machines/contracts/doc integrity; E2E verifies real-device interaction |

Notes:

- **The packager uses no third-party library**: `scripts/package-xpi.mjs` collects files from `dist/`, writes a ZIP (`.xpi` is a ZIP) by hand as local file headers + central directory + EOCD, compresses with Node's `zlib.deflateRawSync`, and computes CRC32 from a self-built table. Before packaging it validates `manifest.json`: `manifest_version === 3`, `gecko.id === "clever-inbox@local.extension"`, `strict_min_version === "128.0"`, `background.scripts` includes `background.js` and `background.type === "module"`, and `name` / `short_name` / `description` / `action.default_title` are non-empty visible ASCII. Output: `clever-inbox-v<version>.xpi`.
- **The dev harness exists only in DEV builds**: helper scripts `scripts/smoke.ts`, `scripts/viteHarnessPlugin.ts`, and `scripts/harnessDataset.ts` serve local integration only; the production build (`NODE_ENV=production`) and packaged artifact must carry zero dev-harness residue (enforced by the binary unpack scan in `tests/phase5Packaging.test.ts`).

### 2.2 Complete Source Module Responsibility Map

> All paths below are real files; responsibilities match current `src/`.

**Entry points and facade**

- `src/index.ts`: the **single public facade** for UI access to core, adapters, types, and i18n. `src/ui/` must not deep-import `core/`, `adapters/`, `types/`, or `i18n/` directly; everything goes through `src/index.ts` (architecture boundary red line).
- `src/background/index.ts`: MV3 background entry; clicking the toolbar icon opens or activates `dashboard.html`.
- `src/ui/bootstrap.tsx`: workspace mount entry; handles the cold-start hydration barrier, error boundary, and startup-failure fallback UI.

**Adapters `src/adapters/`**

- `thunderbird.ts`: real MailExtension read-only bridge; `ThunderbirdAdapter` implements `listAccounts` / `listNew` / `getRaw` / `refetchRawEmail` / `openInClient`; every WebExtension call goes through `raceWebExtCall` hard timeouts.
- `thunderbirdSupport.ts`: `THUNDERBIRD_WEBEXT_TIMEOUTS`, `raceWebExtCall`, `WebExtTimeoutError`, folder walking, refetch-target resolution, and other support helpers.
- `thunderbirdMime.ts`: multipart body/image/attachment extraction types and helpers.
- `mimeExtractor.ts`: `extractFullMimeData` and full MIME extraction.
- `mock.ts`: offline demo adapter for environments without Thunderbird and for tests.

**Core domain `src/core/`**

- `store.ts`: `CleverInboxStore` (Dexie v13), sync-interval math (`mergeIntervals` / `subtractInterval` / `computeUncoveredSyncWindows`), `ScopedEventChainInverseDelta` computation/application, cleanup recycle snapshots, tombstones/rewinds, config snapshots, and prompt policies.
- `engine.ts`: core engine API contract and scheduling entry.
- `runner.ts` / `runnerState.ts` / `runEpoch.ts`: run executor, run state, and "run epoch" isolation (discard dirty writes after cancellation).
- `cleaner.ts`: deterministic HTML → plain text, link placeholder mapping, email-id computation (`computeEmailId`).
- `emailDehydrator.ts`: RFC 5322 header pre-structuring, off-main-thread lossless dehydration, broadcast-mail cloning.
- `llmClient.ts`: model clients (`callTextLLM` / `callStructuredLLM` / `callStreamingTextLLM` / Copilot calls); `resolveThinkingFields` injects disabled thinking by default.
- `prompts.ts` / `microBatchPrompts.ts`: three-stage prompt construction, untrusted-email fence, micro-batch packing prompts.
- `bbrConcurrencyPool.ts`: adaptive concurrency pool (BBR window).
- `writeBehindFlusher.ts`: write-behind buffered flush (32 mails / 500 ms atomic micro-batches).
- `factAnchorVerifier.ts` / `verifier.ts`: fact-anchor verification and validation.
- `repairSignature.ts`: dual hash signatures (`stage1_sig` / `stage2_sig`) to skip compliant mail with zero API calls.
- `eventChains.ts`: chain reconciliation, `MAX_EVENT_CHAIN_NODES = 100` cap, synonymous-chain convergence.
- `tagHygiene.ts` / `patcher.ts` / `namedKeys.ts` / `scopeFilter.ts` / `exporter.ts`: tag hygiene, config patches, named keys, scope filtering, export.

**UI services `src/ui/services/`**

- `runtime.ts` / `runtimeSupport.ts`: runtime wiring, account probing (`detectMailClient`), account-read fallback, local account collection.
- `windowedAdapter.ts`: `WindowedAdapter` wraps the real adapter with a time floor, account allow-list, uncovered-window filtering, raw-fetch hook, and persistence waits.
- `pipelineEngine.ts`: three-stage pipeline engine `createPipelineEngine`; concurrency constants `PER_ACCOUNT_PREFETCH_CONCURRENCY = 5`, `GLOBAL_PREFETCH_CONCURRENCY = 8`, `FETCH_MICRO_BATCH_SIZE = 12`, `FETCH_MICRO_BATCH_INTERVAL_MS = 350`, `BOUNDED_PIPELINE_WINDOW_SIZE = 320`.
- `pipelineSupport.ts` / `aiPipelineBridge.ts`: pipeline support and AI bridge, finalization stage `FinalizingStage`.
- `llmRateGovernor.ts`: unified endpoint governor (`createGovernedFetch` + `EndpointState`), AIMD adaptive concurrency, RPM/TPM sliding buckets, 429 awareness, and circuit breaker.
- `batchAcceleratorPool.ts`: optional batch-acceleration service pool.
- `dataRepairEngine.ts`: layered AI repair engine, persistent checkpoints, `REPAIR_CONCURRENCY = 3`.
- `localCleanupEngine.ts` / `cleanupRecycleService.ts`: local fine-grained cleanup and short-term recycle snapshots (100% undoable).
- `checkpointService.ts` / `workspaceBackup.ts`: global checkpoints and workspace backup; checkpoint file import/export (keys stripped).
- `promptPolicyStore.ts`: dynamic prompt-policy storage and factory-version migration.
- `serverBulkQueryEngine.ts`: whole-library conditional filtering with `byRule` / `byAge` / `byType` facets.
- `currentFilterResolver.ts`: `hasNarrowingUiFilter` and unified current-filter resolution (the single empty-filter circuit-breaker decision point).
- `radarSelector.ts` / `radarStore.ts` (state): unified high-priority radar selection, acknowledgement, and displayed scope.
- `orphanSelfHealService.ts`: startup orphan foreign-key self-heal.
- `eventChainService.ts` / `emailTranslationService.ts` / `htmlDomTranslation.ts` / `emailSearch.ts` / `keyFile.ts`: chain service, translation, DOM translation, search, and key files.
- `emailBodyStore.ts` / `bodyBackfillService.ts`: separate body store `CleverInboxBodyDB` and body backfill.

**UI state `src/ui/state/`**

- `workspaceLiveStore.ts`: workspace live-view bus; Dexie `liveQuery` throttling/unsubscribing/resubscribing, `forceRefreshWorkspace`, `ci_workspace_mutation_bus` cross-tab broadcast.
- `uiStore.ts` / `chatStore.ts` / `projectStore.ts` / `manualOverrideStore.ts` / `radarStore.ts` / `memoryStore.ts` / `tokenStore.ts`: UI prefs, chat, projects, overrides, radar, memory, and token accounting.

**Copilot `src/ui/copilot/`**

- `copilotToolSpecs.ts`: **the single source of truth for the 20 tools** `COPILOT_TOOL_SPECS`; system prompt and `TOOL_NAMES` derive from it.
- `copilotTools.ts`: tool-name allow-list, protocol parsing, and rescue parsing.
- `copilotToolRunner.ts`: tool execution and preview building, empty-filter circuit breaker, chain-delete limits and chunking.
- `copilotEntityResolver.ts`: domain foreign-key validation and same-turn self-heal.
- `copilotApply.ts`: post-confirm apply, zero-`clear()` scoped inverse delta, undo and conversation rollback, `BATCH_APPLY_CHUNK_SIZE = 80`.
- `copilotContext.ts` / `copilotReplySanitizer.ts` / `copilotRuntime.ts`: context building, reply sanitization, runtime protocol resilience.
- `CopilotSidebar.tsx` / `CopilotMessageList.tsx` / `ToolConfirmCard.tsx` / `LockedEditsReviewModal.tsx` / `LockedEditsStandalonePage.tsx` / `lockedEditsReviewBus.ts` / `MemoryNotepadModal.tsx`: sidebar, message list, confirm card, locked-edit review, and memory notepad.

**Pages & components `src/ui/pages/`, `src/ui/components/`**

- Includes the 8-tier sync-scope presets `SyncScopeControls.tsx` / `SyncScopeModal.tsx`, dynamic high-priority radar `HighPriorityRadar.tsx`, streaming briefing `TodayBriefingPanel.tsx`, finalization stage labels `finalizingStageLabel.ts`, action feedback overlay `ActionFeedbackOverlay.tsx`, batch-accelerator settings `BatchAcceleratorPoolSection.tsx`, chain management `EventChainManageModal.tsx`, create-chain-from-email `CreateChainFromEmailModal.tsx`, and more.

**Other**

- `src/i18n/`: frozen core locale packs and UI bilingual dictionaries, 100% key parity between Chinese and English.
- `src/docs/`: built-in bilingual manuals `MANUAL.zh-CN.md` / `MANUAL.en-US.md` and `index.ts` (inlines the AI spec into the production bundle via `?raw`).
- `public/`: `manifest.json` (pure visible ASCII) and other static assets.
- `scripts/`: `package-xpi.mjs` and DEV-only harness scripts.
- `tests/`: Vitest unit tests and gates (including `phase5Packaging.test.ts`, `phase54VisualLayoutAndDocs.test.tsx`, `phase521SyncPresetsAndDocsIntegrity.test.tsx`, etc.).

---

## Chapter 3 Storage Architecture: Dexie `CleverInboxDB` v13 All 26 Tables & Evolution

### 3.1 Two Databases

Clever Inbox has two independent IndexedDB databases:

1. **Main `CleverInboxDB`** (`CleverInboxStore` in `src/core/store.ts`, schema `version(13)`): stores mail headers and lightweight body previews, extracted items, reports, config, key metadata, sync coverage, event chains, workspace state, chat deltas, and recycle snapshots — **26 tables**.
2. **Body store `CleverInboxBodyDB`** (`CleverInboxBodyDB` in `src/ui/services/emailBodyStore.ts`, schema `version(1)`, `CURRENT_BODY_SCHEMA_VERSION = 2`): stores high-volume body entities `bodies` (`&emailId, bodySchemaVersion, ingestionStatus, updatedAt`), including `bodyHtml` / `bodyPlain` / attachment metadata / calendar events / forwarded summaries / `cidMap` / cleaning telemetry, keeping large bodies out of the main DB so list queries stay fast.

### 3.2 Main DB Version Evolution (v1 → v13)

| Version | Added / changed | Tables |
| --- | --- | --- |
| v1 | Core tables: `secrets`, `emails`, `items`, `reports`, `config`, `config_history` | 6 |
| v2 | Named-key binding: `named_keys`, `named_secrets`, `slot_bindings` | 9 |
| v3 | Re-import guard & rewind: `tombstones`, `sync_rewinds` | 11 |
| v4 | Structure held (migration placeholder; indexes unchanged) | 11 |
| v5 | Prompt policies, global checkpoints, deltas: `prompt_policies`, `checkpoints`, `chat_deltas` | 14 |
| v6 | Delta body chunks: `chat_delta_chunks` | 15 |
| v7 | Event chains: `event_chains`, `event_nodes` | 17 |
| v8 | Translation cache: `email_translations` | 18 |
| v9 | Repair checkpoints: `repair_checkpoints` | 19 |
| v10 | Cleanup recycle snapshots: `cleanup_recycle_snapshots`, `cleanup_recycle_chunks` | 21 |
| v11 | Anti-revival suppression: `event_chain_suppressions` | 22 |
| v12 | High-volume workspace state moved from `localStorage` into IndexedDB: `chat_sessions`, `tracked_projects`, `manual_overrides` | 25 |
| v13 | Sync coverage: `sync_coverage`; `emails` gains compound index `[accountId+receivedAt]` | 26 |

> Compatibility rule: Dexie migrations only add, never remove; old fields stay readable. Upgrade only by adding `this.version(n).stores({...})`; never delete historical tables or rename primary keys.

### 3.3 The 26 Tables by Domain (exact names, primary keys, indexes)

> Index strings mirror the `version(13).stores({...})` block in `src/core/store.ts` lines 427–454. `&` = unique primary key, `++` = auto-increment, `[a+b]` = compound index.

**(1) Mail & extraction core (3)**

| Table | PK | Index definition | Data flow |
| --- | --- | --- | --- |
| `emails` | `&id` | `&id, accountId, receivedAt, [accountId+receivedAt], status, syncBatchId` | Synced headers / degraded bodies; list projection; `receivedAt` index feeds briefings and interval init |
| `items` | `&id` | `&id, emailId, ruleId, syncBatchId, receivedAt, importanceScore` | Stage 2 items; rewritten by `emailId`; `radarAcknowledged` stored in place |
| `reports` | `&id` | `&id, createdAt, batchId` | Stage 3 briefings; `createdAt` reverse listing; `batchId` linkage |

**(2) Model credentials & slot bindings (4)**

| Table | PK | Index definition | Data flow |
| --- | --- | --- | --- |
| `secrets` | `&slot` | `&slot` | Direct per-slot key (`ModelSlotConfig`); saving clears the same-slot binding |
| `named_keys` | `&id` | `&id, name` | Named-key metadata (no plaintext) |
| `named_secrets` | `&id` | `&id` | Named-key plaintext; **one-way write-only, never read back by the app layer** |
| `slot_bindings` | `&slot` | `&slot, keyId` | Slot → named-key binding |

**(3) Rules config, prompt policies & global checkpoints (4)**

| Table | PK | Index definition | Data flow |
| --- | --- | --- | --- |
| `config` | `&key` | `&key` | Active config (`key: "active"`), self-healed on read |
| `config_history` | `++id` | `++id, createdAt` | Config snapshots, capped at `MAX_CONFIG_SNAPSHOTS = 10` |
| `prompt_policies` | `&stage` | `&stage, updatedAt` | Three-stage dynamic prompts (default/manual/copilot/rollback sources) |
| `checkpoints` | `&id` | `&id, createdAt` | Global checkpoints, capped at `MAX_GLOBAL_CHECKPOINTS = 50` (pinned exempt) |

**(4) Sync coverage, rewind & re-import tombstones (3)**

| Table | PK | Index definition | Data flow |
| --- | --- | --- | --- |
| `sync_coverage` | `&accountId` | `&accountId, lastSyncedAt` | Per-account covered intervals `intervals`, driving `computeUncoveredSyncWindows` |
| `sync_rewinds` | `&accountId` | `&accountId` | Rewind cursor after delete/cleanup to avoid missed sync |
| `tombstones` | `&emailId` | `&emailId, accountId, receivedAt, clearedAt, source` | Local-cleanup re-import tombstones, preventing re-import |

**(5) Event chains, nodes & anti-revival suppression (3)**

| Table | PK | Index definition | Data flow |
| --- | --- | --- | --- |
| `event_chains` | `&id` | `&id, topicKey, projectId, canonicalStage, lastActivityAt, updatedAt` | Chains (topic, project, stage, last activity) |
| `event_nodes` | `&id` | `&id, chainId, emailId, source, occurredAt` | In-chain progress nodes, `MAX_EVENT_CHAIN_NODES = 100` cap |
| `event_chain_suppressions` | `&id` | `&id, topicKey, projectId, updatedAt` | Permanent-delete anti-revival markers; reconciliation never revives them |

**(6) High-volume workspace state (3, migrated from `localStorage` in v12)**

| Table | PK | Index definition | Data flow |
| --- | --- | --- | --- |
| `chat_sessions` | `&id` | `&id, updatedAt, createdAt` | Chat session persistence |
| `tracked_projects` | `&id` | `&id, setName, updatedAt` | Tracked project persistence |
| `manual_overrides` | `&emailId` | `&emailId, updatedAt` | Manual summary overrides/locks; write-side protected when `overwriteManualLocks: false` |

**(7) Delta undo, recycle snapshots & auxiliary persistence (6)**

| Table | PK | Index definition | Data flow |
| --- | --- | --- | --- |
| `chat_deltas` | `&id` | `&id, seq, sessionId, userTurnId, assistantTurnId, createdAt` | Per-turn inverse-delta records (supports `Rollback before this turn`) |
| `chat_delta_chunks` | `&id` | `&id, deltaId, sessionId, [deltaId+chunkIndex]` | Delta body chunks replayed in order |
| `cleanup_recycle_snapshots` | `&id` | `&id, proposalId, deltaId, expiresAt, createdAt` | Short-term local-cleanup recycle snapshots, auto-collected on expiry |
| `cleanup_recycle_chunks` | `&id` | `&id, snapshotId, [snapshotId+chunkIndex]` | Recycle snapshot chunk payloads |
| `email_translations` | `&cacheKey` | `&cacheKey, emailId, targetLanguage, createdAt` | Translation cache |
| `repair_checkpoints` | `&id` | `&id, updatedAt` | Repair checkpoints (`id: "active"` single active checkpoint) |

> Total: 3 + 4 + 4 + 3 + 3 + 3 + 6 = **26 tables**, exactly matching `version(13).stores({...})`.

---

## Chapter 4 Deep Dive into the Four Core Engines

### 4.1 Hang-Proof Sync and Interval-Gap Engine

**4.1.1 `raceWebExtCall` tiered hard timeouts**

Every Thunderbird WebExtension call is wrapped by `raceWebExtCall` in `src/adapters/thunderbirdSupport.ts`, with timeouts frozen in `THUNDERBIRD_WEBEXT_TIMEOUTS`:

| Call | Constant | Timeout |
| --- | --- | --- |
| `accounts.list` / `messages.query` / `messages.continueList` / `folders.query` | `queryListMs` | `10_000` ms |
| `messages.get` (header) | `getHeaderMs` | `5_000` ms |
| attachment / inline text listing | `listPartsMs` | `4_000` ms |
| `messages.getFull` (full MIME body) | `getFullMs` | `10_000` ms |

`raceWebExtCall` listens to both a timeout timer and the `AbortSignal` `abort` event: when the user stops, the abort callback `reject(AbortError)` immediately within the same event loop, without waiting for the underlying Promise to end naturally (escaping within a single-frame `<16ms` budget), so the Stop button never hangs on one stuck network call. Timeouts throw `WebExtTimeoutError` (carrying `label` and `timeoutMs`), letting the caller choose a degradation strategy by call type.

**4.1.2 Graceful `messages.getFull` degradation**

If `messages.getFull` times out or fails, `ThunderbirdAdapter.getRaw` does not fail the whole batch; it:

1. builds a **header-only record** from header info (subject, sender, date, folder);
2. marks `ingestionStatus: "partial_error"` and `needsBodyRefetch: true`;
3. falls back to `[subject, sender]` when the body is empty, so at least readable text exists.

On the next sync, `retryNeedsBodyRefetchEmails` in `pipelineEngine` identifies these rows, restores the full body via `windowedAdapter.refetchRawEmail`, clears the flag, and re-runs Stage 1/2 cleaning and extraction. One slow mail never stalls the throughput of a 24-mail batch.

**4.1.3 `computeUncoveredSyncWindows` interval math**

- `mergeIntervals`: sanitizes invalid/inverted/non-finite intervals, sorts by `fromTs`, and merges touching or overlapping intervals (adjacent `next.fromTs <= current.toTs + 1` merges).
- `subtractInterval`: cuts `[cutFrom, cutTo]` out of a merged set, keeping left/right remnants, then merges again.
- `computeUncoveredSyncWindows(requestedFromTs, requestedToTs, coveredIntervals, overlapMs = SYNC_COVERAGE_SAFETY_OVERLAP_MS)`: shrinks covered intervals inward by `overlapMs` (default `SYNC_COVERAGE_SAFETY_OVERLAP_MS = 120_000`, i.e. a two-minute clock-drift buffer) as skippable segments, advances a cursor from `reqFrom`, and outputs the windows that must actually be fetched.

Benefits:

- repeat syncs do **zero `emails.toArray()` full scans** — only one `sync_coverage` row per account is read to plan windows;
- expanding from `7d` to `1 month / 3 months / 1 year` fetches only the history gap plus a tiny overlapping tail, not the whole range again;
- `recordSyncRewind` / `carveOutSyncCoverage` carve the relevant range out of coverage after deletes/cleanup, so missed deletions never cause missed sync.

**4.1.4 `windowedAdapter` concurrency and streaming persistence**

- Pool: `PER_ACCOUNT_PREFETCH_CONCURRENCY = 5` (per account) / `GLOBAL_PREFETCH_CONCURRENCY = 8` (global), scheduled fairly per account via `runAccountFairPool` so one account cannot monopolize concurrency.
- Streaming micro-batches: `FETCH_MICRO_BATCH_SIZE = 12`, `FETCH_MICRO_BATCH_INTERVAL_MS = 350`; `AsyncBatchQueue` fetches, persists, and feeds cleaning concurrently; `BOUNDED_PIPELINE_WINDOW_SIZE = 320` bounds the in-flight window to prevent unbounded memory growth.
- `WindowedAdapter` additionally applies: `setMinTimestampFloor` / `setAccountMinTimestamps` (time floor), `setIncludedAccountIds` (account allow-list), `setUncoveredWindows` (accept only mails inside uncovered windows), `setBlockedEmailIdsProvider` (tombstone blocking), `setOnRawFetched` (body hook), and `awaitRawPersistence` / `flushRawPersistence` (body persistence waits).

### 4.2 High-Throughput Three-Stage AI Pipeline and Layered Repair Engine

**4.2.1 Deterministic dehydration and injection isolation**

`emailDehydrator.ts` + `cleaner.ts` turn raw MIME/HTML into plain text that is both token-efficient and fact-faithful: pre-structure RFC 5322 headers, strip scripts/styles/tracking pixels, extract links into placeholders (`linkMap`), and clone identical broadcast mail. All untrusted bodies are wrapped in a random-token fence `<<<UNTRUSTED_EMAIL_xxx>>> ... <<<END_UNTRUSTED_EMAIL_xxx>>>` before reaching the model; `neutralizeFenceMarkers` neutralizes forged fence markers inside bodies to stop a mail-body "jailbreak".

**4.2.2 `llmRateGovernor` unified endpoint governance**

`createGovernedFetch` wraps the global `fetch`, maintaining an `EndpointState` per endpoint (origin + base path):

- **Profiles** `PROFILES`: `turbo` (initial 12 / max 36 / min 4, infinite RPM/TPM), `balanced` (`rpmLimit 180`, `tpmLimit 600_000`, initial 6 / max 8 / min 2), `steady` (`rpmLimit 45`, `tpmLimit 120_000`, initial 2 / max 4 / min 2).
- **AIMD adaptive concurrency**: on success, `+1 per 3 successes` (turbo cold start, below 24 in-flight and not yet rate-limited, ramps `+2 per 2 successes`); on rate-limit status `429 / 503 / 529`, concurrency shrinks `×0.7` and enters half-open probing.
- **RPM/TPM dual sliding buckets**: a 60-second sliding window; `slidingWindowWait` computes the needed wait; `estimateBilingualTokens` estimates CJK chars `×1.15` and other chars `×0.28`, calibrated by `tokenCalibrationFactor` (0.6–1.8, exponential smoothing) from real usage.
- **429 dedup cooldown**: parses `retry-after-ms` / `retry-after`; a late 429 from the same generation shrinks the window once without double-counting; backoff schedule `DEFAULT_BACKOFF_SCHEDULE = [3_000, 7_000, 15_000, 25_000]` with ±10% jitter.
- **Consecutive circuit-breaker safety pause**: after `DEFAULT_CIRCUIT_BREAKER_EPOCHS = 6` consecutive "zero-progress" congestion epochs, it trips a safe pause and keeps the checkpoint; `403` stops retrying after 3 consecutive failures (fatal auth/billing), and `401/402` return directly.
- **HTTP/1.1 proxy clamp**: when `nextHopProtocol === "http/1.1"` is detected, the concurrency ceiling is clamped to `HTTP11_CWND_MAX = 6` and floor to `2`, so a proxy's connection-reuse bottleneck is not misread as server rate limiting.

The optional `batchAcceleratorPool.ts` allows multi-endpoint sharding for higher throughput; it is off by default to keep simple cases simple.

**4.2.3 Light/heavy routing, micro-batch packing, and fact verification**

- Stage 1 screening: light/heavy buckets packed under a `<= 6,500` token budget with roughly a 3:1 WRR (weighted round-robin) interleave, balancing speed and fairness.
- Stage 2 extraction: aggregated by `email.id`, extracting multiple items of one mail in one call and deduplicating repeated bodies; hard items route to an independent slow-thinking lane.
- `verifyEmailFactAnchors` in `factAnchorVerifier.ts`: deterministically compares numbers, dates, and quantifiers to block numeric hallucinations and untranslated English, with exactly one targeted correction when needed.
- `resolveThinkingFields` in `llmClient.ts`: when `thinkingMode` is not explicitly given it defaults to `"disabled"`, injecting `thinking: { type: "disabled" }` into OpenAI-compatible endpoints (`thinkingConfig: { thinkingBudget: 0 }` for some), eliminating reasoning-model implicit thinking latency and token waste; if an endpoint rejects the field, it degrades once and remembers.

**4.2.4 Write-behind flush, run epochs, and the dual-signature funnel**

- `WriteBehindFlusher`: `DEFAULT_FLUSH_BATCH_SIZE = 32`, `DEFAULT_FLUSH_INTERVAL_MS = 500`, committing results as atomic micro-batch transactions; inside the transaction it performs tombstone blocking, in-flight manual-lock protection (`isConcurrentlyLocked` / `overwriteExistingLocks`), and radar-acknowledgement inheritance, so locks and acknowledgement state are never overwritten.
- `runEpoch.ts`: each run gets a "run epoch"; after stop or task switch, old-epoch writes are discarded (`isStale` / `discard`), giving "zero dirty write-back after cancel".
- `repairSignature.ts`: `computeDualRepairSignatures` produces `combined` / `stage1Sig` / `stage2Sig`, covering inputs that affect only Stage 1 and only Stage 2 (rules, prompts, thresholds, max tags, output language, project context, etc.). Signatures persist in `item.ext["repair_sig"]` etc., so a follow-up smart audit can skip compliant mail with zero API calls.

**4.2.5 Stage 3 streamed briefing and three-stage finalization**

- Briefing selection reads the `receivedAt` index range directly; `prepareBriefingCompactPayload` trims items into `CompactItem` under a `32,000`-character direct budget, sharding large ranges `2~3` ways concurrently; OTPs older than 30 minutes are filtered.
- `callStreamingTextLLM` streams over SSE section by section; a mid-stream cancel drops the draft, keeps the previous complete briefing, writes nothing, and never advances the everyday checkpoint.
- When a run reaches 100%, it enters the `FinalizingStage` three-stage finalization state machine: `reconciling_chains` → `cleaning_tags` → `refreshing_views`; `finalizingStageLabel.ts` maps stages to bilingual UI copy and locks pause/stop as "Finalizing…" during this window.

---

### 4.3 Reactive View Sync Bus and In-Place State Invariants

**4.3.1 `workspaceLiveStore` live-query throttling and deafness prevention**

`src/ui/state/workspaceLiveStore.ts` subscribes to workspace data via Dexie `liveQuery`, but actively throttles/unsubscribes during background runs (sync or data repair):

- `THROTTLE_MS = 1_000` controls commit frequency; when `isBackgroundBusy()` (`getJobState().running || isDataRepairRunning()`) is true, new data goes to `pendingData` and commits are deferred; list preview body text is truncated to `LIST_PREVIEW_MAX_CHARS = 200`.
- On run start, `handleBusyTransition` unsubscribes and increments `subscriptionGeneration` (preventing stale-subscription backflow); on run end, `start()` resubscribes and calls `void refreshWorkspaceLiveStore()`, avoiding both "background writes choke the main thread" and "the view goes deaf after a run".

**4.3.2 Write-after explicit refresh protocol**

After writes (confirm-card apply, undo, conversation rollback, governance, cleanup, etc.), `forceRefreshWorkspace()` is called uniformly:

1. dynamically imports state modules and `Promise.all`-flushes project, override, and chat persistence;
2. invalidates the email search index `invalidateEmailIndex`;
3. re-syncs projects and overrides, re-reads radar acknowledgements, memories, UI prefs, and account dates;
4. rehydrates chat when idle;
5. `refreshWorkspaceLiveStore()` refreshes the live snapshot and reconnects `liveQuery`;
6. `refreshEpoch += 1; notifyEpoch()`, so all `useWorkspaceRefreshEpoch()` subscribers re-render immediately;
7. dispatches the `window` event `ci:prompt-policy-updated` (prompt-policy sync);
8. broadcasts cross-tab mutation when needed.

The top-bar Refresh button calls it with `{ broadcast: false, source: "manual" }`, re-reading local data only — no network, no quota.

**4.3.3 `ci_workspace_mutation_bus` cross-tab sync without ping-pong**

`broadcastWorkspaceMutation()` broadcasts `{ type: "ci_workspace_mutated", senderTabId, timestamp }` over `BroadcastChannel("ci_workspace_mutation_bus")`, with a `localStorage` key `ci_workspace_mutation_bus.event` as fallback (hosts without BroadcastChannel still get cross-tab notification). `handleRemoteMutation` ignores its own `senderTabId`, and remote handling always refreshes with `broadcast: false`, **eliminating infinite loops (ping-pong)**. The main workspace, standalone locked-edit review page, and multiple open pages thus converge to a consistent view in real time.

**4.3.4 In-place state invariants**

- `radarAcknowledged` is stored in place on item rows/mail rows and inherited across "rerun, body upgrade, data repair" (`saveEmailItems` and `WriteBehindFlusher.commitChunk` both detect and preserve acknowledgement before writing), with zero accumulation and no extra side table.
- With `overwriteManualLocks: false`, user-locked summaries/cells are not overwritten by AI batch writes; the write side re-checks in-flight locks inside the transaction to prevent TOCTOU.
- After deleting projects/chains, `forceRefreshWorkspace` clears dangling `selected_email_id` / `active_project_id`, avoiding dangling selections.

### 4.4 Copilot Full-Reachability and Safe-Transaction Architecture

**4.4.1 Three layers of protocol resilience**

1. **Native OpenAI `tools`**: send `tools` + `tool_choice: "auto"` first.
2. **JSON tool-instruction fallback**: when an endpoint rejects native tools with `400/422/501`, seamlessly downgrade to the JSON envelope (`{ tool_calls: [...], reply }`), without re-sending the rejected shape.
3. **Rescue parsing + render sanitization**: `parseFallbackToolCallsFromContent` in `copilotTools.ts` rescues tool calls from mixed DSML/XML/code-block/single-action objects; `sanitizeCopilotDisplayReply` in `copilotReplySanitizer.ts` strips tool-call debris, fence markers, and control payloads before rendering, leaving only natural-language text as the "front-end anti-garbage gate".

**4.4.2 `live_screen_digest` bounded screen awareness**

The compressed live screen digest is injected with a bound (~`880` estimated tokens, `<= 900`) and a shrink ladder across the current filter, visible chains, project overview, and radar cards; `radarAcknowledged` and `currentlyDisplayedRadarIds` make "what you see is what you target" precise to on-screen cards, so a large workspace never crowds out conversation context.

**4.4.3 Domain foreign-key validation and same-turn self-heal**

`copilotEntityResolver.ts` checks the real existence of project, set, rule, chain, node, email, and memory before building a proposal; a non-existent reference returns a structured `errorCode` / `field` / `userFriendlyMessage` / `validCandidates`, so the model can self-correct in the same turn. Free-chain aliases (`自由事件链` / `free` / `unassigned` / `__free__`, etc.) resolve to an independent `projectId: null` chain instead of creating or mis-attaching a project.

**4.4.4 Whole-library scan, empty-filter circuit breaker, and anti-truncation**

- Positive + negative criteria are resolved to a match set in one pass by `serverBulkQueryEngine.ts`, emitting `byRule` / `byAge` / `byType`.
- The **empty-filter circuit breaker** is decided solely by `hasNarrowingUiFilter()` in `currentFilterResolver.ts`; when a `useCurrentFilter` / `range: "filtered"` request has no effective narrowing condition, `copilotToolRunner.ts` returns `errorCode: "NO_ACTIVE_UI_FILTER"` and **writes nothing**, preventing "one no-filter sweep hits the whole library".
- **Anti-truncation**: if a model passes a truncated preview id list (e.g. 20/50) together with bulk criteria, the server auto-expands to the full filtered match set instead of acting on the preview slice.
- **Chain-delete limit**: `DELETE_CHAINS_LIMIT = 5000`; exceeding it is rejected with a request to narrow or batch; the filter-direct `delete_chains` architecture lets the model pass only conditions, not `chainIds`, avoiding "delete only the few dozen previewed chains".

**4.4.5 Progressive chunking and zero-`clear()` scoped inverse delta**

- Large applies are chunked by `BATCH_APPLY_CHUNK_SIZE = 80` and `DELETE_CHAINS_CHUNK_SIZE = 80`, with a large-batch warning at `>= 50` (`LARGE_BATCH_WARNING_THRESHOLD = 50`).
- Apply/undo/rollback use `Scoped Inverse Delta` (`computeScopedEventChainInverseDelta` / `applyScopedEventChainDelta`): recording only the chains, nodes, suppressions, and item flags touched by this batch, and restoring only those rows on undo, **with zero `table.clear()` throughout**. Thus a single confirm card can one-click `Undo`, any historical turn bubble can `Rollback before this turn` in strict reverse order, and data outside the batch is never wrongly deleted.

---

## Chapter 5 System Boundaries, Known Limitations & Trade-offs

### 5.1 MV3 Extension Page Lifecycle Limits

- The MV3 background `background.js` (`src/background/index.ts`) only opens/activates the workspace tab and does not host long bulk sync or repair. Therefore **the `dashboard.html` workspace tab must stay open during bulk sync / data repair**.
- Before the workspace closes, `beforeunload` / `pagehide` (`flushAllPersistence` in `src/ui/bootstrap.tsx`) prompt and flush persistence; after interruption it supports resume (`repair_checkpoints` and run-state recovery).
- Trade-off: running heavy work in a closable UI page keeps the background non-resident and resource-bounded, at the cost of interruption when the page closes — mitigated by explicit prompts and resumable checkpoints.

### 5.2 Thunderbird IMAP Pool and Offline Cache Physical Limits

- Thunderbird manages IMAP connections and offline cache itself; the extension accesses them indirectly via WebExtension APIs. When a folder/account is not yet cached, `messages.query` / `getFull` may time out. This is exactly why 4.1's hard timeouts and `needsBodyRefetch` degradation exist.
- Trade-off: prefer a "header-only record + pending body" row over letting one slow folder stall the whole sync batch.

### 5.3 IndexedDB Quota and Cleanup Recycle Strategy

- The host imposes IndexedDB disk quotas. Clever Inbox splits "main DB + body DB", storing large bodies separately while the list reads only lightweight projections; it also offers four-stage local fine-grained cleanup and short-term recycle snapshots (`cleanup_recycle_snapshots` / `cleanup_recycle_chunks`, collected by `expiresAt`), balancing "undoable" against "bounded size".
- Trade-off: recycle snapshots have a retention period; after expiry they are not undoable — so "undo data" itself never grows unbounded.

### 5.4 Non-Negotiable Safety Isolation Red Lines

- **One-way write-only keys**: `named_secrets` is never read back by the app layer; the Copilot and exported `.json` archives cannot physically touch API key plaintext.
- **Read-only safety switches**: safety switches such as `autoApproveLockedEdits` must never be modifiable by AI tools; only the user can toggle them in the UI.
- **Zero original-mail mutation**: no `messages.delete` / `messages.move` / `messages.update` anywhere in the chain; this is a test-enforced red-line segment (see 1.3).

---

## Chapter 6 Engineering Maintenance Playbook

### Playbook A: Safely Upgrading the Dexie Schema (`v14+` migration and cold-start hydration barrier)

**A.1 Adding a version**

Append at the end of the `CleverInboxStore` constructor in `src/core/store.ts`:

```ts
this.version(14).stores({
  // keep every v13 table and index definition verbatim
  ...,
  // add new tables or new indexes (only add, never remove; old fields stay readable)
  new_table: "&id, someIndex",
});
```

Rules:

1. **Only add, never remove**: do not delete historical tables or rename primary keys; old fields stay readable.
2. **Safe new indexes**: adding an index to an existing table is safe; removing one triggers a rebuild and needs care.
3. **Data migration via `.upgrade(tx => ...)`**: when transforming old data, batch-rewrite inside a transaction; never block startup.
4. **Keep the body store in sync**: if the body structure changes, bump `CURRENT_BODY_SCHEMA_VERSION` in `emailBodyStore.ts` and read compatibly.
5. **Regression tests**: add/update `tests/phase52x*.test.tsx` to cover the migration path and cold start.

**A.2 Cold-start hydration barrier checklist (critical)**

In `mountApp` in `src/ui/bootstrap.tsx`, hydration must obey this order and protection:

```ts
const [_chatHydrated, hydratedProjects, _overridesHydrated, _radarHydrated] = await Promise.all([
  hydrateChatStoreFromDb(store),
  hydrateProjectsFromDb(store),
  hydrateManualOverridesFromDb(store),
  hydrateRadarAcknowledgedFromDb(store),
]);
// Run orphan self-heal ONLY when project hydration truly succeeded
if (hydratedProjects.ok === true) {
  try { await healWorkspaceOrphanReferences(store); } catch { /* must never block startup */ }
}
```

Checklist:

- [ ] `Promise.all([...])` must complete before `healWorkspaceOrphanReferences` (`orphanSelfHealService.ts`).
- [ ] **Never run orphan self-heal with empty in-memory lists when the DB read throws / hydration failed**: an empty `validProjectIds` would reset every valid chain's `projectId` to `null`. The current implementation guards with `hydratedProjects.ok`; no refactor may remove this guard.
- [ ] Hydration failure is logged, not blocking (`try/catch`).
- [ ] `migratePromptPolicies`, `hydrateDataRepairCheckpoint`, and `pruneExpiredCleanupRecycleSnapshots` failures must never block startup.

### Playbook B: Adding the 21st Copilot Tool (6-step standard checklist)

1. **Single source of truth**: register the parameter schema and permission level (`read-only` / `propose-then-confirm`) in `COPILOT_TOOL_SPECS` in `src/ui/copilot/copilotToolSpecs.ts`; `TOOL_NAMES` and the system prompt derive automatically — **never add a parallel tool list**.
2. **Foreign-key validation**: wire domain name/id validation and readable candidates (`validCandidates`) into `src/ui/copilot/copilotEntityResolver.ts` for same-turn self-heal.
3. **Preview plan**: build the preview in `src/ui/copilot/copilotToolRunner.ts`; route bulk matches through `serverBulkQueryEngine.ts` and wire the `hasNarrowingUiFilter` empty-filter circuit breaker (return `NO_ACTIVE_UI_FILTER`, write nothing).
4. **Apply and inverse delta**: in `src/ui/copilot/copilotApply.ts` and `src/core/store.ts`, implement chunked writes (`BATCH_APPLY_CHUNK_SIZE = 80`) and a zero-`clear()` `Scoped Inverse Delta`, and call `forceRefreshWorkspace()` at the end of `apply` / `undo` / `rollback`.
5. **Confirm card and copy**: render a bilingual `ToolConfirmCard.tsx` + `src/i18n/uiCopilot{Zh,En}.ts` card with zero internal ids, clear before/after values, and a `>= 50` large-batch warning; keep 100% key parity.
6. **Contract and tests**: add a `### 2.21 \`tool_name\`` heading to section 2 of `docs/AI_INTERFACE_SPEC.md` and update the tool-count assertion in `tests/phase54VisualLayoutAndDocs.test.tsx` (currently 20 → 21); add deterministic tests and a live-LLM gate test.

### Playbook C: The 5 Automated Quality Gates Before Release

1. **`npm run typecheck`**: TypeScript strict, zero errors, zero `any`.
2. **`npm test`**: full Vitest suite — core state machines, UI boundaries and anti-jargon regex, 20-tool contract and inverse-delta rollback, interval sync and hard timeouts, doc integrity and dead-link scanning.
3. **`npm run build`**: `NODE_ENV=production` build, fully stripping DEV-only harness modules.
4. **`npm run package:xpi`**: `scripts/package-xpi.mjs` validates the MV3 `manifest.json` visible-ASCII and `gecko.id`, and packages `clever-inbox-v<version>.xpi`; `tests/phase5Packaging.test.ts` binary-unpacks and scans for zero dev residue and zero `U+FFFD`.
5. **Version consistency + `git status` cleanliness**: `package.json`, `public/manifest.json`, `tests/phase5Packaging.test.ts`, and all docs share the same version; `*.xpi` and local temp dirs never enter the repo.

---

## Appendix: Key Constants Quick Reference

| Constant | Value | Location |
| --- | --- | --- |
| `SYNC_COVERAGE_SAFETY_OVERLAP_MS` | `120_000` | `src/core/store.ts` |
| `MAX_CONFIG_SNAPSHOTS` / `MAX_GLOBAL_CHECKPOINTS` | `10` / `50` | `src/core/store.ts` |
| `MAX_EVENT_CHAIN_NODES` | `100` | `src/core/eventChains.ts` |
| `queryListMs` / `getHeaderMs` / `listPartsMs` / `getFullMs` | `10_000` / `5_000` / `4_000` / `10_000` | `src/adapters/thunderbirdSupport.ts` |
| `PER_ACCOUNT_PREFETCH_CONCURRENCY` / `GLOBAL_PREFETCH_CONCURRENCY` | `5` / `8` | `src/ui/services/pipelineEngine.ts` |
| `FETCH_MICRO_BATCH_SIZE` / `FETCH_MICRO_BATCH_INTERVAL_MS` | `12` / `350` | `src/ui/services/pipelineEngine.ts` |
| `BOUNDED_PIPELINE_WINDOW_SIZE` | `320` | `src/ui/services/pipelineEngine.ts` |
| `DEFAULT_FLUSH_BATCH_SIZE` / `DEFAULT_FLUSH_INTERVAL_MS` | `32` / `500` | `src/core/writeBehindFlusher.ts` |
| `BATCH_APPLY_CHUNK_SIZE` / `DELETE_CHAINS_CHUNK_SIZE` | `80` / `80` | `src/ui/copilot/copilotApply.ts` |
| `LARGE_BATCH_WARNING_THRESHOLD` | `50` | `src/ui/copilot/copilotApply.ts` |
| `DELETE_CHAINS_LIMIT` | `5000` | `src/ui/copilot/copilotToolRunner.ts` |
| AIMD min / max (turbo) | `4` / `36` | `src/ui/services/llmRateGovernor.ts` |
| Rate-limit status set | `429 / 503 / 529` | `src/ui/services/llmRateGovernor.ts` |
| Circuit-breaker zero-progress epochs | `6` | `src/ui/services/llmRateGovernor.ts` |
| Briefing direct budget | `32,000` chars | `prepareBriefingCompactPayload` |
| Sync scope presets | `7d / 1m / 3m / 6m / 1y / 2y / 5y / 10y` | `src/ui/components/SyncScopeControls.tsx` |

---

*This document treats the current `src/` as the single source of truth. If this document and the code conflict, the executable code wins; fix this document in the same commit.*