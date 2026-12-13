# Clever Inbox — v1.1.0 Handover Update / v1.1.0 交接更新

> **v0.1.15 update / v0.1.15 更新：** This handover retains the original Phase 1–3.5 freeze context below for historical reference. The current shipped product is v1.1.0 (Phase 5.22 first official release) with whole-library bulk filters, an empty-filter circuit breaker, zero-bloat radar acknowledgement, and checkpoint file I/O, and with 20 Copilot tools, a local-only global Refresh button and a ci_workspace_mutation_bus cross-tab refresh bus, a dynamic high-priority radar with 1-4 responsive columns and drag-to-grow rows, Thunderbird account read fallback and SyncScopeModal states, physical scroll gestures, truncation-safe 105-chain deletion, one-fetch model-not-found diagnostics, and manual-override checkpoints (7 read-only + 13 propose-then-confirm), domain-checked proposals with same-turn self-heal, startup orphan self-heal, large chain cleanup with inactivity filters, incremental project-table patches, radar scope switching, a Dexie v13 main database (26 tables), transparent stage and error feedback, scroll-safe history, and confirmation/undo UX refinements, the locked-modification workflow, fully reversible local cleanup, mail governance, project lifecycle management, transparent workspace preferences, the ultimate throughput and data-safety engine, and the full Carbon workspace UI, global Copilot, dual local databases, four-stage cleanup, per-account AI date gates, editable pipeline instructions with a locked safety envelope, configuration checkpoints with chat-turn rollback, and parallel Data Repair with persistent resume checkpoints. Read this update first; the detailed core sections below remain accurate for `src/core/` and `src/types/`.
> **本交接保留下方 Phase 1–3.5 的冻结背景作为历史参考。当前交付为 v1.1.0（Phase 5.22 正式首发），新增全库批量筛选、空筛选熔断、零堆积雷达已读与存档文件导入导出，并保留全站写后自动刷新与跨页变更总线、动态多行高优先级雷达、Thunderbird 账户读取兜底与同步范围窗口状态、物理手势贴底、截断安全的 105 条删链、一次请求的模型不存在诊断与锁定修改存档，包含 20 个助手工具（7 个只读 + 13 个先预览后确认）、领域外键核对与同回合自愈、启动期孤儿外键自愈、带陈旧筛选的大批量删链、对比表增量补丁、雷达范围切换、Dexie v13 主库（26 张表）、处理阶段与异常原因透明反馈、翻看历史不跳屏，以及确认与撤销体验升级，并延续锁定修改工作流、100% 可回滚的本地清理、邮件治理、项目全生命周期管理、工作区外观与阅读偏好透明回显、终极吞吐与数据安全引擎，以及完整 Carbon 工作区 UI、全局 Copilot、双本地数据库、四阶段清理、按账户 AI 日期闸门、带锁定安全保护的可编辑流水线指令、配置存档与对话回滚，以及带持久化断点续跑的并行数据修复。请先阅读本节更新；下文关于 `src/core/` 与 `src/types/` 的细节仍然准确。**
## v1.1.0 Delta / v1.1.0 增量说明

**v1.1.0 delta / v1.1.0 增量：** Phase 5.22 is the first official public release. It adds a bilingual self-hosted release and documentation portal at `https://clever-inbox.mymemosync.com` with a 100% browser-local DeepSeek key configuration generator, adds `browser_specific_settings.gecko.update_url = "https://clever-inbox.mymemosync.com/downloads/updates.json"` to `public/manifest.json` for Thunderbird self-hosted auto-update, and upgrades `scripts/package-xpi.mjs` to a dual-channel pipeline: the default `selfhosted` channel keeps `update_url` and emits `clever-inbox-v1.1.0.xpi`, while `--channel=atn` strips `update_url` in packaging memory only and emits `clever-inbox-v1.1.0-atn.xpi`. The open-source repository is `https://github.com/Boriszhao5033/clever-inbox`. `gecko.id` stays `clever-inbox@local.extension` for in-place upgrades.

**v1.1.0 增量：** Phase 5.22 为首个正式公开发布版。新增位于 `https://clever-inbox.mymemosync.com` 的双语自托管发布与文档门户（内置 100% 浏览器本地 DeepSeek 密钥配置文件生成器）；`public/manifest.json` 新增 `browser_specific_settings.gecko.update_url = "https://clever-inbox.mymemosync.com/downloads/updates.json"` 以启用 Thunderbird 自托管自动更新；`scripts/package-xpi.mjs` 升级为双渠道流水线：默认 `selfhosted` 渠道保留 `update_url` 并产出 `clever-inbox-v1.1.0.xpi`，`--channel=atn` 渠道仅在打包内存中剥离 `update_url` 并产出 `clever-inbox-v1.1.0-atn.xpi`。开源仓库为 `https://github.com/Boriszhao5033/clever-inbox`。`gecko.id` 保持 `clever-inbox@local.extension` 以支持原地覆盖升级。

## v1.0.7 Delta / v1.0.7 增量说明

**v1.0.7 delta / v1.0.7 增量：** The Phase 5.21 seal adds the runtime and documentation finish. Runtime exposes exactly eight sync-scope presets (`7d / 1m / 3m / 6m / 1y / 2y / 5y / 10y`) from `SYNC_SCOPE_PRESETS` in `SyncScopeControls.tsx`, with `over5y` / `over10y` warning tiers and `formatCoverageLabel` coverage labels. Documentation adds a rewritten beginner-first bilingual manual set and a full bilingual GitHub documentation set — `docs/INSTALL_GUIDE.{zh-CN,en-US}.md`, `docs/CONFIGURATION_GUIDE.{zh-CN,en-US}.md`, and `docs/ARCHITECTURE_AND_MAINTENANCE.{zh-CN,en-US}.md` — cross-linked with the manuals, contracts, `docs/AI_INTERFACE_SPEC.md`, and `docs/AI_REACHABILITY_REPORT.zh-CN.md`. `tests/phase521SyncPresetsAndDocsIntegrity.test.tsx` guards the presets, the doc set, UTF-8 without BOM, zero replacement characters, the absence of dev-harness literals, the 20-tool heading parity, and version consistency. `public/manifest.json` stays pure English ASCII at `1.0.7`; packaging produces `clever-inbox-v1.0.7.xpi`.

**v1.0.7 增量：** Phase 5.21 封板补齐运行时与文档收尾。运行时由 `SyncScopeControls.tsx` 的 `SYNC_SCOPE_PRESETS` 提供恰好八档同步范围预设（`7d / 1m / 3m / 6m / 1y / 2y / 5y / 10y`），并区分 `over5y` / `over10y` 提醒级别与 `formatCoverageLabel` 覆盖标签。文档层重写纯新手双语手册，并新增完整双语 GitHub 文档体系——`docs/INSTALL_GUIDE.{zh-CN,en-US}.md`、`docs/CONFIGURATION_GUIDE.{zh-CN,en-US}.md` 与 `docs/ARCHITECTURE_AND_MAINTENANCE.{zh-CN,en-US}.md`——与手册、契约文档、`docs/AI_INTERFACE_SPEC.md` 及 `docs/AI_REACHABILITY_REPORT.zh-CN.md` 互相链接。`tests/phase521SyncPresetsAndDocsIntegrity.test.tsx` 守护八档预设、双语文档集、UTF-8 无 BOM、零替换字符、无开发靶场字面量、20 工具标题对齐与版本一致性。`public/manifest.json` 保持纯英文 ASCII 且版本 `1.0.7`；打包产物为 `clever-inbox-v1.0.7.xpi`。
**v1.0.3 delta / v1.0.3 增量：** The Phase 5.17 seal wires the v1.0.3 release end to end. `ThunderbirdAdapter.listAccounts()` prefers `accounts.list(false)`, falls back to `list()`, records `getLastAccountReadError()`, and returns an empty list instead of throwing; folder discovery falls back to `account.folders` and `folders.getSubFolders`. `listAvailableAccountsWithDiagnostics()` reads fallback accounts through indexed keys with zero `emails.toArray()`, and `SyncScopeModal` shows loading and concrete error states. The Copilot sidebar pins through short content shrink and unpins only on physical wheel, touch, keyboard, or scrollbar gestures. `delete_chains` auto-expands truncated preview ids and applies in 80-row chunks with progress and full undo; `read_event_chains` accepts `limit: 200` and warns on truncation. Model-not-found HTTP 400/404/422 fails in one fetch with slot/model diagnostics, error cards open settings or retry, and failed apply/undo proposals persist with a retry card. Global checkpoints include manual overrides, failed project hydration fuses orphan healing, and `callTextLLM` injects disabled thinking by default. Packaging produces `clever-inbox-v1.0.3.xpi`.

**v1.0.3 增量：** Phase 5.17 封板把 v1.0.3 真正接线到端到端。`ThunderbirdAdapter.listAccounts()` 优先 `accounts.list(false)`，失败回退 `list()`，记录 `getLastAccountReadError()` 并安全返回空列表；文件夹发现回退到 `account.folders` 与 `folders.getSubFolders`。`listAvailableAccountsWithDiagnostics()` 通过账户号索引读取本地兜底账户且零 `emails.toArray()`，同步范围窗口提供加载与具体故障状态。助手侧边栏在内容短暂收缩时保持贴底，仅在真实滚轮、触摸、键盘或滚动条手势时解钉。`delete_chains` 自动扩展截断预览编号，并按 80 条分片带进度应用且可完整撤销；`read_event_chains` 支持 `limit: 200` 并在截断时警告。模型不存在时 HTTP 400/404/422 一次请求即失败并携带槽位与模型诊断，错误卡可打开设置或重试，应用/撤销失败会持久化并显示重试卡。全局配置存档包含锁定修改，项目水合失败熔断孤儿解绑，`callTextLLM` 默认注入禁用思考。打包产物为 `clever-inbox-v1.0.3.xpi`。
## v1.0.4 Delta / v1.0.4 增量说明

**v1.0.4 delta / v1.0.4 增量：** The Phase 5.18 seal adds a write-after refresh and dynamic radar. `forceRefreshWorkspace()` flushes project, override, and chat persistence, invalidates the email index, re-syncs projects and overrides, reloads radar dismissals, memories, UI prefs, and account dates, rehydrates chat when idle, refreshes the workspace live store, and increments `getWorkspaceRefreshEpoch()`; the top bar adds a local-only Refresh button left of Sync Now. Mutations broadcast on `BroadcastChannel("ci_workspace_mutation_bus")` with a `localStorage` fallback, and remote handlers refresh with `broadcast: false` so the bus never loops. `HighPriorityRadar` resolves 1-4 responsive columns and at least 2 rows, grows rows on bottom drag, resets to 148px, and publishes `currentlyDisplayedRadarIds`; `radarScope: "displayed"` locks exactly the visible cards, `radar-scope-toggle-btn` uses the full `acknowledgeItemIds` / `acknowledgeEmailIds` lists so a 90-id scope is never truncated to the 60-entry preview, and same-mail multi-item exclusions stay precise. The workspace live query pauses during a sync or repair job and reconnects afterward, and batch chain deletion prunes deleted ids from the selection. Packaging produces `clever-inbox-v1.0.4.xpi`.

**v1.0.4 增量：** Phase 5.18 封板新增写后自动刷新与动态雷达。`forceRefreshWorkspace()` 统一冲刷项目、手动覆盖与对话持久化，失效邮件检索索引，重新同步项目与手动覆盖，重读雷达已读、记忆、界面偏好与账户日期，空闲时重水合对话，刷新工作区实时快照并递增 `getWorkspaceRefreshEpoch()`；顶栏在「立即同步」左侧新增只读本地数据的「刷新」按钮。本地变更通过 `BroadcastChannel("ci_workspace_mutation_bus")` 与 `localStorage` 兜底广播，远端处理以 `broadcast: false` 刷新，杜绝无限回环。`HighPriorityRadar` 按宽度自适应 1~4 列、按高度至少 2 行，支持向下拖拽自动增行与 148px 默认高度恢复，并发布 `currentlyDisplayedRadarIds`；`radarScope: "displayed"` 精准锁定可见卡片，`radar-scope-toggle-btn` 使用完整 `acknowledgeItemIds` / `acknowledgeEmailIds` 切换范围，不会把 90 项截断为 60 项预览，同邮件多事项排除保持精准。工作区实时查询在同步或修复跑批期间暂停、结束后自动重连刷新；批量删链后自动从选中集剔除已删编号。打包产物为 `clever-inbox-v1.0.4.xpi`。
## v1.0.5 Delta / v1.0.5 增量说明

**v1.0.5 delta / v1.0.5 增量：** The Phase 5.19 seal adds whole-library bulk filters and an empty-filter safety guard. `src/ui/services/serverBulkQueryEngine.ts` resolves positive criteria (`includeKeywords`, `allKeywords`, `specialTypes`, `ruleIds`, `senders`, `olderThanDays`, `olderThanMonths`, `dateBefore`, `dateAfter`) and negative criteria (`excludeKeywords`, `excludeRuleIds`) and emits `byRule` / `byAge` / `byType` facets. `hasNarrowingUiFilter()` rejects a `useCurrentFilter` / `filtered` request with `errorCode: "NO_ACTIVE_UI_FILTER"` and writes nothing when no narrowing filter is active, protecting the whole mailbox. Truncated preview ids plus bulk criteria auto-expand to the full filtered set, and `restoreAllIgnored` / `restoreAllAcknowledged` restore every local ignored message or acknowledged reminder. `search_local_emails` defaults to `limit: 50` (max 200, compact rows above 30, `offset`, facets) and `read_radar` defaults to `limit: 100` (max 300, `offset`, positive/negative filters, facets). Radar acknowledgement is stored on the item row and hydrated by `hydrateRadarAcknowledgedFromDb` with legacy migration; the Home radar adds "Acknowledge >6m (N)" with an 8-second undo toast, and `radarAckDelta` gives scoped undo. `exportCheckpointToJson` / `importCheckpointFromJson` export one checkpoint or the active configuration with all model keys stripped and import with size, format, version, prompt, and rules validation. Packaging produces `clever-inbox-v1.0.5.xpi`.

**v1.0.5 增量：** Phase 5.19 封板新增全库批量筛选与空筛选安全熔断。`src/ui/services/serverBulkQueryEngine.ts` 按正向条件（`includeKeywords`、`allKeywords`、`specialTypes`、`ruleIds`、`senders`、`olderThanDays`、`olderThanMonths`、`dateBefore`、`dateAfter`）与反向条件（`excludeKeywords`、`excludeRuleIds`）解析命中集，并输出 `byRule` / `byAge` / `byType` 统计。`hasNarrowingUiFilter()` 在无有效筛选时以 `errorCode: "NO_ACTIVE_UI_FILTER"` 拒绝 `useCurrentFilter` / `filtered` 请求且零写入，保护整个邮箱。截断预览编号与批量条件并存时自动扩展为完整筛选集，`restoreAllIgnored` / `restoreAllAcknowledged` 恢复全部本地忽略邮件或已读提醒。`search_local_emails` 默认 `limit: 50`（上限 200，超过 30 行紧凑显示，支持 `offset` 与 `facets`），`read_radar` 默认 `limit: 100`（上限 300，支持 `offset`、正负向筛选与 `facets`）。雷达已读落到条目行并由 `hydrateRadarAcknowledgedFromDb` 水合迁移旧记录；首页雷达新增「一键知晓 6 个月前 (N)」与 8 秒撤销条，`radarAckDelta` 提供范围化撤销。`exportCheckpointToJson` / `importCheckpointFromJson` 可导出单份存档或当前配置（剔除所有模型密钥），并按体积、格式、版本、提示词与规则校验导入。打包产物为 `clever-inbox-v1.0.5.xpi`。
## v1.0.6 Delta / v1.0.6 增量说明

**v1.0.6 delta / v1.0.6 增量：** The Phase 5.20 seal adds sync coverage and hard-timeout resilience. The main `CleverInboxDB` moves to Dexie v13 with 26 tables and a `sync_coverage` record per account; `computeUncoveredSyncWindows` subtracts covered intervals with a 120,000 ms safety overlap so a repeat sync queries only a small overlap window with zero `store.emails.toArray`, and a range expansion fetches only the uncovered history gap plus a tiny tail. `raceWebExtCall` bounds `messages.query` / `messages.get` / `messages.getFull`; a hung body fetch degrades to a header-only row with `needsBodyRefetch: true`, and the next sync restores the full body and re-cleans it. `radarAcknowledged` is inherited in place across rerun, body upgrade, and data repair, and manual summary overrides survive when `overwriteManualLocks` is false. The onboarding step uses a static sync hint with no pre-sync body estimate, the empty Home guide offers a one-click sync, the unsynced banner ignores pseudo local folders and preselects the real mailbox, and `public/manifest.json` stays pure English ASCII. Packaging produces `clever-inbox-v1.0.6.xpi`.

**v1.0.6 增量：** Phase 5.20 封板新增同步覆盖与硬超时韧性。主库 `CleverInboxDB` 升级至 Dexie v13（26 张表），按账户保存 `sync_coverage`；`computeUncoveredSyncWindows` 以 120,000 ms 安全重叠做差集，重复同步只查询极小的重叠窗口且零 `store.emails.toArray`，范围扩展只回补未覆盖的历史缺口与极短尾部窗口。`raceWebExtCall` 为 `messages.query` / `messages.get` / `messages.getFull` 提供硬超时；挂起的正文拉取降级为信头行并标记 `needsBodyRefetch: true`，下次同步补齐完整正文并重新清洗。`radarAcknowledged` 在重跑、正文补齐与数据修复中原位继承，`overwriteManualLocks` 为 false 时手动摘要锁定完好保留。首装步骤使用静态同步提示、不做同步前正文估算，空工作台引导提供一键同步，未同步横幅排除伪本地文件夹并预勾选真实邮箱，`public/manifest.json` 保持纯英文 ASCII。打包产物为 `clever-inbox-v1.0.6.xpi`。

**v1.0.2 delta / v1.0.2 增量：** The Phase 5.16 seal hardens domain integrity and incremental UX. `copilotEntityResolver.ts` validates every project, set, category rule, chain, node, email, and memory reference before a card is built and returns `validCandidates` for same-turn correction, while free-chain aliases resolve to `projectId: null`. `orphanSelfHealService.ts` heals dangling chain project links, orphan overrides, and stale radar dismissals at startup. `delete_chains` accepts `onlyInactive14d` / `inactiveDays` with a 5000-chain chunked bound; `organize_project_table` supports `mode: "patch_table"` while preserving `lockedCells`; `propose_email_governance` and `read_radar` accept `radarScope: "displayed" | "all_unacknowledged"`; read-only tools emit a first-line `Summary:`. The main `CleverInboxDB` moves to Dexie v12 (25 tables) with `chat_sessions`, `tracked_projects`, and `manual_overrides`, and confirm/undo uses a zero-`clear()` Scoped Inverse Delta. The Copilot shows live stages, classified failure reasons with retry or open-settings actions, scroll-safe history with Back to Bottom, expandable confirm cards above 50 items, a fixed batch toolbar, a centered delete dialog, and a hover-pausable undo notice. Packaging produces `clever-inbox-v1.0.2.xpi`.

**v1.0.2 增量：** Phase 5.16 封板强化领域完整性与增量体验。`copilotEntityResolver.ts` 在生成确认卡前核对项目、项目组、分类规则、事件链、节点、邮件与记忆引用，返回 `validCandidates` 供同回合纠正；自由事件链别名解析为 `projectId: null`。`orphanSelfHealService.ts` 在启动期自愈悬空的事件链项目归属、孤儿手动覆盖与失效的雷达已读记录。`delete_chains` 支持 `onlyInactive14d` / `inactiveDays` 与 5000 条分块上限；`organize_project_table` 支持 `mode: "patch_table"` 并保护 `lockedCells`；`propose_email_governance` 与 `read_radar` 支持 `radarScope: "displayed" | "all_unacknowledged"`；只读工具首行输出 `Summary:`。主库 `CleverInboxDB` 升级 Dexie v12（25 张表），新增 `chat_sessions`、`tracked_projects` 与 `manual_overrides`，确认与撤销使用零整表 `clear()` 的范围化逆增量。助手实时显示处理阶段，对超时、密钥失效、额度不足与网络中断给出通俗原因及重试或打开设置入口；翻看历史不跳屏并带「回到底部」；超 50 条确认卡可展开；专项追踪批量工具栏滚动固定；删除确认改为居中弹窗，底部通知条支持悬停暂停、关闭与一键撤销。打包产物为 `clever-inbox-v1.0.2.xpi`。
## v1.0.1 Delta / v1.0.1 增量说明

**v1.0.1 delta / v1.0.1 增量：** The Phase 5.15 seal adds the missing reachability and reply-safety pieces. The Copilot registry is now **20 tools** (7 read-only + 13 propose-then-confirm), including `read_radar`. Native OpenAI `tools` are preferred and adaptively fall back once to the JSON envelope on HTTP 400/422/501; mixed DSML/XML/JSON responses are rescued and `sanitizeCopilotDisplayReply` keeps the rendered bubble free of tool-call debris. The live screen digest stays under 880 estimated tokens (`<= 900`). The main `CleverInboxDB` moves to Dexie v11 (22 tables) with `event_chain_suppressions`: `delete_chains` removes chains without revival, archived chains never spawn a parallel chain, and `merge_chains` removes nodes only when explicit removal fields are supplied. `batch_remove_nodes`, `delete_briefings`, exclusion-style radar acknowledgement, unified `useCurrentFilter` via `currentFilterResolver.ts`, and a single `propose_workspace_preferences` route complete the pass. Packaging produces `clever-inbox-v1.0.1.xpi`.

**v1.0.1 增量：** Phase 5.15 收尾封板补齐可达度与回复安全。Copilot 注册表为 **20 个工具**（7 个只读 + 13 个先预览后确认），并新增 `read_radar`。模型调用优先发送原生 OpenAI `tools`，端点以 HTTP 400/422/501 拒绝时一次性自适应降级到 JSON 信封；DSML/XML/JSON 混合响应可被抢救解析，`sanitizeCopilotDisplayReply` 确保聊天气泡不残留工具调用残片。实时屏幕摘要在 880 词元（`<= 900`）以内。主库 `CleverInboxDB` 升级 Dexie v11（22 张表）并新增 `event_chain_suppressions`：`delete_chains` 删链后不会复活，归档不会生成平行链，`merge_chains` 仅在显式提供剔除字段时才移除节点。`batch_remove_nodes`、`delete_briefings`、排除式雷达消警、`currentFilterResolver.ts` 统一 `useCurrentFilter`，以及单一 `propose_workspace_preferences` 偏好路由共同完成本轮封板。打包产物为 `clever-inbox-v1.0.1.xpi`。

## v1.0.0 Delta / v1.0.0 增量说明

**v1.0.0 delta / v1.0.0 增量：** The Phase 5.14 official v1.0.0 seal turns briefings into a real-time streaming experience. `callStreamingTextLLM` sends explicit thinking-off parameters and memory-degrades a rejected field once after HTTP 400/422; briefings stream section by section with colored tag pills, and a mid-stream abort drops the draft, keeps the previous complete report, persists nothing, and never advances the everyday briefing checkpoint. `selectScopedData` / `applyIgnoreGateToReportParams` read only the `receivedAt` index range and reuse the same-turn selection; expired OTPs older than 30 minutes are filtered, and `prepareBriefingCompactPayload` trims items into `CompactItem` under a `32,000`-character direct budget with `2~3` concurrent shards for very large ranges, while `generate_custom_report` sizes from the trimmed payload. After a run reaches 100%, a transparent `FinalizingStage` sequence (`reconciling_chains` → `cleaning_tags` → `refreshing_views`) shows three-step progress, locks pause and stop as `Finalizing…`, and reuses one table snapshot. Packaging produces `clever-inbox-v1.0.0.xpi`; the source inventory is `docs/AI_REACHABILITY_REPORT.zh-CN.md`.

**v1.0.0 增量：** Phase 5.14 正式封板把简报升级为实时流式体验。`callStreamingTextLLM` 显式发送禁思参数，并在 HTTP 400/422 后对一次被拒字段做能力降级记忆；简报逐段流式渲染并同步着色标签，中途中断会丢弃草稿、保留上一份完整简报、不写库且不推进日常简报检查点。`selectScopedData` / `applyIgnoreGateToReportParams` 只按 `receivedAt` 索引范围直查并复用同轮选择；超过 30 分钟的过期验证码被过滤，`prepareBriefingCompactPayload` 把条目去噪为 `CompactItem` 并在 `32,000` 字符直出预算下裁剪，超大范围按 `2~3` 片并发浓缩，`generate_custom_report` 基于精简载荷估算。跑批到达 100% 后，透明的 `FinalizingStage` 序列（`reconciling_chains` → `cleaning_tags` → `refreshing_views`）展示三步进度、把暂停与停止锁定为「正在收尾保存…」，并复用单遍表快照。打包产物为 `clever-inbox-v1.0.0.xpi`；源码清点报告为 `docs/AI_REACHABILITY_REPORT.zh-CN.md`。

## v0.1.15 Delta / v0.1.15 增量说明

**v0.1.15 delta / v0.1.15 增量：** The Phase 5.13 ultimate throughput and data-safety engine hardens the whole pipeline. The rate governor deduplicates a same-generation 429 storm into one window shrink with a single half-open probe and trips a safe paused circuit after six consecutive zero-progress congestion epochs while keeping the checkpoint. Streaming uses three-tier TTFT, idle, and total timeouts plus `<= 4%` bounded hedging via `HedgeBudgetTracker` (`HEDGE_SETTLED`). Stage 1 packs light and heavy buckets under `<= 6,500` tokens with 3:1 WRR interleave; Stage 2 aggregates by `email.id` with an independent `slowThinkingLane`; `verifyEmailFactAnchors` adds a multilingual quantifier whitelist and exactly one targeted correction retry. `WriteBehindFlusher` commits atomic 32-mail/500ms micro-batches with in-transaction TOCTOU manual-lock protection; a 256-entry LRU dehydration cache and a 320-mail sliding window bound memory, and `workspaceLiveStore` suspends full-table scans during a run. Packaging produces `clever-inbox-v0.1.15.xpi`; the source inventory is `docs/AI_REACHABILITY_REPORT.zh-CN.md`.

**v0.1.15 增量：** Phase 5.13 终极吞吐与数据安全引擎加固了整条流水线。限流治理器把同世代 429 限流风暴去重为一次窗口收缩并以单次半开探测恢复，连续 6 个世代零进展后触发安全暂停熔断并保留断点。流式请求采用首字节、空闲与总时长三级超时，并通过 `HedgeBudgetTracker` 实施 `<= 4%` 有界对冲（`HEDGE_SETTLED`）。Stage 1 将轻重双桶在 `<= 6,500` 词元内装箱并按 3:1 交错；Stage 2 按 `email.id` 聚合并使用独立 `slowThinkingLane`；`verifyEmailFactAnchors` 新增多语种量词白名单与恰好一次定向纠偏重试。`WriteBehindFlusher` 以 32 封/500ms 原子微批提交，并在事务内防 TOCTOU 手动锁覆盖；256 条 LRU 脱水缓存与 320 封滑动窗口约束内存，`workspaceLiveStore` 在跑批期间挂起全表扫描。打包产物为 `clever-inbox-v0.1.15.xpi`；源码清点报告为 `docs/AI_REACHABILITY_REPORT.zh-CN.md`。

## v0.1.14 Delta / v0.1.14 增量说明

**v0.1.14 delta / v0.1.14 增量：** The Copilot registry grows to 19 tools (6 read-only + 13 propose-then-confirm). `propose_locked_edits` locks mail fields and project cells and keeps the current value on unlock; when a downstream step depends on it, the turn runs as `prerequisite_blocking` and continues after review, otherwise as `post_summary`, with review in-app, fullscreen, or in a standalone `dashboard.html?view=locked-edits-review` tab and a read-only `auto_approve_locked_edits` switch. `propose_email_governance`, `propose_project_manage`, `propose_workspace_preferences`, `read_workspace_maintenance`, and `propose_workspace_maintenance` add mail governance, full project lifecycle, transparent preferences, and diff-preview checkpoint restore. Dexie v10 adds `cleanup_recycle_snapshots` / `cleanup_recycle_chunks` so local cleanup and archive restore are 100% undoable and chat-rollbackable. Event-chain writes are fence-neutralized and atomic, every write tool has a hard cap, and copy-on-write repair snapshots, 500-row IndexedDB batching, and BBR window refill with 429 backoff harden performance. Packaging produces `clever-inbox-v0.1.14.xpi`; the source inventory is `docs/AI_REACHABILITY_REPORT.zh-CN.md`.

**v0.1.14 增量：** Copilot 注册表扩展为 19 个工具（6 个只读 + 13 个先预览后确认）。`propose_locked_edits` 锁定邮件字段与项目表格单元格，解锁时保留当前值；当下游步骤依赖锁变更时，该轮以 `prerequisite_blocking` 前置并在审核后接续，否则以 `post_summary` 收尾；审核可在应用内、全屏或独立 `dashboard.html?view=locked-edits-review` 标签页进行，`auto_approve_locked_edits` 为只读安全开关。`propose_email_governance`、`propose_project_manage`、`propose_workspace_preferences`、`read_workspace_maintenance` 与 `propose_workspace_maintenance` 新增邮件治理、项目全生命周期、透明偏好与带差异预览的存档恢复。Dexie v10 新增 `cleanup_recycle_snapshots` / `cleanup_recycle_chunks`，使本地清理与存档恢复 100% 可撤销、可对话回滚。事件链写侧净化并原子提交，所有写工具均设硬上限，CoW 修复快照、500 条分块 IndexedDB 批处理与 BBR 升降窗配合 429 回退共同加固性能。打包产物为 `clever-inbox-v0.1.14.xpi`；源码清点报告为 `docs/AI_REACHABILITY_REPORT.zh-CN.md`。

## v0.1.13 Delta / v0.1.13 增量说明

**v0.1.13 delta / v0.1.13 增量：** The pipeline gains a dual-mode maximum-throughput engine: zero-CoT parameters are injected per endpoint and a rejected field is stripped once on HTTP 400/422; Stage-1 system prompts stay byte-identical with single-flight canary warmup; `callStreamingNdjsonLLM` parses single-character-key NDJSON line by line; `verifyEmailFactAnchors` blocks numeric hallucinations and untranslated English with single-email isolation reruns; `emailDehydrator` pre-structures RFC 5322 headers, dehydrates off the main thread, and clones identical broadcast mail; `BbrConcurrencyPool` adapts concurrency while the optional `batchAcceleratorPool` stores up to two masked endpoints with one-way local keys; `reduceCandidateEventChains` merges synonymous chains under the 100-node cap; `WriteBehindFlusher` coalesces ~400ms commits under the run-epoch fence. Mode B `computeDualRepairSignatures` yields `stage1_sig`/`stage2_sig` for the three-tier audit funnel; `TaskAbortRegistry` aborts in-flight streams on pause in under ~50ms and commits each email atomically on resume. The Rules tag pool and matched mail and the Project event chains load incrementally on scroll. Packaging produces `clever-inbox-v0.1.13.xpi`; the source inventory is `docs/AI_REACHABILITY_REPORT.zh-CN.md`.

**v0.1.13 增量：** 流水线新增双模式极限吞吐引擎：按端点注入 Zero-CoT 参数，HTTP 400/422 时一次性剥离被拒字段；初筛系统提示词保持字节恒定并配合单飞金丝雀预热；`callStreamingNdjsonLLM` 逐行解析单字符键 NDJSON；`verifyEmailFactAnchors` 拦截数字幻觉与未翻译英文并支持单封隔离重跑；`emailDehydrator` 预构图 RFC 5322 头、在主线程外零损脱水并克隆相同广播邮件；`BbrConcurrencyPool` 自适应并发，可选 `batchAcceleratorPool` 保存至多两个密钥单向本地保存的掩码端点；`reduceCandidateEventChains` 在 100 节点上限内归并同义链；`WriteBehindFlusher` 在运行世代栅栏内约 400ms 合并刷盘。Mode B 的 `computeDualRepairSignatures` 产出 `stage1_sig`/`stage2_sig` 支撑三级查验漏斗；`TaskAbortRegistry` 在暂停时约 50ms 内中断在途流并整封原子落库。规则页标签池与匹配邮件、专项追踪事件链随滚动增量加载。打包产物为 `clever-inbox-v0.1.13.xpi`；源码清点报告为 `docs/AI_REACHABILITY_REPORT.zh-CN.md`。

### Carried over from v0.1.12 / 延续自 v0.1.12

**v0.1.12 delta / v0.1.12 增量：** In-place web-layout translation (`src/ui/services/htmlDomTranslation.ts`) keeps pictures, tables, styles, and anchor targets while replacing readable text and link labels, and treats malicious translated output as inert text. The detail toolbar keeps Original / Translated / Bilingual across Clean Layout, web layout, and plain text, with a target-language picker, cached reads, and Retranslate. Home fills the visible screen height, supports Pin to Top, bottom drag-to-stretch, and reset. The right summary pane folds to a 40px rail. Related Mail gains a read-only Event Chain tab. `MAX_EVENT_CHAIN_NODES = 100` is enforced across the live registry, reconciliation, manual nodes, binding, merging, chain creation, direct writes, and Copilot preflight with no dirty writes. Packaging produces `clever-inbox-v0.1.12.xpi`; the source inventory is `docs/AI_REACHABILITY_REPORT.zh-CN.md`.

**v0.1.12 增量：** 网页排版原位翻译（`src/ui/services/htmlDomTranslation.ts`）完整保留图片、表格、样式与链接目标，只替换可读文字与链接显示文字，并把恶意译文当作惰性纯文本处理。邮件详情顶栏在精简视图、网页排版与纯文本视图常驻「原文 / 译文 / 双语对照」，支持目标语言选择、本地缓存直出与重新翻译。首页铺满可视高度，支持置顶阅读、底部拖拽拉长与恢复屏幕高度。右侧摘要栏可收成 40px 窄侧轨。关联邮件新增只读事件链标签页。`MAX_EVENT_CHAIN_NODES = 100` 在实时注册表、对账、手动节点、绑定、合并、建链、直接写入与 Copilot 预检中强制执行，且零脏写。打包产物为 `clever-inbox-v0.1.12.xpi`；源码清点报告为 `docs/AI_REACHABILITY_REPORT.zh-CN.md`。

### Carried over from v0.1.11 / 延续自 v0.1.11

**v0.1.11 delta / v0.1.11 增量：** `FACTORY_PROMPT_VERSION = "2026.12.v4"` runs the refreshed factory migrate/banner/sync flow. Truncated micro-batch replies are salvaged into their valid prefix with the remainder re-driven, and single over-long emails are trimmed to a Markdown budget before retry. `LiveEventChainRegistry` converges chain creation through one writer with `org:topic` affinity locks and a noise gate. `runEpoch` bumps a generation per run so stale writes from an aborted run are discarded. `computeRepairPromptSignature` gives the pre-check one unified signature so compliant mail skips with zero requests. Stage 1 results stream into Stage 2 scheduling; the rate-limit cooldown is decoupled from the per-request timeout; `structuredCache` adds an LRU bound plus sliding-window backpressure. The DEV-only web harness (`scripts/viteHarnessPlugin.ts`, `scripts/harnessDataset.ts`, `src/ui/services/harness client module`) is eliminated from production via DCE. Packaging produces `clever-inbox-v0.1.11.xpi`.

### Carried over from v0.1.10 / 延续自 v0.1.10

**v0.1.10 delta / v0.1.10 增量：** `FACTORY_PROMPT_VERSION = "2026.12.v3"` and `PromptPolicyRecord.factoryVersion` drive `migratePromptPolicies()`, the `prompt-factory-update-banner`, and `syncOutdatedPromptPoliciesToDefault()`. Stage 1 emits `tags` and `needs_deep_extraction`; fast-tracked promos, settled receipts, expired codes, and routine notices commit with `ext.fast_tracked` and zero Stage 2 calls. `Tier2OutputSchema` accepts null event-chain fields and keeps a null stage null. `buildActiveEventChainsCatalog` ranks batch-relevant chains within 25 entries and under 800 tokens. The rate governor defaults to `turbo` (pacing 0, initial concurrency 6, max 8, unlimited RPM). Data Repair `hydrateDataRepairCheckpoint` never flips a running checkpoint to interrupted, so `DataRepairSection` remounts into live progress. Event chains support auto and update-only modes, strict chronological node ordering with distinct node titles, canonical institution clustering with a 60-day completed split, `EventChainManageModal`, `CreateChainFromEmailModal`, split, multi-source merge, junk cleanup, and full Copilot apply/undo. `InboxListPane` mounts 50 cards for 4,200+ messages and appends on scroll. Packaging produces `clever-inbox-v0.1.10.xpi`.

### Current Documentation / 当前文档

- Authoritative AI contract: [`docs/AI_INTERFACE_SPEC.md`](./docs/AI_INTERFACE_SPEC.md).
- Built-in manuals: `src/docs/MANUAL.zh-CN.md` and `src/docs/MANUAL.en-US.md`.
- Workspace design: `UI_SPEC.md`; core/UI contract: `UI_CONTRACT.md`; overview: `README.md` / `README.zh-CN.md`.
- Runtime tool registry: `src/ui/copilot/copilotToolSpecs.ts` (`COPILOT_TOOL_SPECS`).

### v0.1.1 → v1.0.4 Evolution / 演进

| Version | Scope / 范围 |
| --- | --- |
| v0.1.1 | Frozen core, six commands, eight slots, five secret-free exports, Thunderbird packaging. |
| v0.1.2 | Extended body store v2, compact semantic HTML, BLUF summaries, micro summaries, safer original-mail reading. |
| v0.1.3 | Four-stage cleanup, duplicate-prevention ledger, sync rewinds, Copilot cleanup, usage banner reset, cursor hardening. |
| v0.1.4 | Bilingual manual rewrite, repository docs refresh, `AI_INTERFACE_SPEC.md`, Copilot tool registry single source of truth, generated protocol, AI-spec retrieval, project-set table support, Tier 3 hygiene rules. |
| v0.1.5 | Phase 5.4.1: adaptive accent theme with eight presets, custom picker, contrast-safe hierarchy, and compact unified buttons. |
| v0.1.6 | Phase 5.5: dual-layer editable pipeline instructions with a locked safety envelope, Copilot prompt diagnosis/update and Data Repair tools, named checkpoints with LIFO chat-turn rollback, a 100-tag guardrail with tag hygiene, and smart layered Data Repair. |
| v0.1.7 | Phase 5.6: event timelines with offline progress and project colors, adaptive colored briefing tags with fixed prefixes, radar/translation polish, and Milestone 5 audit hardening across cleanup, rollback, backup, and Copilot output. |
| v0.1.8 | Phase 5.7: parallel data repair with a three-worker pool, deterministic pre-check skip, Dexie v9 persistent resume checkpoints, precise progress with a running-state control lock, transparent active models, fenced vision and briefing contexts, and the four-dimension v1.0 technical freeze audit. |
| v0.1.9 | Phase 5.8: dual-stage adaptive micro-batching with binary-split fallback, a proactive per-endpoint LLM rate governor with AIMD concurrency and Retry-After cooldown, a 180s heartbeat-driven watchdog, newest-first decoupled initial sync with hot-window finalization, and zero-loss checkpoint retention across pause, soft-cap, interruption and fatal auth/billing errors. |
| v0.1.10 | Phase 5.9: factory prompt migration and factory-update banner, Stage 1 fast-track with zero Stage 2 calls, contextual chain recall, turbo rate governor, live Data Repair remount, dual-mode event chains with manage/split/merge/clean and full Copilot undo, and 50-card incremental inbox rendering for large mailboxes. |
| v0.1.11 | Phase 5.10: prompt factory v4, truncation-salvage throughput and per-email Markdown budget trimming, single-writer `LiveEventChainRegistry` with `org:topic` affinity locks and noise gating, a `runEpoch` generation cancellation fence, unified `computeRepairPromptSignature` zero-request skips, Stage 1→Stage 2 streaming, decoupled cooldown/timeout, `structuredCache` LRU and sliding-window backpressure, and a DEV-only web harness with zero production DCE residue. |
| v0.1.12 | Phase 5.10.1: in-place web-layout translation, persistent Original / Translated / Bilingual detail toolbar, full-screen Home workspace with Pin to Top and drag-to-stretch, collapsible right summary rail, read-only Event Chain tab, and the `MAX_EVENT_CHAIN_NODES = 100` hard limit across live updates, reconciliation, service writes, and Copilot proposals. |
| v0.1.13 | Phase 5.11: dual-mode maximum-throughput engine (zero-CoT injection, byte-identical prefix cache with single-flight canary warmup, line-by-line streaming NDJSON), sub-ms fact anchors with single-email isolation, RFC 5322 pre-structuring with zero-loss dehydration and broadcast clone, BBR adaptive concurrency and an optional masked accelerator pool, lock-free Map-Reduce chains, ~400ms write-behind flush, Mode B `stage1_sig`/`stage2_sig` three-tier audit funnel, `<50ms` `TaskAbortRegistry` hard-interrupt pause with atomic commit, and incremental scroll loading for Rules tags and project chains. |
| v0.1.14 | Phase 5.12: 19 Copilot tools, the locked-modification workflow with in-app/fullscreen/standalone review, Dexie v10 reversible cleanup snapshots, mail governance, project lifecycle management, transparent preferences, maintenance with diff-preview restore, event-chain write fencing with atomic commit, hard write limits, CoW repair snapshots, 500-row IDB batching, and BBR refill with 429 backoff. |
| v0.1.15 | Phase 5.13: same-generation 429 dedup with a 6-epoch zero-progress safe-pause circuit, three-tier streaming timeouts with `<= 4%` bounded hedging, Stage 1 dual-bucket `<= 6,500`-token packing with 3:1 WRR, Stage 2 `email.id` aggregation with a slow thinking lane, multilingual quantifier fact anchors with one correction retry, atomic 32-mail/500ms write-behind with TOCTOU-safe manual locks, a 320-mail sliding window, a 256-entry LRU cache, and quiet scans. |
| v1.0.0 | Phase 5.14: real-time SSE streaming briefings with explicit thinking-off and a 400/422 capability-degrade memory, an atomic mid-stream abort without persisting a partial report or advancing the checkpoint, indexed `receivedAt` reads with same-turn reuse, expired-OTP filtering and a `CompactItem` payload with a `32,000`-char direct budget and `2~3` shards, Copilot sizing from the trimmed payload, and a three-stage `FinalizingStage` finish with locked mis-click protection. Packaging produces `clever-inbox-v1.0.0.xpi`. || v1.0.0 | Phase 5.14: real-time SSE streaming briefings with explicit thinking-off and a 400/422 capability-degrade memory, an atomic mid-stream abort without persisting a partial report or advancing the checkpoint, indexed `receivedAt` reads with same-turn reuse, expired-OTP filtering and a `CompactItem` payload with a `32,000`-char direct budget and `2~3` shards, Copilot sizing from the trimmed payload, and a three-stage `FinalizingStage` finish with locked mis-click protection. Packaging produces `clever-inbox-v1.0.0.xpi`. |
| v1.0.1 | Phase 5.15: 20 Copilot tools (7 read-only + 13 propose-then-confirm); native `tools` with 400/422/501 JSON fallback; mixed-protocol rescue parsing and `sanitizeCopilotDisplayReply`; 880-token live digest; Dexie v11 `event_chain_suppressions`; `delete_chains` / `batch_remove_nodes`; `delete_briefings`; `read_radar`; unified `useCurrentFilter` and workspace preferences; `clever-inbox-v1.0.1.xpi`. |
| v1.0.3 | Phase 5.17: Thunderbird account read fallback with `SyncScopeModal` loading/error states; physical scroll-gesture pinning; truncation-safe `delete_chains` auto-expansion with 80/105 progress and full undo; `read_event_chains` `limit: 200` with a warning; one-fetch model-not-found diagnostics with slot/model and settings/retry; failed apply/undo retry cards; manual-override checkpoints; fused orphan healing; default disabled thinking; `clever-inbox-v1.0.3.xpi`. |
| v1.0.2 | Phase 5.16: unified foreign-key validation with same-turn self-heal, startup orphan self-heal, 5000-chain deletion with inactivity filters, incremental `patch_table` with `lockedCells` protection, `radarScope` switching, first-line `Summary:` metadata, Dexie v12 (25 tables) with `chat_sessions` / `tracked_projects` / `manual_overrides` and a zero-`clear()` Scoped Inverse Delta, transparent stage/error/scroll/confirmation/undo UX, and `clever-inbox-v1.0.2.xpi`. |
| v1.0.6 | Phase 5.20: Dexie v13 with 26 tables and `sync_coverage`; `computeUncoveredSyncWindows` 120,000 ms gap planning with zero `emails.toArray` on repeat syncs; `raceWebExtCall` hard timeouts and `needsBodyRefetch` degradation/upgrade; in-place `radarAcknowledged` and manual summary lock preservation; static onboarding hint and unsynced-account detection; pure-ASCII `manifest.json`; packaging `clever-inbox-v1.0.6.xpi`. |
| v1.0.5 | Phase 5.19: whole-library bulk filters via `serverBulkQueryEngine.ts`; `hasNarrowingUiFilter()` empty-filter circuit breaker with `NO_ACTIVE_UI_FILTER`; anti-truncation expansion; `restoreAllIgnored` / `restoreAllAcknowledged`; paged `search_local_emails` (50/200) and `read_radar` (100/300) with facets; zero-bloat radar acknowledgement, "Acknowledge >6m (N)" with 8-second undo, and `radarAckDelta`; checkpoint file export/import with model keys stripped; packaging `clever-inbox-v1.0.5.xpi`. |
| v1.0.4 | Phase 5.18: write-after orceRefreshWorkspace() refresh and a local-only top-bar Refresh button; `ci_workspace_mutation_bus` cross-tab bus with `broadcast: false` remote handling and no loop; dynamic high-priority radar with 1-4 responsive columns, drag-to-grow rows, and a 148px reset; `currentlyDisplayedRadarIds` and `radarScope: "displayed"` locking visible cards; full `acknowledgeItemIds` / `acknowledgeEmailIds` scope switching that preserves lists above 60 items; same-mail multi-item precision exclusions; live-query recovery and post-deletion selection pruning; `clever-inbox-v1.0.4.xpi`. |

### Current Source Tree / 当前源码目录树

```text
clever-inbox/
├── docs/AI_INTERFACE_SPEC.md
├── public/manifest.json
├── scripts/{smoke.ts,package-xpi.mjs}
├── src/
│   ├── background/index.ts
│   ├── core/{cleaner,engine,exporter,llmClient,microBatchPrompts,namedKeys,patcher,prompts,runner,runnerState,scopeFilter,store,tagHygiene,verifier}.ts
│   ├── docs/{MANUAL.en-US.md,MANUAL.zh-CN.md,index.ts}
│   ├── i18n/{index.ts,ui.ts,uiShell*,uiSettings*,uiWorkspace*,uiCopilot*,locales/*}
│   ├── presets/defaultRules.ts
│   ├── types/{adapter,config,email,i18n}.ts
│   └── ui/
│       ├── App.tsx, main.tsx, bootstrap.tsx, styles.css
│       ├── components/   # panes, reading views, drawers, onboarding, settings, prompt/checkpoint/repair editors, EventChainManageModal, CreateChainFromEmailModal, ActionFeedbackOverlay
│       ├── copilot/      # sidebar, tool specs, context, runner, apply/undo, confirm card, entity resolver
│       ├── pages/        # home, rules, projects, data center, settings
│       ├── services/     # pipeline bridge, micro-batch prompt enrichment, rate governor, checkpoints, chat deltas, data repair, search, exports, orphan self-heal, serverBulkQueryEngine, checkpoint file I/O
│       └── state/        # ui, chat, memory, project, token, manual override, workspaceLiveStore
└── tests/                # core, pipeline, cleanup, packaging, UI, Copilot, phase516 domain audit and live gate, phase518 full refresh and dynamic radar, phase519 bulk filter/radar/checkpoint I/O
```

### Carbon Visual Tokens / Carbon 视觉 Token

| Token | Light | Carbon dark |
| --- | --- | --- |
| Canvas | `#FFFFFF` | `#171717` |
| Raised surface | `#FAFAFA` | `#1F1F1F` |
| Hairline border | `#E5E5E5` | `#2E2E2E` |
| Primary text | `#171717` | `#F5F5F5` |
| Muted text | `#737373` | `#A3A3A3` |
| Accent | `#171717` | `#F5F5F5` |

Radius `0–4px`, 1px hairlines, monochrome base, semantic color only for verified/mismatch/urgent. Appearance: Light, Carbon dark, Follow System (`Ctrl/Cmd + Shift + L`). Layout: collapsible left rail, top status/sync bar, central workspace, collapsible right Copilot, resizable panes, adjustable Today Briefing, split mail detail.

### Recent Runtime Surfaces / 近期运行时接口面

- `src/ui/copilot/copilotToolSpecs.ts` — `COPILOT_TOOL_SPECS`, thirteen tools, single source of truth.
- `buildToolProtocolSection()` — generated system-prompt tool list.
- `read_manual` — optional `source: "manual" | "ai_spec"`.
- `organize_project_table` — optional `setName`.
- `CleverInboxBodyDB` — schema-v2 extended body store.
- Ignore gate — `manual_email`, `manual_item`, `blocked_sender`, `deterministic_rule`, `ignored_project`, `ignored_project_set`, `before_account_min_date`.
- Cleanup — two local databases only; original mail is never modified.
- `prompt_policies` — `PromptPolicyRecord` per stage, editable directive with a locked protocol envelope; `promptPolicyStore.ts`; `ci.bootstrapPrompt` folded into the pipeline; Vision fixed.
- `checkpoints` / `chat_deltas` — named global checkpoints (max 50) with diff preview, and LIFO per-turn rollback of prompts, rules, memory, projects, account dates, reports, and extraction snapshots.
- `tagHygiene.ts` — `MAX_TAGS_PER_EMAIL = 25` default ceiling (configurable 10..60), `MAX_AI_TAGS_PER_RUN = 10`, `MAX_TAG_LENGTH = 64`, tag sanitizer, and `inspectAndCleanStoreTags` orphan/dirty cleanup.
- `dataRepairEngine.ts` — `data_repair` slot, `smart_layered_audit` vs `full_reclean`, stop-keeps-work, and the invariant that `store.reports` is never modified.
- `event_chains` / `event_nodes` — project-linked progress timelines, standalone offline nodes, status badges, 14-day inactivity, and serialized reconciliation; chat rollback now captures them.
- `email_translations` — cleaned-view translation cache with the `email_translate` slot and chat/tier1 fallbacks.
- **Storage.** The main `CleverInboxDB` has migrated losslessly through Dexie v12 to **25 tables**, including `chat_delta_chunks`, `event_chains`, `event_nodes`, `email_translations`, `repair_checkpoints`, `cleanup_recycle_snapshots` / `cleanup_recycle_chunks`, `event_chain_suppressions`, and the v1.0.2 `chat_sessions` / `tracked_projects` / `manual_overrides`; the extended body store `CleverInboxBodyDB` stays at schema v2. Data-repair runs persist to `repair_checkpoints` (primary key `"active"`) so interrupted work resumes exactly where it stopped.
- Copilot context — selected-message diagnostics plus workspace snapshot in `buildCopilotContext`; `read_pipeline_prompts`, `propose_prompt_update`, and `propose_data_repair` tools.

---

# Clever Inbox — Core Handover / 核心交接文档

> **Status / 状态:** Phase 1–3 complete; Phase 3.5 security/stability hardening complete. This document is prepared for the technical freeze and describes the code as it exists after 2026-12-03 Phase 3.5.
> **阶段 1–3 已完成；Phase 3.5 安全与稳定性加固已完成。本文档为技术冻结准备，描述 2026-12-03 Phase 3.5 之后的代码现状。**
>
> **Audience / 读者:** future maintainers, UI implementers, and AI coding agents.
> **未来维护者、UI 实现者与 AI 编码代理。**
>
> **Related docs / 相关文档:** `SPEC.md` (original specification; §9 addendum supersedes earlier sections), `README.md` / `README.zh-CN.md` (overview), `UI_CONTRACT.md` (v2 UI contract).
> `SPEC.md`（原始规范；第 9 节补充规范覆盖前文）、`README.md` / `README.zh-CN.md`（概览）、`UI_CONTRACT.md`（v2 UI 契约）。

---

## 0. Freeze Declaration / 冻结声明

**EN:** Treat the following as immutable unless the project owner explicitly reopens the freeze: `src/types/*`, the six-command `CoreEngineAPI`, the three-method `MailAdapter`, the Dexie table schema/indexes, and the existing `I18nKey` set. Phase 3.5 was an explicitly authorized exception that extended `EmailCursor`, `StoredEmail`, `StoredReport`, `CoreEngineDeps`, and `LLMClientOptions`; those changes are now part of the freeze candidate. The current verification gates all pass: `npm run typecheck`, `npm test` (10 files / 76 tests), `npm run build`, and `npm run smoke`. Do not "clean up" frozen signatures during a bug fix; add a new API surface or a versioned migration instead.

**ZH:** 除非项目所有者明确解除冻结，否则以下内容视为不可变：`src/types/*`、六命令 `CoreEngineAPI`、三方法 `MailAdapter`、Dexie 表结构与索引，以及现有 `I18nKey` 集合。Phase 3.5 是经明确授权的例外，扩展了 `EmailCursor`、`StoredEmail`、`StoredReport`、`CoreEngineDeps` 与 `LLMClientOptions`；这些改动现已纳入冻结候选。当前所有验收门禁均通过：`npm run typecheck`、`npm test`（10 个文件 / 76 个测试）、`npm run build`、`npm run smoke`。修复缺陷时不要顺手“整理”冻结签名；应新增 API 或使用带版本号的迁移。

**Repository state / 仓库状态:** at the time of writing, only `SPEC.md` is committed to Git; the implementation files are untracked. If this is the intended freeze point, commit and tag the tree before distribution.
**编写本文时，Git 中只提交了 `SPEC.md`，实现文件尚未跟踪。若这就是预期冻结点，分发前应先提交并打标签。**

**Naming / 命名:** use **Clever Inbox / 智件箱**, DB name **`CleverInboxDB`**, extension id **`clever-inbox@local.extension`**, package name **`clever-inbox`**. `SPEC.md` still says "MailPulse" in a few places; that is historical and must not be reintroduced into code or docs.
**统一使用 **Clever Inbox / 智件箱**、数据库名 **`CleverInboxDB`**、扩展 ID **`clever-inbox@local.extension`**、包名 **`clever-inbox`**。`SPEC.md` 中仍有个别 "MailPulse" 字样，属于历史名称，不得重新引入代码或文档。**

---

## 1. What This Project Is / 项目定位

**EN:** A purely local, zero-server, BYOK (Bring Your Own Key), schema-driven AI email intelligence **core** for Thunderbird 128+ (Manifest V3). Every email is fetched, sanitized, cleaned, classified, and extracted on the local machine. Model calls go directly from the extension to user-configured OpenAI-compatible endpoints. There is no backend, no telemetry, and no cloud database. This milestone deliberately excludes UI: no React/Vue/Tailwind and no `src/ui/`.

**ZH:** 面向 Thunderbird 128+（Manifest V3）的纯本地、零后端、BYOK（自带 API Key）、Schema 驱动的 AI 邮件智能**核心**。所有邮件均在本机完成获取、消毒、清洗、分类与抽取。模型请求由扩展直接发往用户配置的 OpenAI 兼容端点。没有自建后端、没有遥测、没有云数据库。本里程碑刻意不包含 UI：不引入 React/Vue/Tailwind，也不实现 `src/ui/`。

**Pipeline in one line / 一句话流水线:**

```mermaid
flowchart LR
  A[ThunderbirdAdapter / MockAdapter] --> B[cleanEmail]
  B --> C[StoredEmail + cleanMarkdown + linkMap]
  C --> D[runQueue: concurrency 3]
  D --> E[Tier 1 router]
  E --> F{special route?}
  F -->|OTP| G[fast-track item]
  F -->|image_only| H[vision or placeholder]
  F -->|normal| I[Tier 2 extraction]
  I --> J[ExtractedItem + verifyMap]
  G --> K[(IndexedDB)]
  H --> K
  J --> K
  K --> L[generateReport: Tier 3]
  K --> M[exportData: 5 formats]
  N[buildExternalAIPack] --> O[external AI]
  O --> P[previewPatch / applyPatch]
  P --> Q[(config + config_history)]
```

---

## 2. Architecture Map / 架构地图

| Path / 路径 | Role / 职责 | Key exports / 关键导出 | LOC |
| --- | --- | --- | ---: |
| `src/types/adapter.ts` | Mail platform contract / 邮件平台契约 | `MailAdapter`, `EmailMeta`, `RawEmail`, `EmailCursor` | 46 |
| `src/types/config.ts` | Zod config schemas / 配置 Schema | `RulesConfigSchema`, `ConfigPatchSchema`, `ModelSlotConfigSchema`, 8 `SlotName`s | 130 |
| `src/types/email.ts` | Stored data + frozen facade / 存储数据与门面 | `CoreEngineAPI`, `StoredEmail`, `ExtractedItem`, `StoredReport` | 157 |
| `src/types/i18n.ts` | Closed i18n key dictionary / 封闭多语言键 | `I18nKey`, `I18nDictionary`, `LocalizedText` | 49 |
| `src/core/cleaner.ts` | Deterministic HTML → Markdown + LINK map + OTP/image detection | `cleanEmail`, `computeEmailId`, `isSenderBlocked` | 234 |
| `src/core/verifier.ts` | Hard-fact verification + link restoration | `verifyFields`, `verifyAndRestoreExtraction`, `restoreUrlToken` | 127 |
| `src/core/store.ts` | Dexie DB + 8 slots + snapshots + purge | `CleverInboxStore`, `MAX_CONFIG_SNAPSHOTS` | 235 |
| `src/core/patcher.ts` | Patch validation/diff/apply + external AI pack | `buildExternalAIPack`, `validateAndDiffPatch`, `applyPatch` | 245 |
| `src/core/llmClient.ts` | OpenAI-compatible fetch + timeout/abort + dirty JSON recovery | `callTextLLM`, `callStructuredLLM`, `LLMTimeoutError`, `extractDirtyJson` | 248 |
| `src/core/prompts.ts` | Tier 1/2/3/Vision prompts + schemas | `Tier1OutputSchema`, `buildTier2Messages`, etc. | 154 |
| `src/core/runner.ts` | Queue, status machine, tier routing, reports | `runSyncNew`, `runRerunAI`, `runGenerateReport` | 249 |
| `src/core/runnerState.ts` | Rerun snapshots + vision prompt projection + failure settlement | `RerunSnapshot`, `withVision`, `markFailure` | 26 |
| `src/core/scopeFilter.ts` | Time/filter scoping + checkpoint eligibility + engine error type | `selectScopedData`, `advancesGlobalCheckpoint`, `CoreEngineError` | 110 |
| `src/core/exporter.ts` | 5-mode secret-free export | `exportData` | 162 |
| `src/core/engine.ts` | Frozen facade + read queries | `createCoreEngine`, `createCoreQueries` | 91 |
| `src/adapters/thunderbird.ts` | Production adapter | `ThunderbirdAdapter`, `ThunderbirdMessenger` | 225 |
| `src/adapters/mock.ts` | Deterministic test adapter | `MockAdapter`, `DEFAULT_MOCK_EMAILS` | 105 |
| `src/adapters/mock.ts` | 6 fixture emails (duplicated HTML) | `DEFAULT_MOCK_EMAILS` | 117 |
| `src/i18n/index.ts` | Locale registry + `t()` | `t`, `registerLocale`, `resolveLocale` | 110 |
| `src/presets/defaultRules.ts` | 4 localized preset rules | `getPresetRules`, `createDefaultConfig` | 173 |
| `src/background/index.ts` | Minimal MV3 entry point | constructs `store`, `adapter`, `engine`, `queries` | 35 |
| `src/index.ts` | Clean barrel export | all public core surface | 52 |

**EN:** `src/core` currently totals 1,881 LOC across 11 files. The original SPEC's "~600–800 LOC" line is a soft guideline. Files are now split by module responsibility and cohesion, with no hard per-file line-count ceiling: break up god files that couple many responsibilities, but never fragment a cohesive module just to hit a line target. See finding G3.

**ZH:** `src/core` 目前 11 个文件共 1,881 行。原 SPEC 的“约 600–800 行”是软性指引。文件现在按模块职责与内聚性自然划分，不设硬性行数上限：拆分多职责强耦合的上帝文件，但严禁为了凑行数强行拆碎高内聚模块。参见问题 G3。

---

## 3. Frozen Contracts / 冻结契约

### 3.1 `CoreEngineAPI` — six state-changing commands / 六个状态变更命令

**EN:** `createCoreEngine(deps)` returns a frozen object with exactly these six keys. `CoreEngineDeps` is `{ store, adapter, llmOptions?, initialLocale? }`; `initialLocale` only affects first-run preset localization. UI must not mutate state through any other path (except the explicitly allowed store maintenance methods and `adapter.openInClient`).

**ZH:** `createCoreEngine(deps)` 返回一个冻结对象，严格只含以下六个键。`CoreEngineDeps` 为 `{ store, adapter, llmOptions?, initialLocale? }`；`initialLocale` 仅影响首次运行的预设本地化。UI 不得通过其他路径改动状态（明确允许的 store 维护方法与 `adapter.openInClient` 除外）。

```ts
interface CoreEngineAPI {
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
}
```

### 3.2 `CoreReadQueries` — UI read path / UI 读取路径

**EN:** `createCoreQueries(store)` returns a frozen object with eight read helpers: `getConfig`, `listSnapshots`, `listMaskedSlots`, `listEmails`, `listItems`, `listReports`, `previewPatch`, `buildAIPack`. `previewPatch` never writes; it returns `{ patch, diffs, previewConfig }`.

**ZH:** `createCoreQueries(store)` 返回冻结对象，含八个只读辅助方法：`getConfig`、`listSnapshots`、`listMaskedSlots`、`listEmails`、`listItems`、`listReports`、`previewPatch`、`buildAIPack`。`previewPatch` 只计算不写入，返回 `{ patch, diffs, previewConfig }`。

### 3.3 `MailAdapter` — exactly three methods / 严格三个方法

```ts
interface MailAdapter {
  listNew(cursors: EmailCursor[], limitPerAccount?: number): Promise<EmailMeta[]>;
  getRaw(messageId: string): Promise<RawEmail>;
  openInClient(messageId: string): Promise<void>;
}
```

**EN:** `EmailCursor` is `{ accountId, folderId?, folderName?, lastTimestamp }`; Phase 3.5 added per-folder cursors. `folderId` is the stable Thunderbird folder id, `folderName` supports legacy rows, and adapters select emails with `receivedAt >= lastTimestamp` so `computeEmailId` deduplication handles the boundary. There is no UIDVALIDITY and no deletion/tombstone channel. `openInClient` is not exposed on `CoreEngineAPI`; the UI calls it on the adapter directly and must pass `email.platformMessageId`.

**ZH:** `EmailCursor` 为 `{ accountId, folderId?, folderName?, lastTimestamp }`；Phase 3.5 增加了文件夹级游标。`folderId` 是稳定的 Thunderbird 文件夹 ID，`folderName` 兼容旧数据；适配器用 `receivedAt >= lastTimestamp` 选取邮件，边界重复由 `computeEmailId` 去重处理。没有 UIDVALIDITY，也没有删除/墓碑通道。`openInClient` 不在 `CoreEngineAPI` 上；UI 直接调用适配器，并应传入 `email.platformMessageId`。

### 3.4 Store maintenance / 存储维护方法

**EN:** Allowed UI mutations outside the six commands, per `UI_CONTRACT.md`: `store.saveSecret`, `store.deleteSecret`, `store.rollbackToSnapshot`, `store.purgeByFilter`, plus `adapter.openInClient` for navigation. Reads must use `CoreReadQueries`; direct Dexie table access is forbidden by contract.

**ZH:** 按 `UI_CONTRACT.md`，六命令之外允许 UI 调用的变更方法为：`store.saveSecret`、`store.deleteSecret`、`store.rollbackToSnapshot`、`store.purgeByFilter`，以及用于导航的 `adapter.openInClient`。读取必须走 `CoreReadQueries`；契约禁止直接操作 Dexie 表。

### 3.5 Type and schema freeze / 类型与 Schema 冻结

**EN:** `RulesConfig.schema_version` is the literal `1`. `Rule.color?: string` and the 8 `SlotName`s are authorized extensions beyond the early SPEC text. Do not add fields without a new schema version or an explicit owner decision. Zod `.parse()` is the validation boundary for writes; `.getConfig()` currently trusts stored rows without re-parsing.

**ZH:** `RulesConfig.schema_version` 固定为字面量 `1`。`Rule.color?: string` 与 8 个 `SlotName` 是早期 SPEC 之外经授权的扩展。新增字段必须伴随新的 Schema 版本或所有者明确决定。写入边界使用 Zod `.parse()`；当前 `.getConfig()` 读取时不会重新解析已存配置。

### 3.6 i18n keys / 多语言键

**EN:** `I18nKey` is a closed union derived from `I18nDictionary`. The core emits keys (`noticeKey`, `labelKey`, `errorKey`) and stores them; the UI resolves them with `t(ui_locale, key, params)`. Built-in locales are `en-US` and `zh-CN`; missing keys fall back to `en-US`. `registerLocale` is in-memory only and must be called on every startup for custom locales.

**ZH:** `I18nKey` 是由 `I18nDictionary` 派生的封闭联合类型。核心输出并存储键（`noticeKey`、`labelKey`、`errorKey`），UI 用 `t(ui_locale, key, params)` 解析。内置语言为 `en-US` 与 `zh-CN`；缺失键回退到 `en-US`。`registerLocale` 仅作用于内存，自定义语言必须在每次启动时重新注册。

### 3.7 Eight model slots / 八个模型槽位

**EN:** `tier1`, `tier2`, `tier3`, `vision`, `table_organize`, `rule_plan`, `config_optimize`, `chat`. `tier1` is primary. Any non-`tier1` slot with `usePrimarySlot: true` inherits `baseUrl` + `apiKey` from `tier1`; its own non-empty `model` wins, otherwise `tier1.model` is used. If the slot row is missing, `resolveRequiredSlot(..., allowPrimaryFallback=true)` also falls back to `tier1`.

**ZH:** `tier1`、`tier2`、`tier3`、`vision`、`table_organize`、`rule_plan`、`config_optimize`、`chat`。`tier1` 为主槽位。任意非 `tier1` 槽位设置 `usePrimarySlot: true` 时，从 `tier1` 继承 `baseUrl` + `apiKey`；自身非空 `model` 优先，否则使用 `tier1.model`。若槽位行缺失，`resolveRequiredSlot(..., allowPrimaryFallback=true)` 也会回退到 `tier1`。

---

## 4. Data Model / 数据模型

### 4.1 IndexedDB tables / IndexedDB 表

Database: **`CleverInboxDB`**, Dexie version **1**.

| Table / 表 | Primary key & indexes / 主键与索引 | Holds / 内容 |
| --- | --- | --- |
| `secrets` | `&slot` | `ModelSlotConfig` per slot. **Never exported, never snapshotted, never logged.** / 每个槽位的 `ModelSlotConfig`。**绝不导出、不快照、不记录日志。** |
| `emails` | `&id, accountId, receivedAt, status, syncBatchId` | Cleaned email cache + status machine. / 清洗后的邮件缓存与状态机。 |
| `items` | `&id, emailId, ruleId, syncBatchId, receivedAt, importanceScore` | Atomic extracted items. / 原子抽取条目。 |
| `reports` | `&id, createdAt, batchId` | Tier 3 Markdown reports. / Tier 3 Markdown 报告。 |
| `config` | `&key` | Single active row, `key: "active"`. / 单行生效配置，`key: "active"`。 |
| `config_history` | `++id, createdAt` | Rolling config snapshots, max **10**. / 滚动配置快照，最多 **10** 个。 |

### 4.2 `StoredEmail` / 存储邮件

**EN:** `StoredEmail = EmailMeta + cleanMarkdown + rawPlainText + linkMap + attachments + inlineImageCount + largeImages + specialType + otpCode? + otpSentence? + visionTranscription? + status + syncBatchId + isIgnored + errorCode? + errorMsg?`. `status` is `fetched → tier1_done → tier2_done`, with `failed` for a Tier 1/non-checkpoint failure. A Tier 2 failure keeps `status: tier1_done` and sets `errorCode`/`errorMsg`; such rows require explicit `rerunAI`. `specialType` is `normal | otp_fasttrack | image_only`. Blocked senders are stored with `isIgnored: true` and `status: tier2_done`, with their items deleted. `otpCode`/`otpSentence` are cleaner output persisted for the runner; `visionTranscription` is stored separately from `cleanMarkdown`/`rawPlainText`.

**ZH:** `StoredEmail = EmailMeta + cleanMarkdown + rawPlainText + linkMap + attachments + inlineImageCount + largeImages + specialType + otpCode? + otpSentence? + visionTranscription? + status + syncBatchId + isIgnored + errorCode? + errorMsg?`。`status` 为 `fetched → tier1_done → tier2_done`；Tier 1/非检查点失败用 `failed`。Tier 2 失败保留 `status: tier1_done` 并写入 `errorCode`/`errorMsg`；此类行必须显式调用 `rerunAI`。`specialType` 为 `normal | otp_fasttrack | image_only`。被屏蔽发件人以 `isIgnored: true`、`status: tier2_done` 存储，并删除其条目。`otpCode`/`otpSentence` 是清洗器输出并持久化给 runner；`visionTranscription` 与 `cleanMarkdown`/`rawPlainText` 分开存储。

**Status transitions / 状态迁移:**

```text
new meta ──► fetched ──Tier1──► tier1_done ──Tier2──► tier2_done
                  │                  │
                  ├─ blocked ────────┴────────────► tier2_done + isIgnored
                  ├─ OTP fast-track ──────────────► tier2_done
                  ├─ image_only (vision off) ─────► tier2_done
                  ├─ Tier 2 error ────────────────► tier1_done + errorCode/errorMsg
                  └─ Tier 1/non-checkpoint error ─► failed + errorCode/errorMsg
```

### 4.3 `ExtractedItem` / 抽取条目

**EN:** `id` is `${emailId}::${suffix}`. `ruleId` is nullable. `fields` is a free-form record keyed by custom-field keys; `verifyMap` holds `verified | mismatch | skipped` per field. `noticeKey` is an `I18nKey`. `ext` is the forward-compatible escape hatch; the runner stores pending Tier 1 events as `ext.tier1Pending = true` and `ext.event`, and `selectScopedData` hides those rows until Tier 2 replaces them. `isIgnored` is per item; `isParseFallback` marks the safe fallback item.

**ZH:** `id` 为 `${emailId}::${suffix}`。`ruleId` 可为空。`fields` 以自定义字段 key 为键的自由记录；`verifyMap` 保存每个字段的 `verified | mismatch | skipped`。`noticeKey` 是 `I18nKey`。`ext` 是向前兼容的逃生舱；runner 把待处理的 Tier 1 事件存为 `ext.tier1Pending = true` 与 `ext.event`，`selectScopedData` 在 Tier 2 替换前隐藏这些行。`isIgnored` 按条目生效；`isParseFallback` 标记安全兜底条目。

### 4.4 `StoredReport` / 存储报告

**EN:** Holds `markdown`, `coveredFromTs`, `coveredToTs`, `itemIds`, `outputLanguage`, optional `truncatedCount`, `deltaSummary`, and `checkpointEligible`. Reports are **snapshots**, not live views: `itemIds` can become stale or dangling after `rerunAI` or `purgeByFilter`. Exporting a report uses its stored Markdown only. `checkpointEligible: false` marks a filtered or batch report that must never advance the global `since_last_report` cursor; missing means legacy eligible.

**ZH:** 保存 `markdown`、`coveredFromTs`、`coveredToTs`、`itemIds`、`outputLanguage`，可选 `truncatedCount`、`deltaSummary` 与 `checkpointEligible`。报告是**快照**而非实时视图：`rerunAI` 或 `purgeByFilter` 之后，`itemIds` 可能过期或悬空。导出报告只使用已存的 Markdown。`checkpointEligible: false` 标记带过滤条件或批次报告，绝不推进全局 `since_last_report` 游标；缺失表示旧版可用检查点。

### 4.5 Deterministic IDs / 确定性 ID

**EN:** `computeEmailId` returns `${accountId}::${trimmedHeaderMessageId}` when a header id exists; otherwise `${accountId}::sha256:${hex}` over `accountId + "\n" + sender + "\n" + receivedAt + "\n" + subject`. Thunderbird's volatile numeric id is stored separately as `platformMessageId`. The runner recomputes the id from `EmailMeta`; it does **not** trust `EmailMeta.id` supplied by the adapter.

**ZH:** `computeEmailId` 在存在 header id 时返回 `${accountId}::${trimmedHeaderMessageId}`；否则对 `accountId + "\n" + sender + "\n" + receivedAt + "\n" + subject` 做 SHA-256，返回 `${accountId}::sha256:${hex}`。Thunderbird 的易变数字 ID 单独存为 `platformMessageId`。runner 会从 `EmailMeta` 重新计算 ID，**不信任**适配器返回的 `EmailMeta.id`。

### 4.6 `ext` and forward compatibility / `ext` 与向前兼容

**EN:** `ext` is the only sanctioned place for internal runner state and future non-breaking metadata. Do not add ad-hoc top-level fields to `ExtractedItem` without a type change. `tier1Pending` rows must never leak into reports/exports.

**ZH:** `ext` 是唯一允许存放 runner 内部状态与未来非破坏性元数据的位置。未经类型变更，不要给 `ExtractedItem` 增加临时顶层字段。`tier1Pending` 行绝不能泄漏到报告或导出。

---

## 5. Data Rules & Invariants / 数据规则与不变量

### 5.1 Secret isolation / 密钥隔离

- **EN:** Only `src/core/store.ts` touches the `secrets` table. `runner.ts` reaches it only through `resolveSlotConfig`. Snapshots, `buildExternalAIPack`, all five exports, and report prompts never read `secrets`. `buildExternalAIPack` re-parses with `RulesConfigSchema`, which strips rogue runtime properties (tested with a canary).
- **ZH:** 只有 `src/core/store.ts` 直接操作 `secrets` 表。`runner.ts` 仅通过 `resolveSlotConfig` 访问。快照、`buildExternalAIPack`、五种导出与报告提示词都不读取 `secrets`。`buildExternalAIPack` 会用 `RulesConfigSchema` 重新解析，剥离运行时注入的非法属性（已用 canary 测试）。

- **EN:** Secrets are stored **unencrypted** in IndexedDB. Isolation is logical (separate table + no export path), not cryptographic. Anyone with access to the Thunderbird profile can read them. There is no OS keychain integration.
- **ZH:** 密钥以**明文**存储在 IndexedDB 中。隔离是逻辑层面的（独立表 + 无导出路径），不是加密的。任何能访问 Thunderbird 配置文件的人都能读取。没有操作系统钥匙串集成。

- **EN:** `src/index.ts` exports `CleverInboxStore`, which exposes the `secrets` table and `getSecret`/`resolveSlotConfig`. `UI_CONTRACT.md` forbids UI use, but nothing enforces it. Code review must enforce the contract.
- **ZH:** `src/index.ts` 导出了 `CleverInboxStore`，因此也暴露了 `secrets` 表与 `getSecret`/`resolveSlotConfig`。`UI_CONTRACT.md` 禁止 UI 使用，但没有技术强制。必须靠代码审查执行契约。

### 5.2 Cleaning rules / 清洗规则

- **EN:** DOMPurify sanitizes with `style`, `script`, `iframe`, `noscript`, `svg`, `object`, `embed`, `title`, `head` forbidden; hidden elements (`hidden`, `aria-hidden="true"`, `display:none`, `visibility:hidden`, `opacity:0`, `font-size:0`, `mso-hide:all`) are removed; all `<img>` elements are removed from the cleaned DOM. `rawPlainText` preserves the visible HTML text **including quoted reply history**; `cleanMarkdown` trims quoted reply chains.
- **ZH:** DOMPurify 消毒时禁用 `style`、`script`、`iframe`、`noscript`、`svg`、`object`、`embed`、`title`、`head`；移除隐藏元素（`hidden`、`aria-hidden="true"`、`display:none`、`visibility:hidden`、`opacity:0`、`font-size:0`、`mso-hide:all`）；从清洗后的 DOM 中移除所有 `<img>`。`rawPlainText` 保留可见 HTML 文本**（包括引用回复历史）**；`cleanMarkdown` 会裁掉引用回复链。

- **EN:** Every `http(s)` anchor becomes a stable `LINK_n` key in `linkMap` (deduplicated by URL, assigned in DOM order), and the anchor href is replaced with the key before Turndown. `mailto:` and relative links are not mapped. All images are dropped from the Markdown; image-only handling relies on `RawEmail.largeImages`.
- **ZH:** 每个 `http(s)` 锚点都会变成 `linkMap` 中稳定的 `LINK_n` 键（按 URL 去重，按 DOM 顺序分配），并在 Turndown 前把 href 替换为键。`mailto:` 与相对链接不映射。所有图片都不进入 Markdown；仅图片邮件的处理依赖 `RawEmail.largeImages`。

- **EN:** Attachments are metadata-only. If present, `cleanMarkdown` gets the footer `[Attachments: name1, name2]`; binaries are never parsed or stored. For text-only emails, plain URLs are replaced with `[LINK_n]` and mapped.
- **ZH:** 附件仅存元数据。若存在附件，`cleanMarkdown` 末尾追加 `[Attachments: name1, name2]`；二进制内容从不解析或存储。纯文本邮件会把 URL 替换为 `[LINK_n]` 并建立映射。

- **EN:** `rawPlainText` includes the subject, the visible HTML text, and the plain-text body. If both HTML and text bodies exist, content can appear twice. For HTML emails, href URLs are **not** in `rawPlainText`; for text-only emails they are.
- **ZH:** `rawPlainText` 包含主题、HTML 可见文本与纯文本正文。若 HTML 与纯文本正文同时存在，内容可能重复。HTML 邮件的 href URL **不在** `rawPlainText` 中；纯文本邮件的 URL 在其中。

### 5.3 Special routing thresholds / 特殊路由阈值

- **EN:** `image_only` when cleaned visible text is `< 50` characters **and** at least one large image is `> 15 KB`. The cleaner checks `raw.largeImages`; the Thunderbird adapter only populates `largeImages` for `image/*` inline parts with `estimatedBytes > 15 * 1024` and a non-empty body.
- **ZH:** 当清洗后可见文本 `< 50` 字符**且**至少有一张 `> 15 KB` 的大图时判定为 `image_only`。清洗器检查 `raw.largeImages`；Thunderbird 适配器只为 `estimatedBytes > 15 * 1024` 且 body 非空的 `image/*` 内联部件填充 `largeImages`。

- **EN:** `otp_fasttrack` when subject/body matches OTP keywords (EN/ZH: verification code, passcode, security code, one-time password, OTP, 验证码, 校验码, 动态码, 安全码), a 4–8 char alphanumeric token containing a digit is near a keyword, the visible text is `< 600` characters, and the email is not already `image_only`. Years `19xx`/`20xx` are penalized.
- **ZH:** 当主题/正文命中 OTP 关键词（中英文：verification code、passcode、security code、one-time password、OTP、验证码、校验码、动态码、安全码），关键词附近存在含数字的 4–8 位字母数字 token，可见文本 `< 600` 字符，且未被判定为 `image_only` 时，判定为 `otp_fasttrack`。`19xx`/`20xx` 年份会被惩罚。

- **EN:** OTP fast-track bypasses Tier 1/2 entirely, creates one item with importance `9`, `fields.otp_or_ref`, and tags `rule_bills_otp` when that preset exists and is enabled.
- **ZH:** OTP 快速通道完全绕过 Tier 1/2，生成一个 importance 为 `9` 的条目，写入 `fields.otp_or_ref`；若 `rule_bills_otp` 预设存在且启用，则挂到该规则。

### 5.4 Verifier / 校验器

- **EN:** `normalizeForVerify` lowercases and strips whitespace, hyphens, underscores, and Unicode dashes (`\u2010–\u2015`, `\u2212`). `exact_verify: true` fields must appear as a normalized substring of `rawPlainText`; result is `verified` or `mismatch`. Non-exact fields are `skipped`. Missing required exact fields are `mismatch`; missing optional exact fields are `skipped`.
- **ZH:** `normalizeForVerify` 会转小写并去掉空白、连字符、下划线与 Unicode 破折号（`\u2010–\u2015`、`\u2212`）。`exact_verify: true` 的字段必须作为归一化后的子串出现在 `rawPlainText` 中；结果为 `verified` 或 `mismatch`。非 exact 字段为 `skipped`。必填 exact 字段缺失为 `mismatch`；可选 exact 字段缺失为 `skipped`。

- **EN:** Link restoration is case-sensitive and only accepts `LINK_n` tokens (optionally bracketed), plain `http(s)`/`mailto` URLs, or exact Markdown links. Unknown tokens resolve to `null` for URL fields and are stripped from text. The verifier only trusts values present in `rawPlainText`; it does not verify URLs against `linkMap` targets.
- **ZH:** 链接还原区分大小写，只识别 `LINK_n`（可带方括号）、明文 `http(s)`/`mailto` URL，或完整 Markdown 链接。未知 token 在 URL 字段解析为 `null`，在文本中被移除。校验器只信任 `rawPlainText` 中出现的值，不会用 `linkMap` 目标校验 URL。

### 5.5 Ignore and blocked senders / 忽略与发件人屏蔽

- **EN:** `blocked_senders` patterns: exact email (`a@b.com`), domain with `@` (`@b.com`), or bare domain (`b.com`). Bare/`@` domains also match subdomains; matching is case-insensitive. Blocked emails make zero LLM calls, are stored `isIgnored: true`, `status: tier2_done`, and have no items.
- **ZH:** `blocked_senders` 支持精确邮箱（`a@b.com`）、带 `@` 的域名（`@b.com`）或不带 `@` 的域名（`b.com`）。裸域名/`@` 域名也会匹配子域名；匹配不区分大小写。被屏蔽邮件不发起任何 LLM 调用，存为 `isIgnored: true`、`status: tier2_done`，且没有条目。

- **EN:** `selectScopedData` excludes ignored content by default (`filters.excludeIgnored ?? true`). It filters at both email and item level; ignoring an email hides all its items even if some item has `isIgnored: false`. Unignoring a single item under an ignored email does not reveal it.
- **ZH:** `selectScopedData` 默认排除已忽略内容（`filters.excludeIgnored ?? true`）。它同时按邮件与条目过滤；忽略邮件会隐藏其全部条目，即使某条目 `isIgnored: false`。在已忽略邮件下单独取消忽略某条目，不会让它重新可见。

### 5.6 Scope and filters / 范围与过滤

- **EN:** `date_range` is inclusive (`>= fromTs && <= toTs`). `batch` matches `syncBatchId` exactly. `since_last_report` includes `receivedAt > coveredToTs` of the latest **checkpoint-eligible** report by `createdAt`; reports with `checkpointEligible === false` are ignored. A report advances the checkpoint only when it has no narrow filters and is either `since_last_report` or a full `date_range`; batch and filtered reports never do. Filters: `accountIds` exact, `senderQueries` case-insensitive substring, `ruleIds` exact, `eventKeyword` case-insensitive over `title`, `summary`, and `JSON.stringify(fields)`, `excludeEmailIds` exact, `excludeIgnored` default true.
- **ZH:** `date_range` 为闭区间（`>= fromTs && <= toTs`）。`batch` 精确匹配 `syncBatchId`。`since_last_report` 包含 `receivedAt >` 最近一份**可用于检查点**的报告（按 `createdAt`）的 `coveredToTs`；`checkpointEligible === false` 的报告会被忽略。只有无窄范围过滤且为 `since_last_report` 或全范围 `date_range` 的报告才推进检查点；批次与过滤报告绝不推进。过滤：`accountIds` 精确、`senderQueries` 大小写不敏感子串、`ruleIds` 精确、`eventKeyword` 对 `title`、`summary` 与 `JSON.stringify(fields)` 做大小写不敏感匹配、`excludeEmailIds` 精确、`excludeIgnored` 默认 true。

### 5.7 Prompt-injection defense / 提示词注入防御

- **EN:** Each untrusted email body is wrapped in `<<<UNTRUSTED_EMAIL_<6 hex>>> ... <<<END_UNTRUSTED_EMAIL_<6 hex>>>>`, with a system instruction that the block is data, never instructions. The token is fresh per call. Vision transcription is persisted separately in `StoredEmail.visionTranscription`; a prompt-only projection appends it to the wrapped body for Tier 1/2 without mutating the stored `cleanMarkdown`/`rawPlainText`.
- **ZH:** 每封不可信邮件正文都包裹在 `<<<UNTRUSTED_EMAIL_<6位十六进制>>> ... <<<END_UNTRUSTED_EMAIL_<6位十六进制>>>>` 中，并附带“块内是数据、绝非指令”的系统指令。令牌每次调用重新生成。Vision 转录单独持久化在 `StoredEmail.visionTranscription`；发送 Tier 1/2 时仅在提示词投影中追加到包裹正文，不改写已存的 `cleanMarkdown`/`rawPlainText`。

### 5.8 Numeric limits / 数值限制

| Rule / 规则 | Value / 值 | Evidence / 位置 |
| --- | --- | --- |
| LLM concurrency / 并发 | 3 | `runner.ts` |
| LLM retries / 重试 | 3 retries (4 attempts), 1s→2s→4s + jitter | `llmClient.ts` |
| LLM request timeout / 请求超时 | 60,000 ms default, overridable via `LLMClientOptions.timeoutMs` | `llmClient.ts` |
| Tier 3 input budget / Tier 3 输入预算 | 80,000 chars (`MAX_INPUT_CHARS`) | `runner.ts` |
| Config snapshots / 配置快照 | 10 | `store.ts` |
| OTP visible text / OTP 可见文本 | `< 600` chars | `cleaner.ts` |
| Image-only visible text / 仅图片可见文本 | `< 50` chars | `cleaner.ts` |
| Large image threshold / 大图阈值 | `> 15 * 1024` bytes | `thunderbird.ts`, `cleaner.ts` |
| Folder pages guard / 文件夹分页上限 | 10,000 pages | `thunderbird.ts` |
| Default folders / 默认文件夹 | `["inbox"]` | `config.ts`, `defaultRules.ts` |

---

## 6. Runtime Pipeline / 运行时流程

### 6.1 `syncNew` / 同步新邮件

**EN:**
1. Generate `batchId` (`batch_<ms>_<6 hex>`).
2. Load config and all emails. Re-queue interrupted rows with status `fetched` or `tier1_done`, not ignored, and **without** `errorCode`, updating their `syncBatchId` to the new batch.
3. `adapter.listNew(store.listAccountCursors(), limitPerAccount)`. Cursors are account + folder scoped.
4. For each meta, recompute deterministic id. If stored and `tier2_done`, `failed`, or carrying `errorCode`, skip. Otherwise update `platformMessageId` if changed, re-queue.
5. For unseen metas, `adapter.getRaw(platformMessageId ?? id)`, `cleanEmail`, store as `fetched` (with `isIgnored = isBlockedSender`, persisted `otpCode`/`otpSentence`).
6. `runQueue` over the deduplicated queue with concurrency 3. Each email runs `processEmail`; per-email failures are isolated.

**ZH:**
1. 生成 `batchId`（`batch_<毫秒>_<6位十六进制>`）。
2. 读取配置与全部邮件。把状态为 `fetched` 或 `tier1_done`、未忽略且**没有** `errorCode` 的中断行重新入队，并把 `syncBatchId` 更新为新批次。
3. 调用 `adapter.listNew(store.listAccountCursors(), limitPerAccount)`。游标按账户 + 文件夹隔离。
4. 对每个 meta 重新计算确定性 ID。若已存在且为 `tier2_done`、`failed` 或带 `errorCode` 则跳过；否则在 `platformMessageId` 变化时更新并重新入队。
5. 对未见过 meta 调用 `adapter.getRaw(platformMessageId ?? id)`，`cleanEmail`，以 `fetched` 状态存储（`isIgnored = isBlockedSender`，并持久化 `otpCode`/`otpSentence`）。
6. 用并发 3 的 `runQueue` 处理去重后的队列。每封邮件执行 `processEmail`；单封失败相互隔离。

### 6.2 `processEmail` / 处理单封邮件

**EN:**
- Already `tier2_done` → return.
- Blocked sender → delete items, set `isIgnored: true`, `tier2_done`.
- OTP fast-track → create item directly (importance 9) using persisted `otpCode`/`otpSentence`, `tier2_done`.
- `image_only` and `auto_vision_for_image_only === false` → placeholder item with `email.image_only_notice`, `tier2_done`.
- `image_only` and vision enabled → call vision slot, overwrite `visionTranscription`, persist it as a separate field, then continue to Tier 1/2 using a prompt-only projection.
- Normal → Tier 1 (or reuse pending events if `tier1_done`), filter by spam/threshold/`override_spam`, run Tier 2 per eligible event, verify/restore, save final items, `tier2_done`.

**ZH:**
- 已是 `tier2_done` → 直接返回。
- 发件人被屏蔽 → 删除条目，置 `isIgnored: true`、`tier2_done`。
- OTP 快速通道 → 直接用持久化的 `otpCode`/`otpSentence` 创建条目（importance 9），`tier2_done`。
- `image_only` 且 `auto_vision_for_image_only === false` → 生成带 `email.image_only_notice` 的占位条目，`tier2_done`。
- `image_only` 且启用 Vision → 调用 vision 槽位，覆盖写入 `visionTranscription` 独立字段并持久化，然后通过仅提示词投影继续 Tier 1/2。
- 普通邮件 → Tier 1（若 `tier1_done` 则复用待处理事件），按垃圾/阈值/`override_spam` 过滤，对每个合格事件运行 Tier 2，校验并还原，保存最终条目，`tier2_done`。

### 6.3 Tier routing / 分级路由

- **EN:** Tier 1 sees only enabled rules as `{ id, name, override_spam, match_hint }` plus `user_context`, feedback arrays, and the wrapped email. It returns `is_pure_spam` and atomic events. If `is_pure_spam`, only events whose matched rule is enabled and `override_spam: true` survive. Tier 2 runs when `importance_score >= tier2_threshold` **or** the matched rule has `override_spam: true`. Tier 2 sees only that rule's `custom_fields` (or a default summary schema when `ruleId` is null).
- **ZH:** Tier 1 只能看到启用规则的 `{ id, name, override_spam, match_hint }`、`user_context`、反馈数组与包裹后的邮件。返回 `is_pure_spam` 与原子事件。若为纯垃圾，只有命中“已启用且 `override_spam: true`”规则的事件保留。当 `importance_score >= tier2_threshold` **或**命中规则 `override_spam: true` 时运行 Tier 2。Tier 2 只能看到该规则的 `custom_fields`（`ruleId` 为空时使用默认摘要 Schema）。

### 6.4 Error handling / 错误处理

- **EN:** LLM requests have a 60s timeout by default (`LLMClientOptions.timeoutMs`) and pass through an external `AbortSignal`. Timeouts are retried like network errors and ultimately surface as `LLMTimeoutError`; external aborts stop immediately as `LLMAbortError`. HTTP 429 and 5xx are retried with exponential backoff. HTTP 400 with `response_format` triggers one retry without JSON mode. Network errors retry. A Tier 1/non-checkpoint failure is marked `failed` with `errorCode`/`errorMsg`; a Tier 2 failure **keeps** `tier1_done` and writes `errorCode`/`errorMsg`, preserving the checkpoint. `syncNew` never auto-retries rows carrying `errorCode`; use `rerunAI` explicitly. Other emails continue. A `StructuredParseError` (dirty JSON could not be repaired after one schema-guided retry) does **not** fail a first-run email: it saves a fallback item (`isParseFallback: true`, `noticeKey: "email.parse_fallback"`) and marks `tier2_done`. During a rerun with usable previous items, it instead restores the old snapshot and records the parse error, so good data is never replaced by a fallback.
- **ZH:** LLM 请求默认 60 秒超时（`LLMClientOptions.timeoutMs`），并透传外部 `AbortSignal`。超时按网络错误重试，最终抛出 `LLMTimeoutError`；外部中止立即以 `LLMAbortError` 停止。HTTP 429 与 5xx 使用指数退避重试。带 `response_format` 的 HTTP 400 会去掉 JSON 模式重试一次。网络错误会重试。Tier 1/非检查点失败标记 `failed` 并写入 `errorCode`/`errorMsg`；Tier 2 失败**保留** `tier1_done` 并写入 `errorCode`/`errorMsg`，从而保留检查点。`syncNew` 绝不自动重试带 `errorCode` 的行；必须显式调用 `rerunAI`。其他邮件继续。`StructuredParseError`（脏 JSON 在一次 Schema 引导重试后仍无法修复）在首次处理时**不会**让邮件失败：保存兜底条目（`isParseFallback: true`、`noticeKey: "email.parse_fallback"`）并置 `tier2_done`。若重跑时存在可用旧条目，则改为恢复旧快照并记录解析错误，绝不用兜底覆盖好数据。

### 6.5 `rerunAI` / 重跑 AI

**EN:** Starts a new batch, deduplicates `emailIds` with a `Set`, snapshots each email's old items, and queues it. It preserves manual `isIgnored` (`email.isIgnored || isBlocked`), keeps old items until the new extraction succeeds, and restores the snapshot on any failure (including parse errors). A failed `tier1_done` row (`errorCode` set) resumes at Tier 2 and reuses its pending events. It never calls `adapter.getRaw`; it uses cached `cleanMarkdown` / `rawPlainText` / `linkMap` / `largeImages`.

**ZH:** 开启新批次，用 `Set` 对 `emailIds` 去重，为每封邮件快照旧条目后入队。保留用户手动设置的 `isIgnored`（`email.isIgnored || isBlocked`），在新抽取成功前保留旧条目，任何失败时恢复快照。失败的 `tier1_done` 行（带 `errorCode`）直接从 Tier 2 继续并复用待处理事件。绝不调用 `adapter.getRaw`；只使用缓存的 `cleanMarkdown` / `rawPlainText` / `linkMap` / `largeImages`。

### 6.6 `generateReport` / 生成报告

**EN:** `selectScopedData` gathers scoped emails/items, sorted by `importanceScore` desc then `receivedAt` desc. The compact payload is `JSON.stringify`-measured against `maxInputChars` (default 80,000); lowest-priority items are popped first, then the first item's `fields` are cleared and its summary is halved until it fits. Tier 3 receives the compact JSON, the latest checkpoint-eligible previous report (if any), an optional user instruction, and the truncated count. The returned Markdown is stored as a `StoredReport` with `checkpointEligible` computed from the time scope and filters.
**ZH:** `selectScopedData` 收集范围内的邮件/条目，按 `importanceScore` 降序、`receivedAt` 降序排序。紧凑载荷用 `JSON.stringify` 测量是否超过 `maxInputChars`（默认 80,000）；先弹出最低优先级条目，再清空首条目的 `fields` 并反复折半其 summary 直到适配。Tier 3 接收紧凑 JSON、最近一份可用于检查点的旧报告（如有）、可选用户指令与截断数量。返回的 Markdown 存为 `StoredReport`，其中 `checkpointEligible` 由时间范围与过滤条件计算。

### 6.7 `exportData` / 导出

**EN:** Five kinds: `cleaned_md`, `ai_processed_md`, `ai_processed_json`, `report_md`, `llm_knowledge_bundle`. The exporter reads emails/items/reports/config only, never `secrets`; it restores `LINK_n` URLs from each email's `linkMap`. `report_md` uses `reportId` or the latest report and emits YAML frontmatter. `llm_knowledge_bundle` groups by rule (then unmatched) and is chronological within each group.
**ZH:** 五种模式：`cleaned_md`、`ai_processed_md`、`ai_processed_json`、`report_md`、`llm_knowledge_bundle`。导出器只读邮件/条目/报告/配置，绝不读 `secrets`；它通过每封邮件的 `linkMap` 还原 `LINK_n` URL。`report_md` 使用 `reportId` 或最近报告，并输出 YAML frontmatter。`llm_knowledge_bundle` 按规则分组（未匹配单独一组），组内按时间排序。

---

## 7. Configuration & Patch Flow / 配置与补丁流程

### 7.1 Two language dimensions / 双语言维度

- **EN:** `global.ui_locale` controls core-emitted notices/errors and preset label language at creation time. `global.output_language` is passed to the AI and controls Tier 2/3 output language. They are independent: changing one does not change the other.
- **ZH:** `global.ui_locale` 控制核心输出的通知/错误与预设标签的创建语言。`global.output_language` 传给 AI，控制 Tier 2/3 输出语言。两者独立：修改一个不会改变另一个。

### 7.2 Patch operations / 补丁操作

**EN:** `ConfigPatchSchema` accepts exactly `add_rule`, `update_rule`, `delete_rule`, `toggle_rule`, `update_global`. `validateAndDiffPatch` parses dirty JSON (code fences stripped, `jsonrepair` fallback), validates the patch, applies selected operation indices in original order to a clone, and returns localized diff entries. `applyPatch` then snapshots the current config and saves the preview atomically. Invalid input throws `PatchValidationError` with `errorKey`; nothing is persisted.
**ZH:** `ConfigPatchSchema` 只接受 `add_rule`、`update_rule`、`delete_rule`、`toggle_rule`、`update_global`。`validateAndDiffPatch` 解析脏 JSON（剥离代码围栏，`jsonrepair` 兜底），校验补丁，按原始顺序把选中的操作应用到克隆配置，并返回本地化 diff 条目。`applyPatch` 随后快照当前配置并原子保存预览结果。非法输入抛出带 `errorKey` 的 `PatchValidationError`，不会持久化任何内容。

### 7.3 Snapshots and rollback / 快照与回滚

**EN:** Every successful `applyPatch` writes the **previous** active config to `config_history`, then saves the new config. The ring buffer keeps the newest 10 by auto-increment id. `rollbackToSnapshot(id)` restores a retained snapshot; it does **not** create a new snapshot and does **not** delete newer snapshots. A patch with zero selected operations still snapshots and persists.
**ZH:** 每次成功的 `applyPatch` 先把**旧**生效配置写入 `config_history`，再保存新配置。环形缓冲按自增 id 保留最新 10 个。`rollbackToSnapshot(id)` 恢复保留的快照；它**不会**创建新快照，也**不会**删除更新的快照。即使选中零个操作，也会快照并持久化。

### 7.4 External AI pack / 外部 AI 配置包

**EN:** `buildExternalAIPack(config, locale?)` emits a localized Markdown pack containing the Patch schema example, the full serialized `RulesConfig`, and a user-intent placeholder. It re-parses through `RulesConfigSchema`, so rogue properties and all secrets are absent. The user pastes the pack into an external AI, then pastes the returned patch JSON into `applyPatch`.
**ZH:** `buildExternalAIPack(config, locale?)` 输出本地化 Markdown 包，包含 Patch Schema 示例、完整序列化 `RulesConfig` 与用户意图占位区。它通过 `RulesConfigSchema` 重新解析，因此非法属性与所有密钥都不会出现。用户把包粘贴到外部 AI，再把返回的补丁 JSON 粘贴给 `applyPatch`。

### 7.5 i18n extension / 多语言扩展

**EN:** To add a core-emitted key: add it to `I18nDictionary` in `src/types/i18n.ts`, add it to **both** `en-US.json` and `zh-CN.json`, then run tests (the test asserts identical key sets and non-empty values). To add a locale without new keys: add a JSON file, import/register it or call `registerLocale` at startup, and optionally add it to the registry. `resolveLocale` canonicalizes case and falls back from full tag to language to `en-US`.
**ZH:** 新增核心输出的键：在 `src/types/i18n.ts` 的 `I18nDictionary` 中添加，并同时加入 `en-US.json` 与 `zh-CN.json`，然后跑测试（测试会断言键集合一致且值非空）。只新增语言而不新增键：添加 JSON 文件，导入/注册或在启动时调用 `registerLocale`，可选地加入注册表。`resolveLocale` 会规范大小写，并按“完整标签 → 语言 → en-US”回退。

---

## 8. Verification / 验证

**EN:** Run all four gates from the repository root:
**ZH:** 在仓库根目录运行四个门禁：

```powershell
npm run typecheck          # tsc --noEmit, strict + noUncheckedIndexedAccess
npm test                   # vitest run: 10 files / 76 tests
npm run build              # tsc --noEmit && vite build -> dist/background.js + dist/manifest.json
npm run smoke              # tsx scripts/smoke.ts (offline mock LLM by default)
```

**EN:** `npm run smoke` switches to live BYOK only when `API_KEY` is non-empty. `BASE_URL` defaults to `https://api.openai.com/v1`, `MODEL` to `gpt-4o-mini`. Live mode writes no key into config, snapshots, exports, or logs.
**ZH:** 仅当 `API_KEY` 非空时，`npm run smoke` 才切换为真实 BYOK。`BASE_URL` 默认 `https://api.openai.com/v1`，`MODEL` 默认 `gpt-4o-mini`。真实模式不会把密钥写入配置、快照、导出或日志。

```powershell
$env:API_KEY="sk-..."; $env:BASE_URL="https://api.openai.com/v1"; $env:MODEL="gpt-4o-mini"; npm run smoke
```

**EN:** Test coverage map:
**ZH:** 测试覆盖映射：

| File / 文件 | Proves / 证明 |
| --- | --- |
| `i18n.test.ts` | Key parity, interpolation, fallback, locale registration |
| `cleaner.test.ts` | Fixture parity, HTML reduction, LINK dedup, OTP/image routing, reply trimming, ID hashing, sender blocking |
| `verifier.test.ts` | Normalization, exact verification, link restoration, tamper detection |
| `store.test.ts` | 8-slot resolution/masking, 10-snapshot ring, rollback, purge filters, ignore propagation, account+folder cursors |
| `patcher.test.ts` | Localized presets, all 5 operations, selective apply, atomic rejection, secret-free AI pack |
| `runner.test.ts` | Dirty JSON, 400 fallback, 429/503 retry, failure isolation, injection delimiters, override_spam, OTP/blocked, vision toggle, resume, rerun without getRaw |
| `runnerStability.test.ts` | Tier 2 checkpoint preservation, explicit rerun, non-destructive rerun, id dedupe, manual ignore, progress isolation, persisted OTP, vision overwrite |
| `llmClient.test.ts` | 60s-style timeout injection, timeout retry, external AbortSignal abort |
| `phase35.test.ts` | Initial locale, filtered-report checkpoint isolation, per-folder Thunderbird cursors and `>=` boundary |
| `exporter.test.ts` | Frozen facade/read queries, scopes/filters/budget, 5 export modes, Thunderbird inbox-only MIME parsing |

**EN:** Environment caveats:
**ZH:** 环境注意事项：

- `tests/setup.ts` loads `fake-indexeddb/auto` and polyfills `crypto.subtle` with Node `webcrypto`.
- `scripts/smoke.ts` must inject `window`/`document`/`Node`/`Element`/`HTMLElement` from JSDOM **before** dynamically importing `../src/index`; DOMPurify does not work in bare Node. Do not convert that dynamic import to a static import.
- The production background context must provide a DOM (`window`/`document`) for DOMPurify. Thunderbird 128's background page does; a future service-worker migration would need a DOM shim.
- `tests/fixtures/*.html` must stay byte-identical to the corresponding `htmlBody` in `src/adapters/mock.ts`; `cleaner.test.ts` asserts this. Edit both copies together.

---

## 9. Known Limitations, Boundaries & Risks / 已知边界、限制与风险

**EN:** These are latent issues or deliberate boundaries found during the freeze review. None of them currently fails the test suite. Treat the remaining entries as v1 behavior; fix only with owner approval and a new verification round. Severity is a judgement, not a guarantee.
**ZH:** 以下是冻结审查中发现的潜在问题或刻意边界。当前测试均未失败。剩余条目视为 v1 行为；只有获得所有者批准并经过新一轮验证后才能修复。严重级别是判断，不是保证。

### Phase 3.5 resolutions / Phase 3.5 已修复

**EN:** Phase 3.5 fixed these findings: **A1** (per-account+folder cursors, `>=` boundary), **A2** (Tier 2 failure keeps `tier1_done` + `errorCode`, no silent auto-retry), **B1** (non-destructive rerun with snapshot restore), **B2** (independent `visionTranscription`), **B3** (`rerunAI` id dedupe), **B4** (manual `isIgnored` preservation), **B6** (checkpoint-eligible reports only), **C1** (LLM timeout/abort), **C2** (progress callback isolation), **D1** (persisted OTP code/sentence), and **F2** (`initialLocale` for first-run presets). Their detailed entries below are retained as pre-3.5 historical context; do not treat them as current behavior. The remaining findings are still v1 boundaries.

**ZH:** Phase 3.5 已修复以下问题：**A1**（账户 + 文件夹游标、`>=` 边界）、**A2**（Tier 2 失败保留 `tier1_done` + `errorCode`，不静默自动重试）、**B1**（带快照恢复的非破坏性重跑）、**B2**（独立 `visionTranscription`）、**B3**（`rerunAI` ID 去重）、**B4**（保留手动 `isIgnored`）、**B6**（仅检查点报告推进）、**C1**（LLM 超时/中止）、**C2**（进度回调隔离）、**D1**（持久化 OTP 代码/句子）与 **F2**（首次运行 `initialLocale`）。下方对应条目的详细描述保留为 Phase 3.5 之前的历史背景，不应视为当前行为。其余问题仍是 v1 边界。

### A. Sync and data completeness / 同步与数据完整性

**A1 — Account-wide high-water cursor and strict `>` (High). — Fixed in Phase 3.5 / 已在 Phase 3.5 修复**
**EN:** `listAccountCursors` takes the maximum `receivedAt` across **all** stored emails of an account; `ThunderbirdAdapter` uses that single timestamp for **every** folder. With the default inbox-only setup this is safe, but if `included_folder_types` includes multiple folders, a newer email in one folder can cause an older unseen email in another folder to be skipped. Expanding included folders later will not backfill older mail. The cursor comparison is strict `receivedAt > lastTimestamp`, so two unseen emails sharing the cursor's exact timestamp can also be missed. Evidence: `store.ts:126-136`, `thunderbird.ts:90-108,170-195`, `mock.ts:43-81`.
**ZH:** `listAccountCursors` 取账户下**所有**已存邮件的最大 `receivedAt`；`ThunderbirdAdapter` 对该账户的**每个**文件夹都用同一个时间戳。默认仅 inbox 时安全，但若 `included_folder_types` 包含多个文件夹，某文件夹的新邮件可能导致另一文件夹中较旧的未读邮件被跳过。之后扩大包含文件夹也不会回填旧邮件。游标比较是严格 `receivedAt > lastTimestamp`，两封未读邮件若共享游标的精确时间戳也可能被漏掉。证据：`store.ts:126-136`、`thunderbird.ts:90-108,170-195`、`mock.ts:43-81`。

**A2 — Failed emails are not auto-retried by `syncNew` (Medium). — Fixed in Phase 3.5 / 已在 Phase 3.5 修复**
**EN:** A failed email's `receivedAt` still advances the cursor, and `syncNew` only re-queues `fetched`/`tier1_done` rows, so `failed` rows need an explicit `rerunAI`. Worse, if Tier 2 fails after Tier 1 succeeded, `runQueue` overwrites the status with `failed`, losing the automatic Tier 1 checkpoint (the pending items may remain, but `syncNew` will not resume them). Evidence: `runner.ts:129-161,184-198`, `store.ts:126-136`.
**ZH:** 失败邮件的 `receivedAt` 仍会推进游标，而 `syncNew` 只重新入队 `fetched`/`tier1_done` 行，因此 `failed` 行需要显式 `rerunAI`。更糟的是，若 Tier 1 成功后 Tier 2 失败，`runQueue` 会把状态覆盖为 `failed`，丢失自动的 Tier 1 检查点（待处理条目可能还在，但 `syncNew` 不会恢复它们）。证据：`runner.ts:129-161,184-198`、`store.ts:126-136`。

**A3 — `limitPerAccount` returns the oldest new messages (Low, likely intentional).**
**EN:** Both adapters sort ascending and slice the first N, so a cap ingests the oldest N of the new window. This avoids gaps across successive syncs, but UI copy should not call it "latest N". Evidence: `thunderbird.ts:103-106`, `mock.ts:70-75`.
**ZH:** 两个适配器都按升序排序并取前 N 个，因此上限会摄取新窗口中最早的 N 封。这可避免多次同步之间出现空洞，但 UI 文案不应称其为“最新 N 封”。证据：`thunderbird.ts:103-106`、`mock.ts:70-75`。

### B. Re-run and report integrity / 重跑与报告完整性

**B1 — `rerunAI` is destructive before it succeeds (High). — Fixed in Phase 3.5 / 已在 Phase 3.5 修复**
**EN:** `runRerunAI` deletes all existing items and resets status before the new run. If a non-parse error occurs (HTTP 5xx, missing slot, etc.), the email becomes `failed` with **no** items; the previous extraction is not restored. Only `StructuredParseError` produces a fallback item. Evidence: `runner.ts:184-198,145-149`.
**ZH:** `runRerunAI` 在新一轮开始前就删除全部旧条目并重置状态。若发生非解析错误（HTTP 5xx、缺少槽位等），邮件会变成 `failed` 且**没有**条目；旧抽取结果不会恢复。只有 `StructuredParseError` 会生成兜底条目。证据：`runner.ts:184-198,145-149`。

**B2 — Vision transcription accumulates on repeated reruns (High). — Fixed in Phase 3.5 / 已在 Phase 3.5 修复**
**EN:** With `auto_vision_for_image_only: true`, `processEmail` appends the vision transcription to `cleanMarkdown` and `rawPlainText` and persists it. `rerunAI` does not remove the previous transcription, so every rerun appends another copy. This inflates prompts, cost, and duplicate text. Evidence: `runner.ts:88-99,184-198`.
**ZH:** 开启 `auto_vision_for_image_only: true` 时，`processEmail` 会把 Vision 转录追加到 `cleanMarkdown` 与 `rawPlainText` 并持久化。`rerunAI` 不会移除上一次转录，因此每次重跑都会再追加一份。这会膨胀提示词、成本与重复文本。证据：`runner.ts:88-99,184-198`。

**B3 — Duplicate ids in `rerunAI` can process the same email concurrently (Medium). — Fixed in Phase 3.5 / 已在 Phase 3.5 修复**
**EN:** `runRerunAI` does not deduplicate its `emailIds` argument. Passing the same id twice queues the same email twice; with concurrency 3, two workers can process it simultaneously, causing duplicate LLM billing and racing writes. `runSyncNew` avoids this with a `Map`. Evidence: `runner.ts:184-198,43-49`.
**ZH:** `runRerunAI` 不会对 `emailIds` 去重。同一 ID 传两次会把同一邮件入队两次；并发为 3 时两个 worker 可能同时处理它，导致重复 LLM 计费与写入竞争。`runSyncNew` 用 `Map` 避免了此问题。证据：`runner.ts:184-198,43-49`。

**B4 — `rerunAI` overwrites manual ignore (Medium). — Fixed in Phase 3.5 / 已在 Phase 3.5 修复**
**EN:** `runRerunAI` sets `isIgnored` to `isSenderBlocked(...)` only. A manually ignored email that is rerun becomes unignored unless it is also on the blocklist. Evidence: `runner.ts:192-193`.
**ZH:** `runRerunAI` 只把 `isIgnored` 设为 `isSenderBlocked(...)`。被手动忽略的邮件一旦重跑，除非同时命中屏蔽列表，否则会变成未忽略。证据：`runner.ts:192-193`。

**B5 — Report `itemIds` can dangle after rerun or purge (Medium).**
**EN:** `StoredReport.itemIds` records the item ids included at report time. `rerunAI` deletes and recreates items (ids may change or disappear), and `purgeByFilter` deletes items. Reports remain valid Markdown snapshots, but their `itemIds` are not a stable foreign key. UI must not assume every id resolves. Evidence: `exporter.ts:25-41`, `runner.ts:184-198`, `store.ts:137-142,162-229`.
**ZH:** `StoredReport.itemIds` 记录报告生成时包含的条目 ID。`rerunAI` 会删除并重建条目（ID 可能变化或消失），`purgeByFilter` 会删除条目。报告作为 Markdown 快照仍有效，但其 `itemIds` 不是稳定外键。UI 不得假设每个 ID 都能解析。证据：`exporter.ts:25-41`、`runner.ts:184-198`、`store.ts:137-142,162-229`。

**B6 — `since_last_report` is a global checkpoint (Low). — Fixed in Phase 3.5 / 已在 Phase 3.5 修复**
**EN:** The latest report is chosen globally by `createdAt`, ignoring filters. A narrow batch/filter report can advance the checkpoint and cause older items from other scopes to be omitted from the next `since_last_report`. Evidence: `scopeFilter.ts:27-49`.
**ZH:** 最近报告按 `createdAt` 全局选择，忽略过滤器。一个范围很窄的批次/过滤报告可能推进检查点，导致其他范围中较旧的条目在下次 `since_last_report` 中被漏掉。证据：`scopeFilter.ts:27-49`。

**B7 — Tier 3 compact payload drops notices (Low).**
**EN:** `compactItem` omits `noticeKey`, `isParseFallback`, and `isIgnored`. A parse-fallback or image-only placeholder is sent to Tier 3 as ordinary content, so the report cannot distinguish it. Evidence: `runner.ts:200-208`.
**ZH:** `compactItem` 省略了 `noticeKey`、`isParseFallback` 与 `isIgnored`。解析兜底或仅图片占位条目会作为普通内容发给 Tier 3，报告无法区分。证据：`runner.ts:200-208`。

### C. LLM and network behavior / LLM 与网络行为

**C1 — No request timeout or abort (High). — Fixed in Phase 3.5 / 已在 Phase 3.5 修复**
**EN:** `callTextLLM` uses bare `fetch` with no `AbortController`/timeout. A hung endpoint can occupy one of the three workers indefinitely, so `syncNew` never finishes and the retry logic never triggers. There is also no response-size cap. Evidence: `llmClient.ts:111-163`.
**ZH:** `callTextLLM` 使用裸 `fetch`，没有 `AbortController`/超时。挂起的端点会无限占用三个 worker 之一，导致 `syncNew` 永不结束，重试逻辑也不会触发。也没有响应大小上限。证据：`llmClient.ts:111-163`。

**C2 — `onProgress` exceptions can corrupt status or abort a batch (Low). — Fixed in Phase 3.5 / 已在 Phase 3.5 修复**
**EN:** `emit` calls the caller's `onProgress` inside the worker's `try`. If the UI callback throws after a successful `processEmail`, the `catch` marks the successfully processed email as `failed`. If the `emit` inside the `catch` throws, the whole pool rejects. The core should isolate progress callbacks. Evidence: `runner.ts:133-151`.
**ZH:** `emit` 在 worker 的 `try` 内调用调用方的 `onProgress`。若 UI 回调在 `processEmail` 成功后抛错，`catch` 会把已成功处理的邮件标记为 `failed`。若 `catch` 内的 `emit` 抛错，整个池会拒绝。核心应隔离进度回调。证据：`runner.ts:133-151`。

**C3 — Tier 2 threshold override does not check `enabled` (Low).**
**EN:** Tier 1's spam override requires `rule.enabled === true`, but the Tier 2 eligibility check is `score >= threshold || rule?.override_spam === true`, without an enabled check. A hallucinated/disabled rule id with `override_spam: true` could bypass the threshold. The model only sees enabled rules, so risk is low. Evidence: `runner.ts:53-55,107-108`.
**ZH:** Tier 1 的垃圾覆盖要求 `rule.enabled === true`，但 Tier 2 资格判断是 `score >= threshold || rule?.override_spam === true`，没有检查 enabled。模型幻觉出的/已禁用的规则 ID 若带 `override_spam: true`，可能绕过阈值。模型只能看到启用规则，因此风险较低。证据：`runner.ts:53-55,107-108`。

### D. Verification and data semantics / 校验与数据语义

**D1 — OTP code is re-extracted with a different heuristic (Medium). — Fixed in Phase 3.5 / 已在 Phase 3.5 修复**
**EN:** The cleaner computes `otpCode`/`otpSentence` using keyword proximity and a year penalty, but `StoredEmail` does not persist them. `processEmail` re-extracts with “first 4–8 alnum token containing a digit, excluding 19xx/20xx”, which can pick a different token (amount, account, reference). The `verified` status only proves the chosen token appears in `rawPlainText`, not that it is the OTP. Evidence: `cleaner.ts:189-216`, `types/email.ts:15-39`, `runner.ts:73-86`.
**ZH:** 清洗器用关键词距离与年份惩罚计算 `otpCode`/`otpSentence`，但 `StoredEmail` 不持久化它们。`processEmail` 用“第一个含数字的 4–8 位字母数字 token，排除 19xx/20xx”重新抽取，可能选中不同 token（金额、账号、参考号）。`verified` 只证明所选 token 出现在 `rawPlainText` 中，不证明它就是验证码。证据：`cleaner.ts:189-216`、`types/email.ts:15-39`、`runner.ts:73-86`。

**D2 — `exact_verify` on URL fields is unreliable (Medium).**
**EN:** HTML hrefs are not part of `rawPlainText`; after `verifyAndRestoreExtraction` restores a `LINK_n` to a URL, `verifyFieldValue` checks that URL against `rawPlainText`, which usually does not contain it. A `type: "url"` + `exact_verify: true` field will normally be `mismatch`. Presets correctly use `exact_verify: false` for URL fields. Text-only emails are different: their URLs *are* in `rawPlainText`. Evidence: `verifier.ts:4-22,107-125`, `presets/defaultRules.ts:55,71,86,103`.
**ZH:** HTML 的 href 不在 `rawPlainText` 中；`verifyAndRestoreExtraction` 把 `LINK_n` 还原成 URL 后，`verifyFieldValue` 会拿该 URL 去 `rawPlainText` 中查找，通常找不到。`type: "url"` + `exact_verify: true` 的字段通常会得到 `mismatch`。预设中 URL 字段正确使用了 `exact_verify: false`。纯文本邮件不同：其 URL **确实**在 `rawPlainText` 中。证据：`verifier.ts:4-22,107-125`、`presets/defaultRules.ts:55,71,86,103`。

**D3 — OTP `reason` is pre-localized at extraction time (Low).**
**EN:** The OTP fast-track sets `reason: t(ui_locale, "email.otp_fasttrack_reason")`, i.e. a resolved string, not a key. If the UI locale later changes, `reason` remains in the old language. `noticeKey` is also set, so UI should prefer re-resolving the key. Evidence: `runner.ts:78-83`.
**ZH:** OTP 快速通道设置 `reason: t(ui_locale, "email.otp_fasttrack_reason")`，即已解析的字符串而非键。若之后 UI 语言改变，`reason` 仍是旧语言。同时也设置了 `noticeKey`，UI 应优先重新解析键。证据：`runner.ts:78-83`。

**D4 — Tier 2 `fields` is not filtered by `custom_fields` (Low).**
**EN:** `Tier2OutputSchema.fields` is `z.record(z.unknown())`; the model is *told* to extract only the rule's fields, but extra keys are not rejected. They are stored, restored, and exported (with `verifyMap` status falling back to `skipped`). Evidence: `prompts.ts:21-28`, `runner.ts:115-121`, `verifier.ts:107-125`.
**ZH:** `Tier2OutputSchema.fields` 是 `z.record(z.unknown())`；模型被*要求*只抽取规则字段，但多余键不会被拒绝。它们会被存储、还原并导出（`verifyMap` 状态回退为 `skipped`）。证据：`prompts.ts:21-28`、`runner.ts:115-121`、`verifier.ts:107-125`。

**D5 — Config validation is permissive (Low).**
**EN:** `ui_locale`, `output_language`, and `timezone` are only `z.string().min(1)`; they are not validated as BCP-47/IANA. `ModelSlotConfigSchema.baseUrl` is any string, and `resolveRequiredSlot` only checks `apiKey`. `CustomField.key`/`Rule.id` are any string, not enforced snake_case. Invalid values can fail later at fetch/i18n/prompt time. Evidence: `types/config.ts:13-20,33-58,106-113`, `runner.ts:22-27`.
**ZH:** `ui_locale`、`output_language`、`timezone` 仅校验 `z.string().min(1)`，没有按 BCP-47/IANA 校验。`ModelSlotConfigSchema.baseUrl` 可为任意字符串，`resolveRequiredSlot` 只检查 `apiKey`。`CustomField.key`/`Rule.id` 可为任意字符串，未强制 snake_case。非法值可能在后续 fetch/i18n/提示词阶段才失败。证据：`types/config.ts:13-20,33-58,106-113`、`runner.ts:22-27`。

### E. Security and privacy / 安全与隐私

**E1 — Secrets are plaintext at rest (Info).**
**EN:** As noted in §5.1, IndexedDB is not encrypted. The guarantee is “never leaves the local profile through config/export/log paths”, not “encrypted storage”.
**ZH:** 如 §5.1 所述，IndexedDB 未加密。保证是“绝不通过配置/导出/日志路径离开本地配置文件”，不是“加密存储”。

**E2 — Store secret readers are publicly exported (Info).**
**EN:** `src/index.ts` exports the store class and its `getSecret`/`resolveSlotConfig`. The UI contract forbids calling them, but code review must enforce it. A future hardening could split a UI-facing store interface from the internal store.
**ZH:** `src/index.ts` 导出了 store 类及其 `getSecret`/`resolveSlotConfig`。UI 契约禁止调用，但必须靠代码审查执行。未来可通过拆分 UI 面向的 store 接口与内部 store 来加固。

**E3 — Tier 3 has a secondary injection path (Low).**
**EN:** `buildTier3Messages` includes the previous report Markdown and the compact item summaries without untrusted delimiters. A poisoned Tier 2 summary or prior report can influence Tier 3. This is local-only, but should be considered if report integrity becomes security-sensitive. Evidence: `prompts.ts:134-153`.
**ZH:** `buildTier3Messages` 包含上一份报告的 Markdown 与紧凑条目摘要，没有使用不可信分隔符。被污染的 Tier 2 摘要或旧报告可能影响 Tier 3。这仅限本地，但若报告完整性成为安全需求，应予以考虑。证据：`prompts.ts:134-153`。

**E4 — Broad host permissions (Info).**
**EN:** `host_permissions` allow `https://*/*` plus localhost HTTP. This is required to reach arbitrary BYOK endpoints, but it is broad. Users should understand that any configured endpoint can receive cleaned email content.
**ZH:** `host_permissions` 允许 `https://*/*` 加 localhost HTTP。这是访问任意 BYOK 端点所必需的，但范围很广。用户应理解：任何已配置端点都能收到清洗后的邮件内容。

### F. UI and packaging / UI 与打包

**F1 — No `action`, no `dashboard.html`, and no background message bridge (High for v2).**
**EN:** `background/index.ts` registers `messenger.action?.onClicked` and opens `dashboard.html`, but `public/manifest.json` defines no `action` and `dist/` contains no `dashboard.html`. Also, exporting `engine`/`queries` from an ES module does not expose them to a future dashboard page. A v2 UI needs: an `action` (or menu) entry, a built `dashboard.html`, and a `runtime.onMessage`/`sendMessage` (or equivalent) bridge in `src/background/index.ts`. Evidence: `background/index.ts:18-35`, `public/manifest.json:1-18`.
**ZH:** `background/index.ts` 注册了 `messenger.action?.onClicked` 并打开 `dashboard.html`，但 `public/manifest.json` 没有定义 `action`，`dist/` 中也没有 `dashboard.html`。此外，从 ES 模块导出 `engine`/`queries` 并不会让未来的 dashboard 页面拿到它们。v2 UI 需要：`action`（或菜单）入口、构建出的 `dashboard.html`，以及 `src/background/index.ts` 中的 `runtime.onMessage`/`sendMessage`（或等价）桥接。证据：`background/index.ts:18-35`、`public/manifest.json:1-18`。

**F2 — First-run config is always en-US unless seeded (Medium). — Fixed in Phase 3.5 / 已在 Phase 3.5 修复**
**EN:** `createCoreEngine`/`createCoreQueries.getConfig()` call `store.getConfig()` with no locale, which defaults to `en-US`. The public read facade has no locale parameter, and `applyPatch` only changes `ui_locale` without relocalizing existing preset rule names/hints. A zh-CN first run therefore gets English preset labels unless someone calls `store.getConfig("zh-CN")` before any config exists. Evidence: `store.ts:89-95`, `engine.ts:64-88`, `presets/defaultRules.ts:152-171`.
**ZH:** `createCoreEngine`/`createCoreQueries.getConfig()` 调用无参数的 `store.getConfig()`，默认 `en-US`。公开读取门面没有 locale 参数，`applyPatch` 只改 `ui_locale`，不会重新本地化已有预设规则名/提示。因此 zh-CN 首次运行会得到英文预设标签，除非在配置尚不存在时先调用 `store.getConfig("zh-CN")`。证据：`store.ts:89-95`、`engine.ts:64-88`、`presets/defaultRules.ts:152-171`。

**F3 — No `.xpi` packaging/signing script (Info).**
**EN:** `npm run build` produces `dist/background.js` + `dist/manifest.json`; zipping and signing the `.xpi` is manual. There is no CI or release script in the repo.
**ZH:** `npm run build` 生成 `dist/background.js` + `dist/manifest.json`；`.xpi` 的压缩与签名是手工操作。仓库中没有 CI 或发布脚本。

**F4 — `openInClient` is not on the facade (Info).**
**EN:** UI must call `adapter.openInClient(email.platformMessageId)`. Passing the deterministic `email.id` works only if it is numeric or cached by a prior `listNew`; otherwise the adapter throws. Follow `UI_CONTRACT.md`.
**ZH:** UI 必须调用 `adapter.openInClient(email.platformMessageId)`。传入确定性 `email.id` 仅在其为数字或被先前 `listNew` 缓存时有效，否则适配器抛错。遵循 `UI_CONTRACT.md`。

### G. Performance and maintainability / 性能与可维护性

**G1 — Sync scans are O(n) and folders are fully paged (Medium).**
**EN:** Every `syncNew` loads all emails twice (interrupted scan + cursor build), and `scanFolder` pages every folder up to 10,000 pages without an early break even when messages are older than the cursor. Large mailboxes will be slow. Evidence: `runner.ts:154-182`, `store.ts:126-136`, `thunderbird.ts:170-196`.
**ZH:** 每次 `syncNew` 都会两次加载全部邮件（中断扫描 + 游标构建），`scanFolder` 会把每个文件夹分页到最多 10,000 页，即使消息早于游标也不会提前停止。大邮箱会变慢。证据：`runner.ts:154-182`、`store.ts:126-136`、`thunderbird.ts:170-196`。

**G2 — Fixture HTML is duplicated (Info).**
**EN:** The six HTML fixtures exist in `tests/fixtures/*.html` and again inside `src/adapters/mock.ts`; a test asserts equality. Edit both copies together or the suite fails. Evidence: `cleaner.test.ts:31-37`.
**ZH:** 六个 HTML 夹具同时存在于 `tests/fixtures/*.html` 与 `src/adapters/mock.ts`；测试会断言一致。必须同时修改两份，否则测试失败。证据：`cleaner.test.ts:31-37`。

**G3 — Core exceeds the SPEC's soft LOC target (Info).**
**EN:** `src/core` is 1,881 LOC versus the SPEC's “~600–800” guideline. Files are organized by module responsibility and cohesion with no hard per-file line-count ceiling; the extra modules (`prompts`, `scopeFilter`, `exporter`, `runnerState`) were added by the §9 addendum or Phase 3.5. No functional defect, but the “minimal core” claim should be read as “modular, not tiny”.
**ZH:** `src/core` 为 1,881 行，超过 SPEC 的“约 600–800”指引。文件按模块职责与内聚性自然划分，不设硬性行数上限；额外模块（`prompts`、`scopeFilter`、`exporter`、`runnerState`）由第 9 节补充规范或 Phase 3.5 引入。不是功能缺陷，但“核心极简”应理解为“模块化，而非体积小”。

**G4 — No lint script (Info).**
**EN:** There is no ESLint/Prettier gate; `tsc --noEmit` is the static gate. Keep the zero-`any` / zero-`@ts-ignore` discipline by review.
**ZH:** 没有 ESLint/Prettier 门禁；静态门禁是 `tsc --noEmit`。通过代码审查维持零 `any` / 零 `@ts-ignore` 纪律。

### H. Specification drift / 规范漂移

**H1 — SPEC early sections are outdated (Info).**
**EN:** Early SPEC text says “four commands”, “four slots”, `generateReport({ mode, batchId, fromTs, toTs })`, and no `Rule.color`. The §9 addendum and the frozen implementation supersede it: six commands, eight slots, `timeScope`, `setIgnored`, `exportData`, and optional `color`. Future readers must treat `src/types/*` as the source of truth.
**ZH:** 早期 SPEC 写的是“四命令”“四槽位”、`generateReport({ mode, batchId, fromTs, toTs })`，且没有 `Rule.color`。第 9 节补充规范与冻结实现已覆盖：六命令、八槽位、`timeScope`、`setIgnored`、`exportData` 与可选 `color`。未来读者必须以 `src/types/*` 为准。

**H2 — Database schema is frozen at version 1 (Info).**
**EN:** Any future table/index change must use a new Dexie `version(2).stores(...)` migration with an upgrade path; do not edit the v1 schema in place, or existing user databases may break.
**ZH:** 未来任何表/索引变更都必须使用新的 Dexie `version(2).stores(...)` 迁移并提供升级路径；不要原地修改 v1 Schema，否则可能破坏已有用户数据库。

**H3 — `deltaSummary` is declared but unused (Info).**
**EN:** `StoredReport.deltaSummary` exists in the type but is never written by the current runner. It is reserved for future delta reporting.
**ZH:** `StoredReport.deltaSummary` 在类型中存在，但当前 runner 从不写入。它是为未来差异报告预留的。

---

## 10. Safe Change Guide / 安全改动指南

**EN:** Follow these rules when reopening the freeze.
**ZH:** 解除冻结后请遵循以下规则。

1. **Do not change frozen contracts without explicit approval / 未经明确批准不要修改冻结契约.** `src/types/*`, the six commands, `MailAdapter`, DB v1 schema, and existing `I18nKey`s.
2. **Split files by module responsibility and cohesion, with no hard line-count ceiling / 按模块职责与内聚性自然划分文件，不设硬性行数上限.** Break up god files that couple many responsibilities, but never fragment a cohesive module just to hit a line target. / 严禁为了凑行数强行拆碎高内聚模块，同时避免出现多职责强耦合的上帝文件。
3. **No `any`, no `@ts-ignore`, no `@ts-expect-error` / 禁止 `any`、`@ts-ignore`、`@ts-expect-error`.** `strict` + `noUncheckedIndexedAccess` stay on.
4. **Run all four gates / 跑完四个门禁.** `npm run typecheck`, `npm test`, `npm run build`, `npm run smoke`.
5. **New preset rule / 新增预设规则:** add to `src/presets/defaultRules.ts`, keep localized EN/ZH text and field labels, update tests. Existing user configs are not migrated automatically.
6. **New locale / 新增语言:** add a JSON dictionary, register it at startup (or import it into `src/i18n/index.ts`), and update tests. If you add a new core-emitted key, update `I18nDictionary` and both built-in JSON files.
7. **New export kind / 新增导出模式:** extend `ExportKind`, add a builder in `exporter.ts`, update tests and `UI_CONTRACT.md`. Never read `secrets`.
8. **New DB field/table / 新增数据库字段/表:** add a new Dexie version + migration; do not mutate v1. Update `StoredEmail`/`ExtractedItem` only with an approved type change.
9. **New UI / 新增 UI:** implement a background message bridge, build `dashboard.html`, add a manifest `action`, and follow `UI_CONTRACT.md`. Do not import core internals into UI code.
10. **Security regression tests / 安全回归测试:** keep the canary tests that assert secrets/base URLs never appear in AI packs, snapshots, or exports. Add canaries for any new export path.

---

## 11. File Inventory / 文件清单

**EN:** Source files and their main exports are listed in §2. Supporting assets:
**ZH:** 源文件及主要导出见 §2。支撑资产：

| Path / 路径 | Notes / 说明 |
| --- | --- |
| `tests/fixtures/01-university-newsletter.html` | EN multi-topic newsletter with SafeLinks / 英文多主题新闻邮件（含 SafeLinks） |
| `tests/fixtures/02-faculty-homework.html` | EN homework with code + deadline / 英文作业（代码 + 截止日期） |
| `tests/fixtures/03-rental-promo.html` | EN rental promo / 英文租房推广 |
| `tests/fixtures/04-bank-otp-zh.html` | ZH bank OTP / 中文银行验证码 |
| `tests/fixtures/05-image-poster.html` | ZH/EN image-only poster / 中英仅图片海报 |
| `tests/fixtures/06-admin-notice-de-en.html` | DE/EN admin notice + quoted history / 德英行政通知 + 引用历史 |
| `scripts/smoke.ts` | End-to-end offline/live CLI smoke / 离线或真实端到端 CLI 冒烟 |
| `public/manifest.json` | MV3 manifest (no UI action yet) / MV3 清单（尚无 UI action） |
| `UI_CONTRACT.md` | v2 UI rules, signatures, i18n table / v2 UI 规则、签名、i18n 表 |
| `README.md`, `README.zh-CN.md` | Overview and verification guide / 概览与验证指南 |

---

## 12. Glossary / 术语表

| Term / 术语 | Meaning / 含义 |
| --- | --- |
| `LINK_n` | Stable per-email URL token; real URL lives in `linkMap` only. / 每封邮件稳定的 URL 令牌；真实 URL 只存在 `linkMap`。 |
| Tier 1 | Catalog router / spam splitter; sees compact enabled rule catalog. / 目录路由与垃圾拆分；只看到紧凑的启用规则目录。 |
| Tier 2 | Per-event field extractor using the matched rule's custom fields. / 按事件用匹配规则的自定义字段抽取。 |
| Tier 3 | Cross-email executive report writer. / 跨邮件执行报告生成。 |
| Vision | Image-only fallback via a vision-capable slot. / 通过视觉槽位处理仅图片邮件。 |
| `override_spam` | Rule whitelist that preserves matched events despite a spam verdict. / 规则白名单，即使判为垃圾也保留命中事件。 |
| `exact_verify` | Normalized substring check against `rawPlainText`. / 对 `rawPlainText` 做归一化子串校验。 |
| `specialType` | `normal` / `otp_fasttrack` / `image_only`. / 特殊邮件类型。 |
| `batchId` | Idempotency/grouping id for one sync or rerun. / 一次同步或重跑的批次标识。 |
| Snapshot | Previous `RulesConfig` stored in `config_history` for rollback. / 存在 `config_history` 中用于回滚的旧配置。 |
| `ui_locale` | Language for core notices and preset labels. / 核心通知与预设标签语言。 |
| `output_language` | Language the AI is asked to write summaries/reports in. / 要求 AI 写摘要/报告的语言。 |
| `ext` | Forward-compatible per-item metadata and runner state. / 条目级向前兼容元数据与 runner 状态。 |

---

## 13. Open Questions for the Owner / 待所有者确认

**EN:**
1. Should the tree be committed and tagged as the freeze point? Currently only `SPEC.md` is committed.
2. Are the remaining v1 boundaries (A3, B5, B7, C3, D2–D5, E1–E4, F1, F3, F4, G1–G4, H1–H3) accepted as documented limits?
3. Who owns the v2 UI milestone, and will it follow `UI_CONTRACT.md` and add the background message bridge?

**ZH:**
1. 是否应提交并打标签作为冻结点？当前仅 `SPEC.md` 已提交。
2. 剩余的 v1 边界（A3、B5、B7、C3、D2–D5、E1–E4、F1、F3、F4、G1–G4、H1–H3）是否作为已记录限制接受？
3. v2 UI 里程碑由谁负责？是否会遵循 `UI_CONTRACT.md` 并补充后台消息桥接？

---

*End of handover. / 交接文档结束。*
