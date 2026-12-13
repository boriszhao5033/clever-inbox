# Clever Inbox · Bilingual Configuration Guide

[English](./CONFIGURATION_GUIDE.en-US.md) | [简体中文](./CONFIGURATION_GUIDE.zh-CN.md) | [Portal Home](../README.md) | [Install Guide](./INSTALL_GUIDE.en-US.md) | [User Manual](../src/docs/MANUAL.en-US.md) | [Architecture & Maintenance](./ARCHITECTURE_AND_MAINTENANCE.en-US.md) | [AI Interface Spec](./AI_INTERFACE_SPEC.md)

> Applies to **v1.1.0**. This guide mirrors the real Settings UI labels and takes you from first-run to fine-tuning in about 10 minutes. The appendices cover everything you need to connect Thunderbird mail accounts and apply for a DeepSeek key.

## 1. First-Run Wizard in 4 Steps

The first time you open the Clever Inbox workspace, a four-step wizard appears. Every step can be changed later in Settings.

1. **Choose the interface language.** Pick **简体中文** or **English**. Interface language and AI output language are independent — you can use a Chinese UI while asking AI to output English briefings.
2. **Connect your AI service.** Enter the Base URL, API key, and model name, then click **“Save & Test Connection”**. **“Also reuse primary model for all other tasks”** is checked by default so all 10 task slots share one connection. To assign models per task, click **“Advanced Setup (Assign Models by Task)”**.
3. **Read the built-in manual and meet the right-hand assistant.** The wizard invites you to read the manual; you can also ask the global assistant to look things up in the manual at any time.
4. **Choose mailboxes and a sync span.** Select the mail accounts to import and a time range. **For a first run, choose `7d` or `1m`** and click **“Start Sync & Organize”**; or click **“Skip, Enter Workspace First”** to look around first.

## 2. API Key Management

Go to `Settings → API Keys`. There are three complementary ways to manage keys.

### 2.1 Single key (simplest)

Fill in one primary connection and leave **“Use the primary model for every task”** enabled. All task slots share the same Base URL and key — ideal for most individuals.

### 2.2 Named key pool

Click **“Add a key”**, then fill in a **“Display name”** (e.g. “Work account”), **“Base URL”**, and **“API Key”**, then click **“Save Key”**. You can then pick a saved key from the **“API Key”** dropdown on each task slot.

> **Security:** Saved keys are write-only and can never be read back; the UI only shows “Configured” after saving and never displays plaintext again. When changing the Base URL or model, re-paste the key to update it together.

### 2.3 One-click key file import

- Click **“Download Blank Key Template”** to get `clever-inbox.keys.json`.
- Fill in the Base URL, key, and model for each slot offline in any text editor.
- **Drag the completed file into the import area, or click to choose**. Keys stay on this device.

> You can also open the `100% browser-local DeepSeek key configuration file generator` on the official portal at https://clever-inbox.mymemosync.com to download a ready-to-import `clever-inbox.keys.json` in one click; the open-source code is at https://github.com/Boriszhao5033/clever-inbox.

### 2.4 Optional batch acceleration pool

Under `Settings → Usage Guard & Cache`, the **“Batch Acceleration Pool (optional)”** lets you add **up to 2 extra endpoints** to share bulk screening traffic. Leave it empty to use only the main model; single-endpoint runs still go at full speed. Addresses and access keys are write-only and shown only as a masked status.

## 3. The 10 Task Model Slots

Go to `Settings → Models` to see the 10 real task slots. **“Use the primary model for every task”** is the simplest choice; advanced users can bind specific slots to other models.

| Slot | UI label | Purpose |
| --- | --- | --- |
| `tier1` | **Primary Model · Quick Screening** | Fast triage that decides which messages deserve deeper attention. |
| `tier2` | **Deep Information Extraction** | Reads relevant mail and pulls out key facts, dates, and identifiers. |
| `tier3` | **Briefing Generation** | Turns processed mail into concise daily briefings and summaries. |
| `vision` | **Image-Only Mail Recognition** | Reads messages whose content is mostly an image. |
| `table_organize` | **Comparison Table Organization** | Builds and updates project comparison tables. |
| `rule_plan` | **Rule Plan Drafting** | Drafts filter and tag rules from plain-language requests. |
| `config_optimize` | **Preference & Context Trimming** | Condenses long instructions and frees up context. |
| `chat` | **Sidebar Assistant** | Powers the right-hand assistant for questions and guided actions. |
| `data_repair` | **Data Audit & Repair** | Checks processed mail and clears messy tags and leftover records. |
| `email_translate` | **Cleaned View Translation** | Translates a cleaned message into another language while keeping its layout intact. |

**Recommendations:**

- Everyday personal use: keep “Use the primary model for every task” and use `deepseek-flash` for all slots.
- Very complex, long-horizon, multi-dimensional project comparison: bind **“Comparison Table Organization”** to a stronger model (e.g. `deepseek-v4-pro`) while other slots stay fast.
- If a slot’s model name is empty, the system falls back to the primary model where supported.

## 4. Sync Time Span and Earliest AI Processing Date

In the **Sync Scope** window opened by `Sync Now`, you can set the import range. There are two modes and 8 presets.

### 4.1 Mode one: Recent time span

The 8 preset tiers:

| Tier | Meaning |
| --- | --- |
| `7d` | Last 7 days only |
| `1m` | Last 1 month |
| `3m` | Last 3 months |
| `6m` | Last 6 months |
| `1y` | Last 1 year |
| `2y` | Last 2 years |
| `5y` | Last 5 years |
| `10y` | Last 10 years |

You can also choose a custom number of days, months, or years. Start with `7d` or `1m` on a first run; importing more than 5 years of mail warns that it may take longer and use more tokens.

### 4.2 Mode two: From a start date

Choose **“From a start date”** and pick a start date. Only mail on or after that date is imported.

### 4.3 Incremental gap sync with sync_coverage

Clever Inbox records already-synced intervals via `sync_coverage`. On the next sync it fetches **only new mail or uncovered history gaps**, never re-pulling whole ranges — saving significant time and tokens.

### 4.4 Earliest processing date per mailbox

Go to `Settings → Accounts & AI Scope → AI Earliest Date by Mailbox` to set a hard date gate per mailbox: mail older than the chosen date is skipped during sync and smart processing. This keeps usage on old mailboxes under control. Click **“Clear Limit”** to remove it.

## 5. Three-Stage Prompt Tuning and Global Configuration Checkpoints

### 5.1 Three editable prompt stages

Go to `Settings → Cleaning & Briefing Instructions`. There are three editable stages:

1. **Screening & Summary Instructions** — decides what deserves deeper processing and the first-layer summary.
2. **Deep Extraction & Tagging Instructions** — decides field extraction, tags, and structured output.
3. **Briefing Generation Instructions** — decides the organization and tone of daily briefings.

Each stage supports **“Compare with Factory Default”**, **“Save Current Stage Instructions”**, and **“Restore This Stage’s Factory Default”**. When factory prompt updates are available, a banner lets you **“Compare Factory Update”** or **“Sync All Factory Updates”**; edits you made yourself are preserved and never overwritten silently.

### 5.2 The non-overridable locked safety envelope

Every stage has a **“System-Locked Safety Protections (Cannot Be Overridden)”** block, always appended at the end by the system. Even if you edit or clear the box above, these protections remain:

- Isolation fences that keep untrusted mail content from acting as instructions;
- Automatic filtering of low-value and duplicate content before analysis;
- Preservation of original link placeholders so every link still points to the real destination;
- Structured output rules that keep results reliable and machine-readable.

> Image text recognition (Vision) always runs automatically and stays fixed; it is not affected by editing the three stages.

### 5.3 Global configuration checkpoints

Under `Settings → Cleaning & Briefing Instructions → Global Configuration Checkpoints`, you can save a lightweight copy of all stage instructions, category rules, global preferences, memory notes, tracked projects, and mailbox date ranges (mail bodies are not duplicated).

- **Create a checkpoint:** add an optional label and click **“Create Configuration Checkpoint”**.
- **Pin:** **“Pin”** an important checkpoint to prevent accidental deletion.
- **Preview differences:** click **“Preview Differences”** to review changes against the current configuration.
- **Export / import `.json`:** click **“Export current config”** or **“Export file”**; key material is stripped automatically. Click **“Import checkpoint file”** to bring in a previously exported `.json`, then preview differences or restore.
- **Restore:** click **“Restore This Checkpoint”** to return to that snapshot.

## 6. Usage Guard, API Rate Profiles, and General Preferences

### 6.1 Daily reminder limit

Under `Settings → Usage Guard & Cache`, set the **“Daily reminder limit”** (default **`200,000` Tokens**). When reached:

- Only **background automatic sync** is paused; your current manual task is not force-interrupted.
- For manual sync / data repair, check **“Do not pause this batch run at the daily reminder limit”** to exempt this one manual batch.
- The status bar shows today’s usage; click **“Reset today and continue”** anytime.

### 6.2 Three API rate profiles

| Profile | Description |
| --- | --- |
| **Adaptive Full Speed** | **Default recommendation.** No hard throttle; automatically backs off on rate limits for a balance of speed and stability. |
| **Balanced Concurrency** | A middle ground for mixed concurrent workloads. |
| **Free-Tier Key Rate Protection (45 RPM)** | For low-quota / free test keys; keeps requests under 45 RPM to avoid frequent throttling. |

On rate limiting, the UI shows a countdown cooldown and resumes automatically within seconds — no manual intervention needed.

### 6.3 General preferences

Under `Settings → General` you can adjust:

- **Appearance / Theme:** Light / Dark / Follow System.
- **Accent Color:** 8 presets (Classic Blue, Deep Indigo, Fir Teal, Pine Green, Amber Gold, Crimson Rust, Slate Violet, Graphite Gray) plus a custom Hex picker, auto-tuned for light and dark contrast.
- **Interface Language** and **AI Output Language** (follow interface language or custom).
- **Time Zone** (search, auto-detect system time zone, and common zones).
- **Generate a briefing when the app starts**, **Ignored Mail Display**, **Automatically recognize image-only mail**, **Assistant Permissions**, **Maximum tags kept per message**, **Event Chain Generation Mode**, and more.

---

## Appendix A: Downloading Thunderbird & Connecting Mainstream Mail Accounts

### A.1 Official download and language settings

- Official channel: **`https://www.thunderbird.net`**.
- We recommend **`128 ESR`** or the latest stable release.
- To change the client interface language after installing: go to `Settings → General`, choose the target language under “Language”, and restart Thunderbird.

### A.2 Mainstream mail account setup and caveats

#### Gmail

1. In Gmail on the web, go to `Settings → Forwarding and POP/IMAP` and **enable IMAP**.
2. In Thunderbird, create a new account and enter your name and Gmail address.
3. The client usually auto-detects `imap.gmail.com:993 (SSL/TLS)`.
4. Complete Google sign-in in the browser **OAuth2** window. An app-specific password is generally unnecessary unless your organization policy requires it.

#### Outlook / Hotmail / Live / Microsoft 365

1. After entering your address, Thunderbird uses **OAuth2 Modern Authentication**.
2. Complete sign-in in the official Microsoft popup.
3. Microsoft has retired basic password authentication; always keep **`OAuth2`** as the authentication method in **Server Settings**.

#### NetEase 163 / 126 / Yeah.net, QQ Mail, and Foxmail

> **Very important: for Chinese providers, never use your web login password!**

1. In the webmail `Settings → POP3/SMTP/IMAP`, **enable IMAP/SMTP service**.
2. Follow the prompts to generate a dedicated **“Authorization Code (App Password)”**.
3. Enter that authorization code in the Thunderbird password field — not your web login password.

Common server parameters:

| Provider | IMAP server | Port | Encryption |
| --- | --- | --- | --- |
| 163 | `imap.163.com` | `993` | SSL/TLS |
| 126 | `imap.126.com` | `993` | SSL/TLS |
| QQ Mail | `imap.qq.com` | `993` | SSL/TLS |

> Tip: If 163 rejects client login with “Unsafe Login”, enable **client authorization** in the NetEase webmail settings and try again.

#### Enterprise and university mail

For Tencent Exmail, Alibaba Mail, self-hosted Postfix / Dovecot, Exchange, and similar:

- Ask your administrator for the IMAP server address.
- Use port **`993` (`SSL/TLS`)** or **`143` (`STARTTLS`)**.
- On campus or corporate networks, mind proxy settings and firewall rules for these ports.
- Prefer modern authentication for Exchange where supported; fall back to basic auth only in legacy environments.

### A.3 Performance tip: local offline copy cache and hang-proof degradation

**Enable the local offline cache:**

In Thunderbird `Account Settings → Synchronization & Storage`, check **“Keep messages in all folders for this account on this computer”**. Clever Inbox can then read mail at millisecond speed day to day.

**Hang-proof degradation:**

Even if you just logged into an old mailbox with tens of thousands of historical messages and Thunderbird is still slowly syncing IMAP folders in the background, Clever Inbox’s built-in **10-second graded hard timeout protection with header degradation + automatic full-body backfill on the next sync** ensures the sync process never hangs and never blocks the workspace. Mail whose body was not fully read is completed on a later sync or via “Backfill historical partial bodies”.

---

## Appendix B: Applying for a DeepSeek API Key & Recommended `deepseek-flash` Setup

### B.1 Why we recommend `deepseek-flash`

- **High concurrency and very low first-token latency:** paired with two-stage micro-batching, it cleans ~100 emails in about ten seconds.
- **1M ultra-long context window:** comfortably handles long emails, long tables, and long-horizon project context.
- **Native Function Calling:** precisely drives the 20-tool global assistant on the right.
- **Native JSON structured output and image understanding:** supports image-only mail recognition and stable programmatic results.
- **Explicit thinking-off mode:** Clever Inbox disables redundant reasoning by default (`thinkingMode: "disabled"`), avoiding wasted tokens and reaching roughly one tenth of a yuan per thousand emails.

### B.2 Step-by-step registration and key creation

1. Visit the DeepSeek open platform: **`https://platform.deepseek.com`**.
2. Register / sign in, complete verification, and go to **“Top up”** for a small pay-as-you-go balance.
   - For example, a **¥10 CNY** top-up, at the measured average of ~89 Tokens/email, is enough to clean **more than 80,000 real emails** during off-peak hours.
3. Open **“API keys”** in the left menu and click **“Create API key”**.
4. Enter a label (e.g. `Clever-Inbox`) and **copy and save the generated `sk-...` key immediately** (the platform shows it in full only once).

### B.3 Exact parameters to enter in Clever Inbox

| Field | Suggested value |
| --- | --- |
| **Display Name** | `DeepSeek` (or any recognizable name) |
| **Base URL** | `https://api.deepseek.com` (the built-in endpoint normalizer makes both `https://api.deepseek.com` and `https://api.deepseek.com/v1` 100% compatible) |
| **API Key** | Paste the `sk-...` you just copied |
| **Model** | **`deepseek-flash`** |

Check **“Use the primary model for every task”** so all 10 slots share it. For very complex, long-horizon, multi-dimensional project comparison tables, optionally set the **“Comparison Table Organization”** slot to **`deepseek-v4-pro`** under `Settings → Models`.

### B.4 Off-peak savings and a one-line HTTP error diagnostic card

**Off-peak savings:**

DeepSeek’s official off-peak discount applies outside Beijing-time weekday `09:00–12:00` and `14:00–18:00`, and all day on weekends and public holidays. We suggest:

- The first import of thousands of multi-year historical emails;
- Or a full-library “Data Repair” re-clean;

be scheduled **in the evening or on weekends**, cutting the total cost roughly in half. Measured reference: cleaning 2,043 real emails costs about **¥0.23 CNY** off-peak versus about **¥0.47 CNY** during weekday peak.

**Common error diagnostic table:**

| HTTP status | One-line diagnosis |
| --- | --- |
| `401 Unauthorized` | The API key is mistyped, has extra spaces, or was deleted in the console ➔ replace the key. |
| `402 Payment Required` | The open-platform account balance is insufficient ➔ top up and resume from the checkpoint. |
| `404 Not Found` | The Base URL path is wrong or the model name is misspelled; Clever Inbox reports the exact slot and bad model name in a single request ➔ check it is `deepseek-flash`. |
| `429 Too Many Requests` | Instant concurrency hit the provider limit ➔ Clever Inbox shows a countdown cooldown and resumes seamlessly within seconds, no manual action needed; free test keys can switch to the 45 RPM stable profile. |

> With the above complete, you have the full path from installation through connection, sync, and fine-tuning. For daily use, read the [built-in manual](../src/docs/MANUAL.en-US.md); for deeper architecture, read the [Architecture & Maintenance guide](./ARCHITECTURE_AND_MAINTENANCE.en-US.md).