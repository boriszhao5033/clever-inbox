# Clever Inbox · Built-In User Manual

> This manual ships with the app and works offline. The right-hand assistant can also read it and answer setup or usage questions in plain language.

## 1. Product Purpose and Privacy Promise

Clever Inbox is a local-first workspace for email intelligence. It turns scattered mail into clear items, extracts key facts, produces daily briefings, and helps with screening, tracking, and organizing when you connect an AI service you control.

Message bodies, extracted items, rules, projects, and assistant memory are stored on this device by default. Text is sent to your configured service only when you explicitly start a task that needs AI processing. Keys also stay on this device and are never routed through a third-party relay.

## 2. Step One: Configure Model Keys

### 2.1 Two Ways to Configure

1. Open Settings → Task Models and enter the base address, key, and model name for each task you plan to use.
2. Open Settings → Key File Import, download the blank key template, fill it in with a local text editor, then drop it back onto the page or click to choose it.

If you use a single provider, turn on “Use the primary model for every task” so every task shares one connection. You can also enable “Reuse primary credentials” for selected slots only.

### 2.2 Key Safety

- Keys are stored only in the local database. After saving, the interface only shows a “Configured” status and never reveals the key or any part of it.
- The exported template never contains existing keys. It is safe to copy to another device and fill in by hand.
- A missing key never blocks saving. Add one before running that task; the interface shows a soft warning in the meantime.
- You can clear any key directly from its slot when it is no longer needed.

### 2.3 Test the Connection

After filling in the fields, click “Test Connection”. Success means the address, key, and model name work together. If it fails, check the network, confirm the address includes the correct path, verify the key has not expired, and make sure the model name is spelled exactly. You can stop a test at any time.

## 3. Workspace Layout and Controls

The workspace has a top bar, left navigation, central content area, right-hand assistant, and bottom status bar.

- **Left navigation**: Home, Rules & Filters, Project Tracking, Data Center, Settings.
- **Top bar**: Sync Now, Stop Task, User Manual, light/dark theme, collapse or expand the assistant, and the current environment label.
- **Resizable panes**: Drag a pane edge to change its width. Collapse a pane to free space, then expand it when needed.
- **Right-hand assistant**: One shared session window across every page, with new sessions, context usage, and context compression.
- **Bottom status bar**: Shows ready, fetching, cleaning, quick screening, deep extraction, complete, or cancelled, along with today’s usage and the number of unfinished messages.

Common controls:

- `Ctrl/Cmd + B`: collapse or expand the right-hand assistant.
- `Ctrl/Cmd + Enter`: sync now.
- `Ctrl/Cmd + Shift + L`: switch between light and dark themes.
- `Esc`: close the current dialog or drawer.

If a task is running when you try to leave the page, the app asks for confirmation so the work is not interrupted by accident.

## 4. Four Core Capabilities

### 4.1 Smart Inbox and Hard Verification

Smart Inbox first performs quick screening, then extracts key facts from messages that deserve a deeper look. Important fields such as verification codes, links, dates, and identifiers are checked against the original text: matches show as verified, while differences are marked clearly and never silently ignored.

Image-only mail can be recognized automatically. Blocked senders are skipped immediately and do not consume AI usage.

### 4.2 Rules and Filters

You can filter mail locally by keyword, sender, account, or tag without calling AI. The rule manager supports creating, editing, disabling, and deleting rules, along with tag colors, priority, and spam override behavior.

The assistant can suggest rule changes, but every data-changing suggestion requires your click on a confirmation card. Nothing is changed silently.

### 4.3 Project Tracking

Project Tracking gathers mail for the same project into one timeline. Switch between the timeline and a comparison table: the timeline is best for reviewing progress in order, while the table is best for comparing deadlines, amounts, status, and other key facts side by side.

If the assistant organizes a table incorrectly, use the “Manual Adjust” area to edit a cell, hide a column, or reorder columns. Manual edits are locked so later automatic processing cannot overwrite them.

### 4.4 Data Export and Archiving

The Data Center summarizes locally cached messages, extracted items, and briefings. Filter by time, account, tag, or sender before exporting for backup, long-term archiving, or further analysis in another tool.

Exports never contain keys. Before cleanup, export the range you need. Once you confirm cleanup, the local cache is removed, so proceed carefully.

## 5. Cost Control and One-Click History Organizing

Settings provides a daily usage reminder limit, set to 200,000 by default. When the limit is reached, automatic sync pauses and a banner appears; you can still click “Continue Manually” to process the rest of today’s mail.

The first time you organize historical mail, choose a time range and click “Estimate Mail Scope (Zero Cost)”. The app fetches and cleans locally, counts total messages, regular messages, verification-code mail, image-only mail, blocked mail, and cleaned characters, then shows an estimated usage range.

Tokens in this estimate are the billing units used by AI services. The figure is derived from local text volume and can differ slightly from actual provider billing. When the scope looks reasonable, click “Confirm and Start Smart Organizing”. You can stop or cancel while it runs.

## 6. Troubleshooting

- **A key is missing**: Add the key for that task slot in Settings. Saving is never blocked.
- **Connection test fails**: Check the base address, key validity, and model name, then confirm the network can reach the service.
- **Some messages are unfinished**: The bottom status bar shows the count. Click “Review and retry” to retry all or retry one by one. Retries use locally cached content and do not download mail again.
- **A task seems stuck**: Click “Stop Task” or the stop button in that panel. The interface unlocks immediately, and you can start again later.
- **The estimate range is empty**: Try a wider time range, or check whether the blocked sender list is too broad.
- **The interface language is wrong**: Choose the interface language in Settings or the first-run guide, then refresh.

## 7. Getting Help

Start with this manual. If something is still unclear, describe the current page and your goal in the right-hand assistant; it can combine this manual with the current view to suggest steps. Whenever a confirmation card would change rules, tags, or stored data, read the impact summary before applying it.
## 8. Quick Start Checklist

- First launch: confirm the interface language, then connect a working AI service.
- Import keys: prefer the downloaded template, fill it in locally, and drop it back.
- Read this manual first: learn where the panes, sync, stop, and retry controls are.
- Start small: organize the last 7 days before trying a larger range.
- Check cost: run the zero-cost estimate before starting the AI pipeline.
- Check key fields: verification codes, links, dates, and identifiers follow the verified result.
- Keep manual control: any AI result can be corrected by hand and will not be overwritten.
- Back up regularly: export the range you need in the Data Center before cleanup.
- When in doubt: stop the task first, then follow the troubleshooting checklist.