# Clever Inbox (智件箱)

[简体中文](./README.zh-CN.md) | [UI Contract](./UI_CONTRACT.md)

## Overview

**Clever Inbox (智件箱)** is a local-first, zero-server, BYOK (Bring Your Own Key), schema-driven AI email intelligence engine. It ships the complete **Sharp Minimal** React + Tailwind workspace UI, the global Copilot, and a **Thunderbird 128+ Manifest V3** extension packaged as a local `.xpi`. The UI runs against a built-in `MockAdapter` for an offline browser demo and switches to the real Thunderbird adapter automatically inside the extension.

Every email is fetched, cleaned, classified, and extracted on the local machine. Model requests go directly from the local runtime to the OpenAI-compatible endpoints configured by the user. There is no backend service, no telemetry pipeline, and no cloud database.

## Workspace & Copilot Capabilities

- **Home** — Radar, Briefing, Split-View, and Manual Lock keep the highest-signal items in view while you triage.
- **Projects** — a chronological Timeline plus an AI Comparison Table for side-by-side decision support.
- **Rules** — form-based rule editing with a 10-snapshot rollback ring buffer, so every change is reversible.
- **Data Center** — five secret-free exports and a complete workspace `.json` backup.
- **Key Management** — write-only 8-slot BYOK storage; saved keys are never displayed back to the UI.
- **Global Copilot Sidebar** — scoped memory notepad, Undo toast, `ToolConfirmCard` for risky actions, and a 5-call circuit breaker.

## Quickstart: Browser Offline Demo Mode

```bash
npm install
npm run dev
```

Open `http://localhost:5173/dashboard.html`. The built-in `MockAdapter` and offline Demo Responder work immediately: no API keys, no network calls, and no Thunderbird required. To try live models, open **Settings** and add your own keys through the write-only BYOK slot manager.

## Thunderbird 128+ `.xpi` Packaging & Installation

```bash
npm run package:xpi
```

This builds `dist/` and writes `clever-inbox-v0.1.1.xpi` to the project root. Install it in Thunderbird:

1. Open **Add-ons and Themes**.
2. Open the gear menu and choose **Install Add-on From File...**.
3. Select `clever-inbox-v0.1.1.xpi`.
4. Click the toolbar button **Clever Inbox (智件箱)** to open `dashboard.html`.

Inside Thunderbird the UI uses the real `ThunderbirdAdapter`; in a normal browser it falls back to the offline demo adapter.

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
npm run typecheck
npm test
npm run build
npm run package:xpi
npm run smoke
```

- `npm run typecheck` enforces strict TypeScript with zero errors.
- `npm test` runs the full Vitest suite, including the Phase 5 `.xpi` packaging checks and mocked end-to-end runner coverage.
- `npm run build` emits a clean MV3 `dist/` directory.
- `npm run package:xpi` builds and writes the installable `clever-inbox-v0.1.1.xpi` to the project root.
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
