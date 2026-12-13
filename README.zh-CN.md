# 智件箱 Clever Inbox

[English](./README.md) | [简体中文](./README.zh-CN.md) | [安装指南](./docs/INSTALL_GUIDE.zh-CN.md) | [配置指南](./docs/CONFIGURATION_GUIDE.zh-CN.md) | [内置使用手册](./src/docs/MANUAL.zh-CN.md) | [架构与长期维护](./docs/ARCHITECTURE_AND_MAINTENANCE.zh-CN.md) | [AI 接口规范](./docs/AI_INTERFACE_SPEC.md) | [官方网站](https://clever-inbox.mymemosync.com) | [GitHub Releases](https://github.com/Boriszhao5033/clever-inbox/releases)

![版本](https://img.shields.io/badge/version-v1.1.0-4C6FFF) ![运行环境](https://img.shields.io/badge/runtime-Thunderbird%20128%2B%20Manifest%20V3-0F766E) ![模式](https://img.shields.io/badge/mode-Local--First-111827) ![密钥](https://img.shields.io/badge/keys-BYOK-7C3AED) ![安全](https://img.shields.io/badge/mail%20safety-100%25%20Read--Only-059669)

> **面向 Thunderbird 128+ 的 AI 原生邮件治理工作台。** 本地优先、自带密钥、原邮件 100% 物理只读，且全站功能均可通过自然语言全可达。

## 什么是智件箱

**智件箱（Clever Inbox）** 是一款完全运行在你本机 Thunderbird 128+ 客户端内的智能邮件治理扩展，坚守三条不可妥协的原则：

- **本地优先（Local-First）。** 所有邮件清洗文本、提取字段、事件链与偏好设置，仅保存在你本机的浏览器 / 扩展 IndexedDB 中，**没有任何第三方中转后端**。
- **自带密钥（BYOK）。** 唯一的网络请求，是从你的本机直连你自己选择的 OpenAI 兼容大模型端点。密钥仅保存在本地，界面保存后永不可回读。
- **原邮件 100% 只读安全。** 扩展仅申请只读权限，物理上从不调用任何删除、移动、更新、撰写或发信接口，从底层杜绝误删或篡改原邮箱。

由此延伸出完整能力：确定性 HTML 脱水、两阶段微批 AI 提炼、实时流式简报、高优先级雷达、事件链追踪、项目对比表格，以及一个能用对话驱动全站的 20 工具全局智能助手。

## 核心能力矩阵

| 能力域 | 具体表现 |
| --- | --- |
| **两阶段微批提炼** | HTML 确定性脱水、验证码快速通道、轻重分道微批初筛与深度提取，并配合事实锚点原文核验。 |
| **实时流式今日简报** | SSE 实时简报，约 1.5 秒首字上屏，并逐段流式呈现。 |
| **高优先级截止日雷达** | 1–4 列自适应布局、拖拽动态增行，以及「一键知晓 6 个月前 (N)」零堆积原位消警。 |
| **自动事件链追踪** | 严格按时间顺序归并，带防复活抑制记忆与吸顶批量管理工具栏。 |
| **多维项目对比表格** | 多维度对比视图，支持增量补丁与单元格锁定保护。 |
| **20 工具全局助手** | 7 个只读检索工具 + 13 个先预览确认后执行工具，空筛选防误伤全库熔断，`>= 50` 大批量分片执行，单卡一键撤销与对话气泡级逆序回滚。 |
| **排版无损翻译** | 原邮件 HTML 排版无损的双语 / 译文对照，本地持久化缓存。 |
| **灵活同步范围** | 8 档预设（`7天` – `10年`）、`sync_coverage` 区间差集增量回补、四阶段本地缓存精细治理，以及不含密钥的 `.json` 全局配置存档分享与迁移。 |
| **分层数据查验与修复** | 智能分层核对历史提取结果并按需修复，支持一键清理孤儿与异常标签。 |

## 真实性能与成本实测

以下均为参考构建的真实实测数据，而非估算。

### 同步与清洗吞吐

| 实测场景 | 实测结果 |
| --- | --- |
| 空白环境连真实 IMAP 拉取 + 两阶段 AI 清洗 **1,000 封真实邮件** | **1 分 50 秒** |
| 本地全量重洗 **3,501 封真实脏邮件** | **6 分 01 秒**（**~580 封/分钟**，稳定线性吞吐） |
| 日常「今日简报」生成 | **~1.5 秒** 流式首字上屏 |

### 极致词元效率与 `deepseek-flash` 谷时成本

| 指标 | 实测结果 |
| --- | --- |
| 清洗 **2,043 封真实邮件** | 总计 **181,928 Tokens**（**平均每封仅 ~89 Tokens**） |
| 2,043 封谷时总花费 | **约 ¥0.23 元人民币（~$0.035 USD）** |
| 折算每 1,000 封 | **约 ¥0.11 – ¥0.16 元** |
| 2,043 封工作日高峰总花费 | **约 ¥0.47 元** |

项目首选推荐模型为 **`deepseek-flash`**：具备 1M 上下文窗口、原生工具调用（Function Calling）、结构化 JSON 输出与图像理解，并配合系统显式禁思模式，实现零冗余推理。DeepSeek 官方空闲 / 谷时优惠费率，适用于北京时间工作日 `09:00–12:00`、`14:00–18:00` 以外的时段，以及周末与法定节假日全天：

| 词元类型 | 谷时费率 |
| --- | --- |
| 缓存命中输入 | **¥0.02 / 百万 Tokens**（**$0.003 / M**） |
| 缓存未命中输入 | **¥1.00 / 百万 Tokens**（**$0.15 / M**） |
| 输出 | **¥4.00 / 百万 Tokens**（**$0.60 / M**） |

> 通俗地说：清洗约 2,000 封真实邮件，成本约等于一杯咖啡的零钱；**每 1,000 封在谷时仅需约 ¥0.11 – ¥0.16 元**。

## 快速开始三步走

1. **安装扩展。** 从[官方网站](https://clever-inbox.mymemosync.com)或 [GitHub Releases](https://github.com/Boriszhao5033/clever-inbox/releases)获取最新版，下载 `clever-inbox-v1.1.0.xpi`，在 Thunderbird 中打开 `工具 → 附加组件和主题` → 齿轮 ⚙️ → **从文件安装附加组件…** → 点击 **添加**。完整步骤见[安装指南](./docs/INSTALL_GUIDE.zh-CN.md)。
2. **连接 AI 服务。** 在初装向导中选择界面语言，填入接口地址与密钥，点击 **保存并测试连通性**。默认会将主模型复用至全部 10 个任务槽位。
3. **选择同步范围并开始。** 勾选邮箱账户并选择近期时间跨度（建议首次选 `7天` 或 `1个月`），点击 **开始同步整理**；也可点 **跳过，先进入工作台** 先浏览再同步。

## 文档导航索引

| 文档 | 用途 |
| --- | --- |
| [安装指南](./docs/INSTALL_GUIDE.zh-CN.md) | 运行环境、`.xpi` 安装、权限透明说明、无损升级、迁移与隔离测试配置。 |
| [配置指南](./docs/CONFIGURATION_GUIDE.zh-CN.md) | 初装向导、密钥管理、10 大模型槽位、同步范围、三阶段指令、用量守护，以及两大必配附录（Thunderbird 与邮箱账户、DeepSeek 密钥）。 |
| [内置使用手册](./src/docs/MANUAL.zh-CN.md) | 日常工作流、费用控制与故障恢复，可在应用内直接阅读。 |
| [架构与长期维护](./docs/ARCHITECTURE_AND_MAINTENANCE.zh-CN.md) | 长期架构、模块边界与维护者操作总纲。 |
| [AI 接口规范](./docs/AI_INTERFACE_SPEC.md) | 20 个 Copilot 工具、数据实体、流水线提示词与导出包的权威契约。 |
| [AI 全可达与安全边界报告](./docs/AI_REACHABILITY_REPORT.zh-CN.md) | 完整源码可达性审计与 AI 安全边界报告。 |

## 从源码构建

### 环境要求

- **Node.js 20+** 与 **npm**
- 手动安装验证需 **Thunderbird 128.0 ESR+**
- Windows、macOS 或 Linux —— 无需任何外部数据库、Python 环境或后端服务

### 命令

```bash
npm install          # 安装依赖
npm run dev          # 本地离线演示工作台（Vite）
npm run typecheck    # 严格 TypeScript，零错误
npm test             # 完整 Vitest 测试，含打包门禁
npm run build        # 产出干净的 MV3 dist/ 目录
npm run package:xpi  # 构建并生成 clever-inbox-v1.1.0.xpi 到项目根目录
```

`npm run package:xpi` 会生成**零开发残留**的 `clever-inbox-v1.1.0.xpi`。打包产物不含任何测试靶场、本地固定数据集或开发代理物料。

`npm run build:site` 会把独立发布站编译到 `site-dist/`（与扩展 `dist/` 物理隔离），并生成 `updates.json`、`_headers`、`SHA256SUMS.txt` 与字节完全一致的 XPI 副本，其 SHA-256 会编译进站点 JS 包。

### v1.1.0 源码目录速览

```text
clever-inbox/
├── public/
│   └── manifest.json                # Thunderbird MV3 清单（v1.1.0，保持 gecko.id 稳定）
├── docs/
│   ├── AI_INTERFACE_SPEC.md         # AI 权威契约
│   ├── AI_REACHABILITY_REPORT.zh-CN.md
│   ├── INSTALL_GUIDE.*.md
│   ├── CONFIGURATION_GUIDE.*.md
│   └── ARCHITECTURE_AND_MAINTENANCE.*.md
├── site/                            # 独立双语发布门户（与 dist/ 物理隔离）
├── .github/workflows/
│   ├── ci.yml                       # 类型检查、测试与站点构建质量门禁
│   └── release.yml                  # 标签驱动的 GitHub Release 双渠道打包
├── scripts/
│   ├── build-site.mjs               # 生成 site-dist/、updates.json、_headers 与 SHA256SUMS.txt
│   └── package-xpi.mjs              # 构建 clever-inbox-v1.1.0.xpi
├── vite.site.config.ts              # 站点专属 Vite 配置，输出隔离的 site-dist/
├── src/
│   ├── background/                  # MV3 入口，绑定 store + adapter + engine
│   ├── core/                        # 清洗器、引擎门面、LLM 客户端、提取与导出
│   ├── docs/                        # 内置双语手册
│   ├── i18n/                        # 核心字典与 UI 文案（zh-CN / en-US）
│   ├── types/                       # 配置、邮件、适配器与 i18n 契约
│   └── ui/                          # React 工作台、页面、服务、状态与 Copilot
└── tests/                           # Vitest：核心、流水线、UI、Copilot、打包与发布站
```

### 版本里程碑

| 版本 | 里程碑 |
| --- | --- |
| v1.0.0 | SSE 流式简报、三阶段收尾、流中原子中止。 |
| v1.0.2 | Copilot 领域校验提案、孤儿自愈、增量表格补丁、Dexie v12。 |
| v1.0.4 | 跨标签页刷新总线、动态多行雷达、精确范围消警。 |
| v1.0.5 | 服务端批量筛选引擎、空筛选熔断、配置存档文件导入导出。 |
| v1.0.6 | `sync_coverage` 区间差集回补、硬超时、正文降级与自动回补升级。 |
| v1.0.7 | 8 档同步预设、封板双语文档门户，以及单一精致的 `clever-inbox-v1.0.7.xpi`。 |
| **v1.1.0** | **双语官方发布引导站 clever-inbox.mymemosync.com、纯本地密钥生成器、Thunderbird 自托管自动更新与双渠道打包流水线。** |

## 不可妥协的保证

1. **原邮件永不被修改。** 扩展绝不调用 `messages.delete`、`messages.move`、`messages.update`、`compose` 或 `messages.send`，所有清理仅作用于本地存储。
2. **密钥只存本地且单向只写。** 密钥保存在本地密钥表，保存后仅显示掩码，永不出现在导出、存档、报告或提示词中。
3. **不可信邮件永不静默写入。** 所有改动数据的助手工具均为先预览确认后执行，并支持撤销与对话回滚。
4. **无中转后端。** 模型流量从你本机直连你配置的端点；私有部署可走本机 `localhost` 与 `127.0.0.1`。

完整契约请阅读 [AI 接口规范](./docs/AI_INTERFACE_SPEC.md) 与[架构与长期维护总纲](./docs/ARCHITECTURE_AND_MAINTENANCE.zh-CN.md)。