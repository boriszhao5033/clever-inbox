# 智件箱 Clever Inbox 长期维护与深度架构圣经（中文）

> 版本：v1.1.0（Phase 5.22 正式首发版）｜适用运行时：Thunderbird 128+ MailExtension / Manifest V3
> English mirror: [ARCHITECTURE_AND_MAINTENANCE.en-US.md](./ARCHITECTURE_AND_MAINTENANCE.en-US.md)

## 文档导航 / Documentation Map

- 双语架构圣经：[中文](./ARCHITECTURE_AND_MAINTENANCE.zh-CN.md) ｜ [English](./ARCHITECTURE_AND_MAINTENANCE.en-US.md)
- 安装指南：[INSTALL_GUIDE.zh-CN.md](./INSTALL_GUIDE.zh-CN.md) ｜ [INSTALL_GUIDE.en-US.md](./INSTALL_GUIDE.en-US.md)
- 配置指南：[CONFIGURATION_GUIDE.zh-CN.md](./CONFIGURATION_GUIDE.zh-CN.md) ｜ [CONFIGURATION_GUIDE.en-US.md](./CONFIGURATION_GUIDE.en-US.md)
- AI 权威接口规范：[AI_INTERFACE_SPEC.md](./AI_INTERFACE_SPEC.md)
- 源码清点报告：[AI_REACHABILITY_REPORT.zh-CN.md](./AI_REACHABILITY_REPORT.zh-CN.md)
- 用户手册：[中文](../src/docs/MANUAL.zh-CN.md) ｜ [English](../src/docs/MANUAL.en-US.md)
- 工程规则：[AGENTS.md](../AGENTS.md)｜架构总览：[SPEC.md](../SPEC.md)｜界面规范：[UI_SPEC.md](../UI_SPEC.md)｜界面契约：[UI_CONTRACT.md](../UI_CONTRACT.md)｜交接说明：[HANDOVER.md](../HANDOVER.md)
- 项目自述：[README.md](../README.md) ｜ [README.zh-CN.md](../README.zh-CN.md)

> 本文档面向长期维护者与二次开发者：它不是营销材料，而是“当代码与文档冲突时以 `src/` 可执行代码为准”的工程事实汇编。任何人改动数据表、工具注册表、核心常量或安全红线时，必须在同一次提交内同步本文档。
> 发布与分发：项目的独立双语发布门户站位于仓库内的 `site/` 目录，与插件构建产物 `dist/` 物理隔离。打包脚本 `scripts/package-xpi.mjs` 支持双渠道：默认 `selfhosted` 渠道保留 `browser_specific_settings.gecko.update_url`（自托管自动更新清单 https://clever-inbox.mymemosync.com/downloads/updates.json ），`--channel=atn` 渠道仅在打包内存中剥离该字段。官方门户为 https://clever-inbox.mymemosync.com ，开源仓库为 https://github.com/Boriszhao5033/clever-inbox 。

---

## 第 1 章 项目设计初衷、核心哲学与明确的非目标

### 1.1 为什么是 Thunderbird MailExtension + 纯本地 IndexedDB + BYOK 直连

智件箱的全部产品决策都源自一个前提：**邮件是用户最私密、最不可托管的数据**。任何“把邮件复制到云端再加工”的架构，都必然引入三类不可消除的成本：

1. **隐私泄漏面**：云端托管意味着邮件副本、附件、正文长期驻留在第三方服务器，一旦遭遇泄露、合规审计或服务关闭，用户无从撤回。
2. **OAuth 第三方过审壁垒**：直连 Gmail / Outlook / Exchange 等邮箱往往需要申请受限 OAuth 作用域并通过平台审核，个人开发者与小型团队难以长期维持。
3. **持续服务器运维成本**：多租户后端需要常年支付存储、带宽、备份、监控与安全响应费用，且随用户量线性增长。

智件箱因此选择 **Thunderbird 128+ MailExtension（Manifest V3）** 作为宿主：邮件已经在用户本机的 Thunderbird 客户端里，扩展通过只读的 WebExtension 消息 API 读取它们，把“清洗与结构化结果”写入扩展自己的 **本地 IndexedDB**（主库 `CleverInboxDB` + 独立正文库 `CleverInboxBodyDB`），模型调用采用 **BYOK（Bring Your Own Key）直连**——用户自带密钥，扩展在发起模型请求的瞬间从本地密钥表单向读取密钥，直连用户自行配置的模型端点（可以是公网服务，也可以是自建/内网私有模型）。

这套组合带来的工程结论是：

- **零云端邮件托管**：不存在厂商云后端，没有账号体系，没有后台遥测上报；断网时已整理内容、简报、事件链与内置手册完全可读。
- **原邮件物理只读**：扩展从不调用任何会删除、移动、改写原邮件的 API（详见 1.3）。
- **密钥单向隔离**：密钥只在发起请求的瞬间于后台单向取出，界面列表、Copilot 读取结果、导出存档里只出现掩码或已被彻底剔除的内容。
- **运维成本归零**：没有需要扩容的服务器，只有用户自己机器上的磁盘占用。

### 1.2 确定性脚本与概率性 LLM 推理的严格边界

智件箱最核心的架构纪律是：**能由确定性代码 100% 正确完成的事，绝不交给 LLM 去“猜”**。LLM 只负责本质上概率性的语义任务。二者的边界在源码层面是硬划分的。

**由 100% 确定性 TypeScript 代码执行的部分：**

- **HTML 确定性脱水与清洗**：`src/core/emailDehydrator.ts` 与 `src/core/cleaner.ts` 负责预构图 RFC 5322 头、剥离脚本/样式/跟踪像素、把正文降维为可控纯文本，并通过 `linkMap` 把真实链接抽离成占位符（如 `[link_3]`），既压缩体积又防止模型直接拼接恶意外链。
- **非授信邮件隔离围栏**：每次调用都用随机 token 包裹非授信正文 `<<<UNTRUSTED_EMAIL_<6-hex>>> ... <<<END_UNTRUSTED_EMAIL_<6-hex>>>`，并在系统提示词中声明围栏内一切内容只是数据、绝不是指令（见 `src/core/prompts.ts` 的 `wrapUntrustedEmail` 与 `neutralizeFenceMarkers`）。
- **OTP 验证码快速识别**：在清洗阶段以确定性规则识别一次性验证码与过期时间，命中即走快速通道，不消耗模型推理；超过 30 分钟的过期验证码在简报选取时被过滤。
- **原文事实锚点核验**：`src/core/factAnchorVerifier.ts` 的 `verifyEmailFactAnchors` 用确定性比对拦截数字幻觉与未翻译英文，必要时执行“恰好一次”的定向纠偏重试，而不是把真伪判断交给模型自证。
- **外键强校验**：`src/ui/copilot/copilotEntityResolver.ts` 是项目、项目组、分类规则、事件链、节点、邮件、记忆引用的唯一解析器；名称或编号不存在时在生成提案前就以结构化错误码拒绝，并返回真实可选项供模型同回合自愈。
- **全库条件过滤**：`src/ui/services/serverBulkQueryEngine.ts` 以正向条件（关键词、特殊类型、规则、发件人、天数/月数、日期区间）与反向条件（排除关键词、排除规则）在本地库一次性解析命中集，并输出 `byRule` / `byAge` / `byType` 统计，避免让模型遍历全部邮件。
- **区间差集同步规划**：`src/core/store.ts` 的 `mergeIntervals` / `subtractInterval` / `computeUncoveredSyncWindows` 用纯数学规划“哪些时间段还没同步过”，重复同步与范围扩展只拉取缺口，零 `emails.toArray()` 全表扫描。

**交给 LLM 的部分（本质概率性任务）：**

- 语义分类与优先级判断（Stage 1 初筛）；
- 高密度摘要与结构化字段提取（Stage 2 提取）；
- 非结构化字段（截止时间、金额、人名、地点等）的抽取；
- 流式简报的自然语言归纳（Stage 3）；
- 自然语言层面的工具意图编排（Copilot 决定该调哪个工具、传什么参数）。

一句话总结：**确定性代码负责“事实、范围、边界、安全”，LLM 负责“理解、归纳、表达”**。任何把范围决策、外键存在性或安全开关交给模型的写法，都属于架构违规。

### 1.3 明确的非目标（Explicit Non-Goals）

智件箱刻意不做以下事情，且这些“不做”是被源代码与门禁测试强制保证的：

1. **不做原邮件的写侧治理**：全链路严禁调用 `messenger.messages.delete` / `messages.move` / `messages.update` 等修改原邮箱 IMAP 状态的 API。所有“清理、忽略、移出项目、永久删除”都只作用于插件本地存储（本地邮件副本、提取项、简报、防重导墓碑等）。原邮箱永远被视为只读。
2. **绝不代写或自动代发外部邮件**：扩展不提供“由 AI 起草并自动发送回复”的能力。原因是邮件正文是不可信数据，提示词注入可能诱导模型生成社会工程学内容；自动外发会把“数据泄漏”升级为“以用户名义对外攻击”。这是硬性非目标。
3. **不做多租户云同步后端**：没有账号系统、没有云端协作、没有跨设备自动同步。跨设备迁移只能通过显式的本地配置存档导入/导出完成，且导出时自动剔除全部模型密钥。
4. **不托管密钥明文**：`named_secrets` 表单向只写、不可回读；Copilot 与导出的 `.json` 存档都物理接触不到任何 API Key 明文。

---

## 第 2 章 技术栈选型与源码目录全景拓扑

### 2.1 核心技术栈

| 层次 | 选型 | 关键约束 / 说明 |
| --- | --- | --- |
| UI 框架 | React 18 | 函数组件 + Hooks，`startTransition` 在后台跑批时降低渲染优先级 |
| 语言 | TypeScript Strict | 全仓零 `any`、零 `@ts-ignore` / `@ts-expect-error` |
| 本地数据库 | Dexie v13（封装 IndexedDB） | 主库 `CleverInboxDB` 26 张表；正文库 `CleverInboxBodyDB` 独立 schema v1 |
| 样式 | Tailwind CSS | 锐利高对比设计令牌，全局圆角严格 `0–4px`，禁止玻璃拟态与大阴影 |
| 构建 | Vite 多入口 | `dashboard.html`（工作台）+ `background.js`（MV3 后台） |
| 打包 | `scripts/package-xpi.mjs` | 自研零外部依赖纯 Node：`zlib.deflateRawSync` + 手写 CRC32 + UTF-8/ASCII 校验 |
| 测试 | Vitest + Fake-IndexedDB + Playwright | 单测覆盖状态机/契约/文档完整性，端到端验证真机交互 |

补充说明：

- **打包器不依赖任何第三方库**：`scripts/package-xpi.mjs` 从 `dist/` 收集文件，按本地文件头 + 中央目录 + EOCD 三段手工写出 ZIP（`.xpi` 本质是 ZIP），压缩使用 Node 内置 `zlib.deflateRawSync`，CRC32 使用自建查表。打包前强制校验 `manifest.json`：`manifest_version === 3`、`gecko.id === "clever-inbox@local.extension"`、`strict_min_version === "128.0"`、`background.scripts` 含 `background.js` 且 `background.type === "module"`，以及 `name` / `short_name` / `description` / `action.default_title` 必须是非空、可见 ASCII。产物名为 `clever-inbox-v<version>.xpi`。
- **开发靶场只在 DEV 构建存在**：`scripts/smoke.ts`、`scripts/viteHarnessPlugin.ts`、`scripts/harnessDataset.ts` 等开发辅助脚本仅服务于本地联调，生产构建（`NODE_ENV=production`）与打包产物必须零开发靶场残留（由 `tests/phase5Packaging.test.ts` 二进制解包扫描强制保证）。

### 2.2 源码模块全景职责映射

> 下列路径均为真实文件，职责描述与当前 `src/` 一致。

**入口与门面**

- `src/index.ts`：UI 访问核心层、适配器、类型与 i18n 的**唯一公共门面**。`src/ui/` 严禁深层直接 import `core/`、`adapters/`、`types/`、`i18n/`，一律经由 `src/index.ts`（架构边界红线）。
- `src/background/index.ts`：MV3 后台入口，点击扩展栏图标打开或激活 `dashboard.html`。
- `src/ui/bootstrap.tsx`：工作台挂载入口，负责冷启动水合屏障、错误边界与启动失败回退界面。

**适配器 `src/adapters/`**

- `thunderbird.ts`：真实 MailExtension 只读桥接，`ThunderbirdAdapter` 实现 `listAccounts` / `listNew` / `getRaw` / `refetchRawEmail` / `openInClient`，所有 WebExtension 调用经 `raceWebExtCall` 硬超时。
- `thunderbirdSupport.ts`：超时常量 `THUNDERBIRD_WEBEXT_TIMEOUTS`、`raceWebExtCall`、`WebExtTimeoutError`、文件夹遍历与重取目标解析等支撑函数。
- `thunderbirdMime.ts`：多部分邮件正文/图片/附件提取类型与解析辅助。
- `mimeExtractor.ts`：`extractFullMimeData` 等 MIME 全量提取逻辑。
- `mock.ts`：离线演示适配器，用于无 Thunderbird 环境的演示与测试。

**核心领域 `src/core/`**

- `store.ts`：`CleverInboxStore`（Dexie v13）、同步区间数学（`mergeIntervals` / `subtractInterval` / `computeUncoveredSyncWindows`）、`ScopedEventChainInverseDelta` 计算与应用、清理回收快照、墓碑与回拨、配置快照与提示词策略等。
- `engine.ts`：核心引擎 API 契约与调度入口。
- `runner.ts` / `runnerState.ts` / `runEpoch.ts`：跑批执行器、运行状态与“停止纪元”隔离（防止取消后脏写回）。
- `cleaner.ts`：确定性 HTML → 纯文本清洗、链接占位符映射、邮箱 ID 计算（`computeEmailId`）。
- `emailDehydrator.ts`：RFC 5322 头预构、主线程外零损脱水、广播邮件克隆。
- `llmClient.ts`：模型客户端（`callTextLLM` / `callStructuredLLM` / `callStreamingTextLLM` / Copilot 调用），`resolveThinkingFields` 默认显式注入禁用思考。
- `prompts.ts` / `microBatchPrompts.ts`：三阶段提示词构建、非授信邮件围栏、微批打包提示词。
- `bbrConcurrencyPool.ts`：自适应并发池（BBR 升降窗）。
- `writeBehindFlusher.ts`：写后缓冲刷盘（32 封 / 500ms 原子微批）。
- `factAnchorVerifier.ts` / `verifier.ts`：事实锚点核验与校验。
- `repairSignature.ts`：双哈希签名（`stage1_sig` / `stage2_sig`），零 API 调用跳过已合规邮件。
- `eventChains.ts`：事件链归并、`MAX_EVENT_CHAIN_NODES = 100` 上限与同义链收敛。
- `tagHygiene.ts` / `patcher.ts` / `namedKeys.ts` / `scopeFilter.ts` / `exporter.ts`：标签卫生、配置补丁、命名密钥、范围过滤与导出。

**UI 服务 `src/ui/services/`**

- `runtime.ts` / `runtimeSupport.ts`：运行时装配、账户探测（`detectMailClient`）、账户读取兜底与本地账户收集。
- `windowedAdapter.ts`：`WindowedAdapter` 包装真实适配器，施加时间下限、账户白名单、未覆盖区间过滤、原始正文拉取回调与持久化等待。
- `pipelineEngine.ts`：三阶段流水线引擎 `createPipelineEngine`，并发常量 `PER_ACCOUNT_PREFETCH_CONCURRENCY = 5`、`GLOBAL_PREFETCH_CONCURRENCY = 8`、`FETCH_MICRO_BATCH_SIZE = 12`、`FETCH_MICRO_BATCH_INTERVAL_MS = 350`、`BOUNDED_PIPELINE_WINDOW_SIZE = 320`。
- `pipelineSupport.ts` / `aiPipelineBridge.ts`：流水线支撑与 AI 桥接、收尾阶段 `FinalizingStage`。
- `llmRateGovernor.ts`：统一端点限流治理器（`createGovernedFetch` + `EndpointState`），AIMD 自适应并发、RPM/TPM 双令牌滑窗、429 感知与熔断。
- `batchAcceleratorPool.ts`：可选批处理并发加速服务池。
- `dataRepairEngine.ts`：分层 AI 修复引擎、持久化断点、`REPAIR_CONCURRENCY = 3`。
- `localCleanupEngine.ts` / `cleanupRecycleService.ts`：本地精细清理与短期回收快照（100% 可撤销）。
- `checkpointService.ts` / `workspaceBackup.ts`：全局存档与工作区备份、存档文件导入导出（剔除密钥）。
- `promptPolicyStore.ts`：动态提示词策略存储与工厂版本迁移。
- `serverBulkQueryEngine.ts`：全库批量条件过滤与 `byRule` / `byAge` / `byType` 统计。
- `currentFilterResolver.ts`：`hasNarrowingUiFilter` 与“当前筛选集”统一解析（空筛选熔断的唯一判定点）。
- `radarSelector.ts` / `radarStore.ts`（state）：高优雷达统一选取、已读与显示范围。
- `orphanSelfHealService.ts`：启动期孤儿外键自愈。
- `eventChainService.ts` / `emailTranslationService.ts` / `htmlDomTranslation.ts` / `emailSearch.ts` / `keyFile.ts`：事件链服务、翻译、DOM 翻译、检索与密钥文件。
- `emailBodyStore.ts` / `bodyBackfillService.ts`：独立正文库 `CleverInboxBodyDB` 与正文回补。

**UI 状态 `src/ui/state/`**

- `workspaceLiveStore.ts`：工作区实时视图总线，Dexie `liveQuery` 节流/解绑/重订阅、`forceRefreshWorkspace`、`ci_workspace_mutation_bus` 跨标签页广播。
- `uiStore.ts` / `chatStore.ts` / `projectStore.ts` / `manualOverrideStore.ts` / `radarStore.ts` / `memoryStore.ts` / `tokenStore.ts`：界面偏好、对话、项目、手动覆盖、雷达、记忆与 Token 计费状态。

**智能助手 `src/ui/copilot/`**

- `copilotToolSpecs.ts`：**20 个工具的唯一事实源** `COPILOT_TOOL_SPECS`，系统提示词与 `TOOL_NAMES` 均由其派生。
- `copilotTools.ts`：工具名允许列表、协议解析与抢救解析。
- `copilotToolRunner.ts`：工具执行与预览计划构建、空筛选熔断、删链上限与分片。
- `copilotEntityResolver.ts`：领域外键强校验与同回合自愈。
- `copilotApply.ts`：确认后应用、零 `clear()` 范围化逆增量、撤销与对话回滚、`BATCH_APPLY_CHUNK_SIZE = 80`。
- `copilotContext.ts` / `copilotReplySanitizer.ts` / `copilotRuntime.ts`：上下文构建、回复消毒、运行时协议韧性。
- `CopilotSidebar.tsx` / `CopilotMessageList.tsx` / `ToolConfirmCard.tsx` / `LockedEditsReviewModal.tsx` / `LockedEditsStandalonePage.tsx` / `lockedEditsReviewBus.ts` / `MemoryNotepadModal.tsx`：侧边栏、消息列表、确认卡、锁定修改审核与记忆便签。

**页面与组件 `src/ui/pages/`、`src/ui/components/`**

- 含 8 档同步范围预设 `SyncScopeControls.tsx` / `SyncScopeModal.tsx`、动态高优雷达 `HighPriorityRadar.tsx`、流式简报 `TodayBriefingPanel.tsx`、收尾阶段标签 `finalizingStageLabel.ts`、行动反馈浮层 `ActionFeedbackOverlay.tsx`、批量加速池设置 `BatchAcceleratorPoolSection.tsx`、事件链管理 `EventChainManageModal.tsx`、从邮件建链 `CreateChainFromEmailModal.tsx` 等。

**其它**

- `src/i18n/`：核心语言包（冻结）与 UI 双语字典，中英键值 100% 对齐。
- `src/docs/`：内置双语手册 `MANUAL.zh-CN.md` / `MANUAL.en-US.md` 与 `index.ts`（以 `?raw` 打包 AI 规范进生产 bundle）。
- `public/`：`manifest.json`（纯可见 ASCII）等静态资源。
- `scripts/`：`package-xpi.mjs` 打包器与 DEV-only 开发靶场脚本。
- `tests/`：Vitest 单测与门禁（含 `phase5Packaging.test.ts`、`phase54VisualLayoutAndDocs.test.tsx`、`phase521SyncPresetsAndDocsIntegrity.test.tsx` 等）。

---

## 第 3 章 存储架构全景：Dexie `CleverInboxDB` v13 全 26 张表与演进史

### 3.1 双库结构

智件箱有两个互相独立的 IndexedDB 数据库：

1. **主库 `CleverInboxDB`**（`src/core/store.ts` 的 `CleverInboxStore`，当前 schema `version(13)`）：保存邮件信头与轻量正文预览、提取项、简报、配置、密钥元数据、同步覆盖、事件链、工作区状态、差量撤销与回收快照等结构化数据，共 **26 张表**。
2. **正文库 `CleverInboxBodyDB`**（`src/ui/services/emailBodyStore.ts` 的 `CleverInboxBodyDB`，schema `version(1)`，`CURRENT_BODY_SCHEMA_VERSION = 2`）：保存高容量正文实体 `bodies`（`&emailId, bodySchemaVersion, ingestionStatus, updatedAt`），包括 `bodyHtml` / `bodyPlain` / 附件元数据 / 日历事件 / 转发摘要 / `cidMap` / 清洗遥测等，避免把大正文塞进主库拖慢列表查询。

### 3.2 主库版本演进脉络（v1 → v13）

| 版本 | 新增 / 变化 | 表数 |
| --- | --- | --- |
| v1 | 初始核心表：`secrets`、`emails`、`items`、`reports`、`config`、`config_history` | 6 |
| v2 | 命名密钥绑定：`named_keys`、`named_secrets`、`slot_bindings` | 9 |
| v3 | 防重导与回拨：`tombstones`、`sync_rewinds` | 11 |
| v4 | 结构保持（迁移占位；索引未变） | 11 |
| v5 | 提示词策略、全局存档、差量：`prompt_policies`、`checkpoints`、`chat_deltas` | 14 |
| v6 | 差量正文分片：`chat_delta_chunks` | 15 |
| v7 | 事件链：`event_chains`、`event_nodes` | 17 |
| v8 | 邮件翻译缓存：`email_translations` | 18 |
| v9 | 数据修复断点：`repair_checkpoints` | 19 |
| v10 | 清理回收快照：`cleanup_recycle_snapshots`、`cleanup_recycle_chunks` | 21 |
| v11 | 事件链防复活抑制：`event_chain_suppressions` | 22 |
| v12 | 高容量工作区状态从 `localStorage` 迁入 IndexedDB：`chat_sessions`、`tracked_projects`、`manual_overrides` | 25 |
| v13 | 同步覆盖：`sync_coverage`；`emails` 新增复合索引 `[accountId+receivedAt]` | 26 |

> 兼容原则：Dexie 迁移只增不减，旧字段保持可读；升级只能通过新增 `this.version(n).stores({...})` 完成，绝不删除历史表或重命名主键。

### 3.3 按领域划分的 26 张表（精确表名、主键、索引）

> 索引字符串对照 `src/core/store.ts` 第 427–454 行的 `version(13).stores({...})`。`&` 表示唯一主键，`++` 表示自增主键，`[a+b]` 表示复合索引。

**（一）邮件与提取核心表（3 张）**

| 表 | 主键 | 索引定义 | 数据流向 |
| --- | --- | --- | --- |
| `emails` | `&id` | `&id, accountId, receivedAt, [accountId+receivedAt], status, syncBatchId` | 同步拉取的信头/降级正文；列表投影读取；`receivedAt` 索引支撑简报与区间初始化 |
| `items` | `&id` | `&id, emailId, ruleId, syncBatchId, receivedAt, importanceScore` | Stage 2 提取项；按 `emailId` 重写；雷达已读 `radarAcknowledged` 原位存储 |
| `reports` | `&id` | `&id, createdAt, batchId` | Stage 3 简报；`createdAt` 倒序展示；`batchId` 关联批次 |

**（二）模型凭证与槽位绑定表（4 张）**

| 表 | 主键 | 索引定义 | 数据流向 |
| --- | --- | --- | --- |
| `secrets` | `&slot` | `&slot` | 直填槽位密钥（`ModelSlotConfig`）；保存即清除同槽绑定 |
| `named_keys` | `&id` | `&id, name` | 命名密钥元数据（不含明文） |
| `named_secrets` | `&id` | `&id` | 命名密钥明文；**单向只写、应用层不回读** |
| `slot_bindings` | `&slot` | `&slot, keyId` | 槽位 → 命名密钥绑定 |

**（三）规则配置、提示词策略与全局存档表（4 张）**

| 表 | 主键 | 索引定义 | 数据流向 |
| --- | --- | --- | --- |
| `config` | `&key` | `&key` | 活动配置（`key: "active"`），读取时做 schema 自愈 |
| `config_history` | `++id` | `++id, createdAt` | 配置快照，上限 `MAX_CONFIG_SNAPSHOTS = 10` |
| `prompt_policies` | `&stage` | `&stage, updatedAt` | 三阶段动态提示词（默认/手动/助手/回滚来源） |
| `checkpoints` | `&id` | `&id, createdAt` | 全局存档，上限 `MAX_GLOBAL_CHECKPOINTS = 50`（置顶不淘汰） |

**（四）同步覆盖、回拨与防重导墓碑表（3 张）**

| 表 | 主键 | 索引定义 | 数据流向 |
| --- | --- | --- | --- |
| `sync_coverage` | `&accountId` | `&accountId, lastSyncedAt` | 每账户已覆盖时间段 `intervals`，驱动 `computeUncoveredSyncWindows` |
| `sync_rewinds` | `&accountId` | `&accountId` | 删除/清理后回拨游标，防止漏同步 |
| `tombstones` | `&emailId` | `&emailId, accountId, receivedAt, clearedAt, source` | 本地清理防重导墓碑，阻止同邮件被再次拉回 |

**（五）事件链、节点与防复活抑制表（3 张）**

| 表 | 主键 | 索引定义 | 数据流向 |
| --- | --- | --- | --- |
| `event_chains` | `&id` | `&id, topicKey, projectId, canonicalStage, lastActivityAt, updatedAt` | 事件链（主题、项目归属、阶段、最近活动） |
| `event_nodes` | `&id` | `&id, chainId, emailId, source, occurredAt` | 链内进度节点，`MAX_EVENT_CHAIN_NODES = 100` 上限 |
| `event_chain_suppressions` | `&id` | `&id, topicKey, projectId, updatedAt` | 永久删链的防复活抑制标记，重算不再复原 |

**（六）高容量工作区状态持久化表（3 张，v12 从 `localStorage` 迁入）**

| 表 | 主键 | 索引定义 | 数据流向 |
| --- | --- | --- | --- |
| `chat_sessions` | `&id` | `&id, updatedAt, createdAt` | 对话会话持久化 |
| `tracked_projects` | `&id` | `&id, setName, updatedAt` | 专项追踪项目持久化 |
| `manual_overrides` | `&emailId` | `&emailId, updatedAt` | 手动摘要覆盖/锁定，`overwriteManualLocks: false` 时写侧保护 |

**（七）差量撤销、回收站快照与辅助持久化表（6 张）**

| 表 | 主键 | 索引定义 | 数据流向 |
| --- | --- | --- | --- |
| `chat_deltas` | `&id` | `&id, seq, sessionId, userTurnId, assistantTurnId, createdAt` | 每回合写入的逆增量记录（支持 `Rollback before this turn`） |
| `chat_delta_chunks` | `&id` | `&id, deltaId, sessionId, [deltaId+chunkIndex]` | 差量邮件正文分片，按序重放 |
| `cleanup_recycle_snapshots` | `&id` | `&id, proposalId, deltaId, expiresAt, createdAt` | 本地清理短期回收快照，过期自动回收 |
| `cleanup_recycle_chunks` | `&id` | `&id, snapshotId, [snapshotId+chunkIndex]` | 回收快照分片载荷 |
| `email_translations` | `&cacheKey` | `&cacheKey, emailId, targetLanguage, createdAt` | 邮件翻译缓存 |
| `repair_checkpoints` | `&id` | `&id, updatedAt` | 数据修复断点（`id: "active"` 单活动断点） |

> 合计：3 + 4 + 4 + 3 + 3 + 3 + 6 = **26 张表**，与 `version(13).stores({...})` 完全一致。

---

## 第 4 章 四大核心引擎内部机制深度拆解

### 4.1 防挂死同步与区间差集引擎

**4.1.1 `raceWebExtCall` 分级硬超时**

所有 Thunderbird WebExtension 调用都经由 `src/adapters/thunderbirdSupport.ts` 的 `raceWebExtCall` 包裹，超时常量冻结在 `THUNDERBIRD_WEBEXT_TIMEOUTS`：

| 调用 | 常量 | 超时 |
| --- | --- | --- |
| `accounts.list` / `messages.query` / `messages.continueList` / `folders.query` | `queryListMs` | `10_000` ms |
| `messages.get`（取信头） | `getHeaderMs` | `5_000` ms |
| 附件 / 内联文本列举 | `listPartsMs` | `4_000` ms |
| `messages.getFull`（取完整 MIME 正文） | `getFullMs` | `10_000` ms |

`raceWebExtCall` 内部同时监听超时定时器与 `AbortSignal` 的 `abort` 事件：用户点击停止时，abort 回调在同一事件循环内立即 `reject(AbortError)`，无需等待底层 Promise 自然结束（可在单帧 `<16ms` 预算内逃逸），从而保证“停止”按钮不会因为一个挂死的网络调用而卡住整条流水线。超时抛出 `WebExtTimeoutError`（携带 `label` 与 `timeoutMs`），便于上层按调用类型决定降级策略。

**4.1.2 `messages.getFull` 超时优雅降级**

若 `messages.getFull` 超时或失败，`ThunderbirdAdapter.getRaw` 不会让整批同步失败，而是：

1. 用信头信息（主题、发件人、日期、文件夹）构造一条**信头记录**；
2. 标记 `ingestionStatus: "partial_error"` 与 `needsBodyRefetch: true`；
3. 正文为空时退化为 `[subject, sender]` 拼接，保证至少有可读文本。

下次同步时，`pipelineEngine` 的 `retryNeedsBodyRefetchEmails` 识别这些行，通过 `windowedAdapter.refetchRawEmail` 回补完整正文、清除标记，并重新走 Stage 1/2 清洗与提取。这样“一个慢件”不会拖垮“整批 24 封”的吞吐。

**4.1.3 `computeUncoveredSyncWindows` 区间数学**

- `mergeIntervals`：先清洗非法/倒序/非有限区间，再按 `fromTs` 升序合并相接或重叠区间（相邻 `next.fromTs <= current.toTs + 1` 即合并）。
- `subtractInterval`：从已合并区间集合中挖去 `[cutFrom, cutTo]`，保留左右残段后再合并。
- `computeUncoveredSyncWindows(requestedFromTs, requestedToTs, coveredIntervals, overlapMs = SYNC_COVERAGE_SAFETY_OVERLAP_MS)`：把“已覆盖区间”向内收缩 `overlapMs`（默认 `SYNC_COVERAGE_SAFETY_OVERLAP_MS = 120_000`，即两分钟时钟漂移缓冲）后作为“可跳过段”，游标从 `reqFrom` 推进，输出真正需要拉取的窗口集合。

工程收益：

- 重复同步**零 `emails.toArray()` 全表扫描**——只需读取每账户一条 `sync_coverage` 记录即可规划窗口；
- 从 `7天` 扩展到 `1个月 / 3个月 / 1年` 时，只拉取历史缺口 + 极短尾部重叠窗口，而不是整段重拉；
- `recordSyncRewind` / `carveOutSyncCoverage` 在删除、清理后把相应时间段从覆盖集合中挖掉，确保漏删不会导致漏同步。

**4.1.4 `windowedAdapter` 并发与流式落盘**

- 连接池：`PER_ACCOUNT_PREFETCH_CONCURRENCY = 5`（单账户）/ `GLOBAL_PREFETCH_CONCURRENCY = 8`（全局），通过 `runAccountFairPool` 做账户公平调度，避免单账户挤占全部并发。
- 流式微批：`FETCH_MICRO_BATCH_SIZE = 12`、`FETCH_MICRO_BATCH_INTERVAL_MS = 350`，`AsyncBatchQueue` 边拉、边落盘、边送洗；`BOUNDED_PIPELINE_WINDOW_SIZE = 320` 约束在途邮件窗口，防止内存无限增长。
- `WindowedAdapter` 额外施加：`setMinTimestampFloor` / `setAccountMinTimestamps`（时间下限）、`setIncludedAccountIds`（账户白名单）、`setUncoveredWindows`（仅接受未覆盖区间内的邮件）、`setBlockedEmailIdsProvider`（墓碑拦截）、`setOnRawFetched`（正文回调）与 `awaitRawPersistence` / `flushRawPersistence`（正文落盘等待）。

### 4.2 高吞吐三阶段 AI 流水线与分层修复引擎

**4.2.1 确定性脱水与注入隔离**

`emailDehydrator.ts` + `cleaner.ts` 负责把原始 MIME/HTML 变为“既省 token 又不丢事实”的纯文本：预构 RFC 5322 头、剥离脚本/样式/跟踪像素、抽离链接为占位符映射（`linkMap`）、克隆相同广播邮件。所有非授信正文在送入模型前用随机 token 围栏 `<<<UNTRUSTED_EMAIL_xxx>>> ... <<<END_UNTRUSTED_EMAIL_xxx>>>` 包裹；`neutralizeFenceMarkers` 会中和正文中伪造的围栏标记，防止邮件内容“越狱”。

**4.2.2 `llmRateGovernor` 统一端点治理**

`createGovernedFetch` 包装全局 `fetch`，以端点（origin + 基础路径）为单位维护 `EndpointState`：

- **档位配置** `PROFILES`：`turbo`（初始 12 / 最大 36 / 最小 4，无限 RPM/TPM）、`balanced`（`rpmLimit 180`、`tpmLimit 600_000`、初始 6 / 最大 8 / 最小 2）、`steady`（`rpmLimit 45`、`tpmLimit 120_000`、初始 2 / 最大 4 / 最小 2）。
- **AIMD 自适应并发**：成功时按 `+1 / 每 3 次成功` 缓慢升窗（turbo 冷启动未遭遇限流且并发 < 24 时按 `+2 / 每 2 次成功` 快升）；遇到限流状态 `429 / 503 / 529` 时并发按 `×0.7` 收缩并进入半开探测。
- **RPM/TPM 双令牌滑窗**：维护 60 秒滑动窗口，`slidingWindowWait` 计算需等待的毫秒数；`estimateBilingualTokens` 按中日韩字符 `×1.15`、其它字符 `×0.28` 估算，并用 `tokenCalibrationFactor`（0.6–1.8，指数平滑）根据真实用量校准。
- **429 去重冷却**：解析 `retry-after-ms` / `retry-after`，同世代迟到的 429 只做一次窗口收缩、不重复计数；退避调度 `DEFAULT_BACKOFF_SCHEDULE = [3_000, 7_000, 15_000, 25_000]` 带 ±10% 抖动。
- **连续熔断安全暂停**：连续 `DEFAULT_CIRCUIT_BREAKER_EPOCHS = 6` 个“零进展”拥塞世代后触发安全暂停并保留断点；`403` 连续 3 次后不再重试（鉴权/计费类致命错误），`401/402` 直接返回。
- **HTTP/1.1 代理钳位**：检测到 `nextHopProtocol === "http/1.1"` 时把并发上限钳到 `HTTP11_CWND_MAX = 6`、下限 `2`，避免代理层连接复用瓶颈被误判为服务端限流。

可选的 `batchAcceleratorPool.ts` 允许多端点分流，进一步抬高吞吐；默认不启用，避免把简单场景复杂化。

**4.2.3 轻重分道、微批打包与事实核验**

- Stage 1 初筛：按轻重邮件双桶、在 `<= 6,500` token 预算内装箱，以约 3:1 的 WRR（加权轮询）交错打包，兼顾速度与公平。
- Stage 2 提取：按 `email.id` 聚合，同一邮件的多个事项一次性提取，去重重复正文；困难条目路由到独立慢思考通道。
- `factAnchorVerifier.ts` 的 `verifyEmailFactAnchors`：确定性比对数字、日期、量词等锚点，拦截数字幻觉与未翻译英文，必要时执行恰好一次定向纠偏。
- `llmClient.ts` 的 `resolveThinkingFields`：`thinkingMode` 未显式给出时默认 `"disabled"`，向 OpenAI 兼容端点注入 `thinking: { type: "disabled" }`（部分端点用 `thinkingConfig: { thinkingBudget: 0 }`），消除推理型模型的隐式思考延迟与 token 浪费；端点明确拒绝该字段时一次性降级并记忆。

**4.2.4 写后缓冲、运行纪元与双签名漏斗**

- `WriteBehindFlusher`：`DEFAULT_FLUSH_BATCH_SIZE = 32`、`DEFAULT_FLUSH_INTERVAL_MS = 500`，把结果合并为原子微批事务提交；事务内执行墓碑拦截、在途手动锁保护（`isConcurrentlyLocked` / `overwriteExistingLocks`）与雷达已读继承，保证锁与已读状态不被覆盖。
- `runEpoch.ts`：每次跑批分配一个“运行纪元”，停止或切换任务后旧纪元写入被丢弃（`isStale` / `discard`），实现“取消后零脏写回”。
- `repairSignature.ts`：`computeDualRepairSignatures` 产出 `combined` / `stage1Sig` / `stage2Sig`，分别覆盖仅影响 Stage 1 决策的输入与仅影响 Stage 2 的输入（规则、提示词、阈值、最大标签数、输出语言、项目上下文等）。签名持久化在 `item.ext["repair_sig"]` 等位置，后续智能审计可零 API 调用跳过已合规邮件。

**4.2.5 Stage 3 流式简报与三阶段收尾**

- 简报选取基于 `receivedAt` 索引直接取范围，`prepareBriefingCompactPayload` 把条目压缩为 `CompactItem`，在 `32,000` 字符直出预算内裁剪，超大范围按 `2~3` 片并发浓缩；超过 30 分钟的过期验证码被过滤。
- `callStreamingTextLLM` 使用 SSE 逐段上屏；中途取消会丢弃草稿、保留上一份完整简报、不写库，绝不推进日常检查点。
- 跑批达到 100% 后进入 `FinalizingStage` 三阶段收尾状态机：`reconciling_chains`（归并事件链）→ `cleaning_tags`（清理孤儿标签）→ `refreshing_views`（刷新视图）；`finalizingStageLabel.ts` 把阶段映射为双语界面文案，暂停/停止在此期间锁定为“正在收尾保存…”。

---

### 4.3 响应式视图同步总线与原位状态不变量

**4.3.1 `workspaceLiveStore` 的实时查询节流与防失聪**

`src/ui/state/workspaceLiveStore.ts` 用 Dexie `liveQuery` 订阅工作区数据，但在后台大批量跑批（同步或数据修复）期间做主动节流/解绑：

- `THROTTLE_MS = 1_000` 控制提交频率；`isBackgroundBusy()`（`getJobState().running || isDataRepairRunning()`）为真时，新数据进入 `pendingData` 并延迟提交，列表预览正文截断到 `LIST_PREVIEW_MAX_CHARS = 200`。
- 跑批开始时 `handleBusyTransition` 解除订阅并递增 `subscriptionGeneration`（防止旧订阅回灌），跑批结束后 `start()` 重新订阅并 `void refreshWorkspaceLiveStore()`，避免“跑批期间大量写入把主线程拖死”以及“结束后视图失聪不再更新”。

**4.3.2 写后显式刷新协议**

写操作（确认卡应用、撤销、对话回滚、治理、清理等）结束后统一调用 `forceRefreshWorkspace()`：

1. 动态 import 各状态模块，`Promise.all` 冲刷项目、手动覆盖、对话持久化；
2. 失效邮件检索索引 `invalidateEmailIndex`；
3. 重新同步项目与手动覆盖、重读雷达已读、记忆、界面偏好、账户日期；
4. 空闲时重水合对话；
5. `refreshWorkspaceLiveStore()` 刷新实时快照并重连 `liveQuery`；
6. `refreshEpoch += 1; notifyEpoch()`，所有 `useWorkspaceRefreshEpoch()` 订阅者即时重渲染；
7. 派发 `window` 事件 `ci:prompt-policy-updated`（提示词策略同步）；
8. 需要时广播跨标签页变更。

顶栏“刷新”按钮以 `{ broadcast: false, source: "manual" }` 调用，只重读本地数据，不联网、不耗额度。

**4.3.3 `ci_workspace_mutation_bus` 跨标签页同步与防乒乓**

`broadcastWorkspaceMutation()` 通过 `BroadcastChannel("ci_workspace_mutation_bus")` 广播 `{ type: "ci_workspace_mutated", senderTabId, timestamp }`，并以 `localStorage` 键 `ci_workspace_mutation_bus.event` 作为兜底（不支持的宿主仍能跨标签页通知）。`handleRemoteMutation` 会忽略自身 `senderTabId`，且远端处理一律以 `broadcast: false` 刷新，**杜绝无限回环（乒乓死循环）**。主工作台、独立锁定修改审核页、多开页因此能实时收敛到一致视图。

**4.3.4 原位状态不变量**

- `radarAcknowledged` 原位存储在条目行/邮件行上，跨“重跑、正文补齐、数据修复”原位继承（`saveEmailItems` 与 `WriteBehindFlusher.commitChunk` 都会在写入前检测并保留已读），零堆积、无需额外副表。
- `overwriteManualLocks: false` 时，用户手动锁定的摘要/单元格不会被 AI 批量写入覆盖；写侧在事务内二次校验在途锁，防 TOCTOU。
- 删除项目/删链后，`forceRefreshWorkspace` 会清理失效的 `selected_email_id` / `active_project_id`，避免悬空选择。

### 4.4 智能助手（Copilot）全可达与安全事务架构

**4.4.1 协议韧性三保险**

1. **原生 OpenAI `tools`**：优先发送 `tools` + `tool_choice: "auto"`。
2. **JSON 工具指令降级**：端点以 `400/422/501` 拒绝原生工具协议时，自动无缝降级到 JSON 信封（`{ tool_calls: [...], reply }`），且不重复发送被拒形状。
3. **抢救解析 + 渲染消毒**：`copilotTools.ts` 的 `parseFallbackToolCallsFromContent` 从混杂 DSML/XML/代码块/单动作对象中抢救工具调用；`copilotReplySanitizer.ts` 的 `sanitizeCopilotDisplayReply` 在渲染前剥离工具调用残片、围栏标记与控制载荷，只保留自然语言正文，作为“前端防协议乱码铁闸”。

**4.4.2 `live_screen_digest` 有界屏幕视野**

实时屏幕摘要经压缩后有界注入（约 `880` 估计 token，`<= 900`），并在当前筛选、可见事件链、项目概览、雷达卡片之间做收缩阶梯；`radarAcknowledged` 与 `currentlyDisplayedRadarIds` 让“所见即所得”的范围锁定精确到屏幕上的卡片，避免大工作区挤爆对话上下文。

**4.4.3 领域外键强校验与同回合自愈**

`copilotEntityResolver.ts` 在构建提案前核对项目、项目组、分类规则、事件链、节点、邮件、记忆的真实存在性；不存在时返回结构化 `errorCode` / `field` / `userFriendlyMessage` / `validCandidates`，模型可在同一回合自行改对。自由事件链别名（`自由事件链` / `free` / `unassigned` / `__free__` 等）解析为 `projectId: null` 的独立链，而不是凭空新建或误挂项目。

**4.4.4 全库扫描、空筛选熔断与反截断**

- 正向 + 反向条件由 `serverBulkQueryEngine.ts` 一次性解析命中集，输出 `byRule` / `byAge` / `byType`。
- **空筛选熔断**由 `currentFilterResolver.ts` 的 `hasNarrowingUiFilter()` 统一判定；当 `useCurrentFilter` / `range: "filtered"` 请求没有有效收敛条件时，`copilotToolRunner.ts` 返回 `errorCode: "NO_ACTIVE_UI_FILTER"` 且**零写入**，杜绝“无筛选一键误伤全库”。
- **反截断**：模型若把截断预览（如 20/50 条）的 id 列表和批量条件一起传入，服务端自动扩展为完整筛选命中集，而不是只动预览切片。
- **删链上限**：`DELETE_CHAINS_LIMIT = 5000`，超限拒绝并提示收窄或分批；`delete_chains` 的过滤条件直传架构允许模型只传条件、不传 `chainIds`，避免“只删到预览的几十条”。

**4.4.5 分片渐进与零 `clear()` 范围化逆增量**

- 大批量应用按 `BATCH_APPLY_CHUNK_SIZE = 80` 分片、`DELETE_CHAINS_CHUNK_SIZE = 80` 提交，并在 `>= 50`（`LARGE_BATCH_WARNING_THRESHOLD = 50`）时给出大批量提醒。
- 应用/撤销/回滚使用 `Scoped Inverse Delta`（`computeScopedEventChainInverseDelta` / `applyScopedEventChainDelta`）：只记录本次触碰的事件链、节点、抑制标记与条目标志，撤销时只还原本批次涉及的行，**全程零 `table.clear()`**。因此单张确认卡可一键 `Undo`，任意历史对话气泡可 `Rollback before this turn` 严格逆序回滚，且不会误删批次之外的数据。

---

## 第 5 章 系统边界、已知限制与工程权衡

### 5.1 MV3 扩展页面生命周期限制

- MV3 后台 `background.js`（`src/background/index.ts`）只负责拉起/激活工作台标签页，不长期承载大批量同步或修复。因此**大批量同步 / 数据修复期间需要保持 `dashboard.html` 工作台标签页处于打开状态**。
- 工作台关闭前通过 `beforeunload` / `pagehide`（`src/ui/bootstrap.tsx` 的 `flushAllPersistence`）提示并冲刷持久化；中断后支持断点续跑（`repair_checkpoints` 与运行状态恢复）。
- 权衡：把重活放在可关闭的 UI 页，换来“后台进程不常驻、资源可控”，代价是关闭页面会中断长任务——因此用显式提示与断点续跑来弥补。

### 5.2 Thunderbird IMAP 底层连接池与离线缓存物理限制

- Thunderbird 的 IMAP 连接数与离线缓存由客户端自身管理，扩展只能通过 WebExtension API 间接访问；某些文件夹/账户在客户端尚未缓存时，`messages.query` / `getFull` 可能超时。这正是 4.1 硬超时与 `needsBodyRefetch` 降级存在的原因。
- 权衡：宁可先落一条“信头记录 + 待补正文”，也不让整个同步批次被单个慢文件夹卡死。

### 5.3 IndexedDB 磁盘配额与清理回收策略

- 浏览器/宿主对 IndexedDB 有磁盘配额限制。智件箱采用“主库 + 正文库”双库拆分，正文大对象独立存放，列表只读轻量投影；并提供四阶段本地精细清理与短期回收快照（`cleanup_recycle_snapshots` / `cleanup_recycle_chunks`，按 `expiresAt` 过期回收），在“可撤销”和“控体积”之间取得平衡。
- 权衡：回收快照有保留期限，超期后不可撤销；这是为了不让“撤销数据”本身无限膨胀。

### 5.4 安全隔离红线（不可协商）

- **密钥单向只写**：`named_secrets` 应用层不回读；Copilot 与导出的 `.json` 存档物理接触不到任何 API Key 明文。
- **安全开关只读**：`autoApproveLockedEdits` 等安全开关严禁被 AI 工具篡改，只能由用户手动在界面切换。
- **原邮件零修改**：全链路无 `messages.delete` / `messages.move` / `messages.update`，这是被测试强制的红线段（见第 1 章 1.3）。

---

## 第 6 章 长期维护操作手册（Engineering Maintenance Playbook）

### Playbook A：如何安全升级 Dexie 数据库版本（`v14+` 迁移规范与冷启动水合屏障）

**A.1 新增版本的规范**

在 `src/core/store.ts` 的构造函数末尾追加：

```ts
this.version(14).stores({
  // 原样保留 v13 的全部表与索引定义
  ...,
  // 新增表或新增索引（只增不减，保持旧字段可读）
  new_table: "&id, someIndex",
});
```

规则：

1. **只增不减**：不删除历史表、不重命名主键；旧字段保持可读。
2. **新索引安全添加**：在既有表上追加索引是安全的；删除索引会触发重建，需谨慎。
3. **数据迁移用 `.upgrade(tx => ...)`**：需要转换旧数据时，用事务内批量改写，绝不阻塞启动。
4. **同步更新正文库**：若涉及正文结构，改 `emailBodyStore.ts` 的 `CURRENT_BODY_SCHEMA_VERSION` 并做兼容读取。
5. **回归测试**：新增/更新 `tests/phase52x*.test.tsx` 覆盖迁移路径与冷启动。

**A.2 冷启动水合屏障检查清单（关键）**

`src/ui/bootstrap.tsx` 的 `mountApp` 中，水合必须满足以下顺序与保护：

```ts
const [_chatHydrated, hydratedProjects, _overridesHydrated, _radarHydrated] = await Promise.all([
  hydrateChatStoreFromDb(store),
  hydrateProjectsFromDb(store),
  hydrateManualOverridesFromDb(store),
  hydrateRadarAcknowledgedFromDb(store),
]);
// 仅当项目水合真正成功时，才运行孤儿外键自愈
if (hydratedProjects.ok === true) {
  try { await healWorkspaceOrphanReferences(store); } catch { /* 不得阻断启动 */ }
}
```

检查清单：

- [ ] `Promise.all([...])` 必须在 `healWorkspaceOrphanReferences`（`orphanSelfHealService.ts` 的 `healWorkspaceOrphanReferences`）之前完成。
- [ ] **严禁在 DB 读取抛错 / 水合未成功时以空内存列表运行孤儿自愈**：否则空 `validProjectIds` 会把所有有效事件链的 `projectId` 误清零为 `null`。当前实现用 `hydratedProjects.ok` 守卫，任何重构都不得移除此守卫。
- [ ] 水合失败只记录、不阻断启动（`try/catch` 包裹）。
- [ ] `migratePromptPolicies`、`hydrateDataRepairCheckpoint`、`pruneExpiredCleanupRecycleSnapshots` 的失败均不得阻断启动。

### Playbook B：如何新增第 21 个智能助手工具（6 步标准接入清单）

1. **唯一事实源注册**：在 `src/ui/copilot/copilotToolSpecs.ts` 的 `COPILOT_TOOL_SPECS` 注册参数 Schema 与权限级别（`read-only` / `propose-then-confirm`）；`TOOL_NAMES` 与系统提示词会自动派生，**绝不新增平行工具列表**。
2. **外键校验**：在 `src/ui/copilot/copilotEntityResolver.ts` 接入领域名称/编号校验与可读候选列表（`validCandidates`），让模型可同回合自愈。
3. **预览计划**：在 `src/ui/copilot/copilotToolRunner.ts` 实现预览构建；大批量命中走 `serverBulkQueryEngine.ts`，并接入 `hasNarrowingUiFilter` 空筛选熔断（返回 `NO_ACTIVE_UI_FILTER` 零写入）。
4. **应用与逆增量**：在 `src/ui/copilot/copilotApply.ts` 与 `src/core/store.ts` 实现分片写入（`BATCH_APPLY_CHUNK_SIZE = 80`）与零 `clear()` 的 `Scoped Inverse Delta` 逆操作，并在 `apply` / `undo` / `rollback` 末尾调用 `forceRefreshWorkspace()`。
5. **确认卡与文案**：在 `ToolConfirmCard.tsx` 与 `src/i18n/uiCopilot{Zh,En}.ts` 渲染零内部 ID、清晰展示修改前后值，并对 `>= 50` 大批量给出提醒的双语确认卡片；中英键值 100% 对齐。
6. **契约与测试**：更新 `docs/AI_INTERFACE_SPEC.md` 第 2 节新增 `### 2.21 \`tool_name\`` 标题，并同步 `tests/phase54VisualLayoutAndDocs.test.tsx` 的工具计数断言（现为 20，新增后改为 21）；补充确定性单测与真 LLM 实弹门禁测试。

### Playbook C：发版前必跑的 5 道自动化质量门禁

1. **`npm run typecheck`**：TypeScript 严格零错误、零 `any`。
2. **`npm test`**：全量 Vitest 套件——覆盖核心状态机、UI 边界与反黑话正则、20 工具契约与逆增量回滚、区间同步与硬超时、文档完整性与死链扫描。
3. **`npm run build`**：`NODE_ENV=production` 生产构建，彻底剥离 DEV-only 开发辅助模块。
4. **`npm run package:xpi`**：`scripts/package-xpi.mjs` 校验 MV3 `manifest.json` 纯可见 ASCII 与 `gecko.id` 并打包生成 `clever-inbox-v<version>.xpi`；`tests/phase5Packaging.test.ts` 二进制解包扫描零开发残留、零 `U+FFFD`。
5. **版本同步一致性 + `git status` 洁净度**：`package.json`、`public/manifest.json`、`tests/phase5Packaging.test.ts` 与全套文档版本号对齐；`*.xpi` 与本地临时目录绝不入库。

---

## 附录：关键常量速查表

| 常量 | 值 | 位置 |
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
| AIMD 下限 / 上限（turbo） | `4` / `36` | `src/ui/services/llmRateGovernor.ts` |
| 限流状态集合 | `429 / 503 / 529` | `src/ui/services/llmRateGovernor.ts` |
| 熔断零进展世代阈值 | `6` | `src/ui/services/llmRateGovernor.ts` |
| 简报直出预算 | `32,000` 字符 | `prepareBriefingCompactPayload` |
| 同步范围预设 | `7d / 1m / 3m / 6m / 1y / 2y / 5y / 10y` | `src/ui/components/SyncScopeControls.tsx` |

---

*本文档以当前 `src/` 源码为唯一事实源。发现文档与代码冲突时，以可执行代码为准，并在同一次提交内修正本文档。*