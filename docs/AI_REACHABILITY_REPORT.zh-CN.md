# 智件箱 v1.1.0｜「数据不上云，AI 全可达」能力与安全边界清单

> 适用版本：v1.1.0（Phase 5.22）。
> 审计基准：`src/` 当前工作区源码、`src/ui/copilot/copilotToolSpecs.ts` 运行时工具注册表（20 个注册工具）、`docs/AI_INTERFACE_SPEC.md`、`tests/uiPhase4a.test.tsx` 与 `tests/phase5Packaging.test.ts`。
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
| 首页 | 自定义专题简报、长期记忆、内置手册、单封/批量忽略与恢复邮件、高优雷达事项读取与口语排除式批量消警、单封/批量锁定修改与解除锁定 | 今日简报日常面板的范围切换、二次确认与中途停止 | 全屏工作区、置顶阅读、底部拖拽拉长、阅读分栏、折叠与恢复 |
| 规则与筛选 | 分类规则全字段增删改、启用/停用、读取、逐项确认、一键回滚与对话回滚 | 规则修改后的历史邮件重跑范围选择 | 最近配置快照的手动浏览回滚 |
| 专项追踪 | 事件链全生命周期、批量选择多条删除或归档后一键撤销、永久删除后防自动重建、已归档查看与取消归档、链内节点批量移除、项目状态与颜色、对比表格生成/刷新与人工单元格保护、项目描述/关键词/关联分类规则、手动绑定或排除邮件、忽略/恢复项目与高风险确认删除项目 | 基于邮件建链前的候选逐封挑选 | 对比表格列排序、节点正倒序与固化排序 |
| 数据中心 | 标签健康清理、配置存档创建与带差异预览恢复、账户最早处理日期、自定义专题简报、本地邮件清理（100% 可一键撤销与对话回滚）、屏蔽重导留痕检索与维护、历史简报读取与保留最近若干份清理、按当前筛选集发起数据修复/邮件治理/锁定修改/本地清理 | 历史正文补全、单封重新处理 | 导出资料包下载与复制、配置导入/导出 |
| 设置 | 通用偏好、处理范围、三阶段处理指令、首次整理引导、外观主题、强调色、启动自动简报、已忽略列表展示，全部经统一偏好确认卡路由 | 指令保存后的跟进重跑动作 | 「自动批准锁定修改」安全开关本身、额度与并发速率、新手引导与连通性测试 |
| 右侧全局智能助手 | 手册查阅、长期记忆读取/新增/修改/置顶/按范围保存、邮件治理、项目管理、工作区设置、外观偏好、留痕与存档维护、锁定修改 | — | 侧栏收起、会话新建/切换/删除 |

### 2.2 🟢 第一档：AI 完全可达

> 定义：AI 可读取，并可完整新增、删除、修改或执行；执行前有确认卡预览；执行后同时具备卡片级一键撤销与对话级回滚。

| 页面/模块 | AI 可读取 | AI 可改动或执行 | 确认与回滚 |
| --- | --- | --- | --- |
| **规则与筛选页：分类规则** | 规则名称、颜色、优先级、展示样式、固定简报前缀、强制保留疑似推广邮件、匹配提示、自定义提取字段、启用状态 | 新增规则、删除规则、修改全部字段、启用/停用 | 确认卡逐项勾选；一键回滚；对话级回滚 |
| **首页与邮件详情：单封/批量邮件直接治理** | 邮件处理状态、是否已忽略、高优雷达事项与所属账户 | 单封或批量忽略邮件、恢复邮件、读取高优雷达事项、按口语排除式条件批量标记「已知晓」消警或恢复显示（例如「除了实习和通行费，其他都已知晓」） | 确认卡显示动作类型、影响数量、将消警与将保留的样本；一键撤销；对话级回滚；首页雷达即时更新无需刷新 |
| **专项追踪页：项目全生命周期管理** | 项目名称、描述、关键词过滤条件、关联分类规则、颜色、阶段状态、状态短标签、手动绑定或排除的邮件、是否已忽略 | 新建项目、修改上述全部字段、手动绑定或排除邮件、忽略或恢复项目、高风险确认删除项目（删除时自动把所属事件链转为自由事件链） | 确认卡逐项列出；删除项目红色高风险提示；一键撤销；对话级回滚 |
| **专项追踪页：事件链全生命周期** | 事件链、进展节点、阶段状态、状态短标签、强调色、遗留说明、所属项目、项目整体状态、14 天无动态提醒、已归档事件链 | 新建空白链；基于种子邮件自动回溯建链；记录线下/手动进展；修改链标题/阶段状态/状态短标签/强调色/遗留说明；更新项目整体状态与颜色；编辑或批量移除进展节点；关联或移出邮件；拆分事件链；合并事件链并可按明确指定剔除节点；移动归属项目并调整排序；批量选择多条删除或归档；查看已归档并取消归档；清理无效单封杂链；永久删除后自动记住这次清理，避免同一件事被自动重建 | 确认卡；一键撤销；对话级回滚；单链 100 节点上限保护 |
| **首页、专项追踪与邮件详情：锁定修改** | 邮件分类、额外标签、优先级、标题、摘要、提取字段，以及项目对比表单元格的锁定状态 | 锁定或解除锁定邮件字段与项目表格单元格；按当前筛选结果批量锁定或解锁；解除锁定时 100% 保留当前显示值；当后续动作依赖锁定先生效时，系统会自动前置确认窗口并在确认后无缝接续 | 专属《锁定修改确认窗口》，可全屏展开或改为独立标签页宽屏审核；一键撤销；对话级回滚；设置页可开启「自动批准锁定修改」免弹窗直通 |
| **设置页：通用偏好与处理范围** | 输出语言、界面显示语言、所在时区、个人背景说明、正负向偏好、深度提取触发门槛、纯图片邮件自动识别开关、纳入扫描的文件夹类型、屏蔽发件人名单、单封邮件标签数量上限、事件链生成模式 | 修改上述全部偏好与开关；切换“自动发现并更新”或“仅更新已有事件链” | 确认卡；一键回滚；对话级回滚 |
| **设置页：外观主题与阅读常规** | 当前主题、当前强调色、启动时是否自动生成简报、已忽略邮件列表的展示方式，并逐项回显修改前后的值 | 切换浅色、深色、跟随系统主题；选择预设强调色或自定义颜色；开关启动自动生成简报；切换已忽略邮件折叠或隐藏 | 确认卡显示每项修改前后值；一键撤销；对话级回滚；无法触碰「自动批准锁定修改」安全开关 |
| **设置页：三阶段处理指令与首次整理引导** | 初筛、深度提取、简报生成三阶段当前生效指令；与出厂默认的差异；首次整理引导说明 | 局部替换、全文替换、末尾追加、恢复出厂默认；更新首次整理引导说明 | 前后对比确认卡；一键撤销；对话级回滚 |
| **数据中心与设置页：标签健康、配置存档、账户最早处理日期** | 标签健康状况、异常与孤儿标签、配置存档列表与锁定状态、各账户最早处理日期 | 一键清理异常与孤儿标签；新建带备注的配置存档点；设置各邮箱账户的最早智能处理起始日期 | 确认卡；一键撤销；对话级回滚 |
| **数据中心：屏蔽重导留痕与配置存档检索、锁定与恢复** | 已屏蔽重导留痕（按账户、关键词筛选）、配置存档（含锁定状态），以及当前配置与任一存档之间的结构化差异预览 | 移除选定留痕记录、全部清空留痕、锁定或解锁存档、按差异预览恢复历史配置存档 | 恢复前先把当前工作区完整快照进对话历史，因此恢复动作本身也可后悔；一键撤销；对话级回滚；永不回显密钥 |
| **首页与数据中心：自定义专题简报** | 指定时间区间、自定义要求、预计条目数与额度消耗 | 生成定制简报；自动遵守忽略规则；不干扰日常简报的进度时间点 | 确认卡；一键撤销删除简报；对话级回滚 |
| **数据中心：本地邮件清理** | 命中数量、阶段分布、受影响账户与标题样本 | 按处理阶段、标签、优先级、账户、日期、关键词、仅已忽略邮件，或直接按当前筛选结果，发起“彻底清除”或“清除并留痕”（单次至多 2000 封） | 清理前自动把邮件副本、提取结果、锁定修改、正文、事件链、简报与同步留痕写入本地短期恢复快照；一键撤销；对话级回滚；永不触碰原邮箱 |
| **数据中心：历史简报读取与清理** | 历史简报的时间、标题、要点与正文，以及上次简报时间点 | 读取任意历史简报；按编号、按时间新旧或「只保留最近若干份」清理历史简报；可选择同时清除上次简报时间点 | 确认卡列出将删除与将保留的数量和时间样本；删除前完整保存每份简报正文；一键撤销；对话级回滚 |
| **数据中心、首页与专项追踪：按当前筛选结果统一批量处理** | 当前筛选集、当前选中邮件或当前页可见范围 | 对同一筛选结果发起数据修复、邮件治理、批量锁定修改或本地清理；自然语言说明「当前筛选出来的邮件」即可，不会悄悄扩大到全部邮件 | 每类动作各自确认卡；一键撤销；对话级回滚；范围在确认卡上明确回显 |
| **右侧全局智能助手：内置手册与长期记忆** | 内置双语手册、能力规范、长期记忆笔记标题/正文/范围/置顶状态 | 读取、新增、修改、置顶、按适用范围（全局/仅对话/指定项目/指定规则）保存长期记忆笔记 | 确认卡；一键撤销；对话级回滚 |

### 2.3 🟡 第二档：AI 部分可达

> 定义：AI 能完成主体工作，但仍有一步需要界面手动操作，或缺少完整的一键回滚；每一项都写清 AI 能改什么、哪一步仍需手动。

| 功能项 | AI 能做什么 | 仍需界面手动完成 |
| --- | --- | --- |
| **规则变更后的历史邮件重跑范围** | 生成规则修改方案，并给出建议的重跑范围 | 在确认卡内手动单选：重跑匹配邮件 / 近 7 天 / 近 30 天 / 仅未来新邮件 |
| **三阶段处理指令保存后的跟进重跑** | 完成指令修改，并给出“重跑当前邮件”或“打开数据修复”的建议 | 手动点击确认卡上的“重跑当前邮件”或“打开数据修复”快捷按钮 |
| **首页“今日简报”日常面板** | 生成可回滚的自定义专题简报 | 日常面板的快捷范围切换、大范围二次确认、中途停止，以及推进“自上次简报以来”的日常时间点 |
| **基于邮件新建事件链的候选逐封挑选** | 基于种子邮件自动回溯并生成建链方案 | 建链前在邮件详情顶栏的建链弹窗中手工逐封勾选或剔除候选关联邮件 |
| **历史邮件数据修复与单封重新处理** | 读取暂停断点；发起逐层查验修复、完整重跑或继续上次暂停修复；支持近 7/30/90 天、全部邮件、当前筛选集或当前选中单封邮件、按账户筛选、可选覆盖人工锁定项，并支持完整回滚 | 手动打开“本次任务不因每日提醒上限中途暂停”；运行中手动点击“暂停修复”或“放弃进度重新开始” |

### 2.4 🔒 第三档：底层写死不可改——类别 A（为安全与隐私刻意焊死的护栏）

| 焊死的边界 | 为什么不能开放 |
| --- | --- |
| **原邮箱邮件删除、移动与改写** | 物理只读焊死；插件任何动作都不能触碰原邮箱。 |
| **访问密钥的读取、新增、修改、删除与文件导入导出** | 单向物理隔离；AI 只能看到掩码后的可用状态，不能看到或导出明文密钥。 |
| **模型服务地址与各任务模型绑定切换** | 防止被外部邮件诱导后把数据发往攻击者地址。 |
| **原文网页排版下远程图片默认隐私拦截开关** | 防止追踪像素静默回传；只允许本人手动为当前邮件临时开启。 |
| **三阶段处理底层安全外壳与随机防诱导隔离边界** | 禁止通过修改指令破坏隔离结构、链接还原规则与输出约定。 |
| **纯图片邮件文字识别内置固定指令** | 固定只读，不开放改写，避免图片内容诱导识别行为。 |
| **设置页「自动批准锁定修改」安全开关本身** | 这是用户亲手决定的免弹窗直通闸门，助手只能读取其状态，绝不能自行改写。 |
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

#### 2.5.2 设置页：引导与连通性

- 重新打开新手引导向导。
- 模型连通性测试。

#### 2.5.3 设置页与状态栏：额度与请求速率控制

- 每日用量提醒上限数值调整。
- 重置今日已用计数。
- 达到上限后点击“手动继续”。
- 请求并发速率档位切换：稳健 / 均衡 / 高速。
- 底栏“未完成邮件队列”抽屉中的单封重试与全部重试。

#### 2.5.4 首页：全屏工作区布局与阅读分栏

- 高优先级雷达折叠与调高（「已知晓」消警已可由助手完成）。
- 今日简报折叠、适应内容、拖拽调高。
- 工作区顶栏“↑ 置顶阅读”。
- 底部拖拽拉长工作区高度与“恢复屏幕高度”。
- 左侧邮件列表收起/展开、搜索与高级筛选抽屉、精简列表与原版列表切换。
- 中间详情与右侧分栏比例拖拽。
- 右侧“摘要与关联”栏向右 `>` 收起、向左 `<` 恢复。
- 右下角“关联邮件”在同一联系人 / 同类邮件 / 只读事件链标签页之间切换，以及点击读信。

#### 2.5.5 邮件详情：单封阅读与全视图翻译

- 清洗视图与原文视图切换；原文视图支持网页排版与纯文本两种阅读方式。
- 在邮件客户端中打开原邮件。
- 顶栏常驻三态翻译切换：原文 / 译文 / 双语对照。
- 临时切换目标语言、重新翻译、取消翻译。
- 单封邮件“手动修正结果”抽屉中逐项填写并保存（助手可通过锁定修改完成同等效果，但最终审核在专属窗口内确认）。

#### 2.5.6 专项追踪页：局部排序

- 对比表格按列排序。
- 事件链节点正序/倒序切换与“固化当前排序”按钮。

#### 2.5.7 数据中心与规则页：导出备份与历史维护

- 五类导出资料包的下载与复制。
- 工作区配置文件的导入与导出。
- 补全历史残缺正文（零流量本地重读）。
- 简报历史记录的预览、下载与复制；删除、按时间清理与“清除上次简报时间点”既可在界面手动完成，也可交给右侧助手按自然语言执行。
- 规则页最近 10 份配置快照的手动浏览与回滚。

#### 2.5.8 设置页：可选批处理并发加速服务池

- 新增、编辑、启用或停用、删除至多两个批处理并发加速服务。
- 为每个加速服务填写名称、服务地址、模型名称与访问密钥。
- 访问密钥只以掩码状态显示，切换、保存与删除均在界面手动完成。

#### 2.5.9 数据中心、规则页与专项追踪页：在途进度、瞬时暂停与滚动续载

- 整理与数据修复运行中实时显示正在处理、已完成与排队中的邮件数量。
- 点击暂停或停止会瞬时生效，正在途中的请求立即中断，尚未处理完的邮件原样保留，之后可一键继续续跑。
- 规则页标签筛选池与匹配邮件列表、专项追踪页的事件链列表随滚动逐步续载，切换搜索或筛选后回到首批。

#### 2.5.10 锁定修改的审核面与安全开关

- 在《锁定修改确认窗口》中逐行核对目标、字段、修改前与修改后值，并点击确认或取消。
- 点击右上角按钮把窗口全屏展开，或改为在独立标签页中宽屏对照审核。
- 在设置页亲手开启或关闭「自动批准锁定修改」免弹窗直通开关。

#### 2.5.11 原生安全动作

- 立即同步按钮。
- 原生文件上传与下载（受浏览器用户激活安全限制）。

---

# 第二部分：面向项目负责人的《安全审查 & 可达度补盲内部评估附表》

> 审计口径：以 `src/ui/copilot/copilotToolSpecs.ts` 的 `COPILOT_TOOL_SPECS` 为唯一工具注册表。当前共 **20 个助手工具**：**7 个只读工具**（`read_manual`、`read_memory`、`search_local_emails`、`read_pipeline_prompts`、`read_event_chains`、`read_workspace_maintenance`、`read_radar`）与 **13 个 `propose-then-confirm` 工具**（`propose_rule_patch`、`write_memory`、`organize_project_table`、`generate_custom_report`、`propose_local_cleanup`、`propose_prompt_update`、`propose_event_chain_update`、`propose_locked_edits`、`propose_data_repair`、`propose_email_governance`、`propose_project_manage`、`propose_workspace_preferences`、`propose_workspace_maintenance`）。所有会改动数据的工具都先产生确认卡，用户确认后才写入。
> 存储基线：主库 `CleverInboxDB` 已无损迁移至 **Dexie v11（22 张表）**，新增 `cleanup_recycle_snapshots`、`cleanup_recycle_chunks` 与 `event_chain_suppressions`；正文库 `CleverInboxBodyDB` 维持 schema v2。

## 1. 20 个注册工具完整矩阵与写权限边界

| # | 工具 | 权限 | 参数白名单与单次硬上限 | 回滚通道 |
| --- | --- | --- | --- | --- |
| 1 | `read_manual` | 只读 | 按 `source`（manual / ai_spec）与 `query` 检索，截断到安全阅读预算 | 无需回滚 |
| 2 | `read_memory` | 只读 | 最多返回 6 条匹配笔记 | 无需回滚 |
| 3 | `search_local_emails` | 只读 | `limit` 默认 8，夹取 1..20；本地邮箱过滤 | 无需回滚 |
| 4 | `read_pipeline_prompts` | 只读 | 三阶段指令、规则、全局偏好、外观、项目、存档、断点与留痕回显；永不回显密钥 | 无需回滚 |
| 5 | `read_event_chains` | 只读 | 链数夹取 1..50，含节点时间线与 14 天无动态标记 | 无需回滚 |
| 6 | `read_workspace_maintenance` | 只读 | `limit` 默认 20，夹取 1..50；留痕以非授信围栏包裹；可带存档差异预览 | 无需回滚 |
| 7 | `propose_rule_patch` | 先预览后确认 | `operations ≤ 50`；`ConfigPatchSchema` 五个判别分支 | 快照回滚 + 对话增量回滚 |
| 8 | `write_memory` | 先预览后确认 | 标题 ≤120 字、正文 ≤2000 字；作用域白名单 | `restoreNoteSnapshot` + `captureMemories` |
| 9 | `organize_project_table` | 先预览后确认 | `columns ≤ 30`、`rows ≤ 300`；单元格写前净化；**忽略模型传入的人工编辑标记** | 恢复旧项目或删除新建项目 + `captureProjects` |
| 10 | `generate_custom_report` | 先预览后确认 | `customInstruction ≤ 4000`；不推进日常简报时间点 | 删除已生成简报 + `createdReportId` |
| 11 | `propose_local_cleanup` | 先预览后确认 | **单次 ≤ 2000 封**；`emailIds ≤ 5000`；`tags ≤ 300` | Dexie v10 短期回收快照 100% 恢复 + 对话增量回滚 |
| 12 | `propose_prompt_update` | 先预览后确认 | `updates ≤ 10`；单阶段指令 ≤ 24000 字；剥离伪造围栏 | 恢复旧指令与首次整理引导 + `capturePrompts` / `captureBootstrap` |
| 13 | `propose_event_chain_update` | 先预览后确认 | `operations ≤ 40`；单链 **100** 节点上限；`delete_chains` 单次 ≤100 条；`batch_remove_nodes` 按节点/邮件/节点文字定位；合并仅在显式传入剔除字段时移除节点；写侧围栏净化 + 单事务原子提交 + `event_chain_suppressions` 防复活 | 链、节点、项目、模式与抑制标记整体恢复 + 对话增量回滚 |
| 14 | `propose_locked_edits` | 先预览后确认 | `items ≤ 200`；逐项冻结修改前后审阅行；解锁保留当前值 | 卡片级撤销 + `captureProjects` / 邮件快照对话回滚 |
| 15 | `propose_data_repair` | 先预览后确认 | 模式与范围白名单；`selected` 无选中直接拒绝 | CoW 流式增量快照 + `affectedEmailIds` 分块快照回滚 |
| 16 | `propose_email_governance` | 先预览后确认 | `messages/items ≤ 500`；批量超限拒绝 | `affectedEmailIds` + `captureRadarDismissed` |
| 17 | `propose_project_manage` | 先预览后确认 | `operations ≤ 20`；`bindings ≤ 500`；删除项目高风险确认并解绑事件链 | `captureProjects`（删除时含 `captureEventChains`） |
| 18 | `propose_workspace_preferences` | 先预览后确认 | 主题/强调色/启动简报/忽略展示白名单；**物理拒绝 `autoApproveLockedEdits`** | `captureUiPrefs` |
| 19 | `propose_workspace_maintenance` | 先预览后确认 | 移除 ≤500、全清 ≤2000；`delete_briefings` 支持按编号、按天数、保留最近 N 份，全量清空需显式声明；恢复前展示差异预览 | `captureTombstones` / `captureSyncRewinds` / `captureCheckpointPin` / `captureReports` / 恢复前全量快照 |

## 2. 状态变更回滚矩阵（13 个写工具全部双通道闭环）

> 结论：**13 个写工具 100% 同时具备「确认卡级一键撤销」与「`chat_deltas` 对话级回滚」**，不存在无回滚的写路径。

| 写工具 | 卡片级撤销 | 对话级回滚捕获 |
| --- | --- | --- |
| `propose_rule_patch` | `store.rollbackToSnapshot` | `captureRulesConfig` |
| `write_memory` | `restoreNoteSnapshot` | `captureMemories` |
| `organize_project_table` | 恢复旧项目 / 删除新建项目 | `captureProjects` |
| `generate_custom_report` | 删除已生成简报 | `createdReportId` |
| `propose_local_cleanup` | 从 `cleanup_recycle_snapshots` 全量恢复正文、提取项、锁定修改、事件链、简报与同步留痕 | `captureRulesConfig` + 回收快照 `deltaId` 关联恢复 |
| `propose_prompt_update` | 恢复旧指令 / 首次整理引导 | `capturePrompts` + `captureBootstrap` |
| `propose_event_chain_update` | 恢复链、节点、项目与生成模式 | `captureConfig` / `captureProjects` / `captureEventChains` |
| `propose_locked_edits` | 撤销锁定或解锁，恢复原显示值 | `captureProjects` + 邮件快照 `affectedEmailIds` |
| `propose_data_repair` | `undoLastUiDataRepair` 走 CoW 快照恢复 | `affectedEmailIds` 分块快照 + `captureEventChains` |
| `propose_email_governance` | 反向恢复忽略与雷达消警 | `affectedEmailIds` + `captureRadarDismissed` |
| `propose_project_manage` | 恢复项目元数据、表格、绑定与事件链归属 | `captureProjects` / `captureEventChains` |
| `propose_workspace_preferences` | 恢复主题、强调色、启动简报与忽略展示 | `captureUiPrefs` |
| `propose_workspace_maintenance` | 恢复留痕、同步留痕、存档锁定，或恢复恢复动作本身前的整库快照 | `captureTombstones` / `captureSyncRewinds` / `captureCheckpointPin` + 全量工作区快照 |

## 3. 四大安全与回滚发现项闭环状态

| # | 历史发现项 | 根因 | 闭环措施 | 状态 |
| --- | --- | --- | --- | --- |
| 1 | `propose_local_cleanup` 清理后无法恢复本地正文 | 清理前只记录计数，未捕获正文、提取项、锁定修改与正文库 | 引入 **Dexie v10 `cleanup_recycle_snapshots` / `cleanup_recycle_chunks`**，清理前流式增量写入短期回收快照；`restoreCleanupRecycleSnapshot` 与 `restoreCleanupRecycleSnapshotsByDelta` 支持一键撤销与对话回滚，并删除本轮写入的留痕；同时移除历史别名 `propose_purge` | ✅ 已清零 |
| 2 | `organize_project_table` 可能采信模型伪造的 `manuallyEditedCells` | 表格参数净化函数把模型入参直接写入行对象 | 服务端改为**只从既有项目存储读取人工编辑标记**，忽略模型入参；并建立 `propose_locked_edits` 受控锁定体系，模型不能自行“制造”受保护单元格 | ✅ 已清零 |
| 3 | `eventChainService` 写侧未净化标题/备注，批量应用非单事务 | 依赖回读侧兜底，且分步写入可能中途超限 | 在 `eventChainService` 写入边界统一调用 `neutralizeFenceMarkers` 净化伪造围栏；超限预检 + **单事务原子提交**，任一后续步骤超限则整体回滚先前动作 | ✅ 已清零 |
| 4 | 各写工具缺少硬条数/长度上限 | 大请求会放大确认卡渲染、额度消耗与执行时长 | 全写工具补齐硬上限：规则补丁 `operations ≤ 50`、项目表格 `columns ≤ 30 / rows ≤ 300`、清理 `≤ 2000`、提示词更新 `≤ 10`、事件链 `≤ 40`、邮件治理 `≤ 500`、项目管理 `≤ 20`、工作区维护 `≤ 500 / ≤ 2000`、锁定修改 `≤ 200`、自定义简报指令 `≤ 4000` 字 | ✅ 已清零 |

## 4. 真机性能与稳定性根治总结

- **7,002 次 IndexedDB 阻塞根治。** 在真机大规模数据下曾出现约七千次主线程阻塞与“0/3501 卡死”。根因是逐封读写、逐条快照与全量 `toArray` 造成的密集事务。修复方案：排队前忽略门禁与重跑预载改为批量读取（3,501 封邮件下预载操作 **< 30 次批量调用**）、写入按 **500 条分块批处理**、关键循环注入心跳回调，使主线程始终可响应。
- **CoW 流式增量修复快照。** 用写时复制（Copy-on-Write）的 `beginCoWRepairSnapshotSession` / `captureBeforeOverwrite` 取代整库重量级快照：初始化 **< 100ms**，仅在邮件即将被覆盖时增量捕获其旧提取项与元数据，撤销时精确还原旧摘要与状态，避免一次性冻结 UI。
- **首包与在途进度秒级跳出。** 点击「开始数据修复」后按钮立即进入禁用/准备态（首帧同步 UI 响应 **< 50ms**），运行态与在途计数在 **< 1.5s** 内跳出；「暂停」与「放弃进度」瞬时响应，不再出现约 60s 僵死。
- **BBR 升降窗修复。** `BbrConcurrencyPool` 在限流放宽时一次性唤醒多个排队任务填满新窗口；在收到 429/503/529 缩小窗口后，只要当前在途数仍 ≥ 收缩后上限就不再继续唤醒，直到在途数回落到新上限以下，避免限流期反向加压。

## 5. v1.0.0 源码与测试清点

### 5.1 新增文件

| 文件 | 职责 | 覆盖测试 |
| --- | --- | --- |
| `src/ui/copilot/LockedEditsReviewModal.tsx`（新增） | 《锁定修改确认窗口》：逐行对比目标/字段/修改前后值，支持全屏展开、独立标签页打开与确认/取消。 | `phase512Milestone2LockedEditsAndSecurity.test.tsx` |
| `src/ui/copilot/LockedEditsStandalonePage.tsx`（新增） | `dashboard.html?view=locked-edits-review&sessionId=...&turnId=...&proposalId=...` 独立宽屏审核页，确认后广播解决事件。 | `phase512Milestone2LockedEditsAndSecurity.test.tsx` |
| `src/ui/copilot/lockedEditsReviewBus.ts`（新增） | `BroadcastChannel("ci.locked_edits_review")` + `localStorage` 事件兜底；构造独立标签页 URL 并在扩展内优先用 `messenger.tabs.create` 打开。 | `phase512Milestone2LockedEditsAndSecurity.test.tsx` |
| `src/ui/services/cleanupRecycleService.ts`（新增） | Dexie v10 短期回收快照：清理前流式增量捕获邮件副本、提取项、锁定修改、正文、事件链、简报与同步留痕；提供按快照与按对话增量的全量恢复。 | `phase512Milestone2LockedEditsAndSecurity.test.tsx` |
| `src/ui/state/radarStore.ts`（新增） | 首页高优雷达「已知晓」持久化状态，支持增删、替换、清空与订阅，供邮件治理工具与首页雷达实时联动。 | `phase512Milestone3AiReachability.test.tsx` |
| `src/ui/copilot/copilotReplySanitizer.ts`（v1.0.1 新增） | 助手回复硬消毒：剥离 DSML/XML/JSON 工具调用残片、围栏标记与控制载荷，只保留自然语言正文。 | `tests/phase515CopilotChainsAndReachability.test.tsx` / `tests/phase515LiveDeepSeek25Gate.test.ts` |
| `src/ui/services/radarSelector.ts`（v1.0.1 新增） | 首页高优雷达统一选取与读取：给 `read_radar`、口语排除式消警与首页雷达提供同一数据源，保证读取与执行一致。 | `tests/phase515CopilotChainsAndReachability.test.tsx` |
| `src/ui/services/currentFilterResolver.ts`（v1.0.1 新增） | 统一解析「当前筛选结果」范围，供数据修复、邮件治理、锁定修改与本地清理复用，避免各工具各自扩大范围。 | `tests/phase515CopilotChainsAndReachability.test.tsx` |
| `src/ui/copilot/copilotEntityResolver.ts`（v1.0.2 新增） | 统一外键校验与同回合自愈：项目、分类规则、事件链、节点、邮件与记忆的真实存在性核对，返回可选项供助手当场纠正；自由事件链别名准确解析为未归入项目的独立链。 | `tests/phase516DomainAuditAndIncrementalUx.test.tsx` / `tests/phase516LiveDeepSeekGate.test.ts` |
| `src/ui/services/orphanSelfHealService.ts`（v1.0.2 新增） | 启动期孤儿外键自愈：清理悬空的事件链项目归属、孤儿手动覆盖与已消失提醒的雷达已读记录，避免陈旧引用阻断后续写入。 | `tests/phase516DomainAuditAndIncrementalUx.test.tsx` |
| `src/ui/components/ActionFeedbackOverlay.tsx`（v1.0.2 新增） | 居中删除确认与底部操作反馈：悬停暂停倒计时、随时关闭与一键撤销，本地保存与撤销响应更快更稳。 | `tests/phase516DomainAuditAndIncrementalUx.test.tsx` |

### 5.2 新增测试

| 测试 | 覆盖范围 |
| --- | --- |
| `tests/phase512Milestone1PerfAndEncoding.test.ts`（新增） | BBR 升降窗与 429 回退、single-pass 脱水缓存、CoW 快照初始化与恢复、3,501 封批量预载 < 30 次、心跳回调。 |
| `tests/phase512Milestone2LockedEditsAndSecurity.test.tsx`（新增） | 锁定修改语义（解锁保留当前值）、200 项上限、依赖时序分类、弹窗/独立标签页/广播、清理回收快照 100% 恢复、`propose_purge` 别名归一、事件链写侧围栏与单事务回滚、全写工具硬上限。 |
| `tests/phase512Milestone3AiReachability.test.tsx`（新增） | 邮件忽略/恢复与雷达消警及回滚、项目生命周期（元数据/绑定/忽略/高风险删除）、`read_pipeline_prompts` 全字段回显、工作区偏好应用与安全闸门拒绝、留痕检索与存档差异预览恢复。 |
| `tests/phase516DomainAuditAndIncrementalUx.test.tsx`（v1.0.2 新增） | 领域外键核对与同回合自愈、孤儿外键启动自愈、大批量删链（含 `onlyInactive14d` / `inactiveDays` 与 5000 上限）、`patch_table` 增量改表与锁定单元格保护、雷达范围切换、超 50 条确认卡明细展开、消息列表翻看历史不跳屏、专项追踪固定批量工具栏、删除确认弹窗与可暂停通知条、本地持久化与范围化逆增量撤销。 |
| `tests/phase516LiveDeepSeekGate.test.ts`（v1.0.2 新增） | 真实模型实弹闸门：领域核对自愈、批量删链与冻结、增量改表、雷达范围、当前筛选与完整撤销恢复；测试内不写临时文件。 |
| `tests/phase517FullWiringAndP0Fixes.test.tsx`（v1.0.3 新增） | 账户读取兜底与同步范围加载/故障状态、物理手势贴底、20 工具契约对齐、截断安全删链（真实 `deepseek-flash` 120 条精准删除 105 条）、一次请求模型不存在诊断、应用/撤销失败重试卡、项目水合熔断、锁定修改存档、默认禁用思考与外键校验候选。 |
| `tests/phase518FullRefreshAndDynamicRadar.test.tsx`（v1.0.4 新增） | 高优雷达消警写后即时同步与撤销、超过 60 项范围切换完整编号、专项追踪跑批后实时查询恢复与 150 删 120 及残留勾选清零、雷达 2→4 行拖拽扩展与「当前显示」12 张精准锁定、1~4 列响应式断点、顶栏手动刷新与跨页 `ci_workspace_mutation_bus` 单次同步不循环。 |
| `tests/phase519BulkFilterRadarAndCheckpointIo.test.tsx`（v1.0.5 新增） | 跨全库批量忽略验证码/推广邮件与正负向服务端筛选（includeKeywords / llKeywords / specialTypes / olderThanMonths / excludeRuleIds）、空筛选熔断 NO_ACTIVE_UI_FILTER、反截断自动扩展、estoreAllIgnored / estoreAllAcknowledged、search_local_emails 与 ead_radar 的 offset / acets / 紧凑行、雷达零堆积已读与 6 个月前批量知晓及 8 秒撤销、配置存档文件导入导出与密钥剔除。 |

### 5.3 关键修改文件

- 系统提示词：`src/ui/copilot/copilotContext.ts` 补充「锁定修改」工作流与 5 大新能力路由准则，并澄清 `manuallyLocked` 语义。
- 工具链路：`copilotTools.ts`、`copilotToolRunner.ts`、`copilotApply.ts`、`ToolConfirmCard.tsx`、`chatStore.ts`。
- 服务与状态：`chatDeltaService.ts`、`dataRepairEngine.ts`、`eventChainService.ts`、`ignoreGate.ts`、`aiPipelineBridge.ts`、`runtime.ts`、`projectStore.ts`、`manualOverrideStore.ts`、`uiStore.ts`。
- 存储：`src/core/store.ts`（Dexie v11、`cleanup_recycle_*` 与 `event_chain_suppressions` 表）、`src/types/*`、`src/index.ts`。
- 性能：`src/core/bbrConcurrencyPool.ts`、`emailDehydrator.ts`、`engine.ts`、`llmClient.ts`、`runner.ts`、`runnerState.ts`、`writeBehindFlusher.ts`。
- 界面与双语：`App.tsx`、`bootstrap.tsx`、`DataRepairSection.tsx`、`HighPriorityRadar.tsx`、`ManualOverrideDrawer.tsx`、`ProjectComparisonTable.tsx`、`DataCenterPage.tsx`、`SettingsPage.tsx`、`GeneralPrefsSection.tsx`、`src/i18n/uiCopilot*.ts` / `uiSettings*.ts` / `uiWorkspace*.ts`。
### 5.4 v0.1.15（Phase 5.13）增量清点

| 测试 | 覆盖范围 |
| --- | --- |
| `tests/phase513UltimateThroughputAndSafety.test.tsx`（新增） | 限流治理同世代去重与 6 世代零进展安全暂停熔断、三级流式超时与 `<= 4%` 有界对冲、Stage 1 轻重双桶 `<= 6,500` 词元装箱与 3:1 交错、Stage 2 按邮件号聚合与独立慢思考通道、多语种量词事实锚点与一次定向纠偏、32 封/500ms 原子写回与事务内手动锁保护、256 条 LRU 脱水缓存与 320 封滑动窗口、跑批期零全表扫描，以及 380 封中断后续跑零孤儿。 |

---

### 5.5 v1.0.0（Phase 5.14）正式封板增量清点

| 文件 / 能力 | 职责 | 覆盖测试 |
| --- | --- | --- |
| `src/ui/components/finalizingStageLabel.ts`（新增） | 将 `FinalizingStage` 三阶段映射为双语状态栏文案键。 | `tests/phase514BriefingStreamAndFinalize.test.tsx` |
| `callStreamingTextLLM`（`src/core/llmClient.ts`） | 显式禁思（`thinkingMode: "disabled"`）的 SSE 流式文本请求，含 400/422 能力降级记忆与三级超时。 | `tests/phase514BriefingStreamAndFinalize.test.tsx` |
| `prepareBriefingCompactPayload`（`src/core/runner.ts`） | 精简载荷去噪（`CompactItem`）、过期验证码过滤与 `32,000` 字符直出预算、大跨度分片浓缩。 | `tests/phase514BriefingStreamAndFinalize.test.tsx` |
| `FinalizingStage`（`src/types/email.ts`） | 跑批 100% 后的三阶段收尾状态：`reconciling_chains` → `cleaning_tags` → `refreshing_views`。 | `tests/phase514BriefingStreamAndFinalize.test.tsx` |
| `tests/phase514BriefingStreamAndFinalize.test.tsx`（新增） | 覆盖流式简报逐段渲染与着色、原子中断不落库、索引直查与去噪瘦身、定制简报精简估算，以及三阶段收尾与防误触锁定。 | — |

---

### 5.6 v1.0.1（Phase 5.15）增量清点

| 文件 / 能力 | 职责 | 覆盖测试 |
| --- | --- | --- |
| 事件链批量硬删与防复活（`delete_chains` + `event_chain_suppressions`） | 按编号、模糊文字、自由链、项目、阶段与排除条件批量删除本地事件链，写入抑制标记，重算时同一条目不会自动复活；归档不再生成平行链。 | `tests/phase515CopilotChainsAndReachability.test.tsx` / `tests/phase515LiveDeepSeek25Gate.test.ts` |
| 高优雷达读取与排除式消警（`read_radar`） | 统一读取活跃与已知晓提醒；`acknowledgeAllVisible` 配合 `excludeIds` / `excludeKeywords` 实现「除了某几类，其余全部已知晓」，确认卡同时展示将消警与将保留的条目。 | `tests/phase515CopilotChainsAndReachability.test.tsx` / `tests/phase515LiveDeepSeek25Gate.test.ts` |
| 当前筛选集统一批量处理（`currentFilterResolver.ts` + `useCurrentFilter`） | 数据修复、邮件治理、锁定修改与本地清理对「当前筛选出来的邮件」使用同一范围解析，确认卡明确回显命中数量。 | `tests/phase515CopilotChainsAndReachability.test.tsx` / `tests/phase515LiveDeepSeek25Gate.test.ts` |
| 历史简报读取与保留最近 N 份清理（`delete_briefings`） | 按编号、按天数或「只保留最近 N 份」清理历史简报；删除前完整保存简报正文与元数据，卡片撤销与对话回滚均可恢复。 | `tests/phase515CopilotChainsAndReachability.test.tsx` / `tests/phase515LiveDeepSeek25Gate.test.ts` |
| 混合协议抢救解析与回复硬消毒（`parseFallbackToolCallsFromContent` / `sanitizeCopilotDisplayReply`） | 从 DSML、XML、JSON 混合脏响应中恢复工具调用与自然语言回复；渲染前剥离工具残片，聊天气泡只显示干净自然语言。 | `tests/phase515CopilotChainsAndReachability.test.tsx` |
| 原生工具与自适应降级（`callCopilotLLM`） | 优先发送原生 `tools` 与 `tool_choice: "auto"`；端点以 400/422/501 拒绝时按端点记忆降级到 JSON 信封提示，不重复发送被拒形状。 | `tests/phase515CopilotChainsAndReachability.test.tsx` |
| 统一偏好容错路由（`propose_workspace_preferences`） | 主题、强调色、启动简报、忽略展示等偏好经同一确认卡与同一别名归一逻辑处理，避免并行偏好工具产生分叉。 | `tests/phase515CopilotChainsAndReachability.test.tsx` |
| 桌面真机场景闸门（26 个场景按需启用） | 在真实模型下逐场景验证删链零复活、合并剔杂、排除式消警、当前筛选修复、锁定修改、历史简报清理与完整撤销恢复；测试内不写临时文件。 | `tests/phase515LiveDeepSeek25Gate.test.ts` |

---

### 5.7 v1.0.2（Phase 5.16）增量清点

| 文件 / 能力 | 职责 | 覆盖测试 |
| --- | --- | --- |
| 领域外键核对与同回合自愈（`copilotEntityResolver.ts`） | 项目、分类规则、事件链、节点、邮件与记忆在提案生成前统一核对真实存在性；不存在时返回 `errorCode`、`field`、`userFriendlyMessage` 与 `validCandidates` 可选项，助手可在同一回合改对；「自由事件链」别名准确归为 `projectId: null` 的独立链。 | `tests/phase516DomainAuditAndIncrementalUx.test.tsx` / `tests/phase516LiveDeepSeekGate.test.ts` |
| 孤儿外键启动自愈（`orphanSelfHealService.ts`） | 启动期尽力清理悬空的事件链项目归属、孤儿手动覆盖与已消失提醒的雷达已读记录，非阻塞且绝不阻断启动。 | `tests/phase516DomainAuditAndIncrementalUx.test.tsx` |
| 大批量删链与陈旧筛选（`delete_chains`） | 新增 `onlyInactive14d` 与 `inactiveDays`（别名 `olderThanDays`、`staleOnly`），单次上限提升至 5000 条，分块事务提交并继续写入抑制标记；邮件治理上限同步为 5000。 | `tests/phase516DomainAuditAndIncrementalUx.test.tsx` |
| 对比表增量补丁（`organize_project_table` 的 `patch_table`） | 支持 `upsertColumns`、`deleteColumnKeys`、`upsertRows`、`updateCells`、`deleteRowIds` 增量更新；`lockedCells` 保护单元格在刷新时原样保留，模型仍不可自行标记锁定。 | `tests/phase516DomainAuditAndIncrementalUx.test.tsx` |
| 雷达范围切换（`radarScope`） | `propose_email_governance` 与 `read_radar` 接受 `displayed` / `all_unacknowledged`，确认卡可在「首页当前展示」与「全部未处理」之间切换，排除条件始终作用于完整目标集。 | `tests/phase516DomainAuditAndIncrementalUx.test.tsx` |
| 只读检索首行摘要（`Summary:`） | 只读检索工具在正文前输出首行 `Summary:` 结构化计数与范围元数据，便于模型判断结果规模，控制行不作为对话正文展示。 | `tests/phase516DomainAuditAndIncrementalUx.test.tsx` |
| 主库 Dexie v13（26 张表，含 sync_coverage） | 新增 `chat_sessions`、`tracked_projects`、`manual_overrides`，让会话、专项项目与手动覆盖跨刷新持久化；撤销改用 `Scoped Inverse Delta`（`computeScopedEventChainInverseDelta` / `applyScopedEventChainDelta`），仅回滚本次改动涉及的行，撤销过程零整表 `clear()`。 | `tests/phase516DomainAuditAndIncrementalUx.test.tsx` |
| 增量交互与透明反馈（`ActionFeedbackOverlay.tsx` 等） | 助手思考/查询阶段实时可见；超时、密钥失效、额度不足与网络中断给出通俗原因及重试或打开设置入口；翻看历史不被强制拉底并带「回到底部」；超 50 条确认卡可展开完整明细；专项追踪批量工具栏滚动固定；删除确认居中弹窗，底部通知条支持悬停暂停、关闭与一键撤销。 | `tests/phase516DomainAuditAndIncrementalUx.test.tsx` |
| 打包产物 | 根目录生成 `clever-inbox-v1.0.2.xpi`，生产包零开发靶场残留、零 `U+FFFD`。 | `tests/phase5Packaging.test.ts` |

---

---

### 5.8 v1.0.3（Phase 5.17）增量清点

| 文件 / 能力 | 职责 | 覆盖测试 |
| --- | --- | --- |
| Thunderbird 账户读取兜底（`src/adapters/thunderbird.ts`） | `listAccounts()` 优先 `accounts.list(false)`，失败回退 `list()`，记录 `getLastAccountReadError()` 并安全返回空列表；`rootFolder.subFolders` 为空时回退 `account.folders` 与 `folders.getSubFolders`。 | `tests/phase517FullWiringAndP0Fixes.test.tsx` |
| 同步范围加载与故障提示（`SyncScopeModal.tsx` / `SyncScopeControls.tsx` / `runtime.ts`） | 首帧显示加载态，账户接口失败时以本地历史邮件账户兜底且零 `emails.toArray()`，确实无账户时显示具体错误诊断。 | `tests/phase517FullWiringAndP0Fixes.test.tsx` |
| 物理手势贴底（`CopilotSidebar.tsx`） | 滚轮、触摸、键盘与滚动条手势驱动解钉；内容短暂收缩与浏览器钳位不误解钉；新提案贴底跟随，悬浮「回到底部」恢复。 | `tests/phase517FullWiringAndP0Fixes.test.tsx` |
| 截断安全删链与预览警告（`copilotToolRunner.ts` / `copilotToolSpecs.ts` / `copilotApply.ts`） | 20/50 条截断预览编号在有批量筛选时自动扩展为完整命中；`read_event_chains` 支持 `limit: 200` 并在截断时首行警告；105 条按 80 分片进度应用并可完整撤销。 | `tests/phase517FullWiringAndP0Fixes.test.tsx` |
| 一次请求模型不存在诊断（`llmClient.ts` / `copilotRuntime.ts` / `CopilotMessageList.tsx`） | 模型不存在时 HTTP 400/404/422 一次请求即失败，携带槽位与模型名；错误卡提供打开设置与一键重试；应用/撤销失败持久化并显示重试卡。 | `tests/phase517FullWiringAndP0Fixes.test.tsx` |
| 安全熔断与存档（`projectStore.ts` / `orphanSelfHealService.ts` / `eventChainService.ts` / `checkpointService.ts`） | 项目水合失败时熔断孤儿外键解绑；全局配置存档包含锁定修改并还原到内存与持久表；`callTextLLM` 默认注入禁用思考。 | `tests/phase517FullWiringAndP0Fixes.test.tsx` |
| 打包产物 | 根目录生成 `clever-inbox-v1.0.3.xpi`，生产包零开发靶场残留、零 `U+FFFD`。 | `tests/phase5Packaging.test.ts` |

---

### 5.9 v1.0.4（Phase 5.18）增量清点

| 文件 / 能力 | 职责 | 覆盖测试 |
| --- | --- | --- |
| 全站写后自动刷新（`workspaceLiveStore.ts` 的 `forceRefreshWorkspace`） | 统一冲刷项目、手动覆盖与对话持久化，失效邮件检索索引，重读雷达已读、记忆、界面偏好与账户日期，空闲时重水合对话，刷新工作区实时快照并递增 `getWorkspaceRefreshEpoch()`；顶栏「刷新」按钮只重读本地数据，不联网、不耗额度。 | `tests/phase518FullRefreshAndDynamicRadar.test.tsx` |
| 跨页刷新总线（`ci_workspace_mutation_bus`） | 本地变更写入后广播 `{ type: "ci_workspace_mutated", senderTabId, timestamp }`，并以 `localStorage` 兜底；远端处理以 `broadcast: false` 刷新，杜绝无限回环。 | `tests/phase518FullRefreshAndDynamicRadar.test.tsx` |
| 动态多行高优雷达（`HighPriorityRadar.tsx` / `radarStore.ts`） | 按宽度自适应 1~4 列，按面板高度至少 2 行；向下拖拽底边自动增行并可一键恢复 148px 默认高度；`currentlyDisplayedRadarIds` 与「当前显示」容量实时同步。 | `tests/phase518FullRefreshAndDynamicRadar.test.tsx` |
| 显示范围精准联动与超 60 项完整编号（`copilotToolRunner.ts` / `ToolConfirmCard.tsx`） | `radarScope: "displayed"` 精准锁定屏幕可见卡片数量；范围切换使用完整 `acknowledgeItemIds` / `acknowledgeEmailIds`，不会把 90 项截断为 60 项预览；同邮件多事项精准排除，保留应保留的兄弟提醒。 | `tests/phase518FullRefreshAndDynamicRadar.test.tsx` |
| 实时查询跑批恢复与勾选清理（`EventChainListPanel.tsx` / `workspaceLiveStore.ts`） | 跑批期间暂停实时查询，结束后自动重连刷新；批量删链后从选中集剔除已删编号，残留勾选计数自动清零，链总数与计数无需手工刷新即时更新。 | `tests/phase518FullRefreshAndDynamicRadar.test.tsx` |
| 打包产物 | 根目录生成 `clever-inbox-v1.0.4.xpi`，生产包零开发靶场残留、零 `U+FFFD`。 | `tests/phase5Packaging.test.ts` |

---

---

### 5.10 v1.0.5（Phase 5.19）增量清点

| 文件 / 能力 | 职责 | 覆盖测试 |
| --- | --- | --- |
| `src/ui/services/serverBulkQueryEngine.ts`（v1.0.5 新增） | 本地服务端批量匹配引擎：按正向条件（关键词、特殊类型、分类规则、发件人、天数/月数、日期区间）与反向条件（排除关键词、排除规则）解析全库命中集合，并输出 `byRule` / `byAge` / `byType` 三类统计供确认卡预览。 | `tests/phase519BulkFilterRadarAndCheckpointIo.test.tsx` |
| 空筛选熔断（`currentFilterResolver.ts` 的 `hasNarrowingUiFilter`） | 统一判定清空或全量范围（`{}`、`account: "all"`、`selectedTag: "全部邮件"`、`priorities: "all"`）不构成有效筛选；治理、本地清理、数据修复与锁定修改在无有效筛选时以 `NO_ACTIVE_UI_FILTER` 拒绝并零写入，保护整个邮箱不被一键改动。 | `tests/phase519BulkFilterRadarAndCheckpointIo.test.tsx` |
| 反截断与全库批量（`copilotToolRunner.ts` / `copilotApply.ts` / `copilotToolSpecs.ts`） | 截断预览编号与批量条件同时出现时自动扩展为完整命中集；`restoreAllIgnored` / `restoreAllAcknowledged` 一次恢复全部忽略邮件或已读提醒；`search_local_emails`（默认 50、上限 200、超过 30 行紧凑显示、`offset`、`facets`）与 `read_radar`（默认 100、上限 300、`offset`、正负向筛选、`facets`）契约同步。 | `tests/phase519BulkFilterRadarAndCheckpointIo.test.tsx` |
| 雷达零堆积已读与范围化撤销（`radarStore.ts` / `HighPriorityRadar.tsx`） | 已读状态落到条目行 `radarAcknowledged`，由 `hydrateRadarAcknowledgedFromDb` 从本地库水合并迁移旧记录、删除失效条目；「一键知晓 6 个月前 (N)」批量处理无未来截止日的陈旧提醒并弹出 8 秒撤销条；`radarAckDelta` 记录精确先前集合，原位撤销无需整页刷新。 | `tests/phase519BulkFilterRadarAndCheckpointIo.test.tsx` |
| 配置存档文件导入导出（`checkpointService.ts` / `ConfigCheckpointsSection.tsx`） | `exportCheckpointToJson` 导出单份存档或当前生效配置，自动剔除所有模型密钥；`importCheckpointFromJson` 校验文件大小、格式、版本、三阶段提示词与规则后导入，可预览差异或恢复。 | `tests/phase519BulkFilterRadarAndCheckpointIo.test.tsx` |
| 打包产物 | 根目录生成 `clever-inbox-v1.0.6.xpi`，生产包零开发靶场残留、零 `U+FFFD`。 | `tests/phase5Packaging.test.ts` |

---
### 5.11 v1.0.6（Phase 5.20）增量清点

| 项目 | 说明 |
| --- | --- |
| 主库 | Dexie v13（26 张表），新增 `sync_coverage` |
| 防挂死 | `raceWebExtCall` 硬超时 + `needsBodyRefetch` 降级补齐 |
| 区间同步 | `computeUncoveredSyncWindows` 120s 重叠增量，重复同步零 `emails.toArray` |
| 雷达与锁定 | `radarAcknowledged` 原位继承，手动摘要锁定保留 |
| 单元测试 | `tests/phase520SyncCoverageResilienceAndOnboarding.test.tsx` |
| 打包产物 | 根目录生成 `clever-inbox-v1.0.6.xpi` |

### 5.12 v1.0.7（Phase 5.21）增量清点

| 项目 | 说明 | 覆盖测试 |
| --- | --- | --- |
| 同步范围 8 档预设 | `SyncScopeControls.tsx` 的 `SYNC_SCOPE_PRESETS` 提供 `7d / 1m / 3m / 6m / 1y / 2y / 5y / 10y` 八档，超过 5 年与 10 年分别给出 `over5y` / `over10y` 提醒。 | `tests/phase521SyncPresetsAndDocsIntegrity.test.tsx` |
| 纯新手双语手册 | `src/docs/MANUAL.zh-CN.md` 与 `MANUAL.en-US.md` 重写为分步图解式纯新手教程，中英键值 100% 对齐且零开发者黑话。 | `tests/phase521SyncPresetsAndDocsIntegrity.test.tsx` |
| 双语 GitHub 文档体系 | 新增 `docs/INSTALL_GUIDE.{zh-CN,en-US}.md`、`docs/CONFIGURATION_GUIDE.{zh-CN,en-US}.md`、`docs/ARCHITECTURE_AND_MAINTENANCE.{zh-CN,en-US}.md`，与本规范、源码清点、手册与契约文档互相链接。 | `tests/phase521SyncPresetsAndDocsIntegrity.test.tsx` |
| 文档完整性门禁 | 校验 8 档预设、双语文档集齐全、UTF-8 解码零 `U+FFFD`、无开发靶场字面量、本文档 20 工具标题对齐，以及 `package.json` / `public/manifest.json` / 打包产物版本一致。 | `tests/phase521SyncPresetsAndDocsIntegrity.test.tsx` |
| 清单与版本 | `public/manifest.json` 保持 `"Clever Inbox"` 与纯可见 ASCII，版本 `1.0.7`。 | `tests/phase5Packaging.test.ts` |
| 打包产物 | 根目录生成 `clever-inbox-v1.0.7.xpi`，生产包零开发靶场残留、零 `U+FFFD`。 | `tests/phase5Packaging.test.ts` |
### 5.13 v1.1.0（Phase 5.22）增量清点

| 项目 | 说明 | 覆盖测试 |
| --- | --- | --- |
| 官方门户与密钥生成器 | 位于 `https://clever-inbox.mymemosync.com` 的双语发布与文档门户（源码 `site/`，站点专属配置 `vite.site.config.ts`），支持在线生成 100% 浏览器本地 DeepSeek 密钥配置文件并下载最新版；开源仓库 `https://github.com/Boriszhao5033/clever-inbox`。 | `tests/phase522ReleaseSiteAndAutoUpdate.test.ts` |
| 站点同构构建器 | `scripts/build-site.mjs` 一次完成类型检查、扩展构建、自托管打包、站点构建，并生成 `site-dist/downloads/updates.json`、防劫持 `site-dist/_headers`、`SHA256SUMS.txt` 与 `release-meta.json`；`site-dist/` 与扩展 `dist/` 物理隔离，站点包内嵌真实 XPI 的 SHA-256。 | `tests/phase522ReleaseSiteAndAutoUpdate.test.ts` |
| 浏览器密钥互操作 | 站点本地密钥生成器与真实 `src/ui/services/keyFile.ts` 的 10 槽位导入器无损互操作，`clever-inbox.keys.json` 文件名一致，主键命名为 `Primary`，其余槽位复用主模型。 | `tests/phase522ReleaseSiteAndAutoUpdate.test.ts` |
| CI 与发布流水线 | `.github/workflows/ci.yml` 覆盖 `npm ci`、类型检查、全量测试与站点构建；`.github/workflows/release.yml` 在标签推送时校验版本、生成双渠道 XPI 与 `SHA256SUMS.txt` 并通过 `softprops/action-gh-release@v2` 发布。 | `tests/phase522ReleaseSiteAndAutoUpdate.test.ts` |
| 自托管自动更新 | `public/manifest.json` 版本 `1.1.0`，新增 `browser_specific_settings.gecko.update_url = "https://clever-inbox.mymemosync.com/downloads/updates.json"`，`gecko.id` 保持 `clever-inbox@local.extension`。 | `tests/phase5Packaging.test.ts` |
| 双渠道打包 | `scripts/package-xpi.mjs` 默认 `selfhosted` 渠道保留并校验 `update_url`，产出 `clever-inbox-v1.1.0.xpi`；`--channel=atn` 仅在打包内存中剥离 `update_url`，产出 `clever-inbox-v1.1.0-atn.xpi`，不改动磁盘清单。 | `tests/phase5Packaging.test.ts`、`tests/phase522ReleaseSiteAndAutoUpdate.test.ts` |
| 版本对齐 | `tests/phase520SyncCoverageResilienceAndOnboarding.test.tsx` 与 `tests/phase521SyncPresetsAndDocsIntegrity.test.tsx` 的版本断言更新为 `1.1.0`。 | 上述测试 |

# 附录：v1.1.0（Phase 5.22）版本与打包

- 版本号已同步：`package.json`、`public/manifest.json` 与 `tests/phase5Packaging.test.ts` 均为 `1.1.0`。
- 打包产物：默认自托管渠道生成 `clever-inbox-v1.1.0.xpi`，附加组件渠道生成 `clever-inbox-v1.1.0-atn.xpi`（剥离自动更新字段）（`*.xpi` 已被 `.gitignore` 忽略）。
- 隐私隔离：本地隐私样例目录与 `*.local.json` 已被 `.gitignore` 忽略，任何隐私邮件或临时密钥均不入库。
- 编码红线：所有文件 UTF-8 无 BOM，生产包零 `U+FFFD`，零开发靶场残留。

## 附：最终门禁

- `npm run typecheck`
- `npm test`
- `npm run build`
- `npm run package:xpi`
- `npx vitest run tests/uiPhase4a.test.tsx tests/phase5Packaging.test.ts`
- `npx vitest run tests/phase519BulkFilterRadarAndCheckpointIo.test.tsx tests/phase5Packaging.test.ts`
- `npx vitest run tests/phase521SyncPresetsAndDocsIntegrity.test.tsx`
- `npx vitest run tests/phase522ReleaseSiteAndAutoUpdate.test.ts`

---

*本报告以当前 `src/` 源码与实际门禁结果为准；第一部分严禁开发者术语，第二部分允许使用精确技术名词。*
