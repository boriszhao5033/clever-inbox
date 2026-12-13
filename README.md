# Clever Inbox

[English](./README.md) | [简体中文](./README.zh-CN.md) | [Install Guide](./docs/INSTALL_GUIDE.en-US.md) | [Configuration Guide](./docs/CONFIGURATION_GUIDE.en-US.md) | [User Manual](./src/docs/MANUAL.en-US.md) | [Architecture & Maintenance](./docs/ARCHITECTURE_AND_MAINTENANCE.en-US.md) | [AI Interface Spec](./docs/AI_INTERFACE_SPEC.md) | [Official Website](https://clever-inbox.mymemosync.com) | [GitHub Releases](https://github.com/Boriszhao5033/clever-inbox/releases)

![Version](https://img.shields.io/badge/version-v1.1.0-4C6FFF) ![Runtime](https://img.shields.io/badge/runtime-Thunderbird%20128%2B%20Manifest%20V3-0F766E) ![Mode](https://img.shields.io/badge/mode-Local--First-111827) ![Keys](https://img.shields.io/badge/keys-BYOK-7C3AED) ![Safety](https://img.shields.io/badge/mail%20safety-100%25%20Read--Only-059669)

> **The AI-native mail governance workspace for Thunderbird 128+.** Local-first, bring-your-own-key, 100% physically read-only on your original mail, and every feature reachable through natural language.

## What is Clever Inbox

**Clever Inbox (智件箱)** is a smart mail governance extension that runs entirely inside your Thunderbird 128+ client. It is built on three uncompromising principles:

- **Local-first.** Every cleaned mail body, extracted field, event chain, and preference is stored only in your own browser/extension IndexedDB. There is **no third-party relay backend**.
- **Bring Your Own Key (BYOK).** The only network requests are made directly from your machine to the OpenAI-compatible model endpoint you choose. Keys are stored locally and can never be read back from the UI.
- **100% read-only mail safety.** The extension requests only read permissions. It physically never calls any delete, move, update, compose, or send API, so your original mailbox cannot be altered by accident.

Everything else follows from those three principles: deterministic HTML cleaning, two-stage micro-batch AI extraction, streaming briefings, a high-priority radar, event chains, project comparison tables, and a 20-tool global assistant that can drive the whole workspace through conversation.

## Core Capabilities Matrix

| Area | What you get |
| --- | --- |
| **Two-stage micro-batch extraction** | Deterministic HTML dehydration, an OTP fast lane, light/heavy bucketed micro-batch screening and deep extraction, plus fact-anchor verification against the original text. |
| **Streaming daily briefing** | Real-time SSE briefing that renders the first insight in about 1.5 seconds and streams section by section. |
| **High-priority deadline radar** | Responsive 1–4 column layout, drag-to-grow rows, and a one-click “Acknowledge >6m (N)” action that clears stale reminders in place without piling up records. |
| **Automatic event chains** | Chronological chain tracking with anti-revival suppression memory and a sticky batch-management toolbar. |
| **Project comparison tables** | Multi-dimensional comparison views with incremental patching and per-cell lock protection. |
| **20-tool global assistant** | 7 read-only retrieval tools plus 13 propose-then-confirm tools, an empty-filter circuit breaker, sharded execution above 50 items, one-click undo, and conversation-level reverse rollback. |
| **Layout-preserving translation** | Bilingual / translated views that keep the original HTML layout intact, cached locally. |
| **Flexible sync scope** | Eight presets (`7d` – `10y`), `sync_coverage` interval-gap incremental backfill, four-stage local cache governance, and secret-free `.json` configuration checkpoints for sharing and migration. |
| **Layered data audit & repair** | Smart layered verification and repair of historical extraction results plus one-click orphan/dirty tag cleanup. |

## Verified Benchmarks & Cost

These are real measurements from the reference build, not estimates.

### Sync and cleaning throughput

| Scenario | Measured result |
| --- | --- |
| Fresh IMAP fetch + two-stage AI cleaning of **1,000 real emails** | **1 min 50 s** |
| Full local re-clean of **3,501 real dirty emails** | **6 min 01 s** (**~580 emails/min**, stable linear throughput) |
| Daily “Today’s Briefing” generation | **~1.5 s** to first streamed token |

### Token efficiency and `deepseek-flash` off-peak cost

| Metric | Measured result |
| --- | --- |
| Cleaning **2,043 real emails** | **181,928 Tokens** total (**~89 Tokens/email** average) |
| Cost for 2,043 emails, off-peak | **~¥0.23 CNY (~$0.035 USD)** |
| Normalized cost per 1,000 emails | **~¥0.11 – ¥0.16 CNY** |
| Cost for 2,043 emails during weekday peak | **~¥0.47 CNY** |

The recommended model is **`deepseek-flash`**: a 1M-token context window, native tool calling (Function Calling), structured JSON output, and image understanding, paired with the app’s explicit thinking-off mode for zero redundant reasoning. DeepSeek’s official off-peak rates apply outside Beijing-time weekday `09:00–12:00` and `14:00–18:00`, and all day on weekends and public holidays:

| Token type | Off-peak rate |
| --- | --- |
| Cached input | **¥0.02 / 1M Tokens** (**$0.003 / 1M**) |
| Uncached input | **¥1.00 / 1M Tokens** (**$0.15 / 1M**) |
| Output | **¥4.00 / 1M Tokens** (**$0.60 / 1M**) |

> In plain terms: a full clean of ~2,000 real emails costs about the price of a cup of coffee’s loose change, and **every 1,000 emails costs roughly ¥0.11–0.16** during off-peak hours.

## 3-Step Quick Start

1. **Install the extension.** Get the latest build from the [official website](https://clever-inbox.mymemosync.com) or [GitHub Releases](https://github.com/Boriszhao5033/clever-inbox/releases). Download `clever-inbox-v1.1.0.xpi`, open Thunderbird → `Tools → Add-ons and Themes` → gear ⚙️ → **Install Add-on From File…**, and click **Add**. Full steps are in the [Install Guide](./docs/INSTALL_GUIDE.en-US.md).
2. **Connect your AI service.** In the first-run wizard, pick your interface language, paste your API key and base URL, then click **Save & Test Connection**. The primary model is reused for all 10 task slots by default.
3. **Choose a sync scope and start.** Select your mailbox and a recent time span (start with `7d` or `1m`), then click **Start Sync & Organize** — or **Skip, Enter Workspace First** to explore before syncing.

## Documentation Index

| Document | Purpose |
| --- | --- |
| [Install Guide](./docs/INSTALL_GUIDE.en-US.md) | Environment requirements, `.xpi` installation, permission transparency, lossless upgrades, migration, and isolated test profiles. |
| [Configuration Guide](./docs/CONFIGURATION_GUIDE.en-US.md) | First-run wizard, key management, 10 model slots, sync scope, prompt stages, usage guard, and the two required appendices (Thunderbird + mail accounts, DeepSeek key). |
| [Built-in User Manual](./src/docs/MANUAL.en-US.md) | Day-to-day workflows, cost control, and recovery steps, readable inside the app. |
| [Architecture & Maintenance](./docs/ARCHITECTURE_AND_MAINTENANCE.en-US.md) | Long-term architecture, module boundaries, and maintainer playbook. |
| [AI Interface Spec](./docs/AI_INTERFACE_SPEC.md) | Authoritative contract for the 20 Copilot tools, data entities, pipeline prompts, and export bundles. |
| [AI Reachability & Safety Report](./docs/AI_REACHABILITY_REPORT.zh-CN.md) | Full source-tree reachability audit and the AI safety boundary report. |

## Build from Source

### Requirements

- **Node.js 20+** and **npm**
- **Thunderbird 128.0 ESR+** for manual install verification
- Windows, macOS, or Linux — no external database, Python, or backend service is required

### Commands

```bash
npm install          # install dependencies
npm run dev          # local offline demo workspace (Vite)
npm run typecheck    # strict TypeScript, zero errors
npm test             # full Vitest suite, including packaging gates
npm run build        # emit a clean MV3 dist/ directory
npm run package:xpi  # build and write clever-inbox-v1.1.0.xpi to the project root
```

`npm run package:xpi` produces a **zero-dev-residue** `clever-inbox-v1.1.0.xpi`. The packaged bundle contains no test harness, no local fixtures, and no development proxy material.

`npm run build:site` compiles the standalone portal into `site-dist/` (physically isolated from the extension `dist/`) and emits `updates.json`, `_headers`, `SHA256SUMS.txt` and byte-identical XPI copies whose SHA-256 is compiled into the portal bundle.

### Source tree at a glance (v1.1.0)

```text
clever-inbox/
├── public/
│   └── manifest.json                # Thunderbird MV3 manifest (v1.1.0, gecko.id kept stable)
├── docs/
│   ├── AI_INTERFACE_SPEC.md         # Authoritative AI contract
│   ├── AI_REACHABILITY_REPORT.zh-CN.md
│   ├── INSTALL_GUIDE.*.md
│   ├── CONFIGURATION_GUIDE.*.md
│   └── ARCHITECTURE_AND_MAINTENANCE.*.md
├── site/                            # Standalone bilingual release portal (isolated from dist/)
├── .github/workflows/
│   ├── ci.yml                       # Typecheck, tests and site-build quality gate
│   └── release.yml                  # Tag-driven GitHub Release with dual-channel XPI
├── scripts/
│   ├── build-site.mjs               # Builds site-dist/, updates.json, _headers and SHA256SUMS.txt
│   └── package-xpi.mjs              # Builds clever-inbox-v1.1.0.xpi
├── vite.site.config.ts              # Site-only Vite config writing to the isolated site-dist/
├── src/
│   ├── background/                  # MV3 entry, store + adapter + engine binding
│   ├── core/                        # Cleaner, engine facade, LLM client, extraction, exports
│   ├── docs/                        # Built-in bilingual manuals
│   ├── i18n/                        # Core dictionaries + UI copy (zh-CN / en-US)
│   ├── types/                       # Config, email, adapter, and i18n contracts
│   └── ui/                          # React workspace, pages, services, state, copilot
└── tests/                           # Vitest: core, pipeline, UI, copilot, packaging, release site
```

### Version milestones

| Version | Milestone |
| --- | --- |
| v1.0.0 | SSE streaming briefings, three-stage finalization, atomic mid-stream abort. |
| v1.0.2 | Domain-checked Copilot proposals, orphan self-heal, incremental table patches, Dexie v12. |
| v1.0.4 | Cross-tab refresh bus, dynamic multi-row radar, scoped acknowledgement. |
| v1.0.5 | Server-side bulk filter engine, empty-filter circuit breaker, checkpoint file I/O. |
| v1.0.6 | `sync_coverage` gap backfill, hard call timeouts, body-refetch degradation/upgrade. |
| v1.0.7 | Eight-tier sync presets, sealed bilingual documentation portal, and a single polished `clever-inbox-v1.0.7.xpi`. |
| **v1.1.0** | **Bilingual official release portal at clever-inbox.mymemosync.com, a purely local key generator, Thunderbird self-hosted auto-update, and a dual-channel packaging pipeline.** |

## Non-Negotiable Guarantees

1. **Original mail is never modified.** The extension never calls `messages.delete`, `messages.move`, `messages.update`, `compose`, or `messages.send`. All cleanup is limited to local storage.
2. **Secrets stay local and write-only.** Keys live in the local secrets table and are masked after saving; they never appear in exports, checkpoints, reports, or prompts.
3. **Untrusted mail never silently writes.** Every state-changing assistant tool is propose-then-confirm, with undo and conversation rollback.
4. **No relay backend.** Model traffic goes directly from your machine to the endpoint you configure; localhost and 127.0.0.1 are supported for private deployments.

For the full contract, read the [AI Interface Spec](./docs/AI_INTERFACE_SPEC.md) and the [Architecture & Maintenance guide](./docs/ARCHITECTURE_AND_MAINTENANCE.en-US.md).