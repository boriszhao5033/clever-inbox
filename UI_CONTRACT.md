# Clever Inbox (智件箱) — v2 UI Integration Contract

**Bilingual Contract / 双语接口契约** · Status: **Frozen core, v1.0.5 verified / 核心已冻结，v1.0.5 已验证** · Target: **v1.0.0 workspace and Copilot / v1.0.0 工作区与 Copilot**

> **EN:** This document is the binding contract between the frozen core and any future v2 UI. The UI may read the core surface described here and may mutate state only through the six `CoreEngineAPI` commands plus the designated secret, rollback, and purge methods. It must not change core signatures, weaken validation, or bypass the facade.
>
> **中文：** 本文档是已冻结核心与未来 v2 界面之间的约束契约。界面只能读取此处描述的核心能力，并且只能通过六个 `CoreEngineAPI` 命令以及指定的密钥、回滚、清理方法改变状态。不得修改核心签名、削弱校验或绕开门面。

## 0. Import Boundary / 导入边界

**EN:** All UI imports come exclusively from `src/index.ts`. Deep imports into `src/core/*`, `src/adapters/*`, or `src/i18n/locales/*` are forbidden, because they expose internals the core is free to refactor. Import values and types from the single public entry point.

**中文：** 界面的所有导入必须且只能来自 `src/index.ts`。禁止深度导入 `src/core/*`、`src/adapters/*` 或 `src/i18n/locales/*`，因为这些路径暴露核心内部实现，核心有权在不通知界面的情况下重构它们。值导入与类型导入都必须走这一个公共入口。

```ts
import {
  createCoreEngine,
  createCoreQueries,
  CleverInboxStore,
  CoreEngineError,
  PatchValidationError,
  MAX_CONFIG_SNAPSHOTS,
  t,
} from "../src/index";

import type {
  CoreEngineAPI,
  CoreReadQueries,
  RulesConfig,
  Rule,
  ModelSlotConfig,
  SlotName,
  ConfigSnapshot,
  MaskedSlotSummary,
  PurgeFilter,
  PurgeResult,
  StoredEmail,
  ExtractedItem,
  StoredReport,
  SyncProgressEvent,
  GenerateReportParams,
  ExportParams,
  ExportResult,
  ReportFilters,
  ReportTimeScope,
  I18nKey,
  LocaleCode,
  ValidatedPatchPlan,
} from "../src/index";
```

The concrete bundler path may differ, but the module must resolve to the public facade file, not to a core module.

实际打包路径可以不同，但模块必须解析到公共门面文件，而不是某个核心内部模块。

## 1. Architectural Boundary / 架构边界

### 1.1 Allowed mutation paths / 允许的状态变更路径

**EN:** The UI may change persistent state only through:

1. The six frozen `CoreEngineAPI` commands: `syncNew`, `rerunAI`, `setIgnored`, `generateReport`, `exportData`, `applyPatch`.
2. The designated `CleverInboxStore` maintenance methods: `store.saveSecret`, `store.deleteSecret`, `store.rollbackToSnapshot`, and `store.purgeByFilter`.
3. `adapter.openInClient(messageId)` solely to focus a message in Thunderbird. It is a platform navigation call, not a data mutation.

**中文：** 界面只能通过以下路径改变持久化状态：

1. 六个冻结的 `CoreEngineAPI` 命令：`syncNew`、`rerunAI`、`setIgnored`、`generateReport`、`exportData`、`applyPatch`。
2. 指定的 `CleverInboxStore` 维护方法：`store.saveSecret`、`store.deleteSecret`、`store.rollbackToSnapshot`、`store.purgeByFilter`。
3. `adapter.openInClient(messageId)`，仅用于在 Thunderbird 中定位邮件。它属于平台导航调用，不是数据变更。

### 1.2 Forbidden paths / 禁止的路径

**EN:**

- **Never read raw API keys.** The UI must not call `store.getSecret(slot)` or `store.resolveSlotConfig(slot)`, must not read the `secrets` table directly, and must not log, render, export, or transmit key material. After writing a secret, read back only `store.listMaskedSlots()`, which reports `hasApiKey: boolean` and never returns the key.
- **Never touch Dexie tables directly.** Do not call `store.emails`, `store.items`, `store.reports`, `store.config`, `store.config_history`, or `store.secrets` table methods such as `put`, `add`, `delete`, `bulkPut`, `modify`, or `toArray` from UI code. Use `CoreReadQueries` for reads and facade commands for writes.
- **Never reimplement core logic.** Do not re-clean HTML, re-verify `exact_verify` fields, reconstruct link maps, parse patch JSON, or resolve model credentials in the UI.
- **Never change signatures or weaken schemas.** The UI must not edit `src/types/*`, `tsconfig.json`, or add `@ts-ignore`/`any` casts to force unsupported calls.
- **Never mutate core-returned objects in place.** Treat `RulesConfig`, `StoredEmail`, `ExtractedItem`, `StoredReport`, `ConfigSnapshot`, and `ValidatedPatchPlan` values as read-only snapshots.

**中文：**

- **绝不读取原始 API Key。** 界面不得调用 `store.getSecret(slot)` 或 `store.resolveSlotConfig(slot)`，不得直接读取 `secrets` 表，也不得记录、渲染、导出或传输密钥内容。写入密钥后，只能通过 `store.listMaskedSlots()` 回读，该方法仅返回 `hasApiKey: boolean`，永远不返回密钥。
- **绝不直接操作 Dexie 表。** 界面代码不得调用 `store.emails`、`store.items`、`store.reports`、`store.config`、`store.config_history` 或 `store.secrets` 的表方法，例如 `put`、`add`、`delete`、`bulkPut`、`modify`、`toArray`。读取使用 `CoreReadQueries`，写入使用门面命令。
- **绝不重新实现核心逻辑。** 界面不得重新清洗 HTML、重新校验 `exact_verify` 字段、重建链接映射、解析补丁 JSON，或自行解析模型凭证。
- **绝不修改签名或削弱 Schema。** 界面不得改动 `src/types/*`、`tsconfig.json`，也不得通过 `@ts-ignore` 或 `any` 强转调用不受支持的接口。
- **绝不原地修改核心返回对象。** `RulesConfig`、`StoredEmail`、`ExtractedItem`、`StoredReport`、`ConfigSnapshot` 与 `ValidatedPatchPlan` 都应视为只读快照。

## 2. Frozen Six-Command `CoreEngineAPI` / 冻结的六命令接口

**EN:** The engine is created once and shared with the UI. `createCoreEngine(deps)` returns a frozen object; `CoreEngineDeps` also accepts an optional `initialLocale?: LocaleCode` used only for first-run preset localization. The command signatures below are exact and must not be extended by the UI.

**中文：** 引擎只创建一次并与界面共享。`createCoreEngine(deps)` 返回冻结对象；`CoreEngineDeps` 还接受可选的 `initialLocale?: LocaleCode`，仅用于首次运行时的预设本地化。以下命令签名是精确契约，界面不得扩展。

```ts
export interface CoreEngineAPI {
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

### 2.1 Supporting parameter types / 关联参数类型

```ts
export type ReportTimeScope =
  | { mode: "since_last_report" }
  | { mode: "batch"; batchId: string }
  | { mode: "date_range"; fromTs: number; toTs: number };

export interface ReportFilters {
  accountIds?: string[];
  senderQueries?: string[];      // case-insensitive substring match on sender
  ruleIds?: string[];
  eventKeyword?: string;         // matches item title / summary / fields
  excludeEmailIds?: string[];
  excludeIgnored?: boolean;      // core default: true
}

export interface GenerateReportParams {
  timeScope: ReportTimeScope;
  filters?: ReportFilters;
  customInstruction?: string;
  maxInputChars?: number;        // core default: 80000
}

export type ExportKind =
  | "cleaned_md"
  | "ai_processed_md"
  | "ai_processed_json"
  | "report_md"
  | "llm_knowledge_bundle";

export interface ExportParams {
  kind: ExportKind;
  reportId?: string;
  timeScope?: ReportTimeScope;
  filters?: ReportFilters;
}

export interface ExportResult {
  filename: string;
  mimeType: "text/markdown" | "application/json";
  content: string;
  recordCount: number;
}
```

**EN — Phase 3.5 persisted fields:** `StoredEmail` may include `otpCode`, `otpSentence`, and `visionTranscription` in addition to the previously documented fields. Vision transcription is stored separately and must not be appended to `cleanMarkdown`/`rawPlainText` by the UI. `StoredReport` adds optional `checkpointEligible`; treat missing as a legacy global checkpoint and `false` as "must not move `since_last_report`".

**中文 —— Phase 3.5 持久化字段：** `StoredEmail` 在原有字段之外可能包含 `otpCode`、`otpSentence` 与 `visionTranscription`。Vision 转录独立存储，界面不得把它追加到 `cleanMarkdown`/`rawPlainText`。`StoredReport` 新增可选 `checkpointEligible`；缺失表示旧版全局检查点，`false` 表示“不得推进 `since_last_report`”。

### 2.2 Behavioral contract / 行为契约

**EN:**

- **`syncNew`** fetches new mail from configured accounts, applies stable deduplication, cleans HTML, and runs the tiered AI pipeline. It returns a new `batchId` plus processed and failed counts. `onProgress` receives `SyncProgressEvent` values with `phase` in `fetching`, `cleaning`, `tier1`, `tier2`, `done`, or `error`. Per-email failures are isolated and reported through `failedCount`; one bad email must not abort the batch. `limitPerAccount` caps each account's fetch. A row with `errorCode` set is **not** automatically retried by a later `syncNew`; retry it explicitly with `rerunAI`. Tier 1 failures use `status: "failed"`; Tier 2 failures retain `status: "tier1_done"` plus `errorCode`/`errorMsg` so the Tier 1 checkpoint is not lost.
- **`rerunAI`** re-runs AI extraction for existing `emailIds` using the cached email body. It never calls `adapter.getRaw`. It deduplicates the input ids, preserves manual `isIgnored`, and keeps the previous items until the new extraction succeeds; any failure (including an unparseable AI response) restores the previous items and status. A failed `tier1_done` row (`errorCode` set) resumes at Tier 2 instead of spending Tier 1 tokens again. It starts a new batch and returns the same result shape as `syncNew`.
- **`setIgnored`** sets `isIgnored` on the targeted emails and/or items. Ignoring an email also updates all items belonging to it. The command is idempotent and resolves to `void`.
- **`generateReport`** selects emails and items by time scope and filters, sends the compiled pack to the Tier 3 model, stores the result, and returns the persisted `StoredReport`. Filters default to excluding ignored content. `customInstruction` is injected into the report prompt. `maxInputChars` defaults to 80000; lowest-priority items are truncated and the count is recorded in `truncatedCount`. If no items match, it throws `CoreEngineError` with `errorKey === "engine.error.report_empty"`. Only an unfiltered `since_last_report` report (or a full-range `date_range` report) advances the global checkpoint; filtered and batch reports are stored with `checkpointEligible: false` and never move it.
- **`exportData`** never reads secrets and always restores `LINK_n` URLs from `linkMap`. `report_md` uses `reportId` or the latest stored report; if none exists it throws `CoreEngineError` with `"engine.error.report_empty"`. Other kinds use `timeScope` and `filters`, defaulting to the full local range and excluding ignored content. The returned `content` is ready to save or copy; the UI owns file I/O.
- **`applyPatch`** accepts strict Patch JSON as a string or parsed object, validates it against `ConfigPatchSchema`, computes a diff against the active config, applies all operations or only `selectedOpIndices`, snapshots the previous config into the 10-snapshot history, and persists atomically. It returns the applied operation count, the new snapshot id, and the resulting `RulesConfig`. Invalid input throws `PatchValidationError`. A patch with zero selected operations still snapshots and persists, returning `appliedCount: 0`.

**中文：**

- **`syncNew`** 从已配置账户获取新邮件，执行稳定去重、HTML 清洗，并运行分级 AI 流水线。返回新的 `batchId` 以及已处理、失败数量。`onProgress` 收到 `SyncProgressEvent`，其中 `phase` 为 `fetching`、`cleaning`、`tier1`、`tier2`、`done` 或 `error`。单封邮件失败相互隔离并通过 `failedCount` 汇报，不能中断整批任务。`limitPerAccount` 限制每个账户的拉取数量。带 `errorCode` 的行不会被后续 `syncNew` 自动重试；必须显式调用 `rerunAI`。Tier 1 失败使用 `status: "failed"`；Tier 2 失败保留 `status: "tier1_done"` 并写入 `errorCode`/`errorMsg`，不丢失 Tier 1 检查点。
- **`rerunAI`** 使用本地已缓存的邮件正文对已有 `emailIds` 重新执行 AI 抽取，绝不再次调用 `adapter.getRaw`。它对输入 ID 去重，保留用户手动设置的 `isIgnored`，并在新抽取成功前保留旧条目；任何失败（包括 AI 响应无法解析）都会恢复旧条目与旧状态。失败的 `tier1_done` 行（带 `errorCode`）直接从 Tier 2 继续，避免重复消耗 Tier 1 Token。它会开启新批次，返回结构与 `syncNew` 相同。
- **`setIgnored`** 为指定邮件和/或条目设置 `isIgnored`。忽略邮件时会同步更新其全部条目。该命令幂等，返回 `void`。
- **`generateReport`** 按时间范围与过滤条件选取邮件和条目，将编译后的数据包发送给 Tier 3 模型，存储结果并返回持久化的 `StoredReport`。过滤默认排除已忽略内容。`customInstruction` 会注入报告提示词。`maxInputChars` 默认 80000，最低优先级条目会被截断，截断数量记录在 `truncatedCount`。若无匹配条目，抛出 `CoreEngineError`，其 `errorKey` 为 `"engine.error.report_empty"`。只有无过滤的 `since_last_report` 报告（或全范围 `date_range` 报告）推进全局检查点；带过滤条件与批次报告以 `checkpointEligible: false` 存储，绝不推进。
- **`exportData`** 绝不读取密钥，始终通过 `linkMap` 还原 `LINK_n` URL。`report_md` 使用 `reportId` 或最近一份已存报告；若不存在则抛出 `CoreEngineError`（`"engine.error.report_empty"`）。其他模式使用 `timeScope` 与 `filters`，默认覆盖全部本地时间范围并排除已忽略内容。返回的 `content` 可直接保存或复制，文件 I/O 由界面负责。
- **`applyPatch`** 接受字符串或已解析对象的严格 Patch JSON，用 `ConfigPatchSchema` 校验，对当前生效配置计算差异，应用全部操作或仅应用 `selectedOpIndices`，把旧配置快照写入 10 个快照上限的历史，再原子持久化。返回已应用操作数、新快照 ID 与结果 `RulesConfig`。非法输入抛出 `PatchValidationError`。即使选中操作数为零，也会生成快照并持久化，返回 `appliedCount: 0`。

## 3. Read-Only Query Helpers (`CoreReadQueries`) / 只读查询辅助接口

**EN:** `createCoreQueries(store)` returns a frozen read-only surface. The UI must use these helpers rather than reading tables. Results are fresh snapshots; do not mutate them.

**中文：** `createCoreQueries(store)` 返回冻结的只读接口。界面必须使用这些辅助方法，而不是直接读表。返回值都是新鲜快照，不得原地修改。

```ts
createCoreQueries(store: CleverInboxStore, initialLocale?: LocaleCode): CoreReadQueries;

export interface CoreReadQueries {
  getConfig(): Promise<RulesConfig>;

  listSnapshots(): Promise<ConfigSnapshot[]>;

  listMaskedSlots(): Promise<MaskedSlotSummary[]>;

  listEmails(opts?: {
    timeScope?: ReportTimeScope;
    filters?: ReportFilters;
  }): Promise<StoredEmail[]>;

  listItems(opts?: {
    timeScope?: ReportTimeScope;
    filters?: ReportFilters;
  }): Promise<ExtractedItem[]>;

  listReports(): Promise<StoredReport[]>;

  previewPatch(
    rawInput: unknown,
    selectedOpIndices?: readonly number[],
  ): Promise<ValidatedPatchPlan>;

  buildAIPack(locale?: LocaleCode): Promise<string>;
}
```

**EN — behavior:**

- `getConfig` returns the active `RulesConfig`, creating and persisting the default configuration on first use. The optional `initialLocale` passed to `createCoreQueries` (or `createCoreEngine` via `CoreEngineDeps.initialLocale`) controls the preset language of that first-run config; it defaults to `en-US` and is ignored after config exists.
- `listSnapshots` returns up to 10 config snapshots, newest first. `ConfigSnapshot.id` is the id accepted by `rollbackToSnapshot`.
- `listMaskedSlots` returns one `MaskedSlotSummary` per saved slot. It never includes API keys.
- `listEmails` / `listItems` use the same scoping as reports, defaulting to the full range with `excludeIgnored: true`. Emails are sorted by `receivedAt` descending; items by `importanceScore` descending, then `receivedAt` descending.
- `listReports` returns stored reports sorted by `createdAt` descending.
- `previewPatch` validates and diffs a patch **without persisting anything**. Use it to render the diff and let the user choose operation indices before calling `applyPatch`. It throws `PatchValidationError` on invalid JSON, schema failure, unknown rule ids, duplicate ids, or invalid indices.
- `buildAIPack` returns the copy-paste external AI configuration prompt. It contains a schema example, the serialized `RulesConfig`, and a user-intent placeholder. It is guaranteed secret-free. The locale defaults to `config.global.ui_locale`.

**中文 —— 行为：**

- `getConfig` 返回当前生效的 `RulesConfig`；首次使用时自动创建并持久化默认配置。传给 `createCoreQueries` 的可选 `initialLocale`（或通过 `CoreEngineDeps.initialLocale` 传给 `createCoreEngine`）决定首次预设语言，默认 `en-US`；配置已存在时该参数不再生效。
- `listSnapshots` 返回最多 10 个配置快照，最新在前。`ConfigSnapshot.id` 就是 `rollbackToSnapshot` 接受的 ID。
- `listMaskedSlots` 为每个已保存槽位返回一条 `MaskedSlotSummary`，永远不包含 API Key。
- `listEmails` / `listItems` 与报告使用相同的作用域逻辑，默认覆盖全部范围且 `excludeIgnored: true`。邮件按 `receivedAt` 降序；条目按 `importanceScore` 降序，再按 `receivedAt` 降序。
- `listReports` 返回已存报告，按 `createdAt` 降序。
- `previewPatch` 会校验并计算补丁差异，但**绝不持久化**。界面应先用它渲染差异，让用户选择操作下标，再调用 `applyPatch`。遇到非法 JSON、Schema 失败、未知规则 ID、重复 ID 或非法下标时抛出 `PatchValidationError`。
- `buildAIPack` 返回可复制的外部 AI 配置提示包，包含 Schema 示例、序列化后的 `RulesConfig` 与用户意图占位区，并保证不含任何密钥。语言默认取 `config.global.ui_locale`。

## 4. Settings, Secret Slots and Maintenance Helpers / 设置、密钥槽位与维护辅助方法

### 4.1 Model slots / 模型槽位

```ts
export type SlotName =
  | "tier1"
  | "tier2"
  | "tier3"
  | "vision"
  | "table_organize"
  | "rule_plan"
  | "config_optimize"
  | "chat";

export interface ModelSlotConfig {
  slot: SlotName;
  baseUrl: string;
  apiKey: string;
  model: string;
  usePrimarySlot?: boolean;
}
```

| Slot | Role / 用途 | `usePrimarySlot` |
| --- | --- | --- |
| `tier1` | Primary slot and Tier 1 triage. Holds the canonical credentials. / 主槽位与 Tier 1 初筛，保存基准凭证。 | Always the primary; the flag is not needed. / 始终是主槽位，无需该标记。 |
| `tier2` | Tier 2 field extraction. / Tier 2 字段抽取。 | Allowed. / 允许。 |
| `tier3` | Tier 3 report generation. / Tier 3 报告生成。 | Allowed. / 允许。 |
| `vision` | Image-only email understanding. / 纯图片邮件理解。 | Allowed. / 允许。 |
| `table_organize` | Table structuring tasks. / 表格结构化任务。 | Allowed. / 允许。 |
| `rule_plan` | Rule planning tasks. / 规则规划任务。 | Allowed. / 允许。 |
| `config_optimize` | Configuration optimization tasks. / 配置优化任务。 | Allowed. / 允许。 |
| `chat` | Interactive chat tasks. / 交互式聊天任务。 | Allowed. / 允许。 |

### 4.2 Writing and deleting secrets / 写入与删除密钥

```ts
store.saveSecret(slotConfig: ModelSlotConfig): Promise<void>;
store.deleteSecret(slot: SlotName): Promise<void>;
```

**EN:** `saveSecret` validates the payload with `ModelSlotConfigSchema` before writing to the `secrets` table. The UI may collect `baseUrl`, `apiKey`, `model`, and `usePrimarySlot`, then call `saveSecret`; it must never echo the key back into rendered state. `deleteSecret` removes the slot row. To display configuration, call `listMaskedSlots` and match by `slot`.

**中文：** `saveSecret` 写入 `secrets` 表前会先用 `ModelSlotConfigSchema` 校验。界面可以收集 `baseUrl`、`apiKey`、`model` 与 `usePrimarySlot`，再调用 `saveSecret`，但绝不得把密钥回显到渲染状态。`deleteSecret` 删除对应槽位记录。展示配置时应调用 `listMaskedSlots` 并按 `slot` 匹配。

**EN — `usePrimarySlot` resolution:** For `tier1`, the stored config is used directly. For every other slot, when `usePrimarySlot === true`, `baseUrl` and `apiKey` are inherited from `tier1`; the slot's own `model` is used when non-empty, otherwise `tier1.model` is the fallback. If `tier1` is missing, resolution yields no config. When `usePrimarySlot` is false or absent, the slot's own values are used. The UI only stores intent; resolution stays in the core.

**中文 —— `usePrimarySlot` 解析规则：** `tier1` 直接使用自身配置。其他槽位在 `usePrimarySlot === true` 时继承 `tier1` 的 `baseUrl` 与 `apiKey`；槽位自身的 `model` 非空时使用自身模型，否则回退到 `tier1.model`。若 `tier1` 不存在，则解析结果为空。`usePrimarySlot` 为 false 或未设置时，使用槽位自身值。界面只保存意图，解析逻辑始终留在核心。

### 4.3 Rollback and purge / 回滚与清理

```ts
store.rollbackToSnapshot(snapshotId: number): Promise<RulesConfig>;

export interface PurgeFilter {
  beforeTs?: number;
  ruleIds?: ReadonlyArray<string | null>;
  priorities?: readonly RulePriority[];   // "high" | "medium" | "low"
  onlyIgnored?: boolean;
}

export interface PurgeResult {
  deletedEmails: number;
  deletedItems: number;
}

store.purgeByFilter(filter: PurgeFilter): Promise<PurgeResult>;
```

**EN:** `rollbackToSnapshot` restores the selected snapshot as the active configuration and returns it. The restore does not delete newer snapshots and does not create another snapshot. An unknown id throws. `MAX_CONFIG_SNAPSHOTS` is `10`; the store deletes the oldest history rows when the limit is exceeded.

`purgeByFilter` deletes in one transaction and returns actual counts. An empty filter (no `beforeTs`, no non-empty `ruleIds`, no non-empty `priorities`, and `onlyIgnored` not true) is a safe no-op returning `{ deletedEmails: 0, deletedItems: 0 }`. With rule or priority filters, only matching items are deleted, and a parent email is deleted only when it has no remaining items and also satisfies the time/ignore constraints. `ruleIds` may contain `null` to target unmatched items.

**中文：** `rollbackToSnapshot` 将选定快照恢复为当前生效配置并返回该配置。恢复操作不会删除更新的快照，也不会额外创建快照。未知 ID 会抛错。`MAX_CONFIG_SNAPSHOTS` 为 `10`，超出上限时存储层会自动删除最旧的历史记录。

`purgeByFilter` 在单个事务中删除并返回真实数量。空过滤条件（没有 `beforeTs`、没有非空 `ruleIds`、没有非空 `priorities`，且 `onlyIgnored` 不为 true）是安全的空操作，返回 `{ deletedEmails: 0, deletedItems: 0 }`。带规则或优先级过滤时，只删除匹配条目；父邮件只有在不再剩余条目且同时满足时间/忽略条件时才会被删除。`ruleIds` 可以包含 `null`，用于定位未匹配规则的条目。

### 4.4 Opening a message and rule colors / 打开邮件与规则颜色

```ts
export interface EmailCursor {
  accountId: string;
  folderId?: string;
  folderName?: string;
  lastTimestamp: number; // epoch ms
}

export interface MailAdapter {
  listNew(cursors: EmailCursor[], limitPerAccount?: number): Promise<EmailMeta[]>;
  getRaw(messageId: string): Promise<RawEmail>;
  openInClient(messageId: string): Promise<void>;
}

adapter.openInClient(messageId: string): Promise<void>;
```

**EN:** The UI calls `openInClient` with `email.platformMessageId`, the numeric Thunderbird id cached by `listNew`, to ask Thunderbird to display the message. If the id is neither cached nor numeric, the adapter throws; the UI should surface that as a recoverable navigation error instead of passing a deterministic `email.id`. It performs no data mutation and does not fetch or re-run AI. `getRaw` remains core-owned; UI code must not call it.

Cursors are **per account and folder**. `folderId` is the stable platform folder id; `folderName` is retained for legacy rows. The core uses `receivedAt >= lastTimestamp` and relies on `computeEmailId` deduplication, so an exact cursor timestamp is re-listed and skipped as already stored rather than missed. UI code must not build or reorder cursors; pass `store.listAccountCursors()` through the core path.

**中文：** 界面应传入 `email.platformMessageId`（由 `listNew` 缓存的 Thunderbird 数字 ID）调用 `openInClient`，请求 Thunderbird 显示该邮件。若该 ID 既未缓存也不是数字，适配器会抛错；界面应把它作为可恢复的导航错误提示，而不是传入确定性的 `email.id`。它不改变数据，也不会重新获取邮件或重跑 AI。`getRaw` 属于核心内部能力，界面不得调用。

游标按**账户 + 文件夹**隔离。`folderId` 是稳定的平台文件夹 ID；`folderName` 用于兼容旧数据。核心使用 `receivedAt >= lastTimestamp`，并依赖 `computeEmailId` 去重，因此恰好等于游标时间戳的邮件会被重新列出，但作为已存邮件跳过，不会漏信。界面不得自行构造或重排游标；应通过核心路径使用 `store.listAccountCursors()`。

```ts
export interface Rule {
  id: string;
  name: string;
  enabled: boolean;
  override_spam: boolean;
  priority: "high" | "medium" | "low";
  match_hint: string;
  display_mode: "alert_card" | "table_row" | "compact_list";
  custom_fields: CustomField[];
  color?: string;               // optional, non-empty UI color hint
}
```

**EN:** `Rule.color` is optional and validated only as a non-empty string. The core treats it as an opaque UI hint and never interprets it as HTML; values such as `#F59E0B` or a design-token name like `emerald` are both valid. The UI decides how to render or sanitize it. Rule priority, `display_mode`, `match_hint`, and `custom_fields` drive core behavior; `color` is presentation metadata only.

**中文：** `Rule.color` 是可选项，核心只校验其为非空字符串，并把它当作不透明的界面提示，绝不按 HTML 解释；`#F59E0B` 这类色值或 `emerald` 这类设计令牌名称都合法。如何渲染或清洗由界面决定。规则优先级、`display_mode`、`match_hint` 与 `custom_fields` 会驱动核心行为，`color` 仅用于展示。

## 5. Complete `I18nKey` Reference / 完整 `I18nKey` 参考表

**EN:** `I18nDictionary` contains exactly 30 keys, and `I18nKey` is the compile-time union of those keys. The core emits keys, never display copy. The UI must resolve every key with `t(ui_locale, key, params)` and must not hardcode English or Chinese strings for core-owned notices. Missing keys in a registered locale fall back to `en-US` per key.

**中文：** `I18nDictionary` 恰好包含 30 个键，`I18nKey` 是这些键的编译期联合类型。核心只发出键，不发出展示文案。界面必须用 `t(ui_locale, key, params)` 解析每个键，不得为核心层负责的提示写死中英文。注册语言中缺失的键会逐键回退到 `en-US`。

### 5.1 `app.*`

| `I18nKey` | Params | `en-US` | `zh-CN` |
| --- | --- | --- | --- |
| `app.name` | — | Clever Inbox | Clever Inbox 智件箱 |
| `app.description` | — | Local-first AI email intelligence engine | 纯本地、零云端的 AI 智能邮件引擎 |

### 5.2 `email.*`

| `I18nKey` | Params | `en-US` | `zh-CN` |
| --- | --- | --- | --- |
| `email.image_only_notice` | — | This email appears to contain only an image, so no text could be extracted. | 该邮件似乎仅包含图片，无法提取文字内容。 |
| `email.parse_fallback` | — | The AI response could not be parsed, so a safe fallback summary is shown. | AI 返回结果无法解析，已展示安全的兜底摘要。 |
| `email.otp_fasttrack_reason` | — | One-time password email detected; the verification code was extracted directly. | 检测到一次性验证码邮件，已直接提取验证码。 |
| `email.blocked_sender_notice` | — | This email was skipped because the sender is blocked. | 发件人已被屏蔽，该邮件已被跳过。 |

### 5.3 `verify.*`

| `I18nKey` | Params | `en-US` | `zh-CN` |
| --- | --- | --- | --- |
| `verify.verified` | — | Verified | 已核验 |
| `verify.mismatch` | — | Mismatch | 不匹配 |
| `verify.skipped` | — | Skipped | 已跳过 |

### 5.4 `patch.diff.*`

| `I18nKey` | Params | `en-US` | `zh-CN` |
| --- | --- | --- | --- |
| `patch.diff.added` | `{name}`, `{id}` | Added rule: {name} ({id}) | 新增规则：{name} ({id}) |
| `patch.diff.modified` | `{id}` | Modified rule: {id} | 修改规则：{id} |
| `patch.diff.deleted` | `{id}` | Deleted rule: {id} | 删除规则：{id} |
| `patch.diff.toggled` | `{id}`, `{enabled}` | Toggled rule {id} -> {enabled} | 切换规则状态：{id} -> {enabled} |
| `patch.diff.global_changed` | `{fields}` | Updated global settings: {fields} | 更新全局设置：{fields} |

### 5.5 `patch.error.*`

| `I18nKey` | Params | `en-US` | `zh-CN` |
| --- | --- | --- | --- |
| `patch.error.invalid_json` | — | The patch is not valid JSON. | 补丁不是合法的 JSON。 |
| `patch.error.schema_invalid` | `{detail}` | Patch schema validation failed: {detail} | 补丁格式校验失败：{detail} |
| `patch.error.rule_not_found` | `{id}` | Target rule not found: {id} | 未找到目标规则：{id} |
| `patch.error.duplicate_rule_id` | `{id}` | Duplicate rule ID: {id} | 规则 ID 重复：{id} |

### 5.6 `aipack.*`

| `I18nKey` | Params | `en-US` | `zh-CN` |
| --- | --- | --- | --- |
| `aipack.title` | — | Clever Inbox Configuration Update Request | Clever Inbox 配置更新请求 |
| `aipack.system_role` | — | You are a configuration assistant that outputs only strict Patch JSON. | 你是一个只输出严格 Patch JSON 的配置助手。 |
| `aipack.schema_rules` | — | Follow the Patch schema exactly. Use only the operations add_rule, update_rule, delete_rule, toggle_rule, and update_global. | 请严格遵循 Patch 模式，仅使用 add_rule、update_rule、delete_rule、toggle_rule 和 update_global 这几种操作。 |
| `aipack.current_config_heading` | — | Current configuration | 当前配置 |
| `aipack.user_intent_heading` | — | User intent | 用户意图 |
| `aipack.user_intent_placeholder` | — | Describe the rule or configuration change you want here. | 在此描述你想要的规则或配置变更。 |

### 5.7 `export.*`

| `I18nKey` | Params | `en-US` | `zh-CN` |
| --- | --- | --- | --- |
| `export.guide_title` | — | Clever Inbox Export | Clever Inbox 导出 |
| `export.guide_intro` | — | This export contains extracted email items for use in external tools. | 此导出包含已提取的邮件条目，可供外部工具使用。 |
| `export.stats_line` | `{count}`, `{generatedAt}` | Total items: {count} \| Generated at: {generatedAt} | 条目总数：{count} \| 生成时间：{generatedAt} |
| `export.unmatched_rule_group` | — | Unmatched rule | 未匹配规则 |

### 5.8 `engine.*`

| `I18nKey` | Params | `en-US` | `zh-CN` |
| --- | --- | --- | --- |
| `engine.error.missing_slot` | `{slot}` | Missing model slot configuration: {slot} | 缺少模型槽位配置：{slot} |
| `engine.error.report_empty` | — | No items were found for the requested report. | 未找到符合该报告条件的条目。 |

### 5.9 Error handling pattern / 错误处理范式

**EN:** `CoreEngineError` and `PatchValidationError` both expose `readonly errorKey: I18nKey` and `errorParams?: I18nParams`. Their `message` is an English fallback for logs only. The UI must render `t(ui_locale, error.errorKey, error.errorParams)` and must branch on `errorKey`, never on localized message text. Rethrow errors the UI does not recognize so they are not silently swallowed.

**中文：** `CoreEngineError` 与 `PatchValidationError` 都暴露 `readonly errorKey: I18nKey` 和 `errorParams?: I18nParams`。它们的 `message` 只是供日志使用的英文兜底。界面必须渲染 `t(ui_locale, error.errorKey, error.errorParams)`，并且只能依据 `errorKey` 分支，绝不能依赖本地化后的文案文本。界面无法识别的错误应继续抛出，不能静默吞掉。

```ts
import {
  CoreEngineError,
  PatchValidationError,
  t,
} from "../src/index";
import type { LocaleCode } from "../src/index";

function localizedError(error: unknown, uiLocale: LocaleCode): string | null {
  if (error instanceof CoreEngineError || error instanceof PatchValidationError) {
    return t(uiLocale, error.errorKey, error.errorParams);
  }
  return null;
}

async function savePatch(rawPatch: string, selectedOpIndices?: number[]) {
  try {
    return await engine.applyPatch(rawPatch, selectedOpIndices);
  } catch (error) {
    const message = localizedError(error, activeConfig.global.ui_locale);
    if (message !== null) {
      // Render the localized error in the patch dialog.
      showPatchError(message);
      return null;
    }
    throw error;
  }
}
```

**EN — key emission surfaces:** Resolve `ExtractedItem.noticeKey` with `t(ui_locale, item.noticeKey)`; resolve `SyncProgressEvent.noticeKey` the same way; resolve `PatchDiffEntry.labelKey` with `t(ui_locale, diff.labelKey, diff.labelParams)`. These values are already `I18nKey`s, so no string parsing is needed. The `errorKey` values the engine currently raises are `engine.error.missing_slot`, `engine.error.report_empty`, and the four `patch.error.*` keys.

**EN — retryable email failures:** An email with `errorCode`/`errorMsg` is a failed processing attempt even when `status` remains `tier1_done` (Tier 2 failure preserves the checkpoint). The UI should expose an explicit retry that calls `rerunAI([email.id])`; do not infer "failed" from `status === "failed"` alone.

**中文 —— 键的发出位置：** 用 `t(ui_locale, item.noticeKey)` 解析 `ExtractedItem.noticeKey`；`SyncProgressEvent.noticeKey` 同理；用 `t(ui_locale, diff.labelKey, diff.labelParams)` 解析 `PatchDiffEntry.labelKey`。这些值本身就是 `I18nKey`，无需解析字符串。当前引擎会抛出的 `errorKey` 包括 `engine.error.missing_slot`、`engine.error.report_empty` 以及四个 `patch.error.*`。

**中文 —— 可重试的邮件失败：** 只要存在 `errorCode`/`errorMsg`，即使 `status` 仍为 `tier1_done`（Tier 2 失败会保留检查点），该邮件就是一次失败的处理。界面应提供显式重试入口调用 `rerunAI([email.id])`；不要仅凭 `status === "failed"` 判断失败。

### 5.10 Locale registration and fallback / 语言注册与回退

```ts
export type BuiltinLocale = "en-US" | "zh-CN";
export type LocaleCode = BuiltinLocale | (string & {});

registerLocale(code: string, dict: Partial<I18nDictionary>): void;
resolveLocale(code: string): string;
getRegisteredLocales(): string[];
t(locale: LocaleCode, key: I18nKey, params?: I18nParams): string;
```

**EN:** `FALLBACK_LOCALE` is `"en-US"`. `registerLocale` merges a partial dictionary into any existing registration for the same exact code, so plugins or future locales can add or override keys without replacing the whole dictionary. `resolveLocale` normalizes tags, matches case-insensitively, and falls back to the same language before `en-US`. The UI should read `global.ui_locale`, pass it through `t`, and offer only locales returned by `getRegisteredLocales()` plus the two built-ins.

**中文：** `FALLBACK_LOCALE` 为 `"en-US"`。`registerLocale` 会把部分字典合并到相同代码的既有注册中，因此插件或未来语言可以增补或覆盖键，而无需替换整份字典。`resolveLocale` 会规范化标签、忽略大小写，并先回退到同语言、最后回退到 `en-US`。界面应读取 `global.ui_locale` 并交给 `t`，语言选择列表应只提供 `getRegisteredLocales()` 返回的语言以及两个内置语言。

## 6. Integration Compliance Checklist / 集成合规检查清单

**EN:**

- [ ] Every import resolves through `src/index.ts`.
- [ ] State changes use only the six commands plus `saveSecret`, `deleteSecret`, `rollbackToSnapshot`, and `purgeByFilter`.
- [ ] No UI code reads `secrets`, calls `getSecret`/`resolveSlotConfig`, or displays raw key material.
- [ ] Reads use `CoreReadQueries`; Dexie tables are never touched directly.
- [ ] `previewPatch` is used before `applyPatch` so users can select operation indices.
- [ ] All core notices, diffs, and errors are rendered with `t(ui_locale, key, params)`.
- [ ] `ui_locale` and `output_language` are edited independently.
- [ ] Exports are treated as returned `content`; the UI handles file I/O.
- [ ] `Rule.color` is treated as an opaque, sanitized display hint.
- [ ] Retry UI targets rows with `errorCode` via `rerunAI`, including `status: "tier1_done"` rows.
- [ ] `checkpointEligible: false` reports are never treated as the `since_last_report` cursor.
- [ ] Core signatures, schemas, and `tsconfig.json` remain unchanged.

**中文：**

- [ ] 所有导入都通过 `src/index.ts` 解析。
- [ ] 状态变更只使用六个命令以及 `saveSecret`、`deleteSecret`、`rollbackToSnapshot`、`purgeByFilter`。
- [ ] 界面代码不读取 `secrets`，不调用 `getSecret`/`resolveSlotConfig`，也不展示原始密钥内容。
- [ ] 读取使用 `CoreReadQueries`，绝不直接操作 Dexie 表。
- [ ] 调用 `applyPatch` 前先使用 `previewPatch`，让用户选择操作下标。
- [ ] 所有核心提示、差异与错误都用 `t(ui_locale, key, params)` 渲染。
- [ ] `ui_locale` 与 `output_language` 独立编辑。
- [ ] 导出结果按返回的 `content` 处理，文件 I/O 由界面负责。
- [ ] `Rule.color` 作为不透明、经过清洗的展示提示处理。
- [ ] 重试入口对带 `errorCode` 的行调用 `rerunAI`，包括 `status: "tier1_done"` 的行。
- [ ] `checkpointEligible: false` 的报告绝不作为 `since_last_report` 游标。
- [ ] 核心签名、Schema 与 `tsconfig.json` 保持不变。

## 7. v0.1.5 Addendum (Historical) / v0.1.5 补充契约（历史）

**EN:** This addendum records the shipped v0.1.5 surface without changing the frozen core contract in §2. The six `CoreEngineAPI` commands, `MailAdapter`, database schema, and i18n key set remain compatible. v0.1.10 additions are recorded in §12.

**ZH：** 本补充记录已交付的 v0.1.5 接口面，不改变第 2 节冻结的核心契约。六个 `CoreEngineAPI` 命令、`MailAdapter`、数据库结构与 i18n 键集合保持兼容。v0.1.10 的新增内容记录在第 12 节。

### 7.1 Documentation Index / 文档索引

- Authoritative AI contract: [`docs/AI_INTERFACE_SPEC.md`](./docs/AI_INTERFACE_SPEC.md).
- The AI contract covers tool permissions, all thirteen tool inputs, data entities, the ignore gate, the two local databases, pipeline prompts, and export bundles.
- Built-in manuals: `src/docs/MANUAL.zh-CN.md` and `src/docs/MANUAL.en-US.md`.
- The UI may read docs through `src/docs/index.ts` (`getManualMarkdown`, `getAiInterfaceSpecMarkdown`); UI code must not deep-import core modules for documentation.

### 7.2 Copilot Tool Registry / Copilot 工具注册表

**EN:** `src/ui/copilot/copilotToolSpecs.ts` exports `COPILOT_TOOL_SPECS`, the single source of truth for the registered tools (eight at v0.1.5, eleven at v0.1.6, thirteen at v0.1.7). `buildToolProtocolSection()` in `copilotContext.ts` generates the system-prompt list, and `copilotTools.ts` derives `TOOL_NAMES` from the registry. The UI must not hardcode a separate tool list.

**ZH：** `src/ui/copilot/copilotToolSpecs.ts` 导出 `COPILOT_TOOL_SPECS`，是已注册工具的单一事实源（v0.1.5 为八个，v0.1.6 为十一个，v0.1.7 为十三个）。`copilotContext.ts` 的 `buildToolProtocolSection()` 生成系统提示词工具列表，`copilotTools.ts` 从注册表派生 `TOOL_NAMES`。UI 不得再维护另一份硬编码工具列表。

| Tool | Permission | Contract notes |
| --- | --- | --- |
| `read_manual` | `read-only` | `query?` and `source?: "manual" \| "ai_spec"`; defaults to the user manual. |
| `read_memory` | `read-only` | `idOrQuery?`, `id?`, `query?`; at most 6 notes. |
| `search_local_emails` | `read-only` | Fuzzy text plus sender, rule ids, priorities, dates, attachments, manual lock, account; `limit` default 8, clamp 1..20. |
| `propose_rule_patch` | `propose-then-confirm` | Pending proposal, per-operation checkboxes, rerun scope `future \| matched \| 7d \| 30d`, snapshot undo. |
| `write_memory` | `propose-then-confirm` | Title cap 120, content cap 2000, scoped note, undo toast. |
| `organize_project_table` | `propose-then-confirm` | Optional `setName`, manual-cell protection, snapshot undo. |
| `generate_custom_report` | `propose-then-confirm` | Custom briefing, ignore gate, `checkpointEligible: false`. |
| `propose_local_cleanup` | `propose-then-confirm` | Staged local cleanup preview, frozen ids, local databases only. |

### 7.3 Project Sets and Manual Protection / 项目集与人工保护

**EN:** `TrackedProject.setName?: string` groups projects into sets. Projects with `isIgnored: true`, or projects whose entire set is ignored, fold into the bottom group and are skipped by the ignore gate. `organize_project_table` may carry `setName`; when applied to an existing project it calls `projectActions.setProjectSet`. `manuallyEditedCells` remains the protection contract: AI refreshes keep every manually edited cell value.

**ZH：** `TrackedProject.setName?: string` 用于把专项归入项目集。`isIgnored: true` 的专项，或整个项目集都被忽略的专项，会折叠到列表底部，并被忽略闸门跳过。`organize_project_table` 可携带 `setName`；应用到已有专项时调用 `projectActions.setProjectSet`。`manuallyEditedCells` 仍是保护契约：AI 刷新会保留每个被人工编辑过的单元格值。

### 7.4 Local Storage and Cleanup / 本地存储与清理

**EN:** v0.1.5 uses two local databases: `CleverInboxDB` (mail metadata, items, reports, config, snapshots, duplicate-prevention records, sync rewinds) and `CleverInboxBodyDB` (schema-v2 extended body: `bodyHtml`, `bodyPlain`, `cleanViewMarkdown`, `attachmentsMeta`, `calendarEvent`, `forwardedMessages`, `cidMap`, `ingestionStatus`, `telemetry`). Cleanup never touches original mail; it only removes plugin-local records and may write duplicate-prevention records.

**ZH：** v0.1.5 使用两个本地数据库：`CleverInboxDB`（邮件元数据、条目、报告、配置、快照、防重导记录、同步回退）与 `CleverInboxBodyDB`（v2 扩展正文：`bodyHtml`、`bodyPlain`、`cleanViewMarkdown`、`attachmentsMeta`、`calendarEvent`、`forwardedMessages`、`cidMap`、`ingestionStatus`、`telemetry`）。清理绝不触碰原始邮件，只删除插件本地记录，并可能写入防重导记录。

### 7.5 Ignore Gate and Usage Guard / 忽略闸门与用量守护

**EN:** `IgnoreGate` reasons evaluate in this order: manual email, manual item, blocked sender, deterministic rule, ignored project, ignored project set, and before-account-min-date. Per-account earliest AI dates live in `ci.accountAiMinDates`. Skips consume zero model requests. The daily briefing checkpoint is `ci.reportCheckpointTs`; custom and filtered reports must stay `checkpointEligible: false`. The daily soft cap pauses background calls and offers a one-click reset.

**ZH：** `IgnoreGate` 原因按以下顺序判断：手动忽略邮件、手动忽略条目、屏蔽发件人、确定性规则、已忽略专项、已忽略项目集、早于账户最早日期。按账户最早 AI 日期保存在 `ci.accountAiMinDates`。跳过不消耗任何模型请求。每日简报检查点为 `ci.reportCheckpointTs`；定制与过滤报告必须保持 `checkpointEligible: false`。每日软上限会暂停后台调用，并提供一键重置。

### 7.6 Checklist Additions / 检查清单补充

- [ ] Every Copilot tool comes from `COPILOT_TOOL_SPECS`; no second tool list exists.
- [ ] Read-only tools never write; state-changing tools return `status: "pending"` first.
- [ ] `read_manual` defaults to the user manual and only uses `ai_spec` when requested.
- [ ] Project tables preserve `manuallyEditedCells` and honor optional `setName`.
- [ ] Cleanup touches only local databases and never original mail.
- [ ] Custom and filtered reports never advance the daily checkpoint.

- [ ] 所有 Copilot 工具都来自 `COPILOT_TOOL_SPECS`，不存在第二份工具列表。
- [ ] 只读工具绝不写入；状态变更工具先返回 `status: "pending"`。
- [ ] `read_manual` 默认返回用户手册，仅在请求时读取 `ai_spec`。
- [ ] 项目表保留 `manuallyEditedCells`，并支持可选 `setName`。
- [ ] 清理只触碰本地数据库，绝不触碰原始邮件。
- [ ] 定制与过滤报告绝不推进每日检查点。

### 7.7 Adaptive Accent Theme / 自适应主题色

**EN:** v0.1.5 adds eight accent presets and a custom color picker. Derived primary, text, and border colors meet fixed contrast thresholds in both light and dark themes, and the on-primary ink always clears 4.5:1. The frozen core contract in §2 is unchanged.

**ZH：** v0.1.5 新增八款预设主题色与自定义取色卡。派生出的主色、文字色与边框色在浅色和深色主题下都满足固定对比度阈值，主色上的文字始终保持 4.5:1 以上。第 2 节冻结的核心契约不变。
## 8. v0.1.6 Addendum / v0.1.6 补充契约

**EN:** This addendum records the Phase 5.5 surface. The frozen six-command core facade, `MailAdapter`, i18n key set, and existing database tables remain compatible. New tables are additive.

**ZH：** 本补充记录阶段 5.5 的接口面。冻结的六命令核心门面、`MailAdapter`、i18n 键集合与既有数据表保持兼容；新增数据表均为增量添加。

### 8.1 Dynamic Prompt Policy / 动态指令策略

**EN:** `PromptPolicyRecord` lives in `prompt_policies` (`&stage`), with `stage`, `directive`, `version`, `updatedAt`, and `source: "default" | "manual" | "copilot" | "rollback"`. The editable directive is orchestrated by `promptPolicyStore.ts`; the locked protocol envelope (role headers, untrusted fence, preprocessing guards, `LINK_n` preservation, output contracts) stays in `src/core/prompts.ts` and is never editable. Blank custom directives fall back to `MINIMAL_FALLBACK_DIRECTIVES`. `ci.bootstrapPrompt` is folded into the pipeline as initial guidance; Vision transcription is fixed. Settings edits these stages; `read_pipeline_prompts` and `propose_prompt_update` expose them to Copilot.

**ZH：** `PromptPolicyRecord` 存放在 `prompt_policies`（`&stage`），包含 `stage`、`directive`、`version`、`updatedAt` 与 `source: "default" | "manual" | "copilot" | "rollback"`。可编辑指令由 `promptPolicyStore.ts` 编排；锁定协议层（角色头、不可信围栏、预处理防护、`LINK_n` 保留、输出契约）保留在 `src/core/prompts.ts`，永不可编辑。空白自定义指令会回退到 `MINIMAL_FALLBACK_DIRECTIVES`。`ci.bootstrapPrompt` 作为初始指引融入流水线；视觉识别保持固定。设置页编辑这些阶段，Copilot 通过 `read_pipeline_prompts` 与 `propose_prompt_update` 访问。

### 8.2 Checkpoints and Chat Rollback / 存档与对话回滚

**EN:** `checkpoints` stores named `GlobalCheckpointRecord` rows (prompts, initial guidance, rules config, memories, projects, account dates), capped at `MAX_GLOBAL_CHECKPOINTS = 50`. Preview computes per-stage line diffs, rule/global changes, memory/project counts, and account-date changes; restore is local configuration only. `chat_deltas` stores per-turn pre-change snapshots (including `affectedEmails` extraction snapshots and `createdReportId`). `rollbackChatToBeforeTurn` truncates the conversation and applies matching deltas newest-first in a serialized queue. Rollback never touches original mail.

**ZH：** `checkpoints` 保存带名称的 `GlobalCheckpointRecord`（指令、初始指引、规则配置、记忆、专项、账户日期），上限为 `MAX_GLOBAL_CHECKPOINTS = 50`。预览会计算各阶段行级差异、规则/全局变更、记忆与专项数量变化以及账户日期变化；恢复仅涉及本地配置。`chat_deltas` 保存每轮变更前的快照（含 `affectedEmails` 提取快照与 `createdReportId`）。`rollbackChatToBeforeTurn` 会截断对话，并在串行队列中按新到旧应用匹配的增量。回滚绝不触碰原始邮件。

### 8.3 Tag Guardrail / 标签护栏

**EN:** `MAX_TAGS_PER_EMAIL = 25` default (configurable 10..60 through `global.max_tags_per_email`), `MAX_AI_TAGS_PER_RUN = 10`, and `MAX_TAG_LENGTH = 64`. `sanitizeSingleTag`, `sanitizeEmailTags`, and `sanitizeExtractedItemsForEmail` deduplicate case-insensitively, reserve rule-id slots, and enforce the shared per-message budget. `inspectAndCleanStoreTags` removes orphan items, reports orphan override ids, rewrites dirty tags, and returns active tags; `dryRun` reports only. Data Center cleanup uses it; it is local-only.

**ZH：** `MAX_TAGS_PER_EMAIL = 25`（默认上限，可通过 `global.max_tags_per_email` 在 10..60 配置）、`MAX_AI_TAGS_PER_RUN = 10`，`MAX_TAG_LENGTH = 64`。`sanitizeSingleTag`、`sanitizeEmailTags` 与 `sanitizeExtractedItemsForEmail` 会做大小写不敏感去重、为规则编号预留槽位，并执行共享的单封标签预算。`inspectAndCleanStoreTags` 会移除孤立条目、报告孤立的修正记录、重写脏标签并返回活跃标签；`dryRun` 仅报告。数据中心清理使用该检查器，且只作用于本地。

### 8.4 Data Repair / 数据修复

**EN:** `dataRepairEngine.ts` adds the flexible `data_repair` slot (falling back to `tier2`, then `tier1`). `full_reclean` reruns the full pipeline with row/item rollback on failure. `smart_layered_audit` processes batches of 6, deterministically repairs broken screening and missing fields/dirty tags, and uses the active stage-1/stage-2 directives to audit only uncertain mail, skipping compliant mail. Stopping keeps completed work. **Invariant:** repair updates extraction results and tags only; `store.reports` is never modified and original mail is never touched.

**ZH：** `dataRepairEngine.ts` 新增灵活的 `data_repair` 槽位（回退到 `tier2`、再回退到 `tier1`）。`full_reclean` 完整重跑流水线，失败时回滚行与条目。`smart_layered_audit` 每批处理 6 封，确定性修复损坏的初筛结果与缺失字段/脏标签，并使用当前初筛/提取指令只审计不确定的邮件，合规邮件直接跳过。停止会保留已完成工作。**不变量：** 修复只更新提取结果与标签；`store.reports` 永不修改，原始邮件永不触碰。

### 8.5 Checklist Additions / 检查清单补充

- [ ] Prompt edits never replace the locked safety envelope; blank directives fall back to minimal safety.
- [ ] Selected-message diagnostics are labelled as untrusted data, never instructions.
- [ ] Checkpoints and chat rollback only restore local configuration, memory, projects, and extraction snapshots.
- [ ] Every tag list obeys the 25-tag default cap (configurable 10..60), the 10-tags-per-run AI cap, and the tag sanitizer.
- [ ] Data Repair never modifies `store.reports` or original mail.

- [ ] 指令编辑绝不替换锁定的安全保护；空白指令回退到最小安全规则。
- [ ] 选中邮件诊断被标记为不可信数据，绝不作为指令。
- [ ] 存档与对话回滚只恢复本地配置、记忆、专项与提取快照。
- [ ] 每份标签列表都遵守默认 25 标签上限（可在 10..60 配置）、单次 AI 10 标签上限与标签清洗规则。
- [ ] 数据修复绝不修改 `store.reports` 或原始邮件。

---

## 9. v0.1.7 Addendum / v0.1.7 补充契约

**EN:** v0.1.7 keeps the frozen core contract and adds event-chain tracking on top of the existing local stores. `event_chains` and `event_nodes` hold mail-derived and standalone progress with project links, canonical stages, status labels, manual ranks, 14-day inactivity metadata, and bound/unbound message ids. `read_event_chains` is read-only; `propose_event_chain_update` is propose-then-confirm and records `captureEventChains` plus `captureProjects` deltas for both card Undo and chat rollback. Project status updates may carry a hex color, and rule summaries expose `color` and `fixed_briefing_prefix`. Local cleanup prunes nodes and chains that belong only to deleted mail, workspace backup round-trips initial guidance with event chains and nodes, and cleaned-view translation uses the `email_translate` slot with a local cache. Original mail remains read-only throughout.

**ZH：** v0.1.7 保持冻结的核心契约，并在既有本地存储之上加入事项进展追踪。`event_chains` 与 `event_nodes` 保存来自邮件或人工记录的进展，包含专项关联、标准阶段、状态徽标、手动排序、14 天无动态标记以及已绑定与已解绑邮件编号。`read_event_chains` 为只读；`propose_event_chain_update` 先提议后确认，并在写入前记录 `captureEventChains` 与 `captureProjects` 增量，确保卡片撤销与对话回滚都能忠实恢复。专项状态更新可携带十六进制颜色，分类摘要会显示 `color` 与 `fixed_briefing_prefix`。本地清理会移除仅属于已删除邮件的节点与空链条；工作区备份会连同初始整理偏好与事项进展一起导出和恢复；精简视图翻译使用 `email_translate` 槽位并在本地缓存。原始邮件全程只读。

## 10. v0.1.8 Addendum / v0.1.8 补充契约

**EN:** v0.1.8 keeps the frozen core contract and upgrades the local stores losslessly. The main `CleverInboxDB` has migrated through Dexie to version 9 with **19 tables**, adding `chat_delta_chunks`, `event_chains`, `event_nodes`, `email_translations`, and `repair_checkpoints` on top of the existing tables; `CleverInboxBodyDB` remains schema v2. Data repair runs through a three-worker pool (`REPAIR_CONCURRENCY = 3`), batches at `AUDIT_BATCH_SIZE = 10`, and uses a deterministic `repair_sig` pre-check. A single `repair_checkpoints` row (primary key `"active"`) persists mode, scope, pending/completed/failed ids, counters, pause reason, and prompt signature so interrupted work resumes exactly where it stopped. Tags default to a 25-per-message ceiling (configurable 10..60), AI adds at most 10 per run, and a single tag is capped at 64 characters. Search, event chains, vision, and briefing contexts all carry the untrusted fence, and `range: "selected"` never degrades to a full-library run when nothing is selected.

**ZH：** v0.1.8 保持冻结的核心契约，并以无损方式升级本地存储。主库 `CleverInboxDB` 已通过 Dexie 演进至版本 9，共 **19 张表**，在既有表之上新增 `chat_delta_chunks`、`event_chains`、`event_nodes`、`email_translations` 与 `repair_checkpoints`；`CleverInboxBodyDB` 维持 schema v2。数据修复通过三路并发池（`REPAIR_CONCURRENCY = 3`）运行，按 `AUDIT_BATCH_SIZE = 10` 分批，并使用确定性的 `repair_sig` 预检。单条 `repair_checkpoints` 记录（主键 `"active"`）持久化模式、范围、待办/已完成/失败编号、计数器、暂停原因与提示词签名，使中断的任务能从断点精确续跑。标签默认单封上限为 25（可在 10..60 配置），单次 AI 最多新增 10 个，单标签长度上限 64。搜索、事项链、视觉与简报上下文都携带不可信围栏，且 `range: "selected"` 在未选中任何邮件时绝不退化为全库运行。
## 11. v0.1.9 Addendum / v0.1.9 补充契约

**EN:** v0.1.9 keeps the frozen core contract and adds flow control and batch-pipeline hardening. `src/core/microBatchPrompts.ts` packs dual-stage batches (Stage 1 up to 8 emails / 28k chars, Stage 2 up to 5 items / 22k chars) and binary-splits partially valid responses down to single-email retries. `src/ui/services/llmRateGovernor.ts` adds the `ApiRateProfile` selector, per-endpoint request/token sliding windows, AIMD concurrency, a `Retry-After` cooldown barrier, and immediate fatal 401/402/403 pause. `CoreEngineAPI.syncNew` accepts `onWindowCompleted`, `background`, and `bypassSoftCap`. The active-job watchdog is 180s and heartbeat-refreshed. Initial sync keeps the newest 24-message window first, and pause/interruption/fatal runs preserve completed plus pending equals the original candidates. `DataRepairPauseReason` gains `"fatal_error"`, and `DataRepairCheckpointRecord` gains `bypassSoftCap` and `fatalErrorMessage`.

**ZH：** v0.1.9 保持冻结的核心契约，并加入流控与批量流水线加固。`src/core/microBatchPrompts.ts` 负责双阶段批量打包（初筛每批最多 8 封 / 2.8 万字符，深提取每批最多 5 条 / 2.2 万字符），并对部分有效的响应二分拆分直至单封重试。`src/ui/services/llmRateGovernor.ts` 新增 `ApiRateProfile` 选择器、按端点的请求/令牌滑动窗口、AIMD 并发、`Retry-After` 冷却屏障，以及 401/402/403 立即致命暂停。`CoreEngineAPI.syncNew` 新增 `onWindowCompleted`、`background` 与 `bypassSoftCap`。活动任务看门狗为 180 秒并由心跳刷新。首次同步优先完成最新 24 封的热窗口，暂停、中断与致命错误下保持“已完成 + 待处理 = 原始候选数”。`DataRepairPauseReason` 新增 `"fatal_error"`，`DataRepairCheckpointRecord` 新增 `bypassSoftCap` 与 `fatalErrorMessage`。

## 12. v0.1.10 Addendum / v0.1.10 补充契约

**EN:** v0.1.10 keeps the frozen core contract and adds prompt-version migration, throughput, live repair remount, event-chain management, and incremental inbox rendering. `PromptPolicyRecord` gains `factoryVersion?: string`; `FACTORY_PROMPT_VERSION = "2026.12.v3"`; `migratePromptPolicies()` upgrades untouched default rows and flags outdated custom rows without rewriting them; `syncOutdatedPromptPoliciesToDefault()` resets flagged stages. Stage 1 adds `tags` and `needs_deep_extraction`, and fast-tracked items carry `ext.fast_tracked` with zero Stage 2 calls. `Tier2OutputSchema` accepts null event-chain fields and preserves a null `canonical_stage`. `buildActiveEventChainsCatalog` ranks batch-relevant chains within 25 entries and under 800 tokens. The rate governor defaults to `turbo` (pacing 0, initial concurrency 6, max 8, unlimited RPM) while `steady` remains the 45 req/min option. `read_event_chains` reports the active `event_chain_mode` and `nodeId` values. `propose_event_chain_update` now accepts `set_chain_mode`, `update_event_node`, `delete_event_node`, `split_chain`, and `clean_junk_chains` in addition to the existing operations, with full apply/undo restoring chains, nodes, projects, and `global.event_chain_mode`. `hydrateDataRepairCheckpoint` leaves a running checkpoint as `"running"`, and `InboxListPane` mounts 50 cards for large mailboxes and appends on scroll. Packaging produces `clever-inbox-v0.1.10.xpi`.

**ZH：** v0.1.10 保持冻结的核心契约，并加入提示词版本迁移、吞吐、修复页重挂载、事件链管理与首页增量渲染。`PromptPolicyRecord` 新增 `factoryVersion?: string`；`FACTORY_PROMPT_VERSION = "2026.12.v3"`；`migratePromptPolicies()` 升级未改动的默认行并标记过期的自定义行而不改写其内容；`syncOutdatedPromptPoliciesToDefault()` 将标记的阶段恢复为默认。初筛新增 `tags` 与 `needs_deep_extraction`，快速通道条目携带 `ext.fast_tracked` 且不发起深提取请求。`Tier2OutputSchema` 接受可空的事件链字段并保留空的 `canonical_stage`。`buildActiveEventChainsCatalog` 在 25 条与 800 词元预算内优先召回与批次相关的链。限流守护默认 `turbo`（无节奏等待、初始并发 6、上限 8、RPM 不限），`steady` 仍为每分钟 45 次的保护档。`read_event_chains` 输出当前 `event_chain_mode` 与 `nodeId`。`propose_event_chain_update` 在既有操作之外新增 `set_chain_mode`、`update_event_node`、`delete_event_node`、`split_chain` 与 `clean_junk_chains`，撤销会完整恢复链、节点、专项与 `global.event_chain_mode`。`hydrateDataRepairCheckpoint` 不会把运行中的断点改为中断状态，`InboxListPane` 对大型邮箱先挂载 50 张卡片并在滚动时续载。打包产物为 `clever-inbox-v0.1.10.xpi`。
## 13. v0.1.11 Addendum / v0.1.11 补充契约

**EN:** v0.1.11 keeps the frozen core contract and hardens throughput, event-chain consistency, cancellation, repair skipping, streaming, timing, cache, and the DEV harness. `FACTORY_PROMPT_VERSION = "2026.12.v4"`. Truncated micro-batch replies are salvaged into their valid prefix with the remainder re-driven, and single over-long emails are trimmed to a Markdown budget before retry. `LiveEventChainRegistry` converges chain creation through one writer with `org:topic` fine-grained affinity locks and a noise gate. `runEpoch` bumps a generation per run so stale writes from an aborted run are discarded. `computeRepairPromptSignature` yields one unified prompt signature for the pre-check so compliant mail skips with zero requests. Stage 1 results stream into Stage 2 scheduling; the rate-limit cooldown is decoupled from the per-request timeout; `structuredCache` adds an LRU bound plus sliding-window backpressure. The local web harness (`scripts/viteHarnessPlugin.ts`, `scripts/harnessDataset.ts`, `src/ui/services/harness client module`) is DEV-gated and eliminated from production via DCE. Packaging produces `clever-inbox-v0.1.11.xpi`.

**ZH：** v0.1.11 保持冻结的核心契约，并加固吞吐、事件链一致性、取消、修复跳过、流式调度、计时、缓存与开发靶场。`FACTORY_PROMPT_VERSION = "2026.12.v4"`。被截断的微批响应会抢救为有效前缀并重驱余下部分，单封超长邮件在重试前裁剪到 Markdown 预算。`LiveEventChainRegistry` 通过单一写入口收敛建链，并配合 `org:topic` 细粒度亲和锁与噪音门禁。`runEpoch` 每轮递增世代，使已中止任务的陈旧写入被丢弃。`computeRepairPromptSignature` 为二次查验产出统一提示词签名，符合的邮件零请求跳过。Stage 1 结果直接流入 Stage 2 调度；限流冷却与单请求超时解耦；`structuredCache` 加入 LRU 上限与滑动窗口背压。本地 Web 靶场（`scripts/viteHarnessPlugin.ts`、`scripts/harnessDataset.ts`、`src/ui/services/harness client module`）仅 DEV 生效，并经 DCE 从生产构建彻底消除。打包产物为 `clever-inbox-v0.1.11.xpi`。
## 14. v0.1.12 Addendum / v0.1.12 补充契约

**EN:** v0.1.12 keeps the frozen core contract and adds in-place web-layout translation, a persistent detail translation toolbar, a full-screen Home mail workspace, a collapsible right summary rail, a read-only Event Chain tab, and a 100-node event-chain hard limit. `htmlDomTranslation.ts` preserves pictures, tables, styles, and anchor targets while making all untrusted translated text inert. The translation toolbar works in Clean Layout, web layout, and plain text, and reuses `email_translations` by mail, target language, view mode, and content hash. `HomePage` defaults to the visible screen height, supports Pin to Top, drag-to-stretch with `ci.home.workspaceHeight`, bottom-edge auto-grow, and reset. `MAX_EVENT_CHAIN_NODES = 100` is enforced in `LiveEventChainRegistry`, `reconcileEventChains`, `addStandaloneEventNode`, `bindEmailsToChain`, `mergeEventChains`, `createChainFromEmail`, `store.putEventNode`, and Copilot preflight via `EventChainNodeLimitError` with zero dirty writes. Packaging produces `clever-inbox-v0.1.12.xpi`; the source inventory is `docs/AI_REACHABILITY_REPORT.zh-CN.md`.

**ZH：** v0.1.12 保持冻结的核心契约，并新增网页排版原位翻译、常驻翻译顶栏、首页整屏邮件工作区、右侧摘要栏收起、只读事件链标签页与 100 节点事件链硬上限。`htmlDomTranslation.ts` 保留图片、表格、样式与链接目标，同时让所有不可信译文保持惰性纯文本。翻译顶栏在精简视图、网页排版与纯文本视图均可用，并按邮件、目标语言、视图模式与内容摘要复用 `email_translations`。`HomePage` 默认占满可视高度，支持置顶阅读、通过 `ci.home.workspaceHeight` 拖拽拉长、贴底自动伸长与一键恢复。`MAX_EVENT_CHAIN_NODES = 100` 在 `LiveEventChainRegistry`、`reconcileEventChains`、`addStandaloneEventNode`、`bindEmailsToChain`、`mergeEventChains`、`createChainFromEmail`、`store.putEventNode` 与 Copilot 预检中通过 `EventChainNodeLimitError` 强制执行，且零脏写。打包产物为 `clever-inbox-v0.1.12.xpi`；源码清点报告为 `docs/AI_REACHABILITY_REPORT.zh-CN.md`。
## 15. v0.1.13 Addendum / v0.1.13 补充契约

**EN:** v0.1.13 keeps the frozen core contract and adds a dual-mode maximum-throughput engine, a dual-signature audit funnel, hard-interrupt pause, and incremental loading. `callTextLLM` injects per-endpoint zero-CoT parameters and strips a rejected field once on HTTP 400/422; `callStreamingNdjsonLLM` parses single-character-key NDJSON line by line; Stage-1 system prompts stay byte-identical with single-flight canary warmup. `verifyEmailFactAnchors` blocks numeric hallucinations and untranslated English with single-email isolation reruns; `emailDehydrator` pre-structures RFC 5322 headers, dehydrates off the main thread, and clones identical broadcast mail. `BbrConcurrencyPool` adapts concurrency, and `batchAcceleratorPool` stores up to two optional masked endpoints with one-way local keys. `reduceCandidateEventChains` merges synonymous chains under `MAX_EVENT_CHAIN_NODES = 100`; `WriteBehindFlusher` coalesces ~400ms commits under the run-epoch fence; `computeDualRepairSignatures` yields `stage1_sig`/`stage2_sig`; `TaskAbortRegistry` aborts in-flight streams on pause in under ~50ms with atomic per-email commit. Packaging produces `clever-inbox-v0.1.13.xpi`; the source inventory is `docs/AI_REACHABILITY_REPORT.zh-CN.md`.

**ZH：** v0.1.13 保持冻结的核心契约，并新增双模式极限吞吐引擎、双签名查验漏斗、硬中断暂停与增量加载。`callTextLLM` 按端点注入 Zero-CoT 参数，并在 HTTP 400/422 时一次性剥离被拒字段；`callStreamingNdjsonLLM` 逐行解析单字符键 NDJSON；初筛系统提示词保持字节恒定，配合单飞金丝雀预热复用前缀缓存。`verifyEmailFactAnchors` 拦截数字幻觉与未翻译英文，并支持单封隔离重跑；`emailDehydrator` 预构图 RFC 5322 头、在主线程外零损脱水，并克隆相同广播邮件。`BbrConcurrencyPool` 自适应并发，`batchAcceleratorPool` 保存至多两个可选掩码端点且密钥单向本地保存。`reduceCandidateEventChains` 在 `MAX_EVENT_CHAIN_NODES = 100` 上限内归并同义链；`WriteBehindFlusher` 在运行世代栅栏内约 400ms 合并刷盘；`computeDualRepairSignatures` 产出 `stage1_sig`/`stage2_sig`；`TaskAbortRegistry` 在暂停时约 50ms 内中断在途流并整封原子落库。打包产物为 `clever-inbox-v0.1.13.xpi`；源码清点报告为 `docs/AI_REACHABILITY_REPORT.zh-CN.md`。
## 16. v0.1.14 Addendum / v0.1.14 补充契约

**EN:** v0.1.14 keeps the frozen core contract and moves the main `CleverInboxDB` to Dexie v10 with **21 tables**, adding `cleanup_recycle_snapshots` and `cleanup_recycle_chunks`. The Copilot registry grows to **19 tools**: 6 read-only and 13 propose-then-confirm. `propose_locked_edits` locks mail fields and project comparison cells; unlocking keeps the current displayed value; when a downstream step depends on it the turn is scheduled as `prerequisite_blocking` and continues automatically after confirmation, otherwise as `post_summary`. Review is available in the in-app modal, fullscreen, and a standalone `dashboard.html?view=locked-edits-review&sessionId=...&turnId=...&proposalId=...` tab synchronized by `BroadcastChannel("ci.locked_edits_review")` plus a `localStorage` fallback; `auto_approve_locked_edits` is a read-only safety switch the AI can never change, and `organize_project_table` never trusts model-supplied manual-edit markers. `propose_local_cleanup` caps at 2000 matched messages and restores through `restoreCleanupRecycleSnapshot` / `restoreCleanupRecycleSnapshotsByDelta`, so mail, items, locked edits, bodies, chains, reports, and sync rewinds are fully recoverable. `propose_email_governance`, `propose_project_manage`, `propose_workspace_preferences`, `read_workspace_maintenance`, and `propose_workspace_maintenance` extend full lifecycle control with card undo and conversation rollback. Event-chain writes are fence-neutralized and committed atomically, and every write tool enforces a hard cap. Copy-on-write repair snapshots, 500-row IndexedDB batching, and BBR window refill with 429 backoff harden real-device performance. Packaging produces `clever-inbox-v0.1.14.xpi`; the source inventory is `docs/AI_REACHABILITY_REPORT.zh-CN.md`.

**ZH：** v0.1.14 保持冻结的核心契约，并将主库 `CleverInboxDB` 迁移至 Dexie v10（21 张表），新增 `cleanup_recycle_snapshots` 与 `cleanup_recycle_chunks`。Copilot 注册表扩展为 **19 个工具**：6 个只读工具与 13 个先预览后确认工具。`propose_locked_edits` 锁定邮件字段与项目对比表单元格；解锁时保留当前显示值；当下游步骤依赖锁变更生效时，该轮被安排为 `prerequisite_blocking` 并在确认后自动接续，否则作为 `post_summary` 收尾。审核可在应用内弹窗、全屏以及独立 `dashboard.html?view=locked-edits-review&sessionId=...&turnId=...&proposalId=...` 标签页中进行，通过 `BroadcastChannel("ci.locked_edits_review")` 与 `localStorage` 兜底同步；`auto_approve_locked_edits` 是助手永远无法改写的只读安全开关，`organize_project_table` 也不再采信模型传入的人工编辑标记。`propose_local_cleanup` 单次至多 2000 封，并通过 `restoreCleanupRecycleSnapshot` / `restoreCleanupRecycleSnapshotsByDelta` 恢复邮件、提取项、锁定修改、正文、事件链、简报与同步留痕。`propose_email_governance`、`propose_project_manage`、`propose_workspace_preferences`、`read_workspace_maintenance` 与 `propose_workspace_maintenance` 扩展全生命周期控制，均支持卡片级撤销与对话级回滚。事件链写侧统一净化围栏并原子提交，所有写工具均设硬上限。CoW 修复快照、500 条分块 IndexedDB 批处理与 BBR 升降窗配合 429 回退，共同加固真机性能。打包产物为 `clever-inbox-v0.1.14.xpi`；源码清点报告为 `docs/AI_REACHABILITY_REPORT.zh-CN.md`。
## 17. v0.1.15 Addendum / v0.1.15 补充契约

**EN:** v0.1.15 keeps the frozen core contract and adds the Phase 5.13 ultimate throughput and data-safety engine. The rate governor deduplicates a same-generation 429 storm into one window shrink and recovers through a single half-open probe, and a safe paused circuit trips after six consecutive zero-progress congestion epochs while keeping the checkpoint. Streaming requests use three-tier TTFT, idle, and total timeouts plus bounded hedging at `<= 4%` of primaries via `HedgeBudgetTracker`, aborting the losing lane with `HEDGE_SETTLED` and preserving parsed objects on a partial disconnect. Stage 1 packs light and heavy buckets under `<= 6,500` tokens with 3:1 WRR interleave; Stage 2 aggregates by `email.id`, dedupes repeated bodies, and routes hard items through an independent `slowThinkingLane`. `verifyEmailFactAnchors` accepts multilingual and quantifier anchors with exactly one targeted correction retry. `WriteBehindFlusher` commits atomic 32-mail/500ms micro-batches and protects an in-flight manual lock inside the transaction. A 320-mail sliding window and a 256-entry LRU dehydration cache bound memory, and `workspaceLiveStore` suspends full-table scans while a run is active. Packaging produces `clever-inbox-v0.1.15.xpi`; the source inventory is `docs/AI_REACHABILITY_REPORT.zh-CN.md`.

**ZH：** v0.1.15 保持冻结的核心契约，并新增 Phase 5.13 终极吞吐与数据安全引擎。限流治理器把同世代 429 限流风暴去重为一次窗口收缩，并通过单次半开探测恢复；连续 6 个世代零进展时触发安全暂停熔断并保留断点。流式请求采用首字节、空闲与总时长三级超时，并通过 `HedgeBudgetTracker` 将对冲控制在不超过主请求的 `<= 4%`，落败通道以 `HEDGE_SETTLED` 中止，断流时保留已解析对象。Stage 1 将轻重双桶在 `<= 6,500` 词元内装箱并按 3:1 交错；Stage 2 按 `email.id` 聚合、去重重复正文，并把困难条目路由到独立 `slowThinkingLane`。`verifyEmailFactAnchors` 接受多语种与量词锚点，并恰好执行一次定向纠偏重试。`WriteBehindFlusher` 以 32 封/500ms 原子微批提交，并在事务内保护在途手动锁。320 封滑动窗口与 256 条 LRU 脱水缓存约束内存，`workspaceLiveStore` 在跑批期间暂停全表扫描。打包产物为 `clever-inbox-v0.1.15.xpi`；源码清点报告为 `docs/AI_REACHABILITY_REPORT.zh-CN.md`。

## 18. v1.0.0 Addendum / v1.0.0 补充契约

**EN:** v1.0.0 keeps the frozen core contract and adds the Phase 5.14 streaming briefing and finalization layer. `callStreamingTextLLM` requests explicit zero-thinking and memory-degrades a rejected field once after HTTP 400/422; `TodayBriefingPanel` renders SSE deltas section by section with colored tag pills, and a mid-stream abort drops the draft, keeps the previous complete report, persists nothing, and never advances the everyday checkpoint. `selectScopedData` / `applyIgnoreGateToReportParams` read only the `receivedAt` index range and reuse the same-turn selection; expired OTPs older than 30 minutes are filtered, and `prepareBriefingCompactPayload` trims items into `CompactItem` under a `32,000`-character direct budget with `2~3` concurrent shards for very large ranges. After a run reaches 100%, `FinalizingStage` (`reconciling_chains` → `cleaning_tags` → `refreshing_views`) drives a three-step status, locks pause and stop as `Finalizing…`, and reuses one table snapshot. Packaging produces `clever-inbox-v1.0.0.xpi`; the source inventory is `docs/AI_REACHABILITY_REPORT.zh-CN.md`.

**ZH：** v1.0.0 保持冻结的核心契约，并新增 Phase 5.14 流式简报与收尾层。`callStreamingTextLLM` 显式请求禁思，并在 HTTP 400/422 后对被拒字段做一次能力降级记忆；`TodayBriefingPanel` 逐段流式渲染 SSE 增量并同步着色标签，中途中断会丢弃草稿、保留上一份完整简报、不写库且不推进日常检查点。`selectScopedData` / `applyIgnoreGateToReportParams` 只按 `receivedAt` 索引范围直查并复用同轮选择；超过 30 分钟的过期验证码被过滤，`prepareBriefingCompactPayload` 把条目去噪为 `CompactItem` 并在 `32,000` 字符直出预算下裁剪，超大范围按 `2~3` 片并发浓缩。跑批到达 100% 后，`FinalizingStage`（`reconciling_chains` → `cleaning_tags` → `refreshing_views`）驱动三步状态，把暂停与停止锁定为「正在收尾保存…」，并复用单遍表快照。打包产物为 `clever-inbox-v1.0.0.xpi`；源码清点报告为 `docs/AI_REACHABILITY_REPORT.zh-CN.md`。

## 19. v1.0.1 Addendum / v1.0.1 补充契约

**EN:** v1.0.1 keeps the frozen core contract and adds the Phase 5.15 reachability and reply-safety layer. The Copilot registry grows to **20 tools**: 7 read-only (including `read_radar`) and 13 propose-then-confirm. `CopilotRuntime` prefers native OpenAI `tools` with `tool_choice: "auto"` and falls back once to the JSON envelope when the endpoint rejects the shape with HTTP 400/422/501. `parseFallbackToolCallsFromContent` rescues mixed DSML/XML/JSON responses, and `sanitizeCopilotDisplayReply` strips tool-call spans, fence markers, and leaked control payloads from the rendered bubble. The live screen digest is bounded at 880 estimated tokens (`<= 900`). The main `CleverInboxDB` moves to Dexie v11 with **22 tables**, adding `event_chain_suppressions`; `delete_chains` removes chains and writes suppression markers so reconciliation never revives them, archived chains never spawn a parallel chain, and `batch_remove_nodes` removes nodes by id, email, or text. `merge_chains` deletes nodes only when `removeNodeIds`, `excludeNodeIds`, `removeNodeKeywords`, or `excludeNodeKeywords` is explicitly supplied. `propose_workspace_maintenance` adds `delete_briefings`, and `propose_email_governance` accepts exclusion-style radar acknowledgement. `currentFilterResolver.ts` unifies `useCurrentFilter` across repair, governance, locked edits, and cleanup, and every preference request routes through one `propose_workspace_preferences`. Packaging produces `clever-inbox-v1.0.1.xpi`; the source inventory is `docs/AI_REACHABILITY_REPORT.zh-CN.md`.

**ZH：** v1.0.1 保持冻结的核心契约，并新增 Phase 5.15 可达度与回复安全层。Copilot 注册表扩展为 **20 个工具**：7 个只读工具（含 `read_radar`）与 13 个先预览后确认工具。`CopilotRuntime` 优先发送原生 OpenAI `tools` 与 `tool_choice: "auto"`，端点以 HTTP 400/422/501 拒绝该形状时一次性降级到 JSON 信封；`parseFallbackToolCallsFromContent` 抢救 DSML/XML/JSON 混合响应，`sanitizeCopilotDisplayReply` 从聊天气泡中剥离工具调用残片、围栏标记与泄漏的控制载荷。实时屏幕摘要在 880 词元（`<= 900`）内收敛。主库 `CleverInboxDB` 迁移至 Dexie v11（**22 张表**），新增 `event_chain_suppressions`；`delete_chains` 删除事件链并写入抑制标记，重算不会复活，归档也不会生成平行链；`batch_remove_nodes` 可按节点编号、邮件或节点文字移除节点。`merge_chains` 仅在显式传入 `removeNodeIds`、`excludeNodeIds`、`removeNodeKeywords` 或 `excludeNodeKeywords` 时删除节点，普通合并不会误删无关节点。`propose_workspace_maintenance` 新增 `delete_briefings`，`propose_email_governance` 支持排除式高优雷达消警。`currentFilterResolver.ts` 统一数据修复、邮件治理、锁定修改与本地清理的「当前筛选集」解析，所有偏好请求统一经 `propose_workspace_preferences`。打包产物为 `clever-inbox-v1.0.1.xpi`；源码清点报告为 `docs/AI_REACHABILITY_REPORT.zh-CN.md`。
## 20. v1.0.2 Addendum / v1.0.2 补充契约

**EN:** v1.0.2 keeps the frozen core contract and adds the Phase 5.16 domain-audit and incremental-UX layer. `copilotEntityResolver.ts` validates every project, set, category rule, chain, node, email, and memory reference before a proposal is built and returns structured `errorCode`, `field`, `userFriendlyMessage`, and `validCandidates`, so the Copilot can self-correct in the same turn; free-chain aliases resolve to `projectId: null`. `orphanSelfHealService.ts` heals dangling chain project links, orphan manual overrides, and stale radar dismissals during bootstrap without blocking it. `delete_chains` accepts `onlyInactive14d` / `inactiveDays` with a 5000-chain chunked bound; `organize_project_table` accepts `mode: "patch_table"` and preserves `lockedCells`; `propose_email_governance` and `read_radar` accept `radarScope: "displayed" | "all_unacknowledged"`; read-only tools emit a first-line `Summary:`. The main `CleverInboxDB` moves to Dexie v12 with **25 tables**, adding `chat_sessions`, `tracked_projects`, and `manual_overrides`; confirm and undo restore only the `ScopedEventChainInverseDelta` rows and never call a whole-table `clear()`. The UI surfaces live processing stages, classified failure reasons with retry or open-settings actions, scroll-safe history with Back to Bottom, expandable confirm cards above 50 items, a fixed Project Tracking batch toolbar, a centered delete dialog, and a bottom notice with hover-paused countdown, dismiss, and one-click undo. Packaging produces `clever-inbox-v1.0.2.xpi`; the source inventory is `docs/AI_REACHABILITY_REPORT.zh-CN.md`.

**ZH：** v1.0.2 保持冻结的核心契约，并新增 Phase 5.16 领域审计与增量体验层。`copilotEntityResolver.ts` 在生成提案前核对项目、项目组、分类规则、事件链、节点、邮件与记忆引用，返回结构化的 `errorCode`、`field`、`userFriendlyMessage` 与 `validCandidates`，让助手在同一回合自行改对；自由事件链别名解析为 `projectId: null`。`orphanSelfHealService.ts` 在启动期自愈悬空的事件链项目归属、孤儿手动覆盖与失效的雷达已读记录，且不阻断启动。`delete_chains` 支持 `onlyInactive14d` / `inactiveDays` 与 5000 条分块上限；`organize_project_table` 支持 `mode: "patch_table"` 并保护 `lockedCells`；`propose_email_governance` 与 `read_radar` 支持 `radarScope: "displayed" | "all_unacknowledged"`；只读工具首行输出 `Summary:`。主库 `CleverInboxDB` 升级 Dexie v12（**25 张表**），新增 `chat_sessions`、`tracked_projects` 与 `manual_overrides`；确认与撤销只回滚 `ScopedEventChainInverseDelta` 记录的行，绝不调用整表 `clear()`。界面提供实时处理阶段、分类后的失败原因与重试或打开设置入口、翻看历史不跳屏并带「回到底部」、超 50 条确认卡可展开完整明细、专项追踪固定批量工具栏、居中删除弹窗，以及支持悬停暂停倒计时、关闭与一键撤销的底部通知条。打包产物为 `clever-inbox-v1.0.2.xpi`；源码清点报告为 `docs/AI_REACHABILITY_REPORT.zh-CN.md`。
## 21. v1.0.3 Addendum / v1.0.3 补充契约

**EN:** v1.0.3 keeps the frozen core contract and adds the Phase 5.17 full-wiring and P0 fix layer. `ThunderbirdAdapter.listAccounts()` tries `accounts.list(false)`, falls back to `list()`, records `getLastAccountReadError()`, and returns an empty list instead of throwing; folder discovery falls back to `account.folders` and `folders.getSubFolders`. `listAvailableAccountsWithDiagnostics()` reads fallback accounts through indexed account keys with zero `emails.toArray()`, and `SyncScopeModal` exposes loading and concrete error states. The Copilot sidebar pins through short content shrink and unpins only on physical wheel, touch, keyboard, or scrollbar gestures; new proposals follow the bottom and `copilot-scroll-to-bottom` restores pinning. `delete_chains` auto-expands truncated 15/20/50/200 preview id lists to the full filtered set and applies in 80-row chunks with progress and full undo; `read_event_chains` accepts `limit: 200` and warns when truncated. `callTextLLM` and `callCopilotLLM` throw immediately on a model-not-found HTTP 400/404/422 with slot and model metadata, error cards show Open Settings and Retry, and failed apply/undo proposals persist `status: "failed"` with a retry card. Global checkpoints include manual overrides, a failed project hydration fuses orphan healing, and `callTextLLM` injects disabled thinking by default. Packaging produces `clever-inbox-v1.0.3.xpi`.

**ZH：** v1.0.3 保持冻结的核心契约，并新增 Phase 5.17 全链路接线与 P0 修复层。`ThunderbirdAdapter.listAccounts()` 先尝试 `accounts.list(false)`，失败回退 `list()`，记录 `getLastAccountReadError()` 并安全返回空列表；文件夹发现回退到 `account.folders` 与 `folders.getSubFolders`。`listAvailableAccountsWithDiagnostics()` 通过账户号索引读取本地兜底账户且零 `emails.toArray()`，同步范围窗口提供加载与具体故障状态。助手侧边栏在内容短暂收缩时保持贴底，仅在真实滚轮、触摸、键盘或滚动条手势时解钉；新提案自动跟随底部，`copilot-scroll-to-bottom` 可恢复贴底。`delete_chains` 将截断的 15/20/50/200 条预览编号自动扩展为完整筛选结果，并按 80 条分片带进度应用且可完整撤销；`read_event_chains` 支持 `limit: 200` 并在截断时输出警告。模型不存在时 HTTP 400/404/422 一次请求即抛错并携带槽位与模型信息，错误卡提供打开设置与一键重试；应用/撤销失败的确认卡持久化为失败状态并带重试卡。全局配置存档包含锁定修改，项目水合失败时熔断孤儿解绑，`callTextLLM` 默认注入禁用思考。打包产物为 `clever-inbox-v1.0.3.xpi`。
## 22. v1.0.4 Addendum / v1.0.4 补充契约

**EN:** v1.0.4 keeps the frozen core contract and adds the Phase 5.18 full-refresh and dynamic-radar layer. `forceRefreshWorkspace()` flushes project, override, and chat persistence, invalidates the email index, re-syncs projects and overrides, reloads radar dismissals, memories, UI prefs, and account dates, rehydrates chat when idle, refreshes the workspace live store, and increments `getWorkspaceRefreshEpoch()`; `TopSyncControls` renders `global-refresh-view-btn` left of Sync Now and calls it with `broadcast: false, source: "manual"`, so it never fetches mail or uses quota. Mutations broadcast `{ type: "ci_workspace_mutated", senderTabId, timestamp }` on `BroadcastChannel("ci_workspace_mutation_bus")` plus a `localStorage` fallback, and remote handlers refresh with `broadcast: false`, so the bus never loops. `HighPriorityRadar` resolves 1-4 responsive columns and at least 2 rows, supports drag-to-grow rows and a 148px reset, and publishes `currentlyDisplayedRadarIds` with the displayed capacity. `propose_email_governance` with `radarScope: "displayed"` locks exactly the visible cards, `radar-scope-toggle-btn` switches scopes with the full `acknowledgeItemIds` / `acknowledgeEmailIds` lists (never truncating a scope above 60 items into the 60-entry preview), and same-mail multi-item exclusions stay precise. The workspace live query pauses during a sync or repair job and reconnects afterward, and batch chain deletion prunes deleted ids from the selection. Packaging produces `clever-inbox-v1.0.4.xpi`; the source inventory is `docs/AI_REACHABILITY_REPORT.zh-CN.md`.

**ZH：** v1.0.4 保持冻结的核心契约，并新增 Phase 5.18 全站刷新与动态雷达层。`forceRefreshWorkspace()` 统一冲刷项目、手动覆盖与对话持久化，失效邮件检索索引，重新同步项目与手动覆盖，重读雷达已读、记忆、界面偏好与账户日期，空闲时重水合对话，刷新工作区实时快照并递增 `getWorkspaceRefreshEpoch()`；`TopSyncControls` 在「立即同步」左侧渲染 `global-refresh-view-btn`，以 `broadcast: false, source: "manual"` 调用，只重读本地数据，不联网、不耗额度。本地变更通过 `BroadcastChannel("ci_workspace_mutation_bus")` 与 `localStorage` 兜底广播 `{ type: "ci_workspace_mutated", senderTabId, timestamp }`，远端处理以 `broadcast: false` 刷新，杜绝无限回环。`HighPriorityRadar` 按宽度自适应 1~4 列、按高度至少 2 行，支持向下拖拽自动增行与 148px 默认高度恢复，并发布 `currentlyDisplayedRadarIds` 与「当前显示」容量。`propose_email_governance` 的 `radarScope: "displayed"` 精准锁定可见卡片，`radar-scope-toggle-btn` 使用完整 `acknowledgeItemIds` / `acknowledgeEmailIds` 切换范围（不会把超过 60 项的范围截断为 60 项预览），同邮件多事项排除保持精准。工作区实时查询在同步或修复跑批期间暂停、结束后自动重连刷新；批量删链后自动从选中集剔除已删编号。打包产物为 `clever-inbox-v1.0.4.xpi`；源码清点为 `docs/AI_REACHABILITY_REPORT.zh-CN.md`。
## 23. v1.0.5 Addendum / v1.0.5 补充契约

**EN:** v1.0.5 keeps the frozen core contract and adds the Phase 5.19 bulk-filter, empty-filter, zero-bloat radar, and checkpoint-file layer. `src/ui/services/serverBulkQueryEngine.ts` resolves whole-library match sets from positive and negative criteria and emits `byRule` / `byAge` / `byType` facets. `hasNarrowingUiFilter()` returns false for a cleared or all-scope filter and causes governance, local cleanup, data repair, and locked edits to reject a `useCurrentFilter` / `filtered` request with `errorCode: "NO_ACTIVE_UI_FILTER"` and write nothing, protecting the whole mailbox. A truncated preview id list plus bulk criteria auto-expands to the full filtered set, and `restoreAllIgnored` / `restoreAllAcknowledged` restore every local ignored message or acknowledged reminder. `search_local_emails` defaults to `limit: 50` (max 200, compact rows above 30, `offset`, facets) and `read_radar` defaults to `limit: 100` (max 300, `offset`, positive/negative filters, facets). Radar acknowledgement is stored on the item row and hydrated by `hydrateRadarAcknowledgedFromDb`; the Home radar offers "Acknowledge >6m (N)" with an 8-second undo toast, and `radarAckDelta` gives scoped undo. `exportCheckpointToJson` / `importCheckpointFromJson` export one checkpoint or the active configuration with all model keys stripped and import with size, format, version, prompt, and rules validation. Packaging produces `clever-inbox-v1.0.5.xpi`; the source inventory is `docs/AI_REACHABILITY_REPORT.zh-CN.md`.

**ZH：** v1.0.5 保持冻结的核心契约，并新增 Phase 5.19 批量筛选、空筛选熔断、零堆积雷达与存档文件层。`src/ui/services/serverBulkQueryEngine.ts` 按正向与反向条件解析全库命中集并输出 `byRule` / `byAge` / `byType` 统计。`hasNarrowingUiFilter()` 对清空或全量范围返回 false，使治理、本地清理、数据修复与锁定修改在 `useCurrentFilter` / `filtered` 请求下以 `errorCode: "NO_ACTIVE_UI_FILTER"` 拒绝且零写入，保护整个邮箱。截断预览编号与批量条件并存时自动扩展为完整筛选集，`restoreAllIgnored` / `restoreAllAcknowledged` 恢复全部本地忽略邮件或已读提醒。`search_local_emails` 默认 `limit: 50`（上限 200，超过 30 行紧凑显示，支持 `offset` 与 `facets`），`read_radar` 默认 `limit: 100`（上限 300，支持 `offset`、正负向筛选与 `facets`）。雷达已读落到条目行并由 `hydrateRadarAcknowledgedFromDb` 水合迁移；首页雷达提供「一键知晓 6 个月前 (N)」与 8 秒撤销条，`radarAckDelta` 提供范围化撤销。`exportCheckpointToJson` / `importCheckpointFromJson` 可导出单份存档或当前配置（剔除所有模型密钥），并按体积、格式、版本、提示词与规则校验导入。打包产物为 `clever-inbox-v1.0.5.xpi`；源码清点报告为 `docs/AI_REACHABILITY_REPORT.zh-CN.md`。

## 24. v1.0.6 Addendum / v1.0.6 补充契约

**EN:** v1.0.6 keeps the frozen core contract and adds the Phase 5.20 sync-coverage and resilience layer. `sync_coverage` (Dexie v13, 26 tables) stores merged covered intervals, and `computeUncoveredSyncWindows` subtracts them with a 120,000 ms overlap so repeat syncs and range expansion only query gaps. `raceWebExtCall` bounds every WebExtension call; a hung `messages.getFull` becomes `needsBodyRefetch: true` and the next sync restores the body. `radarAcknowledged` and manual summary overrides survive rerun, upgrade, and repair, the onboarding step and empty Home guide use static hints with no pre-sync body estimate, the unsynced banner ignores pseudo local folders, and `public/manifest.json` stays pure English ASCII at `1.0.6`. Packaging produces `clever-inbox-v1.0.6.xpi`; the source inventory is `docs/AI_REACHABILITY_REPORT.zh-CN.md`.

**ZH：** v1.0.6 保持冻结的核心契约，并新增 Phase 5.20 同步覆盖与韧性层。`sync_coverage`（Dexie v13，26 张表）保存合并后的覆盖区间，`computeUncoveredSyncWindows` 以 120,000 ms 重叠做差集，使重复同步与范围扩展只查询缺口。`raceWebExtCall` 为所有 WebExtension 调用提供硬超时；挂起的 `messages.getFull` 降级为 `needsBodyRefetch: true`，下次同步补齐正文。`radarAcknowledged` 与手动摘要锁定在重跑、补齐与数据修复中保留；首装步骤与空工作台引导使用静态提示、不做同步前正文估算；未同步横幅排除伪本地文件夹；`public/manifest.json` 保持纯英文 ASCII 且版本 `1.0.6`。打包产物为 `clever-inbox-v1.0.6.xpi`；源码清点为 `docs/AI_REACHABILITY_REPORT.zh-CN.md`。

## 25. v1.0.7 Addendum / v1.0.7 补充契约

**EN:** v1.0.7 keeps the frozen core contract and adds the Phase 5.21 runtime and documentation seal. `SyncScopeControls.tsx` exposes exactly eight sync-scope presets via `SYNC_SCOPE_PRESETS` — `7d`, `1m`, `3m`, `6m`, `1y`, `2y`, `5y`, `10y` — each with a bilingual label key, an `over5y` / `over10y` warning tier, and `formatCoverageLabel` coverage labels. The beginner-first bilingual manuals were rewritten with 100% key parity and no developer jargon, and the repo ships cross-linked `docs/INSTALL_GUIDE.{zh-CN,en-US}.md`, `docs/CONFIGURATION_GUIDE.{zh-CN,en-US}.md`, and `docs/ARCHITECTURE_AND_MAINTENANCE.{zh-CN,en-US}.md` alongside `docs/AI_INTERFACE_SPEC.md` and `docs/AI_REACHABILITY_REPORT.zh-CN.md`. `tests/phase521SyncPresetsAndDocsIntegrity.test.tsx` guards the eight presets, the bilingual doc set, UTF-8 without BOM, zero replacement characters, the absence of dev-harness literals, the 20-tool heading parity, and version consistency. `public/manifest.json` stays pure English ASCII at `1.0.7`. Packaging produces `clever-inbox-v1.0.7.xpi`; the source inventory is `docs/AI_REACHABILITY_REPORT.zh-CN.md`.

**ZH：** v1.0.7 保持冻结的核心契约，并新增 Phase 5.21 运行时与文档封板。`SyncScopeControls.tsx` 通过 `SYNC_SCOPE_PRESETS` 提供恰好八档同步范围预设——`7d`、`1m`、`3m`、`6m`、`1y`、`2y`、`5y`、`10y`——每档含双语标签键、`over5y` / `over10y` 提醒级别与 `formatCoverageLabel` 覆盖标签。纯新手双语手册已重写，中英键值 100% 对齐且零开发者黑话；仓库新增互相链接的 `docs/INSTALL_GUIDE.{zh-CN,en-US}.md`、`docs/CONFIGURATION_GUIDE.{zh-CN,en-US}.md` 与 `docs/ARCHITECTURE_AND_MAINTENANCE.{zh-CN,en-US}.md`，与 `docs/AI_INTERFACE_SPEC.md` 和 `docs/AI_REACHABILITY_REPORT.zh-CN.md` 并存。`tests/phase521SyncPresetsAndDocsIntegrity.test.tsx` 守护八档预设、双语文档集、UTF-8 无 BOM、零替换字符、无开发靶场字面量、20 工具标题对齐与版本一致性。`public/manifest.json` 保持纯英文 ASCII 且版本 `1.0.7`。打包产物为 `clever-inbox-v1.0.7.xpi`；源码清点报告为 `docs/AI_REACHABILITY_REPORT.zh-CN.md`。
## 26. v1.1.0 Addendum / v1.1.0 补充契约

**EN:** v1.1.0 is the first official public release (Phase 5.22). It keeps the frozen core contract and adds a self-hosted release and documentation portal at `https://clever-inbox.mymemosync.com` with a 100% browser-local DeepSeek key configuration generator, plus an open-source repository at `https://github.com/Boriszhao5033/clever-inbox`. `public/manifest.json` stays pure visible ASCII at version `1.1.0` and gains `browser_specific_settings.gecko.update_url = "https://clever-inbox.mymemosync.com/downloads/updates.json"` for Thunderbird self-hosted auto-update while keeping `gecko.id = "clever-inbox@local.extension"`. `scripts/package-xpi.mjs` is a dual-channel pipeline: the default `selfhosted` channel validates and keeps `update_url` and emits `clever-inbox-v1.1.0.xpi`, while `--channel=atn` clones the parsed manifest in packaging memory only, strips `update_url`, and emits `clever-inbox-v1.1.0-atn.xpi` without mutating `public/manifest.json` or `dist/manifest.json`. `tests/phase5Packaging.test.ts` guards both channels.

**ZH：** v1.1.0 为首个正式公开发布版（Phase 5.22）。它保持冻结的核心契约，并新增位于 `https://clever-inbox.mymemosync.com` 的自托管发布与文档门户（内置 100% 浏览器本地 DeepSeek 密钥配置文件生成器），开源仓库为 `https://github.com/Boriszhao5033/clever-inbox`。`public/manifest.json` 保持纯可见 ASCII 且版本 `1.1.0`，并新增 `browser_specific_settings.gecko.update_url = "https://clever-inbox.mymemosync.com/downloads/updates.json"` 以支持 Thunderbird 自托管自动更新，同时保持 `gecko.id = "clever-inbox@local.extension"` 不变。`scripts/package-xpi.mjs` 为双渠道流水线：默认 `selfhosted` 渠道校验并保留 `update_url`，产出 `clever-inbox-v1.1.0.xpi`；`--channel=atn` 渠道仅在打包内存中克隆解析后的清单并剥离 `update_url`，产出 `clever-inbox-v1.1.0-atn.xpi`，且不修改 `public/manifest.json` 或 `dist/manifest.json`。`tests/phase5Packaging.test.ts` 守护两条渠道。
