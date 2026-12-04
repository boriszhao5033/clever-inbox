# AGENTS.md

Clever Inbox / 智件箱 core engineering rules.

1. **Module division / 模块划分原则**：按模块职责与内聚性自然划分文件，不设硬性行数上限。严禁为了凑行数强行拆碎高内聚模块，同时避免出现多职责强耦合的上帝文件。
2. **Original mail safety red line / 原邮件绝对安全红线**：全链路严禁调用 `messenger.messages.delete` / `messages.move` 等任何修改原邮箱的 API；所有清理仅限插件本地存储。
3. **Core contract compatibility / 核心契约兼容**：保持 `src/core/` 核心状态机与公开类型契约兼容，不得擅自破坏现有导出与行为。
4. **Types and UI copy red lines / 类型与 UI 文案红线**：零 `any`、零 `@ts-ignore` / `@ts-expect-error`；`src/ui/` 访问核心、适配器、类型与 i18n 统一经由 `src/index.ts`；中英双语齐全，UI 文案严禁暴露 `Tier 1/2`、`Tombstone`、`IndexedDB`、`MIME`、`JSON`、`Schema` 等开发者术语。
