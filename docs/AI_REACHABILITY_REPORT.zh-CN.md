# 智件箱 v0.1.13｜「数据不上云，AI 全可达」能力与安全边界清单

> 适用版本：v0.1.13（Phase 5.11）
> 审计基准：`src/` 当前工作区源码、`src/ui/copilot/copilotToolSpecs.ts` 运行时工具注册表、`docs/AI_INTERFACE_SPEC.md`、`tests/uiPhase4a.test.tsx` 与 `tests/phase5Packaging.test.ts`。
> 阅读结构：第一部分面向客户，只使用自然语言，不出现开发者术语；第二部分面向项目负责人，给出精确源码位置、函数/类型名与安全审查结论。

---

# 第一部分：面向客户——《「数据不上云，AI 全可达」能力与安全边界清单》

## 1. 「数据不上云」的四大物理安全边界

| 边界 | 对用户的承诺 | 用户可感知/可核验的事实 |
| --- | --- | --- |
| **全量数据本地存放** | 邮件副本、网页与纯文本正文、提取要点、事件链、简报、翻译缓存、长期记忆与助手会话，全部只保存在这台电脑上的插件本地存储空间。 | 没有厂商云端服务器，没有账号体系，没有后台遥测上报；断网时仍可阅读已整理内容、查看简报、翻阅事件链与内置手册。 |
| **原邮箱 100% 物理只读** | 插件只读取邮件客户端中的邮件并打开原信，底层不包含删除、移动、归档或修改原邮件的任何代码。 | 插件里的清理、忽略、移出项目等动作只影响插件本地副本；原邮箱里的邮件不会因此被删除、移动或改写。 |
| **访问密钥单向物理隔离** | 访问密钥单独隔离存放，只在发起模型请求的瞬间于后台单向读取。 | 界面列表、右侧智能助手读取结果、工作区配置备份包中都只出现掩码或已被彻底剔除，不回显、不导出明文密钥。 |
| **仅向用户自配模型发送必要清洗文本** | 唯一的外部网络请求只直连用户自行配置的模型服务地址，支持自建本地或内网私有模型；发送前先剥离冗余代码、裁剪超长正文，并包裹随机防诱导隔离边界。 | 如果用户选择的是公网模型服务，清洗后的必要文本会离开本机并发送到该服务；除此之外，插件不向任何第三方发送数据。 |

### 1.1 诚实说明：AI 能读什么、不能读什么

- AI 读取的是**插件本地保存的邮件副本、提取结果、事件链、简报、翻译缓存、长期记忆与用户设置**，不是直接连接原邮箱任意读取。
- AI 的外部推理只发生在用户配置的模型服务上；插件本身不提供云端账号、云端同步或云端备份。
- AI 不能绕过原邮箱只读红线，不能读取访问密钥明文，不能改写模型服务地址，也不能破坏三阶段处理的安全外壳。
- 网页排版翻译只替换可读文字与链接显示文字，图片、表格、样式与链接目标保留；恶意译文只作为普通文字存在，不会被执行。

## 2. 全站功能三档可达度对账总表

### 2.1 全站分页总览

| 范围 | 🟢 AI 完全可达 | 🟡 AI 部分可达 | 🔒 底层写死或仅界面手动 |
| --- | --- | --- | --- |
| 全局壳层 | 内置手册与能力规范可按需查阅 | — | 立即同步、停止任务、页面切换、深浅色快捷切换、手册开关、助手侧栏与会话管理 |
| 首页 | 自定义专题简报、长期记忆、内置手册 | 今日简报日常面板的范围切换、二次确认、中途停止与日常时间点推进 | 全屏工作区、置顶阅读、底部拖拽拉长、阅读分栏、折叠与恢复 |
| 规则与筛选 | 分类规则全字段增删改、启用/停用、读取、逐项确认、一键回滚与对话回滚 | 规则修改后的历史邮件重跑范围选择 | 最近配置快照的手动浏览回滚 |
| 专项追踪 | 事件链全生命周期、项目状态与颜色、对比表格生成/刷新与人工单元格保护 | 项目文字描述/关键词/关联规则、逐封关联邮件、隐藏或移动列、基于邮件建链前的候选逐封挑选 | 删除项目、忽略/恢复项目、对比表格列排序、节点正倒序与固化排序 |
| 数据中心 | 标签健康清理、配置存档创建、账户最早处理日期、自定义专题简报 | 历史邮件数据修复、单封重新处理、本地邮件缓存精细清理 | 导出资料包下载与复制、配置导入/导出、历史正文补全、屏蔽重导留痕管理、简报历史维护 |
| 设置 | 通用偏好、处理范围、三阶段处理指令、首次整理引导 | 指令保存后的跟进重跑动作 | 外观主题、强调色、启动自动简报、忽略列表展示、额度与并发速率、新手引导与连通性测试 |
| 右侧全局智能助手 | 手册查阅、长期记忆读取/新增/修改/置顶/按范围保存 | — | 侧栏收起、会话新建/切换/删除 |

### 2.2 🟢 第一档：AI 完全可达

> 定义：AI 可读取，并可完整新增、删除、修改或执行；执行前有确认卡预览；执行后同时具备卡片级一键撤销与对话级回滚。

| 页面/模块 | AI 可读取 | AI 可改动或执行 | 确认与回滚 |
| --- | --- | --- | --- |
| **规则与筛选页：分类规则** | 规则名称、颜色、优先级、展示样式、固定简报前缀、强制保留疑似推广邮件、匹配提示、自定义提取字段、启用状态 | 新增规则、删除规则、修改全部字段、启用/停用 | 确认卡逐项勾选；一键回滚；对话级回滚 |
| **设置页：通用偏好与处理范围** | 输出语言、界面显示语言、所在时区、个人背景说明、正负向偏好、深度提取触发门槛、纯图片邮件自动识别开关、纳入扫描的文件夹类型、屏蔽发件人名单、单封邮件标签数量上限、事件链生成模式 | 修改上述全部偏好与开关；切换“自动发现并更新”或“仅更新已有事件链” | 确认卡；一键回滚；对话级回滚 |
| **专项追踪页：事件链全生命周期** | 事件链、进展节点、阶段状态、状态短标签、强调色、遗留说明、所属项目、项目整体状态、14 天无动态提醒 | 新建空白链；基于种子邮件自动回溯建链；记录线下/手动进展；修改链标题/阶段状态/状态短标签/强调色/遗留说明；更新项目整体状态与颜色；编辑或移除进展节点；关联或移出邮件；拆分事件链；合并事件链；移动归属项目并调整排序；归档/取消归档；清理无效单封杂链 | 确认卡；一键撤销；对话级回滚；单链 100 节点上限保护 |
| **设置页：三阶段处理指令与首次整理引导** | 初筛、深度提取、简报生成三阶段当前生效指令；与出厂默认的差异；首次整理引导说明 | 局部替换、全文替换、末尾追加、恢复出厂默认；更新首次整理引导说明 | 前后对比确认卡；一键撤销；对话级回滚 |
| **数据中心与设置页：标签健康、配置存档、账户最早处理日期** | 标签健康状况、异常与孤儿标签、配置存档列表、各账户最早处理日期 | 一键清理异常与孤儿标签；新建带备注的配置存档点；设置各邮箱账户的最早智能处理起始日期 | 确认卡；一键撤销；对话级回滚 |
| **首页与数据中心：自定义专题简报** | 指定时间区间、自定义要求、预计条目数与额度消耗 | 生成定制简报；自动遵守忽略规则；不干扰日常简报的进度时间点 | 确认卡；一键撤销删除简报；对话级回滚 |
| **右侧全局智能助手：内置手册与长期记忆** | 内置双语手册、能力规范、长期记忆笔记标题/正文/范围/置顶状态 | 读取、新增、修改、置顶、按适用范围（全局/仅对话/指定项目/指定规则）保存长期记忆笔记 | 确认卡；一键撤销；对话级回滚 |

### 2.3 🟡 第二档：AI 部分可达

> 定义：AI 能完成主体工作，但仍有一步需要界面手动操作，或缺少完整的一键回滚；每一项都写清 AI 能改什么、哪一步仍需手动。

| 功能项 | AI 能做什么 | 仍需界面手动完成 |
| --- | --- | --- |
| **规则变更后的历史邮件重跑范围** | 生成规则修改方案，并给出建议的重跑范围 | 在确认卡内手动单选：重跑匹配邮件 / 近 7 天 / 近 30 天 / 仅未来新邮件 |
| **三阶段处理指令保存后的跟进重跑** | 完成指令修改，并给出“重跑当前邮件”或“打开数据修复”的建议 | 手动点击确认卡上的“重跑当前邮件”或“打开数据修复”快捷按钮 |
| **首页“今日简报”日常面板** | 生成可回滚的自定义专题简报 | 日常面板的快捷范围切换、大范围二次确认、中途停止，以及推进“自上次简报以来”的日常时间点 |
| **专项追踪项目与对比表格** | 读取项目；新建项目；生成/刷新结构化对比表格；设置项目分组名；自动保护人工改过的单元格；修改项目阶段状态与颜色并支持回滚 | 编辑项目文字描述、关键词过滤条件、关联分类规则；在手动调整抽屉中逐封增删关联邮件；隐藏或移动单列 |
| **基于邮件新建事件链的候选逐封挑选** | 基于种子邮件自动回溯并生成建链方案 | 建链前在邮件详情顶栏的建链弹窗中手工逐封勾选或剔除候选关联邮件 |
| **历史邮件数据修复与单封重新处理** | 读取暂停断点；发起逐层查验修复、完整重跑或继续上次暂停修复；支持近 7/30/90 天、全部邮件或当前选中单封邮件、按账户筛选、可选覆盖人工锁定项，并支持完整回滚 | 在数据中心手动选择“按当前收件箱筛选集修复”；手动打开“本次任务不因每日提醒上限中途暂停”；运行中手动点击“暂停修复”或“放弃进度重新开始” |
| **本地邮件缓存精细清理** | 按处理阶段、标签、优先级、账户、日期、关键词、仅已忽略邮件发起“彻底清除”或“清除并留痕”的确认卡预览 | 清理前自动下载备份包仅限界面手动勾选；“彻底清除”后本地副本不可一键回滚恢复；仅“清除并留痕”可在界面移除留痕后重新同步拉回 |

### 2.4 🔒 第三档：底层写死不可改——类别 A（为安全与隐私刻意焊死的护栏）

| 焊死的边界 | 为什么不能开放 |
| --- | --- |
| **原邮箱邮件删除、移动与改写** | 物理只读焊死；插件任何动作都不能触碰原邮箱。 |
| **访问密钥的读取、新增、修改、删除与文件导入导出** | 单向物理隔离；AI 只能看到掩码后的可用状态，不能看到或导出明文密钥。 |
| **模型服务地址与各任务模型绑定切换** | 防止被外部邮件诱导后把数据发往攻击者地址。 |
| **原文网页排版下远程图片默认隐私拦截开关** | 防止追踪像素静默回传；只允许本人手动为当前邮件临时开启。 |
| **三阶段处理底层安全外壳与随机防诱导隔离边界** | 禁止通过修改指令破坏隔离结构、链接还原规则与输出约定。 |
| **纯图片邮件文字识别内置固定指令** | 固定只读，不开放改写，避免图片内容诱导识别行为。 |
| **未经人工点击确认卡的静默后台保存或改动** | 所有会改动数据的助手动作都必须先预览、后确认，不能静默生效。 |
| **单条事件链 100 节点上限与助手单轮最多 5 次连续动作的保护** | 防止单链无限膨胀与单轮失控连续操作。 |
| **可选批处理并发加速服务的访问密钥明文读取与导出** | 这些附加服务的密钥同样只做本地单向保存，界面与助手只显示掩码状态，无法读取或导出明文，避免被诱导后把数据转发到别处。 |

### 2.5 🔒 第三档：底层写死不可改——类别 B（当前仅支持界面手动调节，尚未接入内置 AI 的常规功能与设置）

> 这一档不是“做不到”，而是当前阶段有意保持界面手动，避免把高频视觉操作、下载安全动作或额度闸门绕成自然语言请求。以下为诚实全量清单。

#### 2.5.1 全局顶栏与外壳

- 立即同步与同步范围弹窗：选账户、选回溯年数或起始日期、启动同步。
- 停止运行中的任务。
- 首页、规则与筛选、专项追踪、数据中心、设置五大页面导航切换。
- 深浅色快捷切换。
- 内置手册弹窗开关与阅读语言切换。
- 右侧助手侧栏收起、会话新建、会话切换与会话删除。

#### 2.5.2 设置页：外观与常规开关

- 浅色、深色、跟随系统三种主题。
- 预设强调色与自定义取色器。
- 启动时自动生成今日简报开关。
- 已忽略邮件列表展示方式：折叠分组或隐藏。
- 重新打开新手引导向导。
- 模型连通性测试。

#### 2.5.3 设置页与状态栏：额度与请求速率控制

- 每日用量提醒上限数值调整。
- 重置今日已用计数。
- 达到上限后点击“手动继续”。
- 请求并发速率档位切换：稳健 / 均衡 / 高速。
- 底栏“未完成邮件队列”抽屉中的单封重试与全部重试。

#### 2.5.4 首页：全屏工作区布局与阅读分栏（含 v0.1.12 新增）

- 高优先级雷达折叠、调高与“已知晓”消隐。
- 今日简报折叠、适应内容、拖拽调高。
- 工作区顶栏“↑ 置顶阅读”。
- 底部拖拽拉长工作区高度与“恢复屏幕高度”。
- 左侧邮件列表收起/展开、搜索与高级筛选抽屉、精简列表与原版列表切换。
- 中间详情与右侧分栏比例拖拽。
- 右侧“摘要与关联”栏向右 `>` 收起、向左 `<` 恢复。
- 右下角“关联邮件”在同一联系人 / 同类邮件 / 只读事件链标签页之间切换，以及点击读信。

#### 2.5.5 邮件详情：单封操作与全视图翻译（含 v0.1.12 新增）

- 清洗视图与原文视图切换；原文视图支持网页排版与纯文本两种阅读方式。
- 在邮件客户端中打开原邮件。
- 顶栏常驻三态翻译切换：原文 / 译文 / 双语对照。
- 临时切换目标语言、重新翻译、取消翻译。
- 单封邮件“忽略此邮件 / 恢复此邮件”。
- 单封邮件“手动修正结果”抽屉：人工修改分类、额外标签、优先级、标题、摘要与字段并保存锁定，或点击“优先此类 / 减少此类”。

#### 2.5.6 专项追踪页：局部管理与排序

- 删除项目。
- 忽略/恢复项目。
- 对比表格按列排序。
- 事件链节点正序/倒序切换与“固化当前排序”按钮。

#### 2.5.7 数据中心、规则页与设置页：导出备份与历史维护

- 五类导出资料包的下载与复制。
- 工作区配置文件的导入与导出。
- 补全历史残缺正文（零流量本地重读）。
- 已屏蔽重导留痕记录的单条移除与全部清空。
- 简报历史记录的预览、下载、删除、按时间清理，以及“清除上次简报时间点”。
- 规则页最近 10 份配置快照的手动浏览与回滚。
- 设置页配置存档的差异预览、恢复、锁定与删除。

#### 2.5.8 设置页：可选批处理并发加速服务池（含 v0.1.13 新增）

- 新增、编辑、启用或停用、删除至多两个批处理并发加速服务。
- 为每个加速服务填写名称、服务地址、模型名称与访问密钥。
- 访问密钥只以掩码状态显示，切换、保存与删除均在界面手动完成。

#### 2.5.9 数据中心、规则页与专项追踪页：在途进度、瞬时暂停与滚动续载（含 v0.1.13 新增）

- 整理与数据修复运行中实时显示正在处理、已完成与排队中的邮件数量。
- 点击暂停或停止会瞬时生效，正在途中的请求立即中断，尚未处理完的邮件原样保留，之后可一键继续续跑。
- 规则页标签筛选池与匹配邮件列表、专项追踪页的事件链列表随滚动逐步续载，切换搜索或筛选后回到首批。

---

# 第二部分：面向项目负责人的《安全审查 & 可达度补盲内部评估附表》

> 审计口径：以 `src/ui/copilot/copilotToolSpecs.ts` 的 `COPILOT_TOOL_SPECS` 为唯一工具注册表。当前共 **13 个助手工具**：**5 个只读工具**（`read_manual`、`read_memory`、`search_local_emails`、`read_pipeline_prompts`、`read_event_chains`）与 **8 个 `propose-then-confirm` 工具**（`propose_rule_patch`、`write_memory`、`organize_project_table`、`generate_custom_report`、`propose_local_cleanup`、`propose_prompt_update`、`propose_event_chain_update`、`propose_data_repair`）。所有会改动数据的工具都先产生确认卡，用户确认后才写入。

## 1. 「🟡 部分可达」与「🔒 类别 B」打通评估与取舍建议总表

| # | 功能项与当前源码位置 | 打通方案 | 工作量预估 | 取舍建议 | 工程理由 |
| --- | --- | --- | --- | --- | --- |
| 1 | **单封/批量邮件忽略与恢复**：`src/core/store.ts` 的 `CleverInboxStore.setIgnored`；`src/core/engine.ts` 的 `engine.setIgnored`；当前入口在 `src/ui/components/EmailDetailHeader.tsx` 与 `ManualOverrideDrawer.tsx` | 复用 `setIgnored`，新增一个 `propose-ignore` 类工具或在现有清理/项目工具中增加明确的忽略动作；确认卡展示邮件数、账号与标题样本 | **0.5 人天** | **P1 推荐补齐** | 高频整理动作；`chatDeltaService` 的邮件快照已捕获 `isIgnored`，接入后可自然获得卡片级撤销与对话级回滚；不需新增存储模型。 |
| 2 | **专项追踪项目元数据编辑、项目忽略/删除、单封邮件绑定增删**：`src/ui/state/projectStore.ts` 的 `updateProject`、`setProjectIgnored`、`deleteProject`、`includeEmail`、`excludeEmail` | 扩展 `organize_project_table` 或新增项目工具，白名单只允许 `description / keywordFilters / linkedRuleIds / isIgnored / includedEmailIds / excludedEmailIds`；删除项目必须二次确认 | **0.5~1 人天** | **P1 推荐补齐** | 可补完项目生命周期闭环；`captureProjects` 已能整体快照和回滚；但删除项目影响面大，需单独确认文案与默认不选删除。 |
| 3 | **`read_pipeline_prompts` 补齐回显**：`src/ui/copilot/copilotToolRunner.ts` 的 `buildPipelinePromptsReport` 当前 global preferences 只回显 `output_language / timezone / tier2_threshold / user_context / positive_feedback / negative_feedback / blocked_senders` | 在 global preferences 行补上 `ui_locale`、`max_tags_per_email`、`auto_vision_for_image_only`；可顺带回显 `included_folder_types` 与 `event_chain_mode` | **0.1 人天** | **P1 推荐补齐** | 消除“写可达但读未回显”的小缺口，避免模型误以为这些字段不可用；零存储与零权限变更。 |
| 4 | **`propose_local_cleanup` 清理前本地快照/短期回收区**：`src/ui/services/localCleanupEngine.ts` 的 `executeLocalCleanup`；`src/ui/services/chatDeltaService.ts` 的 `recordChatTurnDelta / applyDelta` | 在清理前把待删邮件的元数据、正文、提取项与覆盖项写入专用快照区；确认卡增加“可恢复”标识与保留期；或只允许 `tombstone_clear` 进入助手工具 | **1~1.5 人天** | **P1 推荐补齐** | 当前全系统唯一无回滚的写工具盲区；`hard_clear` 删除后 `applyEmailSnapshot` 只能在邮件仍存在时恢复元数据，无法重建已删正文；接入后需明确快照保留期与磁盘占用。 |
| 5 | **已屏蔽重导留痕查询与移除、配置存档恢复/锁定、简报历史按条件清理**：`src/core/store.ts` 的 `listTombstones / deleteTombstones / clearAllTombstones`；`src/ui/services/checkpointService.ts` 的 `restoreGlobalCheckpoint / setGlobalCheckpointPinned / deleteGlobalCheckpoint`；`src/ui/components/BriefingHistorySection.tsx` | 新增低频维护工具；所有动作走 `propose-then-confirm`；恢复存档前必须展示差异预览；清理简报前展示条数与时间范围 | **0.5~1 人天** | **P2 按需评估** | 使用频次较低，且涉及状态回退与历史数据删除，误操作代价高；若接入必须复用现有差异预览与确认卡，不建议默认开放。 |
| 6 | **规则补丁历史重跑范围预选、提示词更新后跟进动作、数据修复 `filtered` 范围**：`src/ui/copilot/RulePatchScopeSection.tsx`；`ToolConfirmCard.tsx`；`src/ui/components/DataRepairSection.tsx` 的 `RepairRangeChoice = DataRepairRange / "filtered"`；`src/ui/services/dataRepairEngine.ts` 的 `isFilteredSelection` | 规则补丁工具增加 `suggestedRerunScope` 字段；提示词工具增加 `suggestedFollowUp` 已存在但仅作建议；数据修复工具增加 `filtered` 入参，由服务端计算当前收件箱筛选集 | **0.5 人天** | **P2 维持半自动人机协同** | AI 可以给默认建议值，但必须保留确认卡人工单选。历史重跑与全量数据修复会快速消耗额度，不能把“建议”直接变成“执行”。 |
| 7 | **单封邮件手动修正锁定抽屉**：`src/ui/components/ManualOverrideDrawer.tsx`；`src/ui/state/manualOverrideStore.ts` 的 `EmailManualOverride.user_locked` | 不建议直接写入。若未来开放，必须拆分 `ai_pinned` 与 `user_locked` 两个权限位，AI 只能写 `ai_pinned`，不得覆盖或解除 `user_locked` | **0.5~1 人天**（仅在未来拆分权限位时） | **谨慎/建议保持人工专属** | `user_locked` 的核心语义就是保护人类手工校准不被 AI 覆盖；如果允许 AI 写同一字段，会破坏用户对“锁定”的信任。 |
| 8 | **立即同步、每日软上限 `dailySoftCap` 与限流档位 `apiRateProfile`、文件下载导出/JSON 导入、正文零流量补全、主题色/分栏伸缩/置顶滚动/单封阅读态即时翻译切换**：`TopSyncControls.tsx`、`SyncScopeModal.tsx`、`src/ui/state/tokenStore.ts`、`src/ui/services/llmRateGovernor.ts`、`src/ui/services/workspaceBackup.ts`、`DataCenterBackfillSection.tsx`、`HomePage.tsx`、`uiStore.ts`、`EmailDetailHeader.tsx`、`EmailDetailSplitPane.tsx` | 保持纯 UI，不新增助手工具 | **不建议接入（保持纯 UI）** | **不建议接入（保持纯 UI）** | 立即同步与额度是钱包闸门；文件下载受浏览器用户激活安全限制；正文补全是零流量本地重读，主题/分栏/置顶/即时翻译是纯本地视觉瞬态。用自然语言绕一圈调用模型反而浪费额度、增加延迟并扩大攻击面。 |

## 2. 现有全部写工具安全自检与隐患清单

### 2.1 总表：8 个 `propose-then-confirm` 工具逐项审查

| # | 工具 | 参数白名单与校验 | 单次影响上限 | 不可信邮件围栏 | 确认卡/一键撤销 | 对话级回滚 | 结论/隐患 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `propose_rule_patch` | `src/types/config.ts` 的 `ConfigPatchSchema`；`PatchOperationSchema` 5 种 `op`：`add_rule`、`update_rule`、`delete_rule`、`toggle_rule`、`update_global`；`update_global` 使用 `GlobalConfigSchema.partial()`；`update_rule` 使用 `RuleSchema.omit({ id: true }).partial()` | `operations` 数组**未设硬条数上限**；单条规则字段由规则结构约束 | 规则名与匹配提示在读取侧 `neutralizeFenceMarkers`；写入侧由 `RulesConfigSchema` 类型校验 | ✅ 确认卡逐项勾选；✅ `store.rollbackToSnapshot` | ✅ `captureRulesConfig` | 受控良好；建议给 `operations` 增加硬上限（如 50）并在确认卡显示总数。 |
| 2 | `write_memory` | `executeToolCall` 中 `title.slice(0, 120)`、`content.slice(0, 2000)`；`sanitizeMemoryScope` 仅允许 `global`、`chat_only`、`project:*`、`rule:*` | 标题 120 字、正文 2000 字 | 作用域与文本经过控制字符清理；内容不是邮件原文，不套邮件围栏 | ✅ `memoryActions.restoreNoteSnapshot` | ✅ `captureMemories` | 低风险；作用域解析有默认回退，需确保 `project:`/`rule:` 目标存在。 |
| 3 | `organize_project_table` | `sanitizeOrganizeProjectTableArgs`：列键 80 字、列名 200 字、项目名 120 字、分组名 120 字；单元格经过 `neutralizeFenceMarkers`；行 ID 与邮件 ID 有长度/空值过滤 | `columns` 与 `rows` **未设硬条数上限** | 单元格文本写库前已净化；但人工编辑标记接受模型入参，见 2.3 | ✅ 恢复旧项目或删除新建项目 | ✅ `captureProjects` | 主要隐患是模型可传入 `manuallyEditedCells`，见 2.3 第 2 条。 |
| 4 | `generate_custom_report` | `timeScope` 只接受既有结构；`filters` 透传；`customInstruction` 仅做字符串读取 | 条目数与额度只做估算；**未设自定义指令长度硬上限** | 简报生成沿用既有本地数据与忽略门禁；不把原邮件当指令 | ✅ 删除已生成简报 | ✅ `createdReportId` | 需补 `customInstruction` 长度上限；简报不会被标为可推进日常时间点。 |
| 5 | `propose_local_cleanup` | `ProposeLocalCleanupArgsSchema.strip()`：`stages` 最多 4 种、`tags` 最多 300 个、`priorities` 最多 3 种、`emailIds` 最多 5000 个、字符串字段有长度上限；`legacyCleanupArgs` 兼容旧字段 | `emailIds` 最多 5000，但筛选条件可匹配**全部本地邮件**；单次删除**无硬条数上限** | 只删除插件本地记录；原邮箱不动；不读取密钥 | ⚠️ 清理类确认卡**整体隐藏撤销按钮** | ⚠️ 只捕获 `captureRulesConfig`，不捕获待删邮件正文 | **全系统唯一不可逆写工具**；`hard_clear` 无法一键恢复，`tombstone_clear` 只能移除留痕后重新同步。 |
| 6 | `propose_prompt_update` | `parsePromptUpdates` 只允许 `PROMPT_STAGE_IDS` 3 个阶段（排除 Vision）；模式仅 `replace_section`、`replace_all`、`append`、`reset_default`；`sanitizeEditableDirective` 截断 24000 字并剥离围栏标记 | `updates` 数组**未设硬条数上限**；每次最终指令 24000 字 | ✅ 写入前 `sanitizeEditableDirective`；`replace_section` 必须精确命中原文，否则拒绝 | ✅ 恢复旧指令与首次整理引导 | ✅ `capturePrompts` / `captureBootstrap` | 受控良好；建议给 `updates` 增加条数上限（如 10）。 |
| 7 | `propose_event_chain_update` | `VALID_EVENT_CHAIN_ACTIONS` 15 种；`operations` 过滤非法动作；`buildEventChainProposal` 超 40 条截断；`exceedsNodeLimit` 预检 4 类会增节点的动作 | 单次 **≤ 40 条动作**；单链 **`MAX_EVENT_CHAIN_NODES = 100`**；`putEventNode` 写入侧再兜底；`MAX_TOOL_CALLS_PER_TURN = 5` | ⚠️ 写库侧未对 `title/note` 调用 `neutralizeFenceMarkers`，依赖回读侧净化，见 2.3 | ✅ 恢复链、节点、项目与规则配置 | ✅ `captureConfig` / `captureProjects` / `captureEventChains` | 受控良好；批量循环不是单一事务，超限时违规节点不落库但先前动作可能已生效，需对话级回滚整体撤销。 |
| 8 | `propose_data_repair` | 模式仅 `smart_layered_audit`、`full_reclean`、`clean_tags_only`、`config_checkpoint_only`、`resume_paused`；范围仅 `7d`、`30d`、`90d`、`all`、`selected`；账户 ID、日期与布尔开关有解析 | `range: "all"` 下候选邮件数**未设硬条数上限**；由本地库规模决定 | 修复候选来自本地库；忽略门禁、人工锁定与断点逻辑在引擎侧 | ✅ 通过对话增量或界面修复快照恢复 | ✅ `affectedEmailIds` 分块快照；✅ `captureEventChains` | 风险在额度与时长，不在数据外发；需保留人工单选范围与软上限开关。 |

### 2.2 参数白名单与校验核查

- **规则补丁**：`ConfigPatchSchema` 只有一个 `patch_version`、一个 `summary` 与 `operations`；`PatchOperationSchema` 是 5 分支判别联合，非法字段会被 `zod` 拒绝。`update_global` 只接受 `GlobalConfigSchema.partial()`，不能借机写入未知全局键。
- **项目表格**：`sanitizeOrganizeProjectTableArgs` 对列键、列名、项目名、分组名做长度限制与去重；单元格只接受字符串、数字、布尔值，其他类型丢弃；行 ID 缺省时生成稳定占位 ID。
- **本地清理**：`ProposeLocalCleanupArgsSchema` 使用 `.strip()`，未知字段不会进入执行器；`stages` 限制为 4 种已知阶段，`priorities` 限制为 3 种，`mode` 仅 `hard_clear` 与 `tombstone_clear`。
- **提示词更新**：`PROMPT_STAGE_IDS` 固定为 `stage1_screening`、`stage2_extraction`、`stage3_briefing`，Vision 不在其中；`parsePromptUpdates` 对阶段与模式做白名单校验；`sanitizeEditableDirective` 限制 24000 字并剥离伪造围栏。
- **事件链更新**：`VALID_EVENT_CHAIN_ACTIONS` 为 15 个动作的白名单；非法动作在提案阶段直接拒绝；`operations` 超过 40 条会截断，避免单卡无限膨胀。
- **数据修复**：模式、范围、账户、覆盖人工锁定、配置存档备注与账户最早日期均有显式解析；非法模式直接拒绝，不会落入默认执行。

### 2.3 单次影响上限核查

**已设置的硬上限：**

- `write_memory`：标题 120 字、正文 2000 字。
- `propose_event_chain_update`：单次最多 40 条动作；单链最多 100 个进展节点；`MAX_TOOL_CALLS_PER_TURN = 5`。
- `propose_local_cleanup`：阶段最多 4 种、标签最多 300 个、优先级最多 3 种、指定邮件 ID 最多 5000 个。
- `search_local_emails`：返回条数默认 8，夹取 1..20。
- `read_event_chains`：返回链数夹取 1..50。

**当前尚未设置硬条数上限的位置（如实列出）：**

- `propose_rule_patch` 的 `operations` 数组长度无上限；一次提案可包含很多规则变更。
- `organize_project_table` 的 `columns` 与 `rows` 长度无上限；大表会同时放大确认卡渲染与写入成本。
- `propose_data_repair` 在 `range: "all"` 下的候选邮件数无上限；由本地库规模决定。
- `propose_local_cleanup` 的单次删除上限无硬限制；`emailIds` 虽限 5000，但筛选条件仍可匹配全部本地邮件。
- 额外发现：`propose_prompt_update` 的 `updates` 数组无条数上限；`generate_custom_report` 的 `customInstruction` 无长度上限。两者风险低于清理与数据修复，但建议下一轮一并补上。

### 2.4 不可信邮件防注入围栏核查

**现有围栏：**

- `src/core/prompts.ts` 的 `wrapUntrustedEmail` 使用 `globalThis.crypto.getRandomValues` 生成 3 字节随机数，形成 `<<<UNTRUSTED_EMAIL_xxxxxx>>> ... <<<END_UNTRUSTED_EMAIL_xxxxxx>>>` 隔离块。
- `neutralizeFenceMarkers` 对 `<<<UNTRUSTED_EMAIL_` 与 `<<<END_UNTRUSTED_EMAIL_` 做最多 64 轮循环替换，持续破坏嵌套伪造标记，避免邮件内容提前闭合隔离块。
- `sanitizeEditableDirective` 剥离两类围栏标记，并截断到 24000 字；提示词写入与首次整理引导都经过该函数。
- `read_event_chains` 的链标题、节点标题、备注、项目名与状态标签在回读时统一经过 `neutralizeFenceMarkers`，并由 `wrapUntrustedEmail` 包裹详情。
- `read_pipeline_prompts` 的规则名、匹配提示、个人背景、正负向偏好、屏蔽发件人、项目名、存档备注等回显字段均经过 `neutralizeFenceMarkers`。

**两处低风险细节，建议下一轮加固：**

1. **`propose_event_chain_update` 写库侧未净化标题/备注。** `copilotApply.ts` 的 `applyEventChainUpdate` 把模型传入的 `title`、`note`、`statusLabel` 等直接交给 `eventChainService`；`eventChainService` 只做状态标签与颜色等业务校验，未调用 `neutralizeFenceMarkers`。当前依赖回读侧 `buildEventChainsReadReport` 净化兜底，因此风险低；但写库侧净化更稳妥，可避免未来新增读取路径时漏掉。
2. **`sanitizeOrganizeProjectTableArgs` 接受模型传入的 `manuallyEditedCells`。** 当前函数会将模型给的 `manuallyEditedCells` 数组写入行对象；`projectActions.applyAiTable` 对已有行优先使用既有标记，但对新行或既有行没有标记时会保留模型传入值。建议下一轮改为服务端只从既有 `projectStore` 读取人工编辑标记，忽略模型入参，避免模型自行“制造”受保护单元格。

### 2.5 确认卡与双通道回滚完整性核查

**结论：前 7 个写工具具备「确认卡预览 + 卡片级一键撤销 + 对话级回滚」双通道闭环；第 8 个 `propose_local_cleanup` 是唯一例外。**

- `src/ui/copilot/ToolConfirmCard.tsx`：待确认状态显示确认、忽略按钮；已应用状态显示撤销按钮，但渲染条件是 `proposal.status === "applied" && !isCleanup`。`isCleanup` 同时覆盖 `propose_local_cleanup` 与历史别名 `propose_purge`，因此清理类应用后**不显示撤销按钮**。
- `src/ui/copilot/copilotApply.ts` 的 `undoToolProposal`：对 `propose_rule_patch`、`write_memory`、`organize_project_table`、`generate_custom_report`、`propose_prompt_update`、`propose_event_chain_update`、`propose_data_repair` 均有恢复分支；**没有 `propose_local_cleanup` 分支**。
- `src/ui/services/chatDeltaService.ts` 的 `recordChatTurnDelta / applyDelta`：支持提示词、首次整理引导、规则配置、记忆、项目、事件链、账户最早日期、创建的报告、创建的存档与邮件快照的恢复；`applyEmailSnapshot` 会更新仍存在的邮件，并恢复其提取项与人工覆盖。
- **清理工具的具体缺口**：`applyProposal` 对 `propose_local_cleanup` 只调用 `recordProposalDelta({ captureRulesConfig: true })`，没有传 `affectedEmailIds`，因此对话增量中没有待删邮件的正文或元数据快照；`applyCleanup` 的 `undoData` 只有删除计数。`hard_clear` 删除后本地副本无法一键恢复；`tombstone_clear` 只是留下屏蔽重导留痕，用户需在界面移除留痕后才能重新同步拉回。
- **历史别名**：`src/ui/state/chatStore.ts` 的 `ToolName` 与 `PROPOSAL_TOOLS` 仍保留 `propose_purge`。当前运行时注册表 `COPILOT_TOOL_SPECS` 已使用 `propose_local_cleanup`，`propose_purge` 仅作为历史兼容分支存在，建议下一轮清理，避免确认卡标题与撤销判断长期保留双分支。

### 2.6 重点隐患与修复优先级

| 优先级 | 隐患 | 影响 | 建议 |
| --- | --- | --- | --- |
| **P1** | `propose_local_cleanup` 无回滚快照 | 清理后无法恢复本地正文；`hard_clear` 尤其不可逆 | 清理前写入专用快照区或短期回收区；确认卡显示“可恢复/不可恢复”；否则在助手侧只开放 `tombstone_clear`。 |
| **P1** | 项目表格接受模型传入的人工编辑标记 | 模型可把普通单元格标成“人工已改”，后续刷新不再覆盖 | 服务端只从既有项目数据读取人工编辑标记，忽略模型入参。 |
| **P1** | 事件链写库侧不净化标题/备注 | 当前回读侧已兜底，风险低；新增读取路径可能遗漏 | 在 `eventChainService` 的标题/备注写入边界统一调用 `neutralizeFenceMarkers`。 |
| **P2** | 规则补丁、项目表格、数据修复、本地清理缺少硬条数上限 | 大请求会放大确认卡渲染、额度消耗与执行时长 | 分别增加 `operations ≤ 50`、`columns/rows ≤ 200`、`range all` 候选上限、单次清理上限。 |
| **P2** | 事件链批量应用不是单一事务 | 预检后状态变化导致中途超限时，先前动作可能已生效 | 保持预检 + 写入侧兜底；确认卡明确提示可用对话级回滚整体撤销。 |
| **P3** | `propose_purge` 历史别名 | 维护成本与判断分支冗余 | 迁移完成后删除别名与兼容分支。 |
| **P3** | `read_pipeline_prompts` 三个字段未回显 | 模型可能误判可写字段不可用 | 补 `ui_locale / max_tags_per_email / auto_vision_for_image_only`。 |

---

# 附录：v0.1.12（Phase 5.10.1）源码变更清点简表

> 本附录保留 v0.1.12 新增/修改文件与测试映射，满足 `AGENTS.md` 文档索引约定；详细审计结论见第一、第二部分。

| 文件 | 职责 | 覆盖测试 |
| --- | --- | --- |
| `src/ui/services/htmlDomTranslation.ts`（新增） | 网页排版原位翻译：跳过样式、代码、纯金额与纯网址，序列化链接占位符，安全重建译文页面，保留图片、表格、样式与链接目标。 | `tests/phase5101HomeAndTranslation.test.tsx` |
| `src/ui/services/emailTranslationService.ts` | 翻译槽位回退到 `tier2`，分片处理，单块异常回退，部分失败不写永久缓存，按视图模式区分缓存键。 | `tests/phase5101HomeAndTranslation.test.tsx` |
| `src/ui/components/EmailDetailSplitPane.tsx` | 常驻三态翻译顶栏状态、目标语言、缓存复用、重新翻译、右侧摘要栏收起、只读事件链标签页。 | `tests/phase5101HomeAndTranslation.test.tsx`、`tests/phase54VisualLayoutAndDocs.test.tsx` |
| `src/ui/components/EmailDetailHeader.tsx` | 原文/译文/双语对照、语言选择、缓存徽标、取消与重新翻译按钮。 | `tests/phase5101HomeAndTranslation.test.tsx` |
| `src/ui/components/EmailOriginalIframe.tsx` | 网页排版与纯文本视图共用翻译记录；网页排版应用原位翻译，纯文本提供译文与双语展示。 | `tests/phase5101HomeAndTranslation.test.tsx` |
| `src/ui/components/EmailCleanedBodyView.tsx` | 精简视图接收上层受控翻译状态，避免重复工具栏与重复请求。 | `tests/phase5101HomeAndTranslation.test.tsx` |
| `src/ui/pages/HomePage.tsx` | 整屏高度、置顶阅读、底部拖拽持久化、贴边自动伸长、恢复屏幕高度。 | `tests/phase5101HomeAndTranslation.test.tsx` |
| `src/core/eventChains.ts` | `MAX_EVENT_CHAIN_NODES = 100` 与实时注册表节点上限。 | `tests/phase5101HomeAndTranslation.test.tsx` |
| `src/core/store.ts` | `EventChainNodeLimitError` 与 `putEventNode` 硬上限。 | `tests/phase5101HomeAndTranslation.test.tsx` |
| `src/ui/services/eventChainService.ts` | 对账、手动节点、绑定、合并、建链的 100 节点上限与零脏写。 | `tests/phase5101HomeAndTranslation.test.tsx` |
| `src/ui/copilot/copilotToolRunner.ts` | `propose_event_chain_update` 预检超限拦截与双语提示。 | `tests/phase5101HomeAndTranslation.test.tsx` |
| `src/ui/copilot/copilotToolSpecs.ts` | 工具说明补充每条事件链最多 100 个进展节点。 | `tests/phase54VisualLayoutAndDocs.test.tsx` |
| `src/ui/components/EventChainManageModal.tsx` | 节点计数与上限提示、错误回显。 | `tests/phase5101HomeAndTranslation.test.tsx` |
| `src/ui/components/CreateChainFromEmailModal.tsx` | 建链时最多选择 99 封关联邮件并回显上限提示。 | `tests/phase5101HomeAndTranslation.test.tsx` |
| `src/i18n/uiWorkspaceEn.ts` / `src/i18n/uiWorkspaceZh.ts` | 首页高度、摘要栏、事件链标签页与重新翻译文案，中英对齐。 | `tests/uiPhase4a.test.tsx` |
| `src/i18n/uiCopilotEn.ts` / `src/i18n/uiCopilotZh.ts` | 事件链节点上限与计数文案，中英对齐。 | `tests/uiPhase4a.test.tsx` |
| `tests/phase5101HomeAndTranslation.test.tsx`（新增） | Phase 5.10.1 全量新增能力测试。 | 本文件 |
| `docs/AI_REACHABILITY_REPORT.zh-CN.md`（重写） | 本报告：客户能力与安全边界清单 + 内部安全审查附表 + v0.1.12 源码索引。 | 文档审阅 |

# 附录：v0.1.13（Phase 5.11）源码变更清点简表

> 本附录记录 Phase 5.11 / v0.1.13 新增与修改文件及测试映射；详细审计结论见上文第一、第二部分。

| 文件 | 职责 | 覆盖测试 |
| --- | --- | --- |
| `src/core/factAnchorVerifier.ts`（新增） | 亚毫秒事实锚点校验：拦截原文中不存在的金额数字与未翻译英文，并检测高复杂邮件以分流。 | `tests/phase511ThroughputAndFunnel.test.ts` |
| `src/core/emailDehydrator.ts`（新增） | RFC 5322 预构图、正文零损脱水、广播副本去重与「洗一克多」克隆。 | `tests/phase511ThroughputAndFunnel.test.ts` |
| `src/core/bbrConcurrencyPool.ts`（新增） | 仿 BBR 自适应并发池：按吞吐与延迟升降并发，限流与延迟骤升时回退到安全下限。 | `tests/phase511ThroughputAndFunnel.test.ts` |
| `src/core/writeBehindFlusher.ts`（新增） | 约 400ms 合并刷盘，在运行世代栅栏内原子落库，避免晚到写入。 | `tests/phase511HardInterruptPause.test.ts` |
| `src/ui/services/batchAcceleratorPool.ts`（新增） | 至多两个可选批处理加速端点，密钥单向本地保存，列表仅回显掩码。 | `tests/phase511ThroughputAndFunnel.test.ts` |
| `src/ui/components/BatchAcceleratorPoolSection.tsx`（新增） | 设置页加速服务池界面：新增、编辑、启停、删除与掩码状态。 | `tests/phase511ThroughputAndFunnel.test.ts`、`tests/uiPhase4a.test.tsx` |
| `src/core/llmClient.ts` | Zero-CoT 参数注入、HTTP 400/422 能力自适应剥离、单字符键流式 NDJSON 逐行解析。 | `tests/phase511ThroughputAndFunnel.test.ts` |
| `src/core/runner.ts` | 字节恒定前缀缓存、单飞金丝雀预热、单封隔离重跑、洗一克多、写后合并刷盘接入。 | `tests/phase511ThroughputAndFunnel.test.ts` |
| `src/core/microBatchPrompts.ts` | 动态批次上下文后置、批次标记中和与流式输出契约。 | `tests/phase511ThroughputAndFunnel.test.ts` |
| `src/core/eventChains.ts` | 无锁 Map-Reduce 建链归并与 100 节点上限保护。 | `tests/phase511ThroughputAndFunnel.test.ts` |
| `src/core/runEpoch.ts` | `TaskAbortRegistry` 任务级硬中断注册与运行世代栅栏。 | `tests/phase511HardInterruptPause.test.ts` |
| `src/core/repairSignature.ts` | Mode B 双签名 `stage1_sig` / `stage2_sig`。 | `tests/phase511ThroughputAndFunnel.test.ts` |
| `src/ui/services/dataRepairEngine.ts` | 三级查验漏斗、在途进度显示、瞬时暂停与断点接力。 | `tests/phase511ThroughputAndFunnel.test.ts`、`tests/phase511HardInterruptPause.test.ts` |
| `src/ui/pages/RulesPage.tsx` | 标签筛选池与匹配邮件随滚动增量加载。 | `tests/phase511DynamicLoading.test.tsx` |
| `src/ui/pages/ProjectsPage.tsx` | 事件链列表随滚动增量加载。 | `tests/phase511DynamicLoading.test.tsx` |
| `tests/phase511ThroughputAndFunnel.test.ts`（新增） | Phase 5.11 吞吐、双签名漏斗、建链归并与加速池测试。 | 本文件 |
| `tests/phase511HardInterruptPause.test.ts`（新增） | Phase 5.11 毫秒级硬中断暂停与断点续跑测试。 | 本文件 |
| `tests/phase511DynamicLoading.test.tsx`（新增） | Phase 5.11 规则页与专项追踪页增量加载测试。 | 本文件 |

## 附：最终门禁

- `npm run typecheck`
- `npm test`
- `npm run build`
- `npm run package:xpi`
- `npx vitest run tests/uiPhase4a.test.tsx tests/phase5Packaging.test.ts`

---

*本报告以当前 `src/` 源码与实际门禁结果为准；第一部分严禁开发者术语，第二部分允许使用精确技术名词。*
