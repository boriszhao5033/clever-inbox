# AGENTS.md

Clever Inbox / 智件箱 core engineering rules.

1. **Module division / 模块划分原则**：按模块职责与内聚性自然划分文件，不设硬性行数上限。严禁为了凑行数强行拆碎高内聚模块，同时避免出现多职责强耦合的上帝文件。
2. **Original mail safety red line / 原邮件绝对安全红线**：全链路严禁调用 `messenger.messages.delete` / `messages.move` 等任何修改原邮箱的 API；所有清理仅限插件本地存储。
3. **Core contract compatibility / 核心契约兼容**：保持 `src/core/` 核心状态机与公开类型契约兼容，不得擅自破坏现有导出与行为。
4. **Types and UI copy red lines / 类型与 UI 文案红线**：零 `any`、零 `@ts-ignore` / `@ts-expect-error`；`src/ui/` 访问核心、适配器、类型与 i18n 统一经由 `src/index.ts`；中英双语齐全，UI 文案严禁暴露 `Tier 1/2`、`Tombstone`、`IndexedDB`、`MIME`、`JSON`、`Schema` 等开发者术语。

## Documentation Index / 文档索引（v1.0.0）

- **AI 权威接口规范 / Authoritative AI contract:** [`docs/AI_INTERFACE_SPEC.md`](./docs/AI_INTERFACE_SPEC.md). Covers the original-mail safety rule, untrusted email fence, two permission levels, all 19 Copilot tools (6 read-only + 13 propose-then-confirm), data entities, ignore gate, pipeline prompts, and export bundles. When tool inputs, data entities, or pipeline outputs change, update this file in the same commit.
- **Built-in bilingual manuals / 内置双语手册:** `src/docs/MANUAL.zh-CN.md` and `src/docs/MANUAL.en-US.md`. They must stay free of developer jargon and must not leak internal field names.
- **Runtime tool registry / 运行时工具注册表:** `src/ui/copilot/copilotToolSpecs.ts` (`COPILOT_TOOL_SPECS`) is the single source of truth. The system prompt and `TOOL_NAMES` derive from it; do not add a parallel tool list.
- **Source inventory / 源码清点报告:** [`docs/AI_REACHABILITY_REPORT.zh-CN.md`](./docs/AI_REACHABILITY_REPORT.zh-CN.md). Tracks the v1.0.0 source tree, the 19-tool Copilot registry, the locked-modification workflow (LockedEditsReviewModal.tsx, LockedEditsStandalonePage.tsx, lockedEditsReviewBus.ts), Dexie v10 cleanup recycle snapshots (cleanupRecycleService.ts), radar acknowledgement (radarStore.ts), mail governance, project lifecycle management, job/workspace maintenance, the Phase 5.13 ultimate throughput and data-safety engine (tests/phase513UltimateThroughputAndSafety.test.tsx), the Phase 5.14 real-time streaming briefing and three-stage finalization engine (finalizingStageLabel.ts, callStreamingTextLLM, prepareBriefingCompactPayload, FinalizingStage, tests/phase514BriefingStreamAndFinalize.test.tsx), and their tests.
- **Architecture and workspace docs / 架构与工作区文档:** `README.md`, `README.zh-CN.md`, `SPEC.md`, `UI_SPEC.md`, `UI_CONTRACT.md`, `HANDOVER.md`. Keep version numbers at v1.0.0 and keep the real source tree in sync (including factAnchorVerifier.ts, emailDehydrator.ts, bbrConcurrencyPool.ts, writeBehindFlusher.ts, batchAcceleratorPool.ts, BatchAcceleratorPoolSection.tsx, LockedEditsReviewModal.tsx, LockedEditsStandalonePage.tsx, lockedEditsReviewBus.ts, cleanupRecycleService.ts, radarStore.ts, EventChainManageModal.tsx, CreateChainFromEmailModal.tsx, workspaceLiveStore.ts, runEpoch.ts, repairSignature.ts, finalizingStageLabel.ts, the DEV-only harness scripts under scripts/, and clever-inbox-v1.0.0.xpi).
