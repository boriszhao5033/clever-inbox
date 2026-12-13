# Clever Inbox（智件箱）

[English](./README.md) | [AI 接口规范](./docs/AI_INTERFACE_SPEC.md) | [UI 接口契约](./UI_CONTRACT.md)

**版本：** v1.0.6 · **运行载体：** Thunderbird 128+ Manifest V3 · **模式：** 本地优先、零云端、BYOK

## 项目概览

**Clever Inbox（智件箱）** 是一个本地优先、零云端、BYOK（Bring Your Own Key，自带 API Key）的 AI 邮件智能工作台。它提供完整的 React + Tailwind 工作区 UI、全局 Copilot 侧边栏，并以 Thunderbird 128+ Manifest V3 扩展形式交付为本地 `.xpi`。UI 在浏览器中默认使用内置 `MockAdapter` 进入离线演示模式，在扩展内则自动切换到真实 Thunderbird 适配器。

所有邮件均在本机完成获取、清洗、分类与抽取，模型请求由本地运行时直接发往用户自行配置的 OpenAI 兼容端点。没有自建后端、没有遥测链路、没有云端数据库。

## v0.1.1 → v1.0.6 演进记录

| 版本 | 里程碑 |
| --- | --- |
| v0.1.1 | 核心封箱：六命令门面、八个模型槽位、五种无密钥导出、Thunderbird 打包。 |
| v0.1.2 | 邮件摄入全面升级：扩展正文库 v2、精简语义 HTML 蒸馏、BLUF 直述体摘要、确定性微摘要、更安全的原文阅读。 |
| v0.1.3 | 四阶段本地清理引擎、防重导记录、同步回退游标、Copilot 清理工具、用量横幅一键重置、游标加固、打包测试。 |
| v0.1.4 | **里程碑 2：** 重写内置双语手册，全面刷新仓库文档，新增 `docs/AI_INTERFACE_SPEC.md`，把 Copilot 工具注册表收敛为单一事实源，系统提示词由规范生成，`read_manual` 支持检索 AI 规范，`organize_project_table` 支持项目集，并为简报生成增加防黑话规则。 |
| v0.1.5 | **阶段 5.4.1：** 双模式自适应主题色，内置八款预设与自定义取色卡，安全对比度层级，并统一简报与详情页的紧凑按钮样式。 |
| v0.1.6 | **阶段 5.5：** 双层可编辑流水线指令与锁定安全保护、Copilot 指令诊断与修订工具、带名称的全局配置存档与对话回滚、单封 100 标签护栏与标签清理，以及逐层智能数据修复。 |
| v0.1.7 | **阶段 5.6：** 事项进展时间线与线下进展、专项颜色、自适应彩色简报标签与固定分类前缀、更安静的重点雷达、本地缓存的精简视图翻译，以及清理、回滚、备份与 Copilot 输出的里程碑 5 审计加固。 |
| v0.1.8 | **阶段 5.7：** 三路并发的数据修复与确定性预检跳过、Dexie v9 持久化断点续跑、对齐当前范围的精确进度与运行期控件锁定、当前生效模型透明化、视觉与简报上下文的统一围栏，以及代码、交互、AI 可达度与文档四维定版终审（v1.0 技术定版候选）。 |
| v0.1.9 | **阶段 5.8：** 双阶段自适应微批处理（`src/core/microBatchPrompts.ts`，初筛每批最多 8 封 / 2.8 万字符，深提取每批最多 5 条 / 2.2 万字符，并支持二分拆分回退到单封），主动式接口限流守护（`src/ui/services/llmRateGovernor.ts`，按端点滑动窗口、AIMD 并发、`Retry-After` 冷却与 401/402/403 立即暂停），180 秒心跳看门狗，新邮件优先的解耦首次同步与热窗口优先完成，以及在暂停、用量提醒、中断与鉴权错误下零丢失的断点保留。 |
| v0.1.10 | **阶段 5.9：** 默认指令版本迁移（`2026.12.v3`）与工厂更新提示条、一键同步；初筛新增 `tags` 与 `needs_deep_extraction` 快速通道，常规促销、已结清收据、过期验证码与常规通知不发起深提取；按批次上下文在 25 条与 800 词元预算内召回事件链；默认 `turbo` 全速限流守护；数据修复切换页面保持实时进度；事件链双模式与严格时间排序、详细管理、拆分、合并、一键清理及完整撤销；4200+ 封邮件首页 50 张卡片增量渲染。 |
| v0.1.11 | **阶段 5.10：** 工厂指令 v4（`2026.12.v4`）；微批截断抢救与单封 Markdown 预算裁剪；`LiveEventChainRegistry` 单写建链收敛，配合 `org:topic` 细粒度亲和锁与噪音门禁；`runEpoch` 世代取消栅栏；`computeRepairPromptSignature` 统一签名二次查验零请求跳过；初筛到深提取的跨阶段流式调度；限流冷却与单请求超时解耦；`structuredCache` LRU 与滑动窗口背压；仅开发态生效且生产构建零残留的本地 Web 靶场。 |
| v0.1.12 | **阶段 5.10.1：** 新增 `src/ui/services/htmlDomTranslation.ts` 网页排版原位翻译，完整保留图片、表格、样式与链接并安全替换链接文字；邮件详情顶栏在精简视图、网页排版与纯文本视图常驻「原文 / 译文 / 双语对照」，支持本地缓存复用与重新翻译；首页阅读区默认铺满整屏，新增置顶阅读、底部拖拽拉长与恢复屏幕高度；右侧摘要栏可收起为窄侧轨；关联邮件新增只读事件链标签页；并以 `MAX_EVENT_CHAIN_NODES = 100` 硬上限覆盖实时追更、对账、手动节点、绑定、合并、建链、直接写入与 Copilot 提案，另新增 `docs/AI_REACHABILITY_REPORT.zh-CN.md` 源码清点报告。 |
| v0.1.13 | **阶段 5.11：** 双模式极限吞吐引擎：Zero-CoT 按端点能力自适应注入、字节恒定的前缀缓存与单飞金丝雀预热、逐行流式 NDJSON；亚毫秒事实锚点校验与单封隔离重跑；RFC 5322 预构图、Web Worker 零损脱水与「洗一克多」广播克隆；仿 BBR 自适应并发池与可选掩码批处理加速池；无锁 Map-Reduce 建链；约 400ms 合并刷盘；Mode B `stage1_sig`/`stage2_sig` 双签名三级查验漏斗；`<50ms` `TaskAbortRegistry` 硬中断暂停与整封原子落库；规则页标签池与专项追踪事件链随滚动增量加载。 |
| v0.1.14 | **阶段 5.12（准 v1.0 封板）：** 19 个助手工具（6 个只读 + 13 个先预览后确认）；「锁定修改」工作流支持应用内弹窗、全屏与独立标签页审核、依赖前置自动接续，并提供只读的「自动批准」安全开关；Dexie v10 短期回收快照让本地清理 100% 可撤销与对话回滚；邮件治理（忽略/恢复与高优雷达消警）；项目全生命周期管理；工作区外观与阅读偏好透明回显；屏蔽重导留痕与配置存档检索、锁定及差异预览恢复；事件链写侧围栏与单事务原子提交；全写工具硬上限；CoW 流式修复快照；500 条分块 IndexedDB 批处理；BBR 升降窗与 429 回退。 |
| v0.1.15 | **阶段 5.13（终极吞吐与数据安全封板）：** 同世代 429 限流去重与单次半开探测恢复、连续 6 世代零进展安全暂停熔断并保留断点；三级流式超时与 `<= 4%` 有界对冲；Stage 1 轻重双桶在 `<= 6,500` 词元内装箱并按 3:1 交错；Stage 2 按邮件号聚合，独立慢思考通道；多语种量词事实锚点白名单与一次定向纠偏重试；32 封/500ms 原子写回刷盘并在事务内防并发手动锁覆盖；320 封滑动窗口、256 条脱水缓存与跑批期暂停全表扫描。 |
| v1.0.0 | **阶段 5.14（v1.0.0 正式封板）：** 实时流式今日简报（显式禁思与 400/422 能力降级记忆、原子中断不落库且不推进日常检查点）；按 `receivedAt` 索引范围直查并复用同轮结果；过期验证码入模过滤与精简载荷（`32,000` 字符直出预算、大跨度 `2~3` 片并发浓缩）；Copilot 定制简报基于精简载荷估算；以及跑批 100% 后透明的三阶段 `FinalizingStage` 收尾（`reconciling_chains` → `cleaning_tags` → `refreshing_views`），配合防误触按钮锁定与单遍表快照复用。 |
| v1.0.1 | **阶段 5.15（v1.0.1 收尾增强封板）：** 20 个助手工具（7 个只读 + 13 个先预览后确认）；原生 OpenAI `tools` 与端点自适应 400/422/501 JSON 降级；DSML/XML/JSON 混合脏响应抢救解析与 `sanitizeCopilotDisplayReply` 硬消毒；`live_screen_digest` 控制在 880 词元（`<= 900`）；主库升级 Dexie v11（22 张表）并新增 `event_chain_suppressions`，事件链批量硬删零复活、归档零平行链；新增 `read_radar`、`delete_chains` / `batch_remove_nodes`、`delete_briefings`；统一 `useCurrentFilter` 当前筛选集解析与 `propose_workspace_preferences` 偏好路由；打包生成 `clever-inbox-v1.0.1.xpi`。 |
| v1.0.3 | **阶段 5.17（v1.0.3 封板）：** Thunderbird 账户读取优先 `accounts.list(false)` 并可安全回退 `list()`，记录读取错误，账户接口失败时改用本地历史邮件兜底且零 `emails.toArray()`，同步范围窗口新增加载与故障提示；助手侧边栏改由真实滚轮、触摸与滚动条手势驱动，内容短暂收缩不误解钉，新提案仍自动贴底，「回到底部」可随时归位；`delete_chains` 会把 20/50 条截断预览编号智能扩展为完整筛选集（真实 `deepseek-flash` 实测 120 条精准删除 105 条），`read_event_chains` 支持 `limit: 200` 并输出截断警告，105 条应用按 80/105 实时显示进度且可完整撤销；HTTP 400 模型不存在时一次请求即失败并给出任务槽位与模型名诊断及设置/重试入口；确认卡应用与撤销失败会持久化为失败状态并提供重试卡；项目水合失败时自动熔断孤儿外键解绑；全局配置存档同步保护锁定修改；`callTextLLM` 默认注入 `thinking: { type: "disabled" }`；打包生成 `clever-inbox-v1.0.3.xpi`。 || v1.0.2 | **阶段 5.16（v1.0.2 封板）：** `copilotEntityResolver.ts` 统一外键核对与同回合自愈；`orphanSelfHealService.ts` 启动期孤儿外键自愈；`delete_chains` 支持 `onlyInactive14d` / `inactiveDays` 且单次上限放宽至 5000 条；对比表支持 `patch_table` 增量更新并保护 `lockedCells`；`radarScope` 可在首页当前展示与全部未处理提醒间切换；只读检索工具首行输出 `Summary:` 元数据；主库升级 Dexie v12（**25 张表**），新增 `chat_sessions` / `tracked_projects` / `manual_overrides`，撤销改用零整表 `clear()` 的范围化逆增量；并带来处理阶段透明、异常原因易懂与一键重试、翻看历史不跳屏、超 50 条确认卡可展开、专项追踪固定批量工具栏、居中删除弹窗与可暂停撤销通知条；打包生成 `clever-inbox-v1.0.2.xpi`。 |
| v1.0.6 | **阶段 5.20（v1.0.6 封板）：** Dexie v13 新增第 26 张表 `sync_coverage`；`computeUncoveredSyncWindows` 仅查询未覆盖缺口并保留 120,000 ms 重叠；`raceWebExtCall` 硬超时使挂起的 `messages.getFull` 降级为 `needsBodyRefetch` 并在下次同步补齐；`radarAcknowledged` 与手动摘要锁定在重跑、补齐和数据修复中保留；`public/manifest.json` 为纯英文 ASCII；打包产物为 `clever-inbox-v1.0.6.xpi`。 |
| v1.0.5 | **阶段 5.19（v1.0.5 封板）：** 新增 `serverBulkQueryEngine.ts` 本地全库批量匹配引擎，支持正向条件（`includeKeywords` / `allKeywords` / `specialTypes` / `ruleIds` / `senders` / `olderThanDays` / `olderThanMonths` / `dateBefore` / `dateAfter`）与反向条件（`excludeKeywords` / `excludeRuleIds`）并输出 `facets`；`hasNarrowingUiFilter()` 空筛选熔断让 `useCurrentFilter` / `filtered` 请求在无有效筛选时以 `NO_ACTIVE_UI_FILTER` 拒绝且零写入，保护整个邮箱；截断预览编号自动扩展、`restoreAllIgnored` / `restoreAllAcknowledged` 全量恢复，`search_local_emails`（默认 50、上限 200、超过 30 行紧凑显示、`offset`）与 `read_radar`（默认 100、上限 300、`offset`、正负向筛选）契约同步；雷达已读改为条目行零堆积保存并迁移旧记录，新增「一键知晓 6 个月前 (N)」与 8 秒撤销条，`radarAckDelta` 范围化撤销；配置存档文件可导出单份或当前配置（自动剔除模型密钥）并导入校验；打包生成 `clever-inbox-v1.0.6.xpi`。 |
| v1.0.4 | **阶段 5.18（v1.0.4 封板）：** 新增 `forceRefreshWorkspace()` 写后自动刷新：统一冲刷项目、手动覆盖与对话持久化，重读雷达已读、记忆、界面偏好与账户日期，空闲时重水合对话，刷新工作区实时快照并递增 `getWorkspaceRefreshEpoch()`；顶栏「立即同步」左侧常驻「刷新」按钮，仅重读本地数据、不联网不耗额度；新增 `BroadcastChannel("ci_workspace_mutation_bus")` 与 `localStorage` 兜底的跨页变更总线，远端处理以 `broadcast: false` 刷新，杜绝无限回环；高优雷达按宽度自适应 1~4 列、按高度至少 2 行，支持向下拖拽自动增行与一键恢复默认高度；`currentlyDisplayedRadarIds` 与 `radarScope: "displayed"` 精准锁定屏幕可见卡片；范围切换使用完整 `acknowledgeItemIds` / `acknowledgeEmailIds`，不会把 90 项截断为 60 项预览；同邮件多事项精准排除；跑批期间暂停实时查询并在结束后自动重连刷新，批量删链后自动清理残留勾选；打包生成 `clever-inbox-v1.0.4.xpi`。 |

## 工作区与 Copilot 能力

- **首页** —— 可收起、适应内容、拖拽调高的「今日简报」；整页顺滑滚动；三栏邮件工作区；详情左右与上下分栏拖拽。 更安静的重点雷达在没有紧急事项时会自动收成一行，并记住手动忽略的条目。
- **阅读** —— 精简排版支持表格、日历邀请、附件与折叠引文；原始邮件安全沙箱默认拦截远程图片，并提供纯文本视图。 精简视图支持按需翻译，并在本地缓存结果。
- **条目** —— BLUF 直述体摘要、已核验/不匹配字段胶囊与一键复制、普通通知微摘要、人工修正与锁定。
- **搜索与筛选** —— 本地多词模糊搜索，叠加分类、优先级、发件人、日期、附件与人工锁定筛选。
- **规则** —— 表单化规则增删改查、颜色、优先级、展示模式、提取字段、历史影响预览与一键回滚。 简报标签可使用分类或专项的自适应颜色，并支持固定前缀。
- **专项** —— 项目集树形分组、已忽略专项折叠、时间轴与对比表双视图、受保护的单元格内联编辑、手动列与邮件管理。事项进展时间线把邮件更新与线下进展、状态徽标和专项颜色合并呈现；事件链支持批量选择、批量删除或归档后一键撤销、永久删除防自动重建、已归档查看与取消归档，以及链内节点批量移除。
- **数据中心** —— 无密钥导出、正文补全、历史简报读取与保留最近若干份清理、四阶段本地清理、防重导记录、工作区备份、逐层智能或完整重跑的数据修复（支持当前筛选集），以及一键标签清理。
- **设置** —— Kilo 风格双栏可搜索设置，共七大模块：密钥、模型、外观、账户 AI 范围、用量守护、本地重跑维护与清洗简报指令。
- **全局 Copilot** —— 多会话、上下文水位与压缩、作用域长期记忆、二十个已注册工具（7 个只读 + 13 个先预览后确认）、带可视化差异的指令诊断、配置存档、对话回滚、确认卡片与撤销。

## 视觉 Token 与布局规范

v1.0.5 保持锐利、克制的编辑式工作台，并采用中性底色：

| Token | 浅色 | 深色 |
| --- | --- | --- |
| 画布 | `#FFFFFF` | `#171717` |
| 抬升表面 | `#FAFAFA` | `#1F1F1F` |
| 细实线边框 | `#E5E5E5` | `#2E2E2E` |
| 主文字 | `#171717` | `#F5F5F5` |
| 次文字 | `#737373` | `#A3A3A3` |
| 交互强调 | `#171717` | `#F5F5F5` |

- 圆角保持 `0–4px`；面板与表格为直角，按钮、输入框与徽标最多使用小圆角。
- 分层使用 1px 细实线与排版节奏，不使用阴影或渐变装饰。
- 平台自身保持黑白灰；分类颜色来自用户配置，只有已核验、不匹配与紧急状态使用语义色。
- 外观支持浅色、深色与跟随系统；`Ctrl/Cmd + Shift + L` 循环切换。

## 真实源码目录树（v1.0.6）

```text
clever-inbox/
├── docs/
│   └── AI_INTERFACE_SPEC.md          # AI 工具、数据、流水线与导出权威契约
├── public/
│   └── manifest.json                 # Thunderbird MV3 清单
├── scripts/
│   ├── smoke.ts                      # 离线/真实 CLI 冒烟
│   ├── package-xpi.mjs               # 生成 clever-inbox-v1.0.6.xpi
│   ├── harnessDataset.ts             # 仅开发态生效的本地 Web 靶场合集
│   └── viteHarnessPlugin.ts          # 仅开发态生效的本地 Web 靶场插件
├── src/
│   ├── background/
│   │   └── index.ts                  # MV3 入口，绑定 store、adapter、engine、queries
│   ├── core/
│   │   ├── cleaner.ts                # 确定性 HTML 清洗 + 链接映射 + 特殊路由
│   │   ├── engine.ts                 # 冻结的六命令门面 + 只读查询
│   │   ├── exporter.ts               # 五种无密钥导出
│   │   ├── llmClient.ts              # OpenAI 兼容客户端 + 脏输出自愈
│   │   ├── microBatchPrompts.ts       # 双阶段自适应批处理与标记中和
│   │   ├── namedKeys.ts              # 命名密钥辅助
│   │   ├── patcher.ts                # 补丁校验、差异、应用与外部 AI 配置包
│   │   ├── prompts.ts                # Tier 1/2/3 与视觉提示词
│   │   ├── repairSignature.ts        # 统一修复提示词签名，用于零请求预检
│   │   ├── runner.ts                 # 队列、状态机、分级路由与报告
│   │   ├── runnerState.ts            # 重跑快照与失败结算
│   │   ├── runEpoch.ts               # 基于世代的取消栅栏
│   │   ├── scopeFilter.ts            # 时间/过滤作用域与检查点资格
│   │   ├── store.ts                  # 主本地数据库 + 快照 + 清理留痕
│   │   ├── tagHygiene.ts             # 默认 25 标签上限（可在 10..60 配置）、标签清洗与孤立标签清理
│   │   ├── bbrConcurrencyPool.ts     # 仿 BBR 自适应并发池
│   │   ├── emailDehydrator.ts        # RFC 5322 预构图、零损脱水与广播克隆
│   │   ├── factAnchorVerifier.ts     # 亚毫秒事实锚点校验（数字幻觉与未译英文）
│   │   ├── writeBehindFlusher.ts     # 约 400ms 合并刷盘（运行世代栅栏内）
│   │   └── verifier.ts               # exact_verify 校验 + 链接还原
│   ├── docs/
│   │   ├── MANUAL.en-US.md           # 内置英文手册
│   │   ├── MANUAL.zh-CN.md           # 内置中文手册
│   │   └── index.ts                  # 手册与 AI 规范读取入口
│   ├── i18n/                         # 核心词典与 UI 文案（zh-CN / en-US）
│   ├── presets/                      # 本地化默认规则
│   ├── types/                        # 配置、邮件、适配器与 i18n 契约
│   └── ui/
│       ├── App.tsx / main.tsx        # 工作区外壳与入口
│       ├── components/               # 分栏、阅读视图、抽屉、设置、指令/存档/修复编辑区、EventChainManageModal、CreateChainFromEmailModal、BatchAcceleratorPoolSection、ActionFeedbackOverlay、finalizingStageLabel.ts
│       ├── copilot/                  # 侧栏、工具规范、执行器、应用/撤销、确认卡、回复消毒器、实体核对
│       │   ├── copilotToolSpecs.ts   # 单一事实源 COPILOT_TOOL_SPECS
│       │   ├── copilotContext.ts     # 系统提示词 + 规范生成的工具协议
│       │   ├── copilotToolRunner.ts  # 执行只读工具并生成提案
│       │   ├── copilotApply.ts       # 应用已确认提案并支持撤销
│       │   ├── LockedEditsReviewModal.tsx    # 锁定修改确认窗口（全屏与独立标签页）
│       │   ├── LockedEditsStandalonePage.tsx # 独立宽屏锁定修改审核页
│       │   ├── lockedEditsReviewBus.ts       # 跨窗口审核开启/解决广播总线
│       │   ├── copilotReplySanitizer.ts      # 从回复气泡剥离工具调用残片，只保留自然语言
│       │   └── copilotEntityResolver.ts      # 统一外键核对与同回合自愈
│       ├── pages/                    # 首页、规则、专项、数据中心、设置
│       ├── services/                 # 流水线桥接、批量提示增强、接口限流守护、存档、会话回滚、数据修复、搜索、导出、网页排版翻译、仿 BBR 批处理池、批处理加速池、雷达选取器、当前筛选集解析器、孤儿外键自愈、全库批量匹配引擎、存档文件导入导出与开发靶场客户端
│       └── state/                    # UI、会话、记忆、专项、用量、人工修正、雷达与 workspaceLiveStore
└── tests/                            # Vitest：核心、流水线、清理、打包、UI、Copilot、阶段 5.11 吞吐、阶段 5.14 简报流式与收尾（tests/phase514BriefingStreamAndFinalize.test.tsx）、阶段 5.16 领域审计与增量体验（tests/phase516DomainAuditAndIncrementalUx.test.tsx、tests/phase516LiveDeepSeekGate.test.ts）、阶段 5.18 全站刷新与动态雷达（tests/phase518FullRefreshAndDynamicRadar.test.tsx）、阶段 5.19 批量筛选、雷达与存档读写（tests/phase519BulkFilterRadarAndCheckpointIo.test.tsx）
```

## 快速开始：浏览器离线演示模式

```bash
npm install
npm run dev
```

打开 `http://localhost:5173/dashboard.html`。内置 `MockAdapter` 与离线 Demo Responder 开箱即用：无需 API Key、无需联网、也无需 Thunderbird。若要体验真实模型，请在 **设置** 中通过只写不读的密钥管理器添加自己的密钥。

## Thunderbird 128+ `.xpi` 打包与安装

```bash
npm run package:xpi
```

该命令会构建 `dist/` 并在项目根目录生成 `clever-inbox-v1.0.6.xpi`。安装步骤：

1. 打开 **附加组件和主题（Add-ons and Themes）**。
2. 打开齿轮菜单并选择 **从文件安装附加组件（Install Add-on From File...）**。
3. 选择 `clever-inbox-v1.0.6.xpi`。
4. 点击工具栏按钮 **Clever Inbox（智件箱）** 打开 `dashboard.html`。

在 Thunderbird 内 UI 使用真实的 `ThunderbirdAdapter`；在普通浏览器中则回退到离线演示适配器。

## 不可妥协的架构保证

1. **原始邮件绝不修改** —— 全链路不调用 `messenger.messages.delete`、`move` 或 `update`；所有清理仅限插件本地存储。
2. **10 个模型槽位的密钥物理隔离** —— 密钥与 Base URL 只存在于本地 `secrets` 表，绝不进入配置、快照、导出、报告、日志或提示词。槽位为 `tier1`、`tier2`、`tier3`、`vision`、`table_organize`、`rule_plan`、`config_optimize`、`chat`、`data_repair`、`email_translate`。
3. **确定性清洗与 `[LINK_n]` 映射** —— 模型只收到紧凑清洗文本，永远看不到原始嘈杂 HTML；链接只在抽取完成后还原。
4. **硬事实 `exact_verify`** —— 归一化子串校验返回 `verified`、`mismatch` 或 `skipped`；被篡改或无法校验的值绝不会被静默信任。
5. **提示词注入分隔符** —— 每封不可信正文都包裹在新的 `<<<UNTRUSTED_EMAIL_<token>>>` 围栏中，并禁止由围栏内容触发工具调用。
6. **不可信内容绝不静默写入** —— 会改变状态的 Copilot 工具全部采用“先提议、后确认”；规则快照、记忆与项目表支持撤销。
7. **忽略闸门与零成本跳过** —— 已忽略邮件、屏蔽发件人、已忽略专项/项目集，以及早于账户最早 AI 日期的邮件，均不消耗模型请求。
8. **双本地数据库** —— `CleverInboxDB` 为 Dexie v12（25 张表），保存邮件元数据、条目、报告、配置、快照、助手会话、专项项目、手动覆盖与防重导记录；`CleverInboxBodyDB` 保存 v2 扩展正文。二者都只存在本机。
9. **十个快照的配置回滚** —— 每次应用补丁前快照旧配置，保留最新 10 个以支持原子回滚。
10. **五种无密钥导出** —— `cleaned_md`、`ai_processed_md`、`ai_processed_json`、`report_md` 与 `llm_knowledge_bundle`。

## 冻结的核心 API

`createCoreEngine(deps)` 返回冻结的 `CoreEngineAPI`，严格只有六个会改变状态的命令。未来 UI 不得通过其他任何路径改动核心状态。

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

批量维护通过独立的 `store.purgeByFilter(filter)` 暴露。只读 UI 数据由 `createCoreQueries(store)` 提供，返回 `CoreReadQueries`（`getConfig`、`listSnapshots`、`listMaskedSlots`、`listEmails`、`listItems`、`listReports`、`previewPatch`、`buildAIPack`）。

## AI 接口与工具注册表

`docs/AI_INTERFACE_SPEC.md` 是内置 Copilot、本地 AI 流水线与外部知识库消费方的权威契约。它记录：

- 原邮件零修改铁律与不可信邮件围栏；
- `read-only` 与 `propose-then-confirm` 双级权限模型，以及五次调用熔断；
- 全部二十个已注册工具的精确输入与返回行为；
- AI 可读取或参与变更的全部核心数据实体；
- Tier 1、Tier 2、Tier 3、精简 HTML、微摘要与导出包的契约。

运行时注册表位于 `src/ui/copilot/copilotToolSpecs.ts`（`COPILOT_TOOL_SPECS`）。Copilot 系统提示词与工具名白名单都由它生成，因此 UI 与契约不会各自漂移。

## i18n 扩展指南

两个语言设置刻意保持彼此独立：

- **`global.ui_locale`** 控制 UI 文案以及核心层发出的结构化提示（`noticeKey`、`labelKey`、`errorKey`）。
- **`global.output_language`** 控制要求 AI 模型在摘要与简报中使用的语言。

内置语言为 `en-US` 与 `zh-CN`。注册新语言时只需提供部分字典，缺失的键会自动回退到 `en-US`：

```ts
import { registerLocale, t } from "./src/index";

registerLocale("fr-FR", {
  "app.name": "Boîte intelligente",
  "app.description": "Moteur local d'intelligence des e-mails",
});

t("fr-FR", "app.name");        // "Boîte intelligente"
t("fr-FR", "verify.verified"); // 回退到 en-US 文案
```

## 验证与 CLI 冒烟测试

```bash
npm install
npm run typecheck
npm test
npm run build
npm run package:xpi
npm run smoke
```

- `npm run typecheck` 以严格模式检查 TypeScript，要求零错误。
- `npm test` 运行完整 Vitest 套件，包含 UI 静态合规、清理、流水线、Copilot 与 `.xpi` 打包校验。
- `npm run build` 产出干净的 MV3 `dist/` 目录。
- `npm run package:xpi` 构建并生成 `clever-inbox-v1.0.6.xpi` 到项目根目录。
- `npm run smoke` 默认使用 `MockAdapter` 与离线 Mock 响应器运行 CLI 冒烟测试，不需要网络。

如需对 OpenAI 兼容端点进行真实 BYOK 冒烟测试：

```powershell
$env:API_KEY="sk-..."; $env:BASE_URL="https://api.openai.com/v1"; $env:MODEL="gpt-4o-mini"; npm run smoke
```

`BASE_URL` 默认 `https://api.openai.com/v1`，`MODEL` 默认 `gpt-4o-mini`；只有 `API_KEY` 非空时才切换到真实调用。密钥仅从当前进程环境变量读取，绝不写入配置、快照、导出或日志。

## 文档索引

- [docs/AI_INTERFACE_SPEC.md](./docs/AI_INTERFACE_SPEC.md) —— AI 工具、数据、流水线与导出契约。
- [SPEC.md](./SPEC.md) —— 原始架构规范与 v1.0.5 更新说明。
- [UI_SPEC.md](./UI_SPEC.md) —— 工作区、深色 Token、页面、引导与阶段计划。
- [UI_CONTRACT.md](./UI_CONTRACT.md) —— 冻结的核心/UI 集成契约，以及 v0.1.5 至 v1.0.5 补充。
- [HANDOVER.md](./HANDOVER.md) —— 维护交接与冻结说明。
- [AGENTS.md](./AGENTS.md) —— 工程红线与文档索引。
