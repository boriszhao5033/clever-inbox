# Clever Inbox · Built-In User Manual

> Current version: v1.1.0 · This manual ships with the extension and works offline. The right-hand Global Assistant can also read it anytime to answer your usage questions.

Clever Inbox is a local-first workspace for your mail. It connects to your own AI service, automatically screens, extracts, and categorizes hundreds of messages, and turns them into a daily briefing you can scan at a glance. All analysis and organization happen on your own computer, and it **never deletes, moves, or changes a single original message in your Thunderbird mailbox**.

## Chapter 1: 3-Minute Quick Start

The first time you open Clever Inbox, a four-step setup guide walks you through everything in just a few minutes.

### 1.1 Step 1: Connect Your AI Service Key

1. The first step lets you choose the interface language: Simplified Chinese or English. You can change it later in Settings → General Preferences.
2. The second step asks for the main model connection:
   - Set the base address to `https://api.deepseek.com`.
   - For the model name, the recommended first choice is cost-effective, fast-responding `deepseek-flash`.
   - Paste your key, click "Test Connection", and wait for "Connection successful."
3. "Also reuse primary model for all other tasks" is checked by default, so one key can power every organizing task. If you want a different model for each task, click "Advanced Setup (Assign Models by Task)".
4. You can also click "Download Blank Key Template", fill in the address, model, and key, then "Drop a completed key file here, or click to choose" to import them in bulk.

> Keys are saved locally and one-way only; the interface never shows them again. If you later change the address or model, re-paste the key so the update is applied together.

### 1.2 Step 2: Sync Mail with the Right Time Span

- Click the blue "Sync Now" at the top right, or pick the mailboxes to import on the last step of the setup guide.
- In the "Sync Scope" window, under "Recent time span", there are eight quick buttons: `7d`, `1m`, `3m`, `6m`, `1y`, `2y`, `5y`, and `10y`. You can also set a custom number of days, months, or years, or switch to "From a start date" to pick an exact day.
- For a first run, start with `7d` or `1m` to see results in seconds. Once it feels right, return to "Sync Now" anytime and widen the range to `3m` or `1y`.
- You can stop syncing at any moment, and every message already imported is kept.

### 1.3 Step 3: Review the High-Priority Radar and Today's Briefing

Once sync finishes, go back to Home to start working through your inbox:

- The "High-Priority Radar" at the top automatically surfaces near-term deadlines, urgent to-dos, and important verification codes.
- "Today's Briefing" streams in section by section, so the first points appear within a second or two.
- Click any card or message to open the details and keep reading, translating, or acting on it.

## Chapter 2: Home Workspace Tour

### 2.1 High-Priority Radar

- The radar focuses only on what truly matters: near-term deadlines, urgent to-dos, and important verification codes.
- The panel arranges into 1 to 4 columns based on window width, packing more on wide screens and staying readable on narrow ones.
- To see more reminders, drag the bottom edge downward to add more visible rows at the current height. Double-click the bottom edge, or click "Reset default height", to restore it in one click.
- When you finish a card, click "Acknowledge" on it to clear the alert.
- If a lot of older reminders pile up, click "Acknowledge >6m" to clear them in bulk. A toast with "Undo" appears at the bottom, and you have 8 seconds to change your mind.

### 2.2 Today's Briefing and Custom-Range Briefings

- Choose any briefing scope you like: "Since last briefing", "Today", "Last 7 days", "Custom dates", or "All mail".
- After you click "Generate Briefing" or "Refresh Briefing", content streams onto the screen section by section, and category capsules color themselves automatically so key items stand out.
- If you press stop while it is still writing, the app cleanly restores the previous complete briefing and never leaves a half-written one.
- Click "History" to preview, copy, or download past briefings, and to clean up briefings you no longer need.

### 2.3 Two-Mail-View Reading and In-Place Translation

- The left inbox list switches between "Smart Clean View" and "Original Mail View", and tabs let you switch between multiple accounts.
- Click "↑ Pin to Top" to bring the reading area to the top; drag the bottom handle down to stretch the reading area, and double-click or click "Reset Screen Height" to restore it.
- The right detail header switches between "Cleaned View" and "Original View". The original view offers "Web Layout" or "Plain Text", and you can toggle "Show Remote Images" as needed.
- The detail header keeps a standing "AI Translate" bar: "Original | Translated | Bilingual", plus a target-language picker and "Retranslate". Web-layout translation keeps the original images, tables, styles, and hyperlinks in place, and finished translations are cached locally so opening the same mail again needs no repeat request.

### 2.4 Manual "Locked Modification" and Ignoring Mail

- Expand "Locked Modification" on the right of the details to pin this message's category, extra tags, priority, title, summary, and extracted details by hand, then click "Save Locked Modification".
- Once locked, daily re-analysis and regular data repair never overwrite your edits. To change them, edit and save again, or click "Unlock (Keep Current Values)" to remove the protection.
- For low-value mail you do not care about, click "Ignore Message". In Settings you can choose whether ignored mail is "Collapse at the bottom of the list" or "Hide completely", and you can always click "Restore Message" to bring it back.

## Chapter 3: Classification Rules & Filtering

### 3.1 Create and Adjust Category Rules

- Open the "Rules & Filters" page, then click "New Category Rule" or edit an existing one.
- Each rule can configure:
  - A category name and color.
  - A "Use this rule name as fixed briefing prefix" switch.
  - A "Matching Hint" that describes, in one sentence, what this mail looks like.
  - A "Display Style": "Alert Card", "Table Row", or "Compact List".
  - A "Keep even if mail looks promotional" switch.
  - Custom extracted details, each of which can turn on "Exact text check" so extracted numbers and dates are provably present in the original text.
- Every change automatically keeps the most recent 10 configuration snapshots, so you can click "Restore" whenever you are not satisfied.

### 3.2 Colored Category Capsules in Briefings and Lists

- The color you choose in a rule flows automatically to the Home list, the detail tags, and the category capsules inside Today's Briefing.
- Key items therefore stand out at a glance, so you can tell what matters without reading every message.

### 3.3 Fuzzy Search and Precise Conditional Filtering

- The search box at the top of the Home inbox ("Search sender, subject, or keyword") runs smart fuzzy matching. Type a keyword to search across subjects, senders, summaries, extracted details, and tags together, entirely on your computer with no AI usage.
- Click "Filters" to open the filter drawer and combine precise conditions: categories, uncategorized, priority, sender contains, start date, end date, has attachments, and locked modifications only.
- On the "Rules & Filters" page, "Manual Mail Screening" is handy for filtering while you look, while "Filter by tag" uses the tag pool to match messages carrying a specific tag.

### 3.4 Blocked Senders and Scan Scope Management

- In "Settings → General Preferences → Blocked Senders", add sender addresses you do not want sent to AI. Mail from these senders is skipped entirely and uses no model quota.
- In "Settings → Accounts & AI Scope", set an "Earliest date" per mailbox so older history is skipped automatically.
- If you want to change which folder types are scanned (Inbox, Sent, Archive, or a custom folder), just tell the right-hand Global Assistant and it will set it up in one sentence.

## Chapter 4: Project Tracking — Event Chains & Comparison Tables

### 4.1 Automatic Event Chain Tracking and No-Revival Batch Management

- The system links related mail on the same topic into a time-ordered event chain, using either "Auto-discover and update chains" or "Only update existing chains". A single chain holds up to 100 progress nodes.
- You can also click "Create Event Chain" from a message's details, or manually add "+ Log Offline Progress" for things that happen outside mail.
- Click "Batch select" in the sticky toolbar to tick several chains, or "Select all in filter", then "Archive selected", "Move selected", or "Delete selected" in one pass.
- After a permanent delete, the system remembers the cleanup, so a later sync will not rebuild the same old matter and bring it back. If you deleted by mistake, click "Undo" in the bottom toast to restore it.
- Open "Manage / Edit" to adjust node times, add or remove linked mail, split or merge chains, or click "Clean Invalid and Single-Mail Junk Chains" to keep the list tidy.

### 4.2 Create Tracked Projects and Smart Multi-Dimensional Comparison Tables

- Click "New Project" on the left to set a project set, keywords, linked categories, and a tag color.
- Switch to the "Comparison table" view to "Add Column" or "Add Row" by hand, or click "Organize Table in Assistant" and let AI distill a structured, multi-dimensional comparison table from linked mail.
- The table updates incrementally by row and column, changing only the relevant parts while leaving everything else intact.
- Click any cell to edit it by hand; the edit automatically gains "Locked Modification" protection, so later AI table updates never overwrite a locked cell. Click the lock icon on the cell to unlock it.

## Chapter 5: Global Assistant — Natural-Language Control Guide

The right-hand "Global Assistant" supports multiple sessions and lets you hand off tedious work in the most natural, everyday words.

### 5.1 Everyday Command Examples

- Govern mail across the whole library by condition, for example "mark all verification code emails as ignored" or "ignore every promotional email from three months ago".
- Acknowledge Home high-priority radar with exceptions, for example "except scholarships and rent bills, mark all other high-priority reminders as acknowledged".
- Clean up stale event chains in bulk, for example "delete the free event chains that have been idle for more than 14 days and are unrelated to job hunting".
- Do more in one sentence: create or edit a category rule, switch to dark theme and an accent color, create a project and organize its comparison table, generate a topic briefing on demand, or adjust the staged organizing instructions.

### 5.2 Safety Confirmation and Empty-Filter Protection

- Every action that changes data strictly follows the rule "preview the confirmation card first, then click 'Confirm & Apply' to make it take effect". Nothing happens behind your back.
- When you ask it to "process the current filter" but the page has no filter set, the assistant stops and warns you automatically, so it never sweeps your whole mailbox at once.

### 5.3 Large-Batch Notices, Standalone-Tab Review, and Double Undo

- When a single action affects 50 items or more, the confirmation card shows a clear large-batch notice and lets you "Show details"; after you confirm, it runs safely in batches.
- For batch "Locked Modification" changes, you can open a dedicated review window, expand it to fullscreen, or click "Open in a New Tab" for a wide, line-by-line review.
- Every applied confirmation card offers its own "Undo" button, and every conversation bubble offers "Roll back before this turn". You can therefore fully restore multi-step changes in reverse order whenever you want.

### 5.4 Long-Term Memory Notepad

- Click "Memory Notepad" at the top of the assistant, or simply tell the assistant to remember your background and preferences.
- Notes can be transparently reviewed by "Global", "Chat Only", a specific project, or a specific category, and you can pin, edit, or delete them, so you always know exactly what the assistant remembers.

## Chapter 6: Data Center, Settings & Troubleshooting

### 6.1 The Difference Between "Refresh" and "Sync Now"

- "Refresh" on the left only re-reads data already saved on your computer to align lists and counts. It never fetches mail online and uses zero quota.
- "Sync Now" on the right connects to your mail client, incrementally pulls new mail, and sends it to AI cleaning. It is the one that truly fetches new mail.

### 6.2 Synced-Range Memory

- Under each mailbox account you will see the synced date range, for example "Synced: 2026-11-13 to present".
- Clicking sync again only scans the newest mail. When you widen the span from `7d` to `3m` or `1y`, the system automatically works out and fetches only the history gaps not yet covered, so it never wastes traffic on repeats.

### 6.3 Data Repair and Repairing Incomplete Bodies

- After changing category rules or cleaning instructions, open "Data Center → Data Repair" and choose "AI step-by-step audit and targeted repair (recommended)" or "Full re-run with current instructions".
- Repair automatically skips mail that already matches your current instructions and protects your locked modifications. You can pause at any time, resume from the breakpoint, and use "Undo last repair".
- If an older message body was not fully read during fetching, use "Repair Incomplete Historical Bodies (Zero-Token Local Re-Read)". It runs entirely on your computer and uses no model quota.

### 6.4 Four-Stage Fine-Grained Local Cache Cleanup and Re-Import Blocks

- In "Data Center → Fine-Grained Local Cache Cleanup", precisely clear local copies by processing stage (pending / not cleaned, quick screening done only, cleaning failed, deep extraction complete), tag, priority, and time range.
- There are two cleanup modes:
  - "Full clear · no trace": clears local copies, so a later wider sync can import them again.
  - "Clear and block re-import": clears local copies and records a block under "Blocked Re-import Records", so later syncs skip these messages automatically. You can review or "Remove record" at any time.

### 6.5 Global Configuration Checkpoints and Daily Usage Guard

- In "Settings → Cleaning & Briefing Instructions → Global Configuration Checkpoints" (or "Data Center → Workspace Profile Backup"), you can "Create Configuration Checkpoint", "Pin" an important one, click "Preview Differences", then "Export current config" or "Export file" to save it locally. Exporting strips all model keys automatically, so it is safe by design.
- On a new computer, use "Import checkpoint file" to restore the whole set of rules, instructions, memory, projects, and locked modifications.
- In "Settings → Usage Guard & Cache", set the "Daily reminder limit" (default 200,000). Manual batch tasks can be exempted from pausing at the limit by default, and you can switch the API rate profile as needed.

### 6.6 Common Error Diagnostic Cards

When something goes wrong, a plain-language diagnostic card explains the cause and the fix. Common cases include:

- A wrong model name: the card names the exact task slot and the current model, and offers "Open models & keys settings" in one click.
- An invalid key or insufficient balance: the card tells you to check the key and account balance, then retry.
- Too many requests: the app automatically enters a countdown cooldown and resumes seamlessly afterward, with no manual action needed.
- No mailbox detected: confirm Thunderbird is connected and its accounts are readable, then reopen the "Sync Scope" window and try again.

### 6.7 100% Read-Only Privacy Promise for Original Mail

All of Clever Inbox's analysis, organizing, ignoring, and local cache cleanup work only on this computer's extension storage, with no third-party relay server. At the permission level, it never deletes, never moves, and never modifies a single original message in your Thunderbird mailbox. Your mail always belongs only to you.

### 6.8 Official Portal & Open-Source Repository

- Official portal: https://clever-inbox.mymemosync.com — generate a local key configuration file and download the latest build right in your browser, with all key generation happening on your own computer.
- Open-source repository: https://github.com/Boriszhao5033/clever-inbox — read release notes, report issues, or contribute improvements.
