# Clever Inbox (智件箱)

[简体中文](./README.zh-CN.md) | [UI Contract](./UI_CONTRACT.md)

## Overview

**Clever Inbox (智件箱)** is a local-first, zero-server, BYOK (Bring Your Own Key), schema-driven AI email intelligence core. It targets **Thunderbird 128+** and ships as a **Manifest V3** extension. This milestone contains only the frozen TypeScript core: there is no frontend UI framework and no `src/ui/` implementation. The final artifact is a local Thunderbird `.xpi` package built from `dist/`.

Every email is fetched, cleaned, classified, and extracted on the local machine. Model requests go directly from the local runtime to the OpenAI-compatible endpoints configured by the user. There is no backend service, no telemetry pipeline, and no cloud database.

## Non-Negotiable Architectural Guarantees

1. **Physical secret isolation across 8 model slots** — API keys and base URLs live exclusively in the IndexedDB `secrets` table. They never appear in `rules_config.json`, external AI export packs, configuration snapshots, logs, or any of the five export formats. The eight isolated slots are `tier1`, `tier2`, `tier3`, `vision`, `table_organize`, `rule_plan`, `config_optimize`, and `chat`. Non-primary slots may delegate credentials to `tier1` through `usePrimarySlot`.
2. **Deterministic HTML cleaner with a `[LINK_n]` map** — `cleanEmail` converts HTML to compact Markdown with a deterministic pipeline, replaces every URL with a stable `LINK_n` token, and keeps the token-to-URL mapping in a separate `linkMap`. Models never receive the original noisy HTML, and links are restored only after extraction.
3. **Hard-fact `exact_verify` substring verifier** — Fields marked `exact_verify` are normalized (case and whitespace/separator differences removed) and checked as substrings of `rawPlainText`. The verifier returns `verified`, `mismatch`, or `skipped`; mismatched or unsupported values are never silently trusted.
4. **Prompt-injection random delimiters** — Every untrusted email body is wrapped in freshly generated delimiters such as `<<<UNTRUSTED_EMAIL_<random>>> ... <<<END_UNTRUSTED_EMAIL_<random>>>`, together with an explicit instruction that content inside the block is data, never instructions. The random token is not reused across calls.
5. **Anti-spam `override_spam` whitelist** — Tier 1 may classify an email as pure spam, but an enabled rule with `override_spam: true` can force its matched events through the pipeline and into extraction. Legitimate high-value mail is not discarded because of an aggressive spam verdict.
6. **10-snapshot configuration rollback** — Every applied patch first snapshots the active `RulesConfig` into `config_history`. The store retains at most `MAX_CONFIG_SNAPSHOTS = 10` snapshots in a rolling ring buffer, and `store.rollbackToSnapshot(snapshotId)` restores any retained snapshot atomically.
7. **5-mode secret-free exporter** — `exportData` supports `cleaned_md`, `ai_processed_md`, `ai_processed_json`, `report_md`, and `llm_knowledge_bundle`. The exporter reads emails, items, reports, and configuration only; it is structurally forbidden from reading the `secrets` table and always restores URLs from `linkMap`.

## Frozen API

`createCoreEngine(deps)` returns a frozen `CoreEngineAPI` with exactly six state-changing commands. Future UI code must not mutate core state through any other path.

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

Bulk maintenance is exposed separately as `store.purgeByFilter(filter)`, returning `{ deletedEmails, deletedItems }`. Read-only UI data comes from `createCoreQueries(store)`, which returns `CoreReadQueries` (`getConfig`, `listSnapshots`, `listMaskedSlots`, `listEmails`, `listItems`, `listReports`, `previewPatch`, `buildAIPack`). Exact signatures, secret-slot helpers, and the i18n key table are documented in [UI_CONTRACT.md](./UI_CONTRACT.md).

## i18n Extension Guide

Two locale settings are intentionally independent:

- **`global.ui_locale`** controls the language of UI copy and all structured notices emitted by the core (`noticeKey`, `labelKey`, `errorKey`).
- **`global.output_language`** controls the language the AI model is asked to use for extracted summaries and generated reports. Changing the UI language must not silently change report language, and vice versa.

The core never hardcodes display strings. It stores `I18nKey` values and resolves them through `t(locale, key, params)`. Built-in locales are `en-US` and `zh-CN`. Register a new locale with a partial dictionary; missing keys automatically fall back to `en-US`:

```ts
import { registerLocale, t } from "./src/index";

registerLocale("fr-FR", {
  "app.name": "Boîte intelligente",
  "app.description": "Moteur local d'intelligence des e-mails",
});

t("fr-FR", "app.name");        // "Boîte intelligente"
t("fr-FR", "verify.verified"); // falls back to the en-US string
```

`resolveLocale` also canonicalizes common tags (for example `zh-cn` to `zh-CN`) and falls back from a full tag to the same language, then to `en-US`.

## Verification and CLI Smoke Testing

Install dependencies once, then run the gates:

```bash
npm install
npm test
npx tsc --noEmit
npm run build
npm run smoke
```

- `npm test` runs the full Vitest suite, including mocked end-to-end runner coverage.
- `npx tsc --noEmit` enforces strict TypeScript with zero errors.
- `npm run build` emits a clean MV3 `dist/` directory that can be zipped directly as a local Thunderbird `.xpi` extension.
- `npm run smoke` runs the CLI smoke test with the `MockAdapter` and an offline mock LLM responder by default. No network access and no API key are required.

For live BYOK smoke testing against an OpenAI-compatible endpoint, pass credentials through environment variables:

```bash
API_KEY=sk-... BASE_URL=https://api.openai.com/v1 MODEL=gpt-4o-mini npm run smoke
```

PowerShell:

```powershell
$env:API_KEY="sk-..."; $env:BASE_URL="https://api.openai.com/v1"; $env:MODEL="gpt-4o-mini"; npm run smoke
```

`BASE_URL` defaults to `https://api.openai.com/v1` and `MODEL` defaults to `gpt-4o-mini`; the smoke test switches to live mode only when `API_KEY` is non-empty. Keys are read from the environment for that process and are never written into configuration, snapshots, exports, or logs.
