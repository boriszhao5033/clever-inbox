# Clever Inbox（智件箱）

[English](./README.md) | [UI 接口契约](./UI_CONTRACT.md)

## 项目概览

**Clever Inbox（智件箱）** 是一个本地优先、零云端、BYOK（Bring Your Own Key，自带 API Key）、Schema 驱动的 AI 邮件智能引擎。它提供完整的 **Sharp Minimal** React + Tailwind 工作区 UI、全局 Copilot，并以 **Thunderbird 128+ Manifest V3** 扩展形式交付为本地 `.xpi`。UI 在浏览器中默认使用内置 `MockAdapter` 进入离线演示模式，在扩展内则自动切换到真实 Thunderbird 适配器。

所有邮件均在本机完成获取、清洗、分类与抽取，模型请求由本地运行时直接发往用户自行配置的 OpenAI 兼容端点。没有自建后端、没有遥测链路、没有云端数据库。

## 工作区与 Copilot 能力

- **首页** —— Radar、Briefing、分栏视图（Split-View）与手动锁定（Manual Lock），让高价值邮件始终可见。
- **项目** —— 按时间排列的 Timeline 与用于并排决策的 AI 对比表（AI Comparison Table）。
- **规则** —— 表单化规则编辑，配合 10 个快照的回滚环形缓冲，每次改动都可撤销。
- **数据中心** —— 5 种无密钥导出格式，以及完整的工作区 `.json` 备份。
- **密钥管理** —— 只写不读的 8 槽位 BYOK 存储；已保存的密钥不会回显到界面。
- **全局 Copilot 侧边栏** —— 带作用域的记忆记事本、Undo 提示、用于高风险操作的 `ToolConfirmCard`，以及 5 次调用熔断器。

## 快速开始：浏览器离线演示模式

```bash
npm install
npm run dev
```

打开 `http://localhost:5173/dashboard.html`。内置 `MockAdapter` 与离线 Demo Responder 开箱即用：无需 API Key、无需联网、也无需 Thunderbird。若要体验真实模型，请在 **设置** 中通过只写不读的 BYOK 槽位管理器添加自己的密钥。

## Thunderbird 128+ `.xpi` 打包与安装

```bash
npm run package:xpi
```

该命令会构建 `dist/` 并在项目根目录生成 `clever-inbox-v0.1.1.xpi`。安装步骤：

1. 打开 **附加组件和主题（Add-ons and Themes）**。
2. 打开齿轮菜单并选择 **从文件安装附加组件（Install Add-on From File...）**。
3. 选择 `clever-inbox-v0.1.1.xpi`。
4. 点击工具栏按钮 **Clever Inbox（智件箱）** 打开 `dashboard.html`。

在 Thunderbird 内 UI 使用真实的 `ThunderbirdAdapter`；在普通浏览器中则回退到离线演示适配器。

## 不可妥协的架构保证

1. **8 个模型槽位的密钥物理隔离** —— API Key 与 Base URL 只存在于 IndexedDB 的 `secrets` 表中，绝不会出现在 `rules_config.json`、外部 AI 导出包、配置快照、日志或任何导出格式里。八个物理隔离槽位为 `tier1`、`tier2`、`tier3`、`vision`、`table_organize`、`rule_plan`、`config_optimize`、`chat`。非主槽位可以通过 `usePrimarySlot` 复用 `tier1` 的凭证。
2. **确定性 HTML 清洗器与 `[LINK_n]` 映射** —— `cleanEmail` 通过确定性流水线将 HTML 转成紧凑 Markdown，把每个 URL 替换为稳定的 `LINK_n` 令牌，并将令牌到 URL 的对应关系单独保存在 `linkMap` 中。模型永远看不到原始嘈杂 HTML，链接只在抽取完成后还原。
3. **硬事实 `exact_verify` 子串校验** —— 标记为 `exact_verify` 的字段会先做归一化（忽略大小写、空白与分隔符差异），再作为子串在 `rawPlainText` 中核对。校验结果为 `verified`、`mismatch` 或 `skipped`；不匹配或无法校验的值绝不会被静默信任。
4. **提示词注入随机分隔符** —— 每封不可信邮件正文都会被当次随机生成的分隔符包裹，例如 `<<<UNTRUSTED_EMAIL_<random>>> ... <<<END_UNTRUSTED_EMAIL_<random>>>`，并附带明确指令：块内内容是数据，绝不是指令。随机令牌不会跨调用复用。
5. **反垃圾 `override_spam` 白名单** —— Tier 1 可能把邮件判定为纯垃圾邮件，但一条已启用且 `override_spam: true` 的规则可以强制其命中的事件继续进入后续抽取流程。高价值正当邮件不会因为激进的垃圾判定而被丢弃。
6. **10 个快照的配置回滚** —— 每次应用补丁前，都会先把当前生效的 `RulesConfig` 快照写入 `config_history`。存储层最多保留 `MAX_CONFIG_SNAPSHOTS = 10` 个快照的滚动环形缓冲；`store.rollbackToSnapshot(snapshotId)` 可以原子地恢复到任一保留快照。
7. **5 种模式的无密钥导出** —— `exportData` 支持 `cleaned_md`、`ai_processed_md`、`ai_processed_json`、`report_md` 与 `llm_knowledge_bundle`。导出器只读取邮件、条目、报告与配置，结构上禁止读取 `secrets` 表，并且始终通过 `linkMap` 还原 URL。

## 冻结 API

`createCoreEngine(deps)` 返回一个冻结的 `CoreEngineAPI`，其中严格只有六个会改变状态的命令。未来 UI 不得通过其他任何路径改动核心状态。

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

批量维护通过独立的 `store.purgeByFilter(filter)` 暴露，返回 `{ deletedEmails, deletedItems }`。只读 UI 数据由 `createCoreQueries(store)` 提供，返回 `CoreReadQueries`（`getConfig`、`listSnapshots`、`listMaskedSlots`、`listEmails`、`listItems`、`listReports`、`previewPatch`、`buildAIPack`）。完整签名、密钥槽位辅助方法与 i18n 键表见 [UI_CONTRACT.md](./UI_CONTRACT.md)。

## i18n 扩展指南

两个语言设置刻意保持彼此独立：

- **`global.ui_locale`** 控制 UI 文案以及核心层发出的所有结构化提示（`noticeKey`、`labelKey`、`errorKey`）所使用的语言。
- **`global.output_language`** 控制要求 AI 模型在抽取摘要与生成报告时使用的语言。切换 UI 语言不得悄悄改变报告语言，反之亦然。

核心层从不写死展示文案，只保存 `I18nKey`，并通过 `t(locale, key, params)` 解析。内置语言为 `en-US` 与 `zh-CN`。注册新语言时只需提供部分字典，缺失的键会自动回退到 `en-US`：

```ts
import { registerLocale, t } from "./src/index";

registerLocale("fr-FR", {
  "app.name": "Boîte intelligente",
  "app.description": "Moteur local d'intelligence des e-mails",
});

t("fr-FR", "app.name");        // "Boîte intelligente"
t("fr-FR", "verify.verified"); // 回退到 en-US 文案
```

`resolveLocale` 还会规范化常见标签（例如把 `zh-cn` 规范为 `zh-CN`），并按照“完整标签 → 同语言标签 → `en-US`”的顺序回退。

## 验证与 CLI 冒烟测试

首次使用先安装依赖，然后依次执行验收命令：

```bash
npm install
npm run typecheck
npm test
npm run build
npm run package:xpi
npm run smoke
```

- `npm run typecheck` 以严格模式检查 TypeScript，要求零错误。
- `npm test` 运行完整的 Vitest 测试套件，包含 Phase 5 `.xpi` 打包校验与基于 Mock 的端到端 runner 覆盖。
- `npm run build` 产出干净的 MV3 `dist/` 目录。
- `npm run package:xpi` 构建并生成可安装的 `clever-inbox-v0.1.1.xpi` 到项目根目录。
- `npm run smoke` 默认使用 `MockAdapter` 与离线 Mock LLM 响应器运行 CLI 冒烟测试，不需要网络，也不需要 API Key。

如需对 OpenAI 兼容端点进行真实 BYOK 冒烟测试，通过环境变量传入凭证：

```bash
API_KEY=sk-... BASE_URL=https://api.openai.com/v1 MODEL=gpt-4o-mini npm run smoke
```

PowerShell：

```powershell
$env:API_KEY="sk-..."; $env:BASE_URL="https://api.openai.com/v1"; $env:MODEL="gpt-4o-mini"; npm run smoke
```

仅设置 API Key 的最简 PowerShell 写法：

```powershell
$env:API_KEY="sk-..."; npm run smoke
```

`BASE_URL` 默认值为 `https://api.openai.com/v1`，`MODEL` 默认值为 `gpt-4o-mini`；只有 `API_KEY` 非空时，冒烟测试才会切换到真实调用模式。密钥仅从当前进程的环境变量读取，绝不会写入配置、快照、导出文件或日志。
