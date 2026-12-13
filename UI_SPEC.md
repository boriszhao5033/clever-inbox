# Clever Inbox (智件箱) — Frontend & AI Copilot Specification (`UI_SPEC.md`)

> **Prerequisite / 前置契约**：严格遵循已生成的 `UI_CONTRACT.md`。`src/core/` 已封箱冻结，前端不得破坏或绕过其 6 命令黑盒契约。  
> **Workflow / 协作分工**：首轮视觉令牌、基础组件与布局由 **Gemini 4 Carbon** 定调；后续页面逻辑、表单联动与单测由 **DeepSeek V4.1 Flash** 子代理按模块填充。

---

## 1. Visual Design System & Product Philosophy / 视觉规范与产品红线

1. **Sharp, Serious Editorial Workspace (Zero "AI Slop") / 锐利正经的工具感（去 AI 味）**：
   - **Minimal Border Radius / 极小圆角**：Global radius strictly `0px` to `4px` (`rounded-none` for panes/tables, `rounded-sm` / `2px–4px` max for buttons, inputs, badges). NEVER use large rounded cards (`rounded-xl`/`rounded-2xl`), glassmorphism, heavy drop shadows, or decorative gradients.
   - **Hairline Borders / 细实线分层**：Use `1px solid` hairline borders (`border-neutral-200` / `dark:border-neutral-800`) and crisp typography spacing to separate zones. Support Light & Dark themes.
   - **Neutral Base, AI-Owned Color / 黑白灰底座，配色交权给 AI**：The platform itself stays monochrome. All tag names, tag colors (`Rule.color`), and priority visuals are driven by user/AI configuration. Only semantic status indicators use fixed colors: `✓ Verified` (emerald), `⚠ Mismatch` (red), `Urgent DDL` (amber/red).
2. **Zero Tech Jargon / 零专业术语外露**：
   - UI copy MUST NEVER expose `JSON`, `Schema`, `Tier 1/2/3`, `IndexedDB`, `Patch`, `Cron`, or `Adapter`. Use plain language via `src/i18n/` (`zh-CN` & `en-US`, extensible).
   - Exception: "Token" estimation is allowed ONLY in the One-Click History Organizer cost preview dialog, paired with plain-language explanation.
3. **Human-in-the-Loop Data Safety / 人工硬兜底**：
   - Never assume the user's BYOK model is frontier-grade. Manual editing of tags, priorities, extracted fields, and project membership MUST always be available (collapsed by default to keep UI clean).
   - Any manually edited item sets `item.ext.user_locked = true`; `rerunAI` MUST respect this flag in UI/merge logic and never overwrite human-corrected fields.
4. **Outlook-Style Resizable & Collapsible Panes / 类 Outlook 自由分栏**：
   - Every vertical pane divider (Left Nav | List Pane | Main Workspace | Right AI Copilot) MUST support smooth mouse drag-to-resize and 1-click collapse/expand, persisting widths in `localStorage`.

---

## 2. Tech Stack & Directory Additions / 前端技术栈与目录扩展

- **UI Stack**: React 18+, Tailwind CSS, `lucide-react`, `react-markdown` (for rendering Tier 3 reports & built-in manuals), `dexie-react-hooks` (`useLiveQuery`).
- **Build Target**: Vite builds `dashboard.html` into `dist/` alongside existing `background.js` and `manifest.json` (Thunderbird `.xpi` ready). In `npm run dev`, automatically boot with `MockAdapter` so full UI development runs in a standard browser tab.
- **Directory Structure (New Files Only — DO NOT alter `src/core/` core logic)**:

    src/
    ├── docs/
    │   ├── MANUAL.zh-CN.md             # Built-in user manual (readable by both user & AI)
    │   └── MANUAL.en-US.md             # Built-in English user manual
    └── ui/
        ├── main.tsx
        ├── App.tsx                     # Resizable 3-pane shell + 5-page router + Global AI Sidebar
        ├── state/
        │   ├── uiStore.ts              # Pane widths, theme, active page, ViewportContext
        │   ├── memoryStore.ts          # Local AI Long-Term Memory Notepad (IndexedDB / localStorage)
        │   ├── chatStore.ts            # Multi-session Kilo-style chat tabs & context compression
        │   └── projectStore.ts         # Project Tracking definitions & AI-generated table schemas
        ├── copilot/
        │   ├── CopilotSidebar.tsx      # Single global right-hand AI window (multi-session + compress)
        │   ├── MemoryNotepadModal.tsx  # Transparent user-editable AI memory notepad
        │   ├── ToolConfirmCard.tsx     # Inline confirmation card (Apply / Undo) for AI actions
        │   └── copilotTools.ts         # Tool bridge: rules, tags/colors, reports, tables, memory, manual
        ├── components/
        │   ├── ResizablePane.tsx       # Drag-handle + collapse wrapper
        │   ├── TagBadgeGroup.tsx       # Shows top 2-3 tags by priority/habit, collapses rest to "+N"
        │   ├── VerifiedFieldPill.tsx   # Emerald verified copyable pill / Red mismatch warning
        │   ├── ManualOverrideDrawer.tsx# Collapsed manual editor for tags/priority/fields (user_locked)
        │   ├── OnboardingWizard.tsx    # 3-step zero-state guide + One-Click History Organizer w/ estimator
        │   └── KeyFileDropzone.tsx     # Export blank keys template -> local edit -> drag-drop import
        └── pages/
            ├── HomePage.tsx            # Inbox + Today's Report + High-Priority Widget + 50/50 Detail
            ├── RulesPage.tsx           # Manual filter + Manual rule/tag CRUD (collapsed forms)
            ├── ProjectsPage.tsx        # Project Tracking: Timeline vs AI Comparison Table
            ├── DataCenterPage.tsx      # History stats, 5 AI-friendly exports, Archive & Purge
            └── SettingsPage.tsx        # 8-slot model config (soft warnings), i18n, cache rerun

---

## 3. Global Single-Entry AI Copilot & Memory Architecture / 全局唯一 AI 侧边栏与长期记忆

### 3.1 Single Right-Hand Copilot (`CopilotSidebar.tsx`)
- **One Window Everywhere**: The exact same collapsible, resizable right-hand panel persists across all 5 pages. Do NOT build separate AI prompt boxes inside RulesPage, HomePage, or ProjectsPage.
- **Multi-Session & Context Compression (Kilo-style)**:
  - Top bar supports creating new task tabs (e.g., "Setup Rental Tracking", "Exam Schedule"), switching/deleting sessions, and a 1-click **"Compress Context"** button (summarizes older turns via `config_optimize` or `chat` slot to free context).
- **Live `ViewportContext` Injection**: Every message automatically attaches a compact JSON snapshot (~100 tokens) of what the user is currently looking at: `current_page`, `active_account`, `selected_email_id`, `active_project_id`, `active_filters`.
- **Tool Execution & Safety**: The chat AI invokes tools (`propose_rule_patch`, `generate_custom_report`, `organize_project_table`, `write_memory`, `read_memory`, `read_manual`, `propose_purge`). Any state-mutating tool renders an inline `ToolConfirmCard` requiring 1-click user approval (with Undo/Rollback).

### 3.2 Local Long-Term Memory Notepad (`memoryStore.ts`)
- Stored locally as transparent, user-editable Markdown notes: `{ id, title, content, scope, pinned, updatedAt }`.
- **Scopes**: `"global"` | `"project:<id>"` | `"rule:<id>"` | `"chat_only"`.
- **Selective Token-Safe Reading**:
  - Chat AI receives ONLY the index of all note titles + `pinned` contents; calls `read_memory(id)` on demand.
  - Background email/report calls inject ONLY `global` (capped < 300 chars) + matching `rule:<id>` or `project:<id>` notes.
- Clicking "Less like this" / "Prioritize" on any email writes directly to a `global` memory note so users can inspect or delete it anytime.

---

## 4. Five Core Pages Specification / 五大页面详细规范

### 4.1 Home Page (`HomePage.tsx`)
- **High-Priority Radar Widget**: Pinned compact box showing top-priority items (verified OTPs, assignment query IDs with 1-click copy, imminent DDLs, direct jump to original email).
- **Today's Report Panel**:
  - Configurable in Settings: auto-generate on startup OR manual trigger.
  - **3-State Fallback**: Today's report exists -> show it; No report today -> show previous report with subtle banner ("Showing last report · Refresh"); No history at all -> render `OnboardingWizard`.
- **Multi-Account Inbox List**:
  - Account switcher tabs (All / School / Gmail / 163).
  - View toggle: **AI Cleaned View** (extracted title, top 2–3 tags + `+N` overflow, 1-sentence reason) vs **Original Mail View**.
  - Direct button on every row to jump to original Thunderbird email (`openInClient`).
  - Ignored emails setting: toggle between **Collapsed at bottom** or **Completely hidden**.
- **Email Detail Split View (50/50 Resizable)**:
  - **Left Pane**: Cleaned email content (with toggle for raw view / open in Thunderbird).
  - **Right Top**: AI summary, verified/mismatch field pills, matched rules, and collapsed `ManualOverrideDrawer` (edit tags, priority, ignore status, field values -> sets `user_locked`).
  - **Right Bottom (Related Sub-List)**: Defaults to **same sender/contact** history; dropdown switches to **same matched rule**.

### 4.2 Rules & Filters Page (`RulesPage.tsx`)
- **Manual Filtering**: Filter emails by keyword, sender, account, or tag without calling AI.
- **Manual Rule & Tag Manager**: Form-based CRUD for rules, tag names, tag colors, `override_spam`, `exact_verify` checkboxes, and preset template imports. No raw JSON exposed (all AI-driven rule changes happen via the right-hand Copilot + Diff confirmation card).

### 4.3 Project Tracking Page (`ProjectsPage.tsx`)
- **Project-Centric Workspace**: Left sub-list of user projects (e.g., "Kingsford Rental", "2027 Internships", "COMP2521").
- **Dual View Toggle**:
  1. **Project Timeline**: Chronological feed of emails linked to this project.
  2. **AI Comparison Table**: Dynamic table whose columns, sorting, and highlights are generated/updated by the right-hand AI Copilot (using `table_organize` slot).
- **Lightweight Manual Fallback** (collapsed "Manual Adjust" bar): Add/remove emails from project, click-to-edit a cell if a weak model made an error, hide/reorder columns, or jump to Rules & Filters for manual screening.

### 4.4 Data Export & Lifecycle Center (`DataCenterPage.tsx`)
- **Storage Overview**: Total cached emails, extracted items, reports, and approximate local size.
- **5 AI-Friendly Export Cards**: Highlight **"External AI Knowledge Bundle (.md)"** (`llm_knowledge_bundle`), plus `cleaned_md`, `ai_processed_md`, `ai_processed_json`, and `report_md`. Includes time/account/tag/sender slice filters.
- **Lifecycle & Shrinking (User Choice)**:
  - Simple cleanup presets (e.g., "Remind to archive low-priority promos older than 30/90 days") or AI-assisted cleanup via Copilot.
  - **Archive & Purge**: Export selected historical range as a downloadable bundle for the user to compress locally, then purge local cache after confirmation.

### 4.5 Settings Page (`SettingsPage.tsx`)
- **8-Slot Task Model Mapping**:
  - Mail Pipeline: Fast Screening (`tier1`), Deep Extraction (`tier2`), Executive Report (`tier3`), Image Reading (`vision`).
  - Copilot & Workspace: Table Organization (`table_organize`), Rule Planning (`rule_plan`), Config Optimization (`config_optimize`), Sidebar Chat (`chat`).
  - Includes a **"Use Primary Model for All"** simple-mode switch.
  - **Soft Warning, Never Blocking**: If a task selects a model without a configured API key, show a clear inline warning badge on that row, but NEVER block saving or applying other configured slots.
- **Local Key File Workflow (`KeyFileDropzone.tsx`)**: Button to download blank `clever-inbox.keys.json` template -> user fills keys in local notepad -> drag-and-drop to load into `secrets` table (plus masked manual input fallback).
- **General Preferences**: UI language (`zh-CN` / `en-US`), AI output language, timezone, startup auto-report toggle, ignored emails display mode, blocked senders tag input, and **"Rerun Local Cache (Last N Days)"** tool.

---

## 5. Zero-State Onboarding & One-Click History Organizer / 首次启动引导与一键历史整理

When local DB has 0 emails and 0 reports, show `OnboardingWizard.tsx`:
1. **Step 1 — Connect Your AI**: Guide user through Key File dropzone or quick API key entry + "Test Connection".
2. **Step 2 — Built-in Manual**: Point to the top-right Manual button (`MANUAL.zh-CN.md` / `MANUAL.en-US.md`) and remind user that the right-hand AI can read the manual to answer any setup question.
3. **Step 3 — One-Click History Organize (Zero-Cost Estimator First)**:
   - User picks time range (`7 Days` / `30 Days` / `3 Months` / `1 Year` / `All`).
   - Clicking **"Estimate Cost"** runs local deterministic fetch + clean ONLY (zero AI spend), counts exact emails and cleaned characters, calculates an estimated Token range for screening + extraction, and shows a confirmation dialog before starting the AI pipeline.

---

## 6. Phased UI Execution Plan / 前端分阶段执行计划

Execute strictly one phase at a time. Run `npx tsc --noEmit`, `npm test`, and `npm run build` after each phase and wait for user confirmation before proceeding.

### Phase 4A: UI Scaffold, Design System, Resizable Shell, Settings & Onboarding
- Install React, Tailwind, `lucide-react`, `react-markdown`, `dexie-react-hooks`; configure Vite to emit `dist/dashboard.html` alongside `dist/background.js`.
- Build sharp monochrome design tokens (`0–4px` radius, 1px borders, Light/Dark mode), `ResizablePane`, 5-page navigation shell, `SettingsPage` (8-slot soft-warning forms + `KeyFileDropzone`), built-in bilingual `MANUAL.zh-CN.md` & `MANUAL.en-US.md`, and `OnboardingWizard` (with local clean-first token estimator).
- **DoD**: `npm run dev` renders the crisp shell in browser with `MockAdapter`, language switching works across `zh-CN`/`en-US`, key file template export/import works, and `npm run build` succeeds.

### Phase 4B: Home, Inbox, 50/50 Detail + Manual Override, Rules & Data Center
- Build `HomePage` (High-Priority Radar, 3-state Today's Report, Multi-Account Inbox with AI/Original toggle, `TagBadgeGroup` overflow, Ignored collapse/hide, 50/50 Detail Split View with `ManualOverrideDrawer` and Contact/Rule related sub-list).
- Build `RulesPage` (manual filter + form CRUD for rules/tags/colors) and `DataCenterPage` (5 export cards, slice filters, Archive & Purge flow).
- **DoD**: Full end-to-end interactive flow works in browser using `MockAdapter`, including manual tag/field override (`user_locked`), export file downloads, and `npm test` + `npm run build` pass.

### Phase 4C: Global AI Copilot Sidebar, Memory Notepad & Project Tracking
- Build `CopilotSidebar` (multi-session tabs, context compression, live `ViewportContext`, `ToolConfirmCard`, `read_manual` & tool bridge), `MemoryNotepadModal` (scoped transparent notepad), and `ProjectsPage` (Timeline + AI Comparison Table + collapsed Manual Adjust).
- **DoD**: Copilot reads current viewport state, reads built-in manual, proposes rule patches & project tables with confirmation cards, reads/writes scoped memory notes, and passes `npx tsc --noEmit`, `npm test`, and `npm run build`.

### Phase 5: Thunderbird `.xpi` Packaging & Final Smoke Check
- Add `npm run package:xpi` script to zip `dist/` into `clever-inbox-v1.0.0.xpi`.
- Verify `background.js` opens `dashboard.html` cleanly in Thunderbird 128+, update `README.md` and `README.zh-CN.md` with `.xpi` installation steps.

---

## 7. Security, Guardrails & Risk Controls (Mandatory Addendum) / 安全风控与防呆硬约束

1. **Anti-Hang & Abort Controls / 防卡死与强制中断**：
   - Every AI-triggering action (Copilot chat, Sync, Rerun, One-Click Organizer) MUST expose a visible **Stop / Cancel** button wired to `AbortController` + a hard client timeout (default 60–90s) that immediately unlocks the UI on hang.
   - **Tool-Call Circuit Breaker**: Copilot is strictly capped at **max 5 consecutive tool calls per user turn** to prevent weak/local models from looping infinitely.
2. **Anti-Prompt-Injection & XSS / 防注入与防跨站**：
   - Any email body injected into Copilot via `ViewportContext` MUST be wrapped in randomized untrusted delimiters (`<<<UNTRUSTED_EMAIL_xxxxxx>>>`), never mixed with system instructions.
   - **Zero Silent Mutations**: All state-changing tools (rule edits, tag changes, data purge) require explicit user click on `ToolConfirmCard`. Purge cards MUST show exact item counts and filter criteria.
   - **Memory Write Transparency**: Whenever Copilot writes to the Long-Term Memory Notepad, show a non-blocking toast with a 1-click **Undo** button.
   - **Safe Markdown**: `react-markdown` MUST disable raw HTML rendering and restrict links strictly to `http:`, `https:`, and `mailto:` protocols.
3. **Token Telemetry & Daily Soft Cap / Token 监控与每日熔断**：
   - Track local token usage (`today` / `thisMonth`) from API responses (fallback to char-based estimation).
   - Provide a configurable **Daily Token Soft Cap** in Settings (default `200,000`). Reaching the cap pauses auto-sync and shows an alert banner requiring manual override to continue.
4. **Copilot Context Watermark / 上下文水位线**：
   - Display a compact context usage indicator in the Copilot header; highlight amber above 75% with a 1-click **Compress Context** nudge.
5. **Failed Queue Drawer & Explicit Retry / 失败队列显式重试**：
   - Surface failed emails (from Phase 3.5 non-auto-retry policy) in a compact status bar indicator (`N failed · Review & Retry`) showing plain-language error reasons and a 1-click `rerunAI` button.
6. **Onboarding Step 0 & Workspace Backup / 首屏语言切换与配置备份**：
   - `OnboardingWizard` MUST start with a prominent **Step 0 Language Switcher** (auto-detected from `navigator.language`, synced to `initialLocale`) before Step 1 AI setup.
   - `DataCenterPage` includes a 1-click **Export / Import Workspace Profile (.json)** covering rules, memory notes, and projects (strictly excluding `secrets`).
7. **Execution Boundary / 运行边界**：
   - `dashboard.html` invokes `CoreEngineAPI` directly (shared IndexedDB with MV3 extension origin, 100% dev-mode parity with `MockAdapter`). Attach a `beforeunload` confirmation guard whenever a sync/rerun job is actively running.

---

## 8. v0.1.6 Implementation Update / v0.1.6 实现更新

**Status / 状态：** The specification above describes the Phase 4A–4C design. v0.1.5 shipped the baseline below; v0.1.6 added the Phase 5.5 surfaces in §8.6; v0.1.7 added the Phase 5.6 surfaces in §8.7; v0.1.9 added the Phase 5.8 surfaces in §8.9; v0.1.10 added the Phase 5.9 surfaces in §8.10; v0.1.11 adds the Phase 5.10 surfaces in §8.11; v0.1.12 added the Phase 5.10.1 surfaces in §8.12; v0.1.13 added the Phase 5.11 surfaces in §8.13; v0.1.14 added the Phase 5.12 surfaces in §8.14; v0.1.15 added the Phase 5.13 surfaces in §8.15; v1.0.0 adds the Phase 5.14 surfaces in §8.16. Where the earlier phase text differs, the current code and this section win.

### 8.1 Carbon Theme and Layout / Carbon 主题与布局

| Token | Light | Carbon dark |
| --- | --- | --- |
| Canvas | `#FFFFFF` | `#171717` |
| Raised surface | `#FAFAFA` | `#1F1F1F` |
| Hairline border | `#E5E5E5` | `#2E2E2E` |
| Primary text | `#171717` | `#F5F5F5` |
| Muted text | `#737373` | `#A3A3A3` |
| Accent | `#171717` | `#F5F5F5` |

- Appearance: Light, Carbon dark, Follow System. Shortcut `Ctrl/Cmd + Shift + L`.
- Layout: collapsible left navigation rail, top status/sync bar, central workspace, collapsible right Copilot, resizable panes.
- Home: adjustable Today Briefing with collapse, fit-content, and drag-to-resize; whole-page smooth scrolling; the mail list and detail are never squeezed.
- Mail detail: left/right resizing and top/bottom resizing on the right panel; Related Mail collapses or expands; double-click a divider to restore the default ratio.
- Settings: Kilo-style two-column layout with live Chinese/English search across seven modules, including Cleaning & Briefing Instructions.
- Accent: eight built-in color presets plus a custom picker with hue, brightness and saturation, a color value field, five shade steps, and side-by-side light/dark previews. Derived primary, text, and border colors stay contrast-safe in both themes.

### 8.2 Reading and Item UX / 阅读与条目体验

- Clean Layout: tables, calendar invite cards, attachment lists, and folded quote statistics.
- Original Mail sandbox: isolated rendering, inline images, remote images blocked by default with a per-message opt-in, and a plain-text fallback.
- Items: BLUF summaries, verified/mismatch field pills with copy, deterministic micro summaries for ordinary notices, and manual correction with `user_locked` protection.
- Reprocess: the mail header can force-reprocess a single message, including a previously ignored one.

### 8.3 Search, Rules, Projects and Data / 搜索、规则、专项与数据

- Local multi-word fuzzy search across subject, sender, body, summary, category, fields, and tags; filter drawer with rules, uncategorized, priorities, sender, dates, attachments, and manual locks.
- Rules: form CRUD, color, priority, display mode, hints, fields, historical impact preview, one-step rollback.
- Projects: project-set tree grouping, ignored-project folding, timeline and comparison table, protected inline edits, manual columns and linked mail.
- Data Center: five secret-free exports, incomplete-body backfill, briefing history, four-stage local cleanup, duplicate-prevention ledger, workspace backup.

### 8.4 Copilot Tool Registry / Copilot 工具注册表

`src/ui/copilot/copilotToolSpecs.ts` exports `COPILOT_TOOL_SPECS`, the single source of truth for the thirteen tools. `buildToolProtocolSection()` in `copilotContext.ts` generates the system-prompt tool list from it. `copilotTools.ts` derives `TOOL_NAMES` from the same registry.

- `read_manual`: optional `source: "manual" | "ai_spec"`; default user manual. Ordinary prompts such as “Read the manual” stay on the manual.
- `read_memory`: exact id or fuzzy title/scope/content match, at most 6 notes.
- `search_local_emails`: fuzzy text plus sender, rule ids, priorities, dates, attachments, manual lock, account, and limit (default 8, clamp 1..20).
- `propose_rule_patch`: pending proposal, per-operation checkboxes, rerun scope `future | matched | 7d | 30d`, snapshot undo.
- `write_memory`: title cap 120, content cap 2000, scoped note, undo toast.
- `organize_project_table`: optional `setName`, manual-cell protection, snapshot undo.
- `generate_custom_report`: custom briefing, ignore gate, `checkpointEligible: false`.
- `propose_local_cleanup`: staged local cleanup preview, frozen ids, dual local databases only.
- `read_pipeline_prompts`: active editable directives, factory-default diffs, workspace settings, tag overview, projects, checkpoints, and account dates.
- `propose_prompt_update`: visual per-stage diff, section/replace/append/reset modes, locked protocol envelope, instant rerun or Data Repair follow-up.
- `propose_data_repair`: smart layered audit or full re-clean, ignore and lock exclusions, no briefing changes, no original-mail changes.
- `read_event_chains`: tracked progress timelines with project aggregation, 14-day inactivity, the active event-chain mode, and recent `nodeId`-tagged nodes.
- `propose_event_chain_update`: pending proposal for offline progress, status changes, project colors, create (blank or from a seed email with related backfill), rename, archive, single or multi-source merge, bind/unbind, move/reorder, chain-mode switching, node updates/deletes, splitting, and junk cleanup, with full apply/undo.

### 8.5 Documentation Index / 文档索引

- [`docs/AI_INTERFACE_SPEC.md`](./docs/AI_INTERFACE_SPEC.md) — authoritative AI tool, data, pipeline, and export contract.
- [`UI_CONTRACT.md`](./UI_CONTRACT.md) — frozen core/UI integration contract plus v0.1.5 through v1.0.0 addenda.
- `src/docs/MANUAL.zh-CN.md` and `src/docs/MANUAL.en-US.md` — built-in bilingual manuals, zero developer jargon.
### 8.7 v0.1.7 Phase 5.6 Surfaces / v0.1.7 阶段 5.6 接口面

- **Event chains.** Project Tracking and the Copilot expose tracked event chains with mail-derived and standalone progress nodes, project aggregation, canonical status badges, 14-day inactivity flags, manual ordering, and bound/unbound message ids. `read_event_chains` is read-only; `propose_event_chain_update` is propose-then-confirm.
- **Colors and briefing tags.** Rules support a hex color and `fixed_briefing_prefix`; projects support a hex color. Briefing tags resolve rule, project, and linked-rule inheritance into contrast-safe colored pills.
- **Radar and translation.** The priority radar auto-collapses when empty, supports drag resizing and dismissed-item memory. Clean Layout translates on demand through the `email_translate` slot and caches the result locally.
- **Audit hardening.** Local cleanup prunes event nodes and empty chains for deleted mail, chat rollback captures event chains for data repair and reruns, workspace backup round-trips initial guidance plus event chains, and Copilot output neutralizes forged fence markers in project names, chain titles, and search results.

### 8.6 v0.1.6 Phase 5.5 Surfaces / v0.1.6 阶段 5.5 接口面

- **Prompt instructions.** Settings adds a seventh module, Cleaning & Briefing Instructions. It edits three stages (screening, extraction, briefing), shows factory-default differences, restores defaults, folds the initial setup preference into screening, and keeps image transcription fixed. The editable directive is stored in `prompt_policies`; the runtime safety envelope stays locked.
- **Copilot diagnosis.** `read_pipeline_prompts` and `propose_prompt_update` let the assistant explain why a selected message looks wrong, preview a visual difference, and offer Rerun Selected Mail or Data Repair after confirmation. `buildCopilotContext` adds selected-message diagnostics and a workspace snapshot.
- **Checkpoints and rollback.** Settings can create, preview, restore, and delete named global checkpoints (max 50). The chat header can roll back before any turn; `chat_deltas` restores prompts, rules, memory, projects, account dates, generated reports, and per-message extraction snapshots newest-first.
- **Tag guardrail.** Every message is capped at 25 tags by default (configurable 10..60 through `global.max_tags_per_email`) with case-insensitive deduplication and sanitization; AI adds at most 10 tags per run and a single tag is capped at 64 characters. `inspectAndCleanStoreTags` powers one-click orphan and dirty-tag cleanup.
- **Data Repair.** The Data Center offers smart layered audit/repair and full re-clean over a time range, account, or current selection. Compliant mail is skipped, stopping keeps completed work, tags are cleaned after the run, and generated briefings are never modified.

### 8.8 v0.1.8 Phase 5.7 Surfaces / v0.1.8 阶段 5.7 接口面

- **Parallel data repair.** Smart audit and full re-clean run through a three-worker pool (`REPAIR_CONCURRENCY = 3`) with `AUDIT_BATCH_SIZE = 10`. A deterministic `repair_sig` pre-check skips compliant mail with zero model requests and direct-reruns obviously missing mail.
- **Persistent resume.** `CleverInboxDB.repair_checkpoints` (primary key `"active"`, Dexie v9) persists mode, scope, pending/completed/failed ids, counters, pause reason, and the prompt signature. Interrupted runs hydrate as `interrupted` and resume only the remaining mail; completing the run clears the checkpoint.
- **Progress and control lock.** The Data Repair panel shows precise, scope-aligned progress (`data-repair-progress`) even after a filter change, locks range/account/mode/manual-lock controls while running, displays the active audit and extraction models, and offers resume/discard when a paused checkpoint exists.
- **Safety closure.** `range: "selected"` refuses to degrade to a full-library run when nothing is selected; `read_pipeline_prompts` reports the paused checkpoint; `propose_data_repair` supports `mode: "resume_paused"`; and `undoToolProposal` can delete a generated custom briefing and roll back data-repair checkpoints and tag cleanups. Search, event chains, vision, and briefing contexts all share the untrusted fence, and the offline demo strips fence markers before echoing.
### 8.9 v0.1.9 Phase 5.8 Surfaces / v0.1.9 阶段 5.8 接口面
- **API Rate Profile.** Settings → Usage Guard & Cache offers Steady Guard, Balanced, and High Throughput. The choice persists under `ci.apiRateProfile` and re-tunes the per-endpoint request and token windows, pacing, and concurrency.
- **Cooldown notice.** When a provider rate limit is absorbed, the Status Bar and the Data Repair panel show a live "resuming automatically in Xs" countdown derived from the governor snapshot.
- **Batch soft-cap exemption.** The Sync Scope dialog and the Data Repair panel each expose a default-checked bypass toggle (`sync-bypass-soft-cap-checkbox`, `repair-bypass-soft-cap-checkbox`) so manual batch runs do not pause at the daily reminder limit; background auto-sync still respects it.
- **Fatal auth pause.** HTTP 401/402/403 pauses immediately with a clear localized message in Data Repair and retains all pending mail instead of showing the generic "stopped early" copy.
- **Newest-first and zero-loss.** Initial sync finalizes the newest 24-message hot window first, and pause, interruption, and fatal runs keep completed plus pending equal to the original candidate set.

### 8.10 v0.1.10 Phase 5.9 Surfaces / v0.1.10 阶段 5.9 接口面
- **Factory update banner.** `PromptPolicySection` renders `prompt-factory-update-banner` when `migratePromptPolicies()` reports `outdatedCustomStages`; `prompt-factory-compare-btn` opens the factory diff and `prompt-factory-sync-all-btn` resets those stages to `source: "default"`.
- **Fast-track and rate governor.** Stage 1 emits `tags` and `needs_deep_extraction`; fast-tracked items carry `ext.fast_tracked = true` and never call Stage 2. The default rate profile is `turbo`, while the optional `steady` profile remains the 45 req/min protection choice.
- **Live Data Repair remount.** A running checkpoint keeps `pauseReason: "running"` across unmount and `hydrateDataRepairCheckpoint`; the remounted panel shows the stop control and live counters, never the paused/resume state.
- **Event-chain management.** `EventChainManageModal` edits node time, title, note, stage, and linked mail; `CreateChainFromEmailModal` builds a chain from one seed email with related backfill. `EventChainListPanel` sorts nodes strictly by `occurredAt` in ascending or descending mode and shows each node's own title.
- **Incremental inbox list.** `InboxListPane` exposes `INBOX_PAGE_CHUNK_SIZE = 50`, mounts 50 `inbox-email-card` rows for large mailboxes, appends on the scroll sentinel, and resets to at most 50 on search, filter, or account changes.
- **Source files.** `src/ui/components/EventChainManageModal.tsx`, `src/ui/components/CreateChainFromEmailModal.tsx`, and `src/ui/state/workspaceLiveStore.ts` join the shipped tree; packaging produces `clever-inbox-v0.1.10.xpi`.
### 8.11 v0.1.11 Phase 5.10 Surfaces / v0.1.11 阶段 5.10 接口面
- **Prompt v4 and durable throughput.** `FACTORY_PROMPT_VERSION = "2026.12.v4"` runs the factory migrate/banner/sync flow; truncated micro-batches salvage their valid prefix and trim single over-long emails to a Markdown budget before retry.
- **Single-writer event chains.** `LiveEventChainRegistry` converges creation through one writer with `org:topic` affinity locks and a noise gate so concurrent batches never fork duplicate chains.
- **Generation fence and unified signature.** `runEpoch` discards stale writes from an aborted run; `computeRepairPromptSignature` gives the pre-check a single signature so compliant mail skips with zero requests.
- **Streaming and decoupled timing.** Stage 1 streams into Stage 2 scheduling; the rate-limit cooldown is decoupled from the per-request timeout; `structuredCache` adds an LRU bound plus sliding-window backpressure.
- **DEV-only web harness.** The local harness (`scripts/viteHarnessPlugin.ts`, `scripts/harnessDataset.ts`, `src/ui/services/harness client module`) is DEV-gated and eliminated from production via DCE; packaging produces `clever-inbox-v0.1.15.xpi`.
### 8.12 v0.1.12 Phase 5.10.1 Surfaces / v0.1.12 阶段 5.10.1 接口面
- **In-place web-layout translation.** `src/ui/services/htmlDomTranslation.ts` keeps pictures, tables, styles, and anchor targets while replacing readable text and link labels; script nodes, image payloads, and event-handler attributes from untrusted translation output never become live markup.
- **Persistent translation toolbar.** `EmailDetailHeader` keeps Original / Translated / Bilingual, a target-language picker, cached-state badge, cancel, and Retranslate across Clean Layout, web layout, and plain text. `EmailDetailSplitPane` owns the shared translation state and reuses `email_translations` by mail, target language, view mode, and content hash.
- **Full-screen Home mail workspace.** `HomePage` uses `ci.home.workspaceHeight` for a user-stretched height, defaults to the visible screen height, exposes `workspace-scroll-top-btn`, `workspace-bottom-resize-handle`, and `workspace-reset-height-btn`, and keeps a 40ms bottom-edge auto-grow timer capped at 2400px.
- **Collapsible right summary rail.** `detail-right-pane-collapse` folds the summary and related panel into a 40px `detail-right-pane-rail`; `detail-right-pane-expand` restores it; `ci.pane.detailRightCollapsed` remembers the choice and the middle detail section becomes `flex-1` while collapsed.
- **Read-only Event Chain tab.** When the selected mail belongs to a chain, `detail-related-tab-chain` shows `事件链 (N)` / `Event Chain (N)`, lists chronologically sorted mail and offline nodes, highlights the current node with `data-current-email="true"`, jumps to other mail through `onSelectEmail`, and hides itself for off-chain mail.
- **Event-chain hard limit.** `MAX_EVENT_CHAIN_NODES = 100`; the registry, reconciliation, node/service writes, and Copilot preflight stop at 100 with `EventChainNodeLimitError` and a bilingual limit message, without partial writes.
### 8.13 v0.1.13 Phase 5.11 Surfaces / v0.1.13 阶段 5.11 接口面
- **Maximum-throughput engine.** `callTextLLM` injects zero-CoT parameters per endpoint and strips a rejected field once on HTTP 400/422; `callStreamingNdjsonLLM` streams single-character-key NDJSON line by line; Stage-1 system prompts stay byte-identical for prefix-cache reuse with single-flight canary warmup.
- **Fact anchors, dehydration, and broadcast clone.** `verifyEmailFactAnchors` blocks numeric hallucinations and untranslated English with single-email isolation; `emailDehydrator` pre-structures RFC 5322 headers, dehydrates bodies off the main thread, and clones identical broadcast mail from one pass.
- **BBR pool and accelerator pool.** `BbrConcurrencyPool` adapts concurrency to latency; `BatchAcceleratorPoolSection` in Settings manages up to two optional masked endpoints whose keys are one-way local writes.
- **Map-Reduce chains and ~400ms write-behind.** `reduceCandidateEventChains` merges synonymous chains with the 100-node cap; `WriteBehindFlusher` coalesces writes under the run-epoch fence.
- **Dual-signature audit funnel and hard-interrupt pause.** `computeDualRepairSignatures` yields `stage1_sig`/`stage2_sig` for the three-tier repair funnel; `TaskAbortRegistry` aborts in-flight streams on pause in under ~50ms with atomic per-email commit on resume.
- **Incremental loading.** `RulesPage` mounts a 60-tag pool and 50 matched rows that grow on load-more/scroll and reset on search or filter; `ProjectsPage` mounts 35 chains that grow on scroll and reset on search or filter. Packaging produces `clever-inbox-v0.1.15.xpi`.
### 8.14 v0.1.14 Phase 5.12 Surfaces / v0.1.14 阶段 5.12 接口面
- **Nineteen Copilot tools.** `COPILOT_TOOL_SPECS` exposes 6 read-only and 13 propose-then-confirm tools; `LockedEditsReviewModal` renders the review window with a `locked-edits-fullscreen-btn` toggle and a `locked-edits-open-tab-btn`, and `LockedEditsStandalonePage` serves `dashboard.html?view=locked-edits-review&sessionId=...&turnId=...&proposalId=...` across the `BroadcastChannel("ci.locked_edits_review")` bus plus a `localStorage` fallback.
- **Locked modification and dependency order.** `propose_locked_edits` locks mail fields and project cells; unlocking keeps the current displayed value; `prerequisite_blocking` fronts the review window and continues dependent proposals, while `post_summary` places it last; `auto_approve_locked_edits` is a read-only safety switch the AI can never change.
- **Dexie v10 cleanup recycle.** `cleanup_recycle_snapshots` and `cleanup_recycle_chunks` back fully reversible local cleanup (`cleanupRecycleService.ts`); `propose_local_cleanup` caps at 2000 matched messages and restores through `restoreCleanupRecycleSnapshot` / `restoreCleanupRecycleSnapshotsByDelta`.
- **Governance, projects, preferences, maintenance.** `propose_email_governance`, `propose_project_manage`, `propose_workspace_preferences`, `read_workspace_maintenance`, and `propose_workspace_maintenance` extend full lifecycle control; `radarStore.ts` persists radar acknowledgements and updates Home in place.
- **Performance.** Data repair reports live in-flight counts; pause and discard respond immediately; `beginCoWRepairSnapshotSession` initializes under 100ms; bulk pre-loads for 3,501 emails stay under 30 batched calls with 500-row writes; `BbrConcurrencyPool` refills on expansion and backs off on 429. Packaging produces `clever-inbox-v0.1.15.xpi`; the source inventory is `docs/AI_REACHABILITY_REPORT.zh-CN.md`.
### 8.15 v0.1.15 Phase 5.13 Surfaces / v0.1.15 阶段 5.13 接口面
- **Rate-limit governance circuit.** The governor deduplicates a same-generation 429 storm into one window shrink and recovers through a single half-open probe; six consecutive zero-progress congestion epochs trip a safe paused circuit that keeps the checkpoint and renders bilingual banners in `StatusBar` and `DataRepairSection`.
- **Bounded hedging and three-tier timeouts.** `HedgeBudgetTracker` caps hedges at `<= 4%` of primaries and aborts the losing lane with `HEDGE_SETTLED`; TTFT, idle, and total timeouts ignore SSE keep-alive heartbeats and preserve parsed objects on a partial disconnect.
- **Dual-bucket Stage 1 and Stage 2 aggregation.** `clusterAndPackStage1Batches` packs light and heavy buckets under `<= 6,500` tokens with 3:1 WRR interleave; `packStage2DynamicBatches` aggregates by `email.id`, dedupes repeated bodies, auto-dispatches near 350ms, and routes hard items through an independent `slowThinkingLane` capped at 2.5% of the run with concurrency `<= 2`.
- **Fact-anchor correction and atomic write-behind.** `verifyEmailFactAnchors` accepts multilingual and quantifier anchors and issues exactly one targeted correction retry; `WriteBehindFlusher` commits atomic 32-mail/500ms micro-batches, retries transient lock errors, and protects an in-flight manual lock inside the transaction so a concurrent lock cannot be overwritten (TOCTOU-safe).
- **Run-scoped caches and quiet scans.** The dehydration cache is a run-scoped 256-entry LRU over a 320-mail sliding window, and `workspaceLiveStore` performs zero full-table scans while a batch run is active and refreshes once idle. Packaging produces `clever-inbox-v0.1.15.xpi`; the source inventory is `docs/AI_REACHABILITY_REPORT.zh-CN.md`.

### 8.16 v1.0.0 Phase 5.14 Surfaces / v1.0.0 阶段 5.14 接口面
- **Streaming briefing panel.** `TodayBriefingPanel` renders SSE deltas into `data-testid="briefing-streaming-content"` section by section and colors `- [tag]` pills; a mid-stream stop drops the partial draft, restores the previous complete report, persists nothing, and does not advance the everyday checkpoint.
- **Explicit zero-thinking and atomic abort.** `callStreamingTextLLM` injects `thinkingMode: "disabled"` and memory-degrades a rejected field once after HTTP 400/422; the request aborts atomically without a late write.
- **Indexed selection and compact payload.** `selectScopedData` / `applyIgnoreGateToReportParams` read only the `receivedAt` index range and reuse the same-turn selection; expired OTPs older than 30 minutes are filtered and `prepareBriefingCompactPayload` trims items into `CompactItem` under a `32,000`-character direct budget with `2~3` concurrent shards for very large ranges.
- **Transparent three-stage finalization.** `finalizingStageLabel.ts` maps `FinalizingStage` (`reconciling_chains` → `cleaning_tags` → `refreshing_views`) to bilingual status keys; `DataRepairSection`, `StatusBar`, and `TopSyncControls` show the three-step progress, lock pause and stop as `Finalizing…`, and reuse one table snapshot. Packaging produces `clever-inbox-v1.0.0.xpi`; the source inventory is `docs/AI_REACHABILITY_REPORT.zh-CN.md`.

### 8.17 v1.0.1 Phase 5.15 Surfaces / v1.0.1 阶段 5.15 接口面
- **Twenty Copilot tools.** `COPILOT_TOOL_SPECS` exposes 7 read-only (including `read_radar`) and 13 propose-then-confirm tools; `TOOL_NAMES`, the system prompt, and `docs/AI_INTERFACE_SPEC.md` stay in exact parity.
- **Chain batch selection and reversible deletion.** `EventChainListPanel` renders `chains-batch-select-btn`, `chain-select-checkbox-*`, `chains-batch-bar`, `chains-batch-delete-btn`, `chains-confirm-delete-btn`, `chains-undo-banner`, and `chains-undo-delete-btn`; a permanent delete writes `event_chain_suppressions` so reconciliation never revives the affair, and archived chains stay in the Archived view with `unarchive-chain-btn`.
- **Radar reads and exclusion acknowledgement.** `radarSelector.ts` feeds `read_radar`, the Home radar, and the live screen digest from one source; `propose_email_governance` accepts `acknowledgeAllVisible` with `excludeIds` / `excludeKeywords` and previews both the acknowledged and kept entries.
- **Current-filter resolution.** `currentFilterResolver.ts` resolves `useCurrentFilter` (or `scope: "current_filtered"` / `range: "filtered"`) once for data repair, mail governance, locked edits, and local cleanup so the confirmation card states the exact matched count.
- **Reply sanitization and rescue parsing.** `copilotReplySanitizer.ts` exports `sanitizeCopilotDisplayReply`, which strips DSML/XML/JSON tool spans and fence markers from rendered bubbles; `parseFallbackToolCallsFromContent` rescues mixed-protocol dirty responses without leaking control text into the UI.
- **Bounded live digest and adaptive native tools.** The live screen digest is capped at 880 estimated tokens (`<= 900`); `callCopilotLLM` prefers native `tools` with `tool_choice: "auto"` and falls back once to the JSON envelope on HTTP 400/422/501.
- **Dexie v11.** The main `CleverInboxDB` adds `event_chain_suppressions` for 22 tables total; the body database stays at schema v2. Packaging produces `clever-inbox-v1.0.1.xpi`.

### 8.18 v1.0.2 Phase 5.16 Surfaces / v1.0.2 阶段 5.16 接口面
- **Domain-checked proposals.** `copilotEntityResolver.resolveProjectAffiliation` and its sibling validators reject unknown projects, category rules, chains, nodes, emails, and memories before a card is built and return `validCandidates` for same-turn correction; free-chain aliases resolve to an independent chain with `projectId: null`.
- **Startup orphan self-heal.** `orphanSelfHealService.healWorkspaceOrphanReferences` runs best-effort during bootstrap and clears dangling chain project links, orphan manual overrides, and radar dismissals for reminders that no longer exist.
- **Large chain cleanup and incremental tables.** `delete_chains` accepts `onlyInactive14d` / `inactiveDays` with a 5000-chain chunked bound; `organize_project_table` accepts `mode: "patch_table"` with `upsertColumns`, `deleteColumnKeys`, `upsertRows`, `updateCells`, and `deleteRowIds` while preserving `lockedCells`; `radarScope` switches the governance card between the Home subset and the full unacknowledged backlog.
- **Incremental UX surfaces.** `CopilotMessageList` keeps the user's scroll position while reading earlier turns and shows a floating Back to Bottom control; computed tool stages render live; classified failures show a plain-language reason with retry or open-settings actions; `ToolConfirmCard` expands the full list above 50 items; `EventChainListPanel` keeps its batch toolbar fixed while scrolling; `ActionFeedbackOverlay` renders a centered delete dialog and a bottom notice with hover-paused countdown, dismiss, and one-click undo.
- **Dexie v12 and scoped undo.** The main `CleverInboxDB` adds `chat_sessions`, `tracked_projects`, and `manual_overrides` for 25 tables total; confirm and undo restore only the rows in `ScopedEventChainInverseDelta`, with no whole-table `clear()`. Packaging produces `clever-inbox-v1.0.2.xpi`; the source inventory is `docs/AI_REACHABILITY_REPORT.zh-CN.md`.
### 8.19 v1.0.3 Phase 5.17 Surfaces / v1.0.3 阶段 5.17 接口面
- **Account read states.** `SyncScopeModal` renders `data-testid="sync-scope-loading"` while mail accounts are read and `data-testid="sync-scope-error"` with the concrete reason when the read fails; it never flashes the empty-account message on the first frame. `runtime.listAvailableAccountsWithDiagnostics()` reads fallback accounts through indexed account keys with zero `emails.toArray()`, and `ThunderbirdAdapter.listAccounts()` tries `accounts.list(false)`, falls back to `list()`, and records the last read error instead of throwing.
- **Physical scroll pinning.** The Copilot sidebar scroll container exposes `data-pinned="true|false"` and `data-testid="copilot-message-scroll"`, follows new proposals while pinned, tolerates short content shrink and browser scrollTop clamping, unpins only on real wheel, touch, keyboard, or scrollbar gestures, and shows `data-testid="copilot-scroll-to-bottom"` when unpinned.
- **Truncation-safe batches and diagnostics.** `read_event_chains` accepts `limit: 200` and warns on the first `Summary:` line when the preview is truncated; `delete_chains` auto-expands truncated preview ids to the filtered set and streams chunked progress. Model-not-found errors use `data-testid="copilot-error-diagnostic-card"`, `copilot-error-open-settings`, and `copilot-error-retry`; failed apply/undo proposals render `data-testid="tool-proposal-error-card"` and `tool-proposal-retry-btn`.
- **Checkpoint and safety surfaces.** Global checkpoints restore manual overrides into both memory and the `manual_overrides` table, and a failed project hydration fuses orphan-project healing and reconciliation.

Packaging produces `clever-inbox-v1.0.3.xpi`; the source inventory is `docs/AI_REACHABILITY_REPORT.zh-CN.md`.
### 8.20 v1.0.4 Phase 5.18 Surfaces / v1.0.4 阶段 5.18 接口面
- **Global refresh surfaces.** `TopSyncControls` renders `data-testid="global-refresh-view-btn"` immediately left of Sync Now; it calls `forceRefreshWorkspace({ broadcast: false, source: "manual" })`, shows `uiT(locale, "top.refreshViewDone")` briefly, and never fetches mail or uses quota. `ConfigCheckpointsSection` reloads on `useWorkspaceRefreshEpoch()`, and the Copilot memory badge `data-testid="copilot-memory-count-badge"` reflects the reloaded note count.
- **Cross-tab mutation bus.** `workspaceLiveStore` broadcasts `{ type: "ci_workspace_mutated", senderTabId, timestamp }` on `BroadcastChannel("ci_workspace_mutation_bus")` with a `localStorage` fallback; remote messages call `forceRefreshWorkspace({ broadcast: false, source: "remote" })`, increment `getWorkspaceRefreshEpoch()`, and never rebroadcast, so there is no loop.
- **Dynamic high-priority radar.** `HighPriorityRadar` exposes `data-testid="radar-card-grid"` with `data-cols` (1-4 by width) and `data-visible-rows` (at least 2 by height), renders only `rows * cols` cards, exposes `data-testid="radar-showing-hint"`, supports `data-testid="radar-resize-handle"` drag-to-grow, and `data-testid="radar-reset-height-btn"` to restore the 148px default; it publishes `currentlyDisplayedRadarIds` and the displayed capacity.
- **Displayed-scope governance.** `propose_email_governance` with `radarScope: "displayed"` sets `radarReminderCount` to the visible card count; `data-testid="radar-scope-toggle-btn"` swaps between `displayedScopePlan` and `allUnacknowledgedScopePlan` using the full `acknowledgeItemIds` / `acknowledgeEmailIds` lists, so a 90-id scope is never truncated into the 60-entry preview, and same-mail multi-item exclusions stay precise.
- **Live query recovery and selection.** The workspace live query pauses while a sync or repair job runs and reconnects and refreshes after `setJobState({ running: false })`; `EventChainListPanel` keeps its `uiT(locale, "chains.totalCount")` label, `chains-batch-select-btn`, `chain-select-checkbox-<id>`, and batch bar in sync, so deleted ids leave the selection and the shown total without a manual reload.

Packaging produces `clever-inbox-v1.0.4.xpi`; the source inventory is `docs/AI_REACHABILITY_REPORT.zh-CN.md`.
### 8.21 v1.0.5 Phase 5.19 Surfaces / v1.0.5 阶段 5.19 接口面
- **Whole-library bulk filters and the empty-filter guard.** `serverBulkQueryEngine.ts` resolves positive (`includeKeywords`, `allKeywords`, `specialTypes`, `ruleIds`, `senders`, `olderThanDays`, `olderThanMonths`, `dateBefore`, `dateAfter`) and negative (`excludeKeywords`, `excludeRuleIds`) criteria and emits `byRule` / `byAge` / `byType` facets for the confirmation card. `hasNarrowingUiFilter()` rejects a `useCurrentFilter` or `range: "filtered"` request with `errorCode: "NO_ACTIVE_UI_FILTER"` when no narrowing filter is active, so governance, local cleanup, data repair, and locked edits write nothing and the whole mailbox stays protected.
- **Paged reads and anti-truncation.** `search_local_emails` defaults to `limit: 50` (max 200) and renders compact single-line rows above 30, with `offset` and full-set facets. `read_radar` defaults to `limit: 100` (max 300) with `offset`, positive/negative server filters, and facets. A truncated preview id list plus bulk criteria auto-expands to the full filtered set, and `restoreAllIgnored` / `restoreAllAcknowledged` restore the whole local set.
- **Zero-bloat radar acknowledgement.** Radar state is stored on the item row (`radarAcknowledged`) and `hydrateRadarAcknowledgedFromDb` migrates legacy localStorage ids and deletes stale entries. `HighPriorityRadar` renders `data-testid="radar-ack-older-6m-btn"` with the `radar.ackOlder6m` label ("一键知晓 6 个月前 (N)" / "Acknowledge >6m (N)"), acknowledges reminders older than 6 months without a future deadline, and shows `data-testid="radar-ack-older-6m-undo-toast"` for 8 seconds. `radarAckDelta` records the exact prior set for scoped undo.
- **Checkpoint file I/O.** `ConfigCheckpointsSection` exposes `checkpoint.exportFile` (one saved checkpoint), `checkpoint.exportCurrent` (the active configuration), and `checkpoint.importFile`; `checkpointService.exportCheckpointToJson` strips every model key and `importCheckpointFromJson` validates size, format, version, prompts, and rules before the preview-or-restore step.

Packaging produces `clever-inbox-v1.0.5.xpi`; the source inventory is `docs/AI_REACHABILITY_REPORT.zh-CN.md`.

### 8.22 v1.0.6 Phase 5.20 Surfaces / v1.0.6 阶段 5.20 接口面
- **Sync coverage and gap planning.** `store.sync_coverage` (Dexie v13, 26 tables) stores merged covered intervals; `computeUncoveredSyncWindows` subtracts them with a 120,000 ms overlap so repeat syncs and range expansion only fetch gaps, with zero `emails.toArray`.
- **Resilience and body upgrade.** `raceWebExtCall` hard-timeouts `messages.query` / `messages.get` / `messages.getFull`; a hung body fetch renders a header-only row with `needsBodyRefetch: true`, and the next sync restores the full body and re-cleans it.
- **Onboarding and unsynced detection.** `OnboardingStepOrganize` shows the static `onboarding-static-sync-hint` card with no pre-sync body estimate; the empty Home guide exposes `home-empty-sync-guide`, `home-empty-sync-now-btn`, and `home-empty-setup-key-btn`; the `home-unsynced-account-banner` ignores pseudo local folders, preselects the real mailbox in `SyncScopeModal`, and `SyncScopeModal` shows `sync-account-coverage-<id>` labels.
- **Radar and lock preservation.** `radarAcknowledged` and manual summary overrides survive rerun, body upgrade, and data repair.

Packaging produces `clever-inbox-v1.0.6.xpi`; the source inventory is `docs/AI_REACHABILITY_REPORT.zh-CN.md`.

### 8.23 v1.0.7 Phase 5.21 Surfaces / v1.0.7 阶段 5.21 接口面
- **Eight sync-scope presets.** `SyncScopeControls.tsx` renders exactly eight presets from `SYNC_SCOPE_PRESETS` — `7d`, `1m`, `3m`, `6m`, `1y`, `2y`, `5y`, `10y` — each with a bilingual label key (`sync.scope.preset7d` … `sync.scope.preset10y`). A span above 5 years raises the `over5y` warning tier and above 10 years the `over10y` tier; `formatCoverageLabel` renders the covered range with a "present" label near the current time.
- **Documentation surfaces and routing.** The in-app manual keeps the beginner-first bilingual `MANUAL.*.md`; the AI spec (`docs/AI_INTERFACE_SPEC.md`) is served through `read_manual(source="ai_spec")`; and the repo ships cross-linked `docs/INSTALL_GUIDE.{zh-CN,en-US}.md`, `docs/CONFIGURATION_GUIDE.{zh-CN,en-US}.md`, and `docs/ARCHITECTURE_AND_MAINTENANCE.{zh-CN,en-US}.md`.
- **Documentation integrity gate.** `tests/phase521SyncPresetsAndDocsIntegrity.test.tsx` guards the eight presets, the bilingual doc set, UTF-8 without BOM, zero replacement characters, the absence of dev-harness literals, the 20-tool heading parity, and version consistency.
- **Version alignment.** `public/manifest.json` stays pure visible ASCII at version `1.0.7`; packaging produces `clever-inbox-v1.0.7.xpi`; the source inventory is `docs/AI_REACHABILITY_REPORT.zh-CN.md`.
### 8.24 v1.1.0 Phase 5.22 Release & Update Surfaces / v1.1.0 阶段 5.22 发布与更新接口面
- **Self-hosted portal and release site.** The standalone bilingual release portal lives in `site/` inside the repo and is physically isolated from the packaged extension output `dist/`. The official portal is `https://clever-inbox.mymemosync.com` and the open-source repository is `https://github.com/Boriszhao5033/clever-inbox`.
- **Thunderbird self-hosted auto-update.** `public/manifest.json` keeps `name` / `short_name` / `action.default_title` as `"Clever Inbox"`, sets version `1.1.0`, and adds `browser_specific_settings.gecko.update_url = "https://clever-inbox.mymemosync.com/downloads/updates.json"`.
- **Dual-channel packaging.** `scripts/package-xpi.mjs` defaults to the `selfhosted` channel (validates and keeps `update_url`, emits `clever-inbox-v1.1.0.xpi`); `--channel=atn` clones the parsed manifest in memory only, strips `update_url`, and emits `clever-inbox-v1.1.0-atn.xpi` without mutating `public/manifest.json` or `dist/manifest.json`.
