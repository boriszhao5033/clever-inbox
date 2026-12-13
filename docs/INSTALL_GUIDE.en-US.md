# Clever Inbox · Bilingual Installation Guide

[English](./INSTALL_GUIDE.en-US.md) | [简体中文](./INSTALL_GUIDE.zh-CN.md) | [Portal Home](../README.md) | [Configuration Guide](./CONFIGURATION_GUIDE.en-US.md) | [User Manual](../src/docs/MANUAL.en-US.md) | [Architecture & Maintenance](./ARCHITECTURE_AND_MAINTENANCE.en-US.md) | [AI Interface Spec](./AI_INTERFACE_SPEC.md)

> Applies to **v1.1.0** · Package: **`clever-inbox-v1.1.0.xpi`**. This guide is written for end users and IT administrators: install, verify permissions, upgrade without data loss, migrate, and test in isolation.

## 1. Requirements

| Item | Requirement |
| --- | --- |
| Mail client | **Thunderbird `128.0 ESR` or newer** (matches `manifest.json` `strict_min_version: "128.0"`) |
| Operating system | Windows, macOS, and Linux are fully supported |
| External dependencies | **None** — no external database, Python environment, or backend service |
| Network | Only a direct connection from your machine to your chosen OpenAI-compatible model API (or a private local deployment) |

Clever Inbox runs as a Manifest V3 extension and keeps all data on your machine. Confirm your Thunderbird version is at least 128.0 ESR via `Help → About Thunderbird` before installing.

## 2. Step-by-Step `.xpi` Offline Installation

### 2.1 Get the release package

Download the latest build from the official website at https://clever-inbox.mymemosync.com (direct package link: https://clever-inbox.mymemosync.com/downloads/clever-inbox-v1.1.0.xpi) or from [GitHub Releases](https://github.com/Boriszhao5033/clever-inbox/releases) as `clever-inbox-v1.1.0.xpi`. If you are a developer or need to build it yourself, run the following in the source root:

```bash
npm run build && npm run package:xpi
```

This writes a zero-dev-residue `clever-inbox-v1.1.0.xpi` to the project root.

### 2.2 Install in Thunderbird

1. Open Thunderbird and go to `Tools → Add-ons and Themes`.
   - Or press `Ctrl+Shift+A` (Windows / Linux) / `Cmd+Shift+A` (macOS).
   - Or use the top-right menu `≡ → Add-ons and Themes`.
2. In the top-right of the Add-ons and Themes page, click the **gear icon ⚙️**.
3. Choose **“Install Add-on From File…”**.
4. Select `clever-inbox-v1.1.0.xpi` in the file picker.
5. Review the permission prompt, then click **“Add”**.

### 2.3 Pin a toolbar shortcut

After installation, make it easy to open every day:

1. Right-click an empty area of the Thunderbird top toolbar and choose `Customize…`.
2. Make sure the **“Clever Inbox”** button is shown on the unified toolbar.
3. Click the **“Clever Inbox”** icon to open the full workspace in a dedicated tab.

> Tip: On first launch, the workspace walks you through language selection, AI service connection, and sync scope. See the [Configuration Guide](./CONFIGURATION_GUIDE.en-US.md) for details.

## 3. Minimal Permissions & Read-Only Safety Transparency

Clever Inbox requests only the minimum permissions needed for read-only mail access and the local workspace. The following maps directly to `public/manifest.json`:

| Permission | Purpose |
| --- | --- |
| `accountsRead` | **Read-only** enumeration of connected mail accounts and folder structure, so you can select mailboxes in the sync dialog. |
| `messagesRead` | **Read-only** access to headers, bodies, and attachment metadata within the selected time range. |
| `storage` | Stores the extension’s own lightweight local state. |
| `tabs` | Opens the Clever Inbox workspace tab and the standalone “locked modifications” review tab inside Thunderbird. |

The extension also declares these host permissions to reach your chosen model service:

| `host_permissions` | Purpose |
| --- | --- |
| `https://*/*` | Connect directly from your machine to your chosen cloud OpenAI-compatible API (e.g. `https://api.deepseek.com`). |
| `http://localhost/*` | Connect to a locally deployed private model service (e.g. Ollama / vLLM). |
| `http://127.0.0.1/*` | Same as above, covering the loopback address. |

### Safety red line

> Clever Inbox **never requests** `messagesDelete`, `messagesMove`, `messagesUpdate`, `compose`, or `messagesSend` — no write, delete, or send permissions at all. By the physical permission layer of the Thunderbird WebExtension API alone, original mail is locked to 100% read-only. Even if the code had a defect, the extension could not delete, move, or alter your original mail.

For deeper verification, see the [AI Reachability & Safety Report](./AI_REACHABILITY_REPORT.zh-CN.md) and the [AI Interface Spec](./AI_INTERFACE_SPEC.md).

## 4. Lossless Upgrade, Multi-Machine Migration & Isolated Testing

### 4.1 In-place lossless overwrite upgrade (critical)

When upgrading to a new `.xpi`:

- **Install the new file directly via “Install Add-on From File…”.**
- **Never click “Remove” first!**

Reason: Clever Inbox uses the fixed extension identifier `gecko.id: "clever-inbox@local.extension"`. During an overwrite install, Thunderbird **fully preserves** the existing `CleverInboxDB` IndexedDB database and smoothly performs schema and factory-prompt self-healing upgrades at startup.

If you click “Remove” first, the browser engine automatically clears the extension’s local IndexedDB storage, losing historical mail, extraction results, event chains, and configuration.

> In addition, the standard v1.1.0 build now ships a self-hosted auto-update manifest (https://clever-inbox.mymemosync.com/downloads/updates.json). After new versions are published, Thunderbird detects them and upgrades smoothly and silently, so you no longer need to download and reinstall the package by hand.

### 4.2 Multi-machine backup and migration

Before upgrading or switching computers, export a secret-free configuration checkpoint:

- Route one: `Settings → Cleaning & Briefing Instructions → Global Configuration Checkpoints`, then click **“Export current config”**.
- Route two: `Data Center → Workspace Configuration Backup & Migration`, then click **“Export workspace configuration (.json)”**.

On the new device: install `clever-inbox-v1.1.0.xpi` → enter your API key → import the `.json` checkpoint. All rules, three-stage instructions, memory notes, tracked projects, and locked modifications are restored. Key material is stripped automatically, so the file is safe to share.

### 4.3 Full uninstall and isolated Profile testing

Normal uninstall:

1. Open `Tools → Add-ons and Themes`.
2. Find **Clever Inbox** and click **“Remove”**.
3. To fully clear local data, remove the extension’s local storage after uninstalling (this is irreversible).

Developers and reviewers who need zero-interference isolation can use the Profile Manager:

```bash
thunderbird -P
```

Click **“Create Profile”**, name it (e.g. `CleverInbox-Test`), and install the `.xpi` inside that isolated profile. Test data is fully separated from your daily mail configuration.

> The `thunderbird` executable path varies by platform: typically `C:\Program Files\Mozilla Thunderbird\thunderbird.exe` on Windows, `/Applications/Thunderbird.app/Contents/MacOS/thunderbird` on macOS, and distribution-specific on Linux.

## 5. Common Installation Issues

| Symptom | What to check |
| --- | --- |
| Cannot select the `.xpi` file | Confirm the file ends in `.xpi` and was not re-compressed by another tool. |
| No entry point after install | Use `Customize…` to drag the “Clever Inbox” button onto the toolbar. |
| Data seems missing after upgrade | Check whether “Remove” was clicked; if so, use overwrite installation from now on. |
| Workspace says no mailbox connected | Set up at least one mail account in Thunderbird, then return to Clever Inbox to sync. |

Next: finish AI service and sync scope setup in the [Configuration Guide](./CONFIGURATION_GUIDE.en-US.md); for daily use, open the [built-in manual](../src/docs/MANUAL.en-US.md) anytime.