# Clever Inbox · Built-In User Manual

> Version v1.0.5. This manual ships with the app and works offline. The right-hand AI assistant can read it on demand and answer setup or usage questions in plain language.

## What's New in v1.0.5

- **Bulk-ignore verification codes or promotional mail across the whole library in plain language.** You can simply tell the assistant "mark all verification code emails as ignored" or "ignore every promotional email", and it handles matching mail across your entire local library in one pass instead of only what is on screen. When no page filter is active, the assistant stops and warns you first, so it never ignores your whole mailbox in one sweep.
- **High-priority reminder acknowledgements are stored locally in a leaner way.** The Home high-priority radar now reads and writes acknowledgement state more lightly without piling up redundant data; on upgrade, older records migrate to the new approach and stale entries are cleaned up. The panel also adds an "Acknowledge >6m (N)" button that marks stale reminders older than 6 months with no future deadline as acknowledged in one click, with an 8-second undo toast.
- **Configuration checkpoints can be freely exported and imported on this computer.** In Settings -> Cleaning & Briefing Instructions -> Global Config Checkpoints, you can export an individual saved checkpoint or the current active configuration to a local file, with all model keys stripped out automatically. You can also import a checkpoint file you exported earlier, then preview the differences or restore it.
## What's New in v1.0.4

- **Changes show up right away.** After you change something on any page, the Home lists, Project Tracking, and every count read the latest local data and update immediately, with no manual page refresh.
- **A Refresh button in the top bar reads only local data.** A new Refresh button sits just left of Sync Now. It re-reads data already saved on this computer, never fetches new mail online, and never uses model quota, so one click brings the whole workspace up to date.
- **The Home high-priority radar lays itself out and grows when you drag.** The panel arranges into 1 to 4 columns based on screen width. Drag the bottom edge downward to add more visible rows on top of the current height and see more reminders, and press Restore Default Height to return to the default size in one click.
- **The assistant's currently shown scope follows the cards the radar actually expands to.** When you ask the assistant to handle radar reminders, choosing the currently shown scope matches exactly the reminders visible on screen, so it handles exactly what you see, no more and no less.

## What's New in v1.0.3

- **Mail account reading is steadier and faster.** When you open the sync scope window, it first shows a "Reading mail accounts..." loading note and then lists the mailboxes you can pick. If the mail service temporarily fails to answer, the app fills in accounts from mail it already has locally. If nothing can be read, it now shows the specific reason instead of a vague message.
- **Reading back through assistant history keeps its place.** Scrolling up through earlier messages in the right-hand assistant no longer snaps you to the bottom, while new content still follows automatically when you are near the bottom. A floating Back to Bottom button returns you to the newest message whenever you want.
- **More than a hundred stale event chains can be cleaned in one conditional pass.** You can clear over a hundred long-idle chains that do not match certain keywords in one everyday request. The confirm card calls out how many items are affected, changes are applied safely in batches with live progress, and the whole change can still be undone in one click.
- **A wrong model name is explained immediately.** If the model name for a task slot does not exist, the assistant now says which task and which model are involved, and offers both Open Models & Keys Settings and a one-click Retry instead of retrying a broken request over and over.
- **Configuration checkpoints now protect locked modifications too.** A global configuration checkpoint also records the changes you locked by hand, and restoring the checkpoint brings those locked values back with the rest of your setup.

## What's New in v1.0.2

- **The assistant checks names first and never assigns the wrong home.** Before creating or changing event chains, projects, categories, or memories, the assistant now confirms that the name really exists. If a project or category is missing, it politely lists the current choices and asks you to confirm instead of inventing one or attaching your request to the wrong place. When you ask for a free event chain, it is placed exactly where it belongs as an independent chain that is not part of any project.
- **Large cleanups land in one pass, and the confirm card shows exactly what will change.** You can now clear hundreds of long-idle free event chains or thousands of high-priority reminders in one request. When a request covers more than 50 items, the confirm card shows a clear notice and lets you expand the full list. The high-priority reminder card can switch in one click between "only what the Home panel currently shows" and "all unhandled reminders", and every confirm card shows the real names plus the values before and after the change, so what you approve is exactly what happens.
- **Processing stages stay visible, errors are easy to understand, and reading back never jumps.** While the assistant thinks and queries, it now shows the current stage in real time so you know what it is doing. If a timeout, an invalid key, an exhausted allowance, or a network interruption occurs, it explains the cause in plain language and offers a one-click retry or a button to open Settings. Scrolling up through earlier conversation no longer snaps you back to the bottom; a floating Back to Bottom button returns you whenever you want.
- **Batch deletion and undo in lists are much smoother.** The batch toolbar at the top of Project Tracking now stays fixed while you scroll, so it is always within reach. Delete confirmation opens as a centered dialog, and after completion the bottom notice lets you pause the countdown by hovering, close it at any time, and undo in one click, with faster and steadier local saving and undo.
## What's New in v1.0.1

- **Batch selection and tidying for event chains.** In Project Tracking, click Batch Select to tick several chains and delete or archive them in one go. Deletion asks for confirmation first, then shows Undo so an accidental delete can be restored immediately. Permanently deleting a chain records that cleanup, so later syncs do not rebuild the same matter automatically and bring it back. Archived chains remain available under Archived, where you can unarchive one at any time to return it to the list. Nodes inside a chain can be removed in bulk too: tick several linked messages or offline progress notes and remove them together after confirmation. Original mail is always untouched.
- **More natural conversations with the assistant.** You can acknowledge high-priority reminders with everyday exceptions, for example "mark everything as acknowledged except internships and tolls". You can filter the mail first and then say "ignore all messages in the current filter". To clean up briefing history, simply state how many recent briefings to keep, for example "keep only the latest 10 briefings". Every data-changing action still shows a confirmation card first.

## What's New in v1.0.0

- **Today briefing streams to the screen in seconds, section by section.** After you click generate or refresh, the first points begin to appear live within a second or two, and the colored category tags light up in step. If you press stop while it is still writing, the app immediately drops the unfinished draft and restores the previous complete briefing, so it never leaves a broken briefing and never advances the everyday briefing progress anchor. The briefing automatically ignores one-time verification codes older than 30 minutes and favors important to-dos, bills, and ongoing matters; very large topic briefings are split into parallel sections that are refined and then combined into one finished piece.
- **A transparent three-step finish and mis-click protection after bulk organizing and repair reach 100%.** Once every message is fully processed at 100%, the Data Center and the bottom status bar show, in order, "Emails processed · Reconciling event chains (1/3)…", "Cleaning redundant and orphan tags (2/3)…", and "Refreshing workspace views (3/3)…", while the pause and stop buttons are temporarily locked to "Finalizing…" so a last-second mis-click cannot interrupt the local save. The whole finish is also noticeably faster.

### Carried over from v0.1.15

- **Faster, steadier bulk organizing and repair.** Light and heavy mail are now sorted into smart buckets, and several items from the same message are handled together, so thousands of messages finish in far less time with more consistent results.
- **Safe automatic pause when throttled or out of allowance.** When the service keeps limiting requests, or your account runs out of allowance and the task cannot move forward, the app now pauses safely and saves the full checkpoint. The status bar and Data Center explain why, and once your allowance is restored you can continue from the breakpoint in one click.
- **Self-healing on stalled connections and a smooth interface while running.** The app now detects empty waits that carry no real content and takes over promptly, so scrolling and reading stay light and smooth while organizing runs in the background. Any changes you lock by hand stay under priority protection and are never overwritten by work still in flight.

### Carried over from v0.1.14

- **Locked edits keep results exactly as you approved them.** You can lock a message's category, tags, priority, title, summary, and extracted fields, or a single cell in a project comparison table. Once locked, daily cleaning, data repair without the overwrite option, and table refreshes never overwrite it. Unlocking removes only the protection marker and keeps the current displayed value exactly as shown.
- **Review locked edits in a dedicated window.** When the assistant prepares to lock or unlock a batch, it opens a Locked Edit Review window that lists each target, field, and before and after value. You can expand it to full screen or open it in a separate browser tab for a wide side-by-side review. If a later step depends on the lock taking effect first (for example unlocking a batch before re-cleaning it, or locking new values before refreshing a table), the app shows this window first and then continues the follow-up automatically once you confirm. In Settings you can also enable "auto-approve locked edits" so these confirmations pass without a popup.
- **Let the assistant govern ignored mail and the high-priority radar.** You can ask the right-hand assistant to ignore or restore single or batch mail, or to mark a Home high-priority radar item as acknowledged. Every change shows a confirmation card first, can be undone with one click, and can be rolled back with the whole conversation turn. The Home radar updates right away with no refresh.
- **Hand the full project lifecycle to the assistant.** The assistant can create or update a project's name, description, keyword filters, linked category rules, color, stage, and status label; bind or exclude messages by hand; ignore or restore a project; and delete a project behind a clear high-risk warning. When a project is deleted, its event chains become free chains, and the whole change can still be undone in one click.
- **Tune appearance and reading habits in a sentence.** You can ask the assistant to switch between light, dark, or system theme, choose a preset or custom accent color, turn the startup daily briefing on or off, and choose whether ignored mail is collapsed or hidden. Each change shows its before and after value and can be undone with one click.
- **Blocked re-import records and saved configurations: see, lock, and safely restore.** The assistant can read blocked re-import records and saved configurations, filtered by account or keyword. You can ask it to remove or clear records, lock or unlock a saved configuration, or restore an older configuration after seeing a difference preview. Before restoring, the app keeps a full copy of the current workspace, so even the restore itself can be undone.
- **Local cleanup is now reversible.** When you ask the assistant to clean local mail copies (up to 2000 messages per request), the app writes a short-term recovery snapshot before deleting, so you can undo it with one click or roll back the whole conversation turn, restoring bodies, extracted results, locked edits, and related records. All cleanup applies only to the plugin's local storage and never deletes or changes any original mail in your mail client.

### Carried over from v0.1.13

- **Faster organizing and leaner repairs:** A batch now handles more messages smoothly at once, so the whole organize finishes noticeably sooner. Data repair first runs a quick zero-call check and only audits the messages that truly need an update, skipping anything that already matches your current instructions.
- **Live in-flight progress while running:** While organizing or repairing, progress now shows how many messages are being worked on right now, how many are done, and how many are still queued, so you always know the pace instead of waiting on a silent screen.
- **Pause stops instantly and never overwrites unfinished mail:** Pressing pause or stop takes effect in an instant, cancels requests already in flight, and leaves unfinished messages exactly as they were, so nothing is overwritten with half-finished content. You can continue later and pick up cleanly from the breakpoint.
- **Optional parallel accelerator pool:** In Settings you can optionally add up to two batch accelerator services so a large organize can spread its requests across several lines and finish faster. Addresses and keys are stored locally one way only, and the screen shows mask-only status.
- **Automatic cleanup of stray fragments:** At the end of each run the app now clears orphaned fragment tags and invalid single-message chains, keeping your tag pool and project tracking tidy while fully preserving the normal content you edited by hand.
- **Smoother scrolling in Rules & Filters and Project Tracking:** The tag pool and matched mail in Rules & Filters, and the event chains in Project Tracking, now load gradually as you scroll: the first batch appears quickly and more flows in seamlessly as you scroll down, so thousands of tags or chains open instantly.

### Carried over from v0.1.12

- **Built-in instructions level up smoothly again:** The built-in organizing instructions move to a newer version. Any stage you never edited upgrades on its own, while anything you wrote yourself is kept exactly as written with a clear compare-and-switch notice.
- **Automatic batch rescue and smart trimming:** If one message in a batch is unusually long or malformed, the app keeps the rest of the batch and handles the problem message on its own, and trims a single over-long message to a sensible length so the whole batch does not fail.
- **Steadier and more focused event chains:** Each chain is written from one unified entry only, which avoids duplicates and conflicts. Related mail is matched more finely by organization and topic, and unrelated clutter is filtered out so the wrong messages are less likely to be joined.
- **A cleaner, more complete stop:** After you press stop, an old run can no longer write its pending results back, and a new organize starts cleanly from the beginning without mixing old and new results.
- **Repairs that use less of your allowance:** Before each repair, the app runs a quick zero-call check and skips any message that already matches your current instructions, so only what truly needs fixing is processed.
- **Smoother hand-off from screening to deep reading:** Once a quick screening batch is done it flows straight into the deeper processing, so batches keep moving one after another with less waiting.
- **More relaxed request pacing:** The brief cool-down when the provider signals too many requests is now managed separately from the wait for a single request, so a short too-many-requests notice no longer trips up a long request that is already underway.

### Carried over from v0.1.11


- **Read every message in your own language from one toolbar:** The mail detail toolbar now keeps Original, Translated, and Bilingual side by side, with a target-language picker and a Retranslate button. It works in Clean Layout, in the original web layout where pictures, tables, and links stay exactly where they were, and in plain text. The app reuses the task model and keys you already configured, and it loads a saved local translation instantly when you open the same message and view again.
- **A Home reading area that fits your screen and stretches on demand:** The three-pane mail area now fills the full visible screen height by default, so you can read with less scrolling. Click Pin to Top to bring the reading area to the top, or simply scroll down for a full-screen view. Drag the bottom handle to stretch the area taller when you want more room, and double-click the handle or click Reset Screen Height to return to screen height.
- **More room when you need it:** In mail detail, click the > button on the right summary panel to fold it into a slim rail and let the message body fill the width; click < to bring it back. The left and right side panes can also be folded together for a clean full-width reading view.
- **One-click chain reading and a clear progress limit:** The Related Mail area gains a read-only Event Chain tab that follows the chain from oldest to newest, highlights the message you are reading, and lets you jump to other mail and offline progress in the same chain. Each chain can hold up to 100 progress nodes; when it is full, the app keeps the chain intact and tells you to split it or start a new one instead of silently dropping progress.

### Carried over from v0.1.10

- **Default instructions upgrade on their own:** When the app ships improved built-in guidance, any stage you never edited is refreshed automatically and quietly. If you have written your own instructions, they are kept exactly as written; a clear notice tells you a newer built-in version is available, lets you compare the two, and lets you switch to the new version with one click when you are ready.
- **A much faster first full organize and data repair:** Many messages are now handled at the same time with no artificial waiting. Ordinary promotions, settled receipts, and expired verification codes are finished in one quick step, while only genuinely detailed mail goes through deeper reading. A gentler protection option capped at 45 requests per minute is still available for free keys that need it.
- **Data repair keeps running when you change pages:** Leaving the Data Repair area no longer interrupts it. When you come back, the live progress, counters, and controls are still there and continue exactly where they are.
- **Richer event chain tools:** Choose whether the app discovers and updates event chains automatically or only updates chains you already have. View every chain strictly from oldest to newest or newest to oldest. Build a chain from a single email and let the app pull in closely related messages, open a detailed management window to change a node's date and time, add or remove linked mail, split one chain into two, merge several chains, and clean up empty or single-message clutter with one click.
- **A Home page that opens instantly with thousands of messages:** The list shows the newest fifty messages first and quietly loads more as you scroll, so a mailbox with several thousand messages opens right away. Changing a search or account view returns to the top of the results almost instantly.

### Carried over from v0.1.9

- **Read mail right away on first import:** The first organize imports your local mail immediately so you can read and search it, then organizes from the newest message to the oldest so the last one to two weeks are ready first. If it is interrupted, it resumes automatically next time.
- **Faster multi-message processing:** Similar messages are grouped into a batch, which dramatically cuts network round-trips and finishes sooner. If one unusual message cannot be read, it is handled on its own without disturbing the rest of its batch.
- **API Rate Profile:** Under Settings in Usage Guard & Cache you can choose Steady Guard, Balanced, or High Throughput to match your provider's capacity.
- **Automatic cooldown notice:** When the provider signals too many requests, the app briefly cools down and shows "cooling down Xs before continuing..." at the top, then continues seamlessly without interrupting the task.
- **Batch exemption from the daily reminder limit (on by default):** Manual full-library repairs and first-time organizing no longer pause partway at the daily reminder limit. Clear the checkbox if you prefer to enforce the limit strictly.

### Carried over from v0.1.8

- **Much faster data repair:** A repair now checks many messages in parallel and skips anything that already meets your current instructions, so it finishes far sooner and uses less of your daily allowance.
- **Accurate progress:** The progress bar shows exactly how many messages are done out of the real current scope, with a precise percentage, even after you change a filter partway through.
- **No accidental changes while repairing:** While a repair is running or paused, the scope, account, mode, and overwrite-locked-modification switch lock automatically so you cannot misfire.
- **See the model in use:** The Data Repair area clearly shows which model is actually handling the audit and deep extraction right now.
- **Save and resume:** Switching pages, reaching the daily usage reminder, or pressing pause saves your progress automatically. You can continue later in one click or discard it. The right-hand AI assistant can continue the last unfinished repair too.
## 1. Quick Start and the Four-Step First-Run Guide

On first launch, Clever Inbox opens a four-step guide so you can get ready in a few minutes.

### 1.1 Step One: Choose the Interface Language

- Choose Simplified Chinese or English.
- The language applies to navigation, buttons, notices, and this manual. You can change it later under Settings → General & Appearance.
- Interface language and AI output language are independent. Changing the interface language does not rewrite existing summaries or briefings.

### 1.2 Step Two: Add a Key or Import a Key File

You can connect your own AI service in two ways:

1. Under Settings → Key Management, create a named key, enter the service address, key, and model name, then click Test Connection.
2. Drag a `.env`, `.txt`, or `.key` key file into the window, or click to choose one.

After import, each task slot shows whether a key is configured, but the key itself is never displayed. You can:

- assign different models to different tasks;
- reuse one named key for every task slot in one click;
- reuse the primary key for selected slots only;
- test connectivity at any time, and stop a test while it runs.

A missing key never blocks saving other settings. Add one before running that task; the interface shows a gentle warning in the meantime.

### 1.3 Step Three: Read the Manual

- Open this manual at any time with the Manual button in the top bar.
- The manual switches between Chinese and English and opens inside the current window.
- The right-hand AI assistant can also read this manual, so you can ask questions such as “How do I set a daily usage limit?” or “How do I clean local cache?”.

### 1.4 Step Four: Choose Mail Scope and Start the First Organize

- Select the mail accounts to process.
- Choose a history range or a custom start date.
- Click Estimate Mail Scope. The app fetches and cleans locally, then shows the estimated message count and usage range with zero AI calls.
- When the scope looks reasonable, start the first organize. You can stop or cancel at any time.

## 2. Workspace Layout and the Light/Dark Theme

### 2.1 Three-Pane Layout and Shortcuts

The workspace has a collapsible left navigation rail, a top status and sync bar, a central content area, and a collapsible right-hand AI assistant sidebar.

- Left navigation: Home, Rules & Filters, Project Tracking, Data Center, Settings.
- Top bar: Sync Now, Stop Task, Sync Scope, Manual, theme switch, and collapse or expand the assistant.
- The left rail and right assistant can both collapse to free space for the main content.
- Appearance supports three modes: Light, Dark, and Follow System.
- Under Settings → General & Appearance, choose one of eight preset accent colors or open the custom color picker to adjust hue, tune brightness and saturation, type a color value, and preview light and dark results side by side.

Common shortcuts:

- `Ctrl/Cmd + Shift + L`: switch between Light, Dark, and Follow System.
- `Ctrl/Cmd + B`: collapse or expand the right-hand AI assistant.
- `Ctrl/Cmd + Enter`: open the sync scope window, then sync now after confirmation.
- `Esc`: close the current dialog or drawer; in the mail list it also clears the current selection.

### 2.2 Home Scrolling and the Adjustable Today Briefing

- Today Briefing starts expanded and can collapse into a compact single-line title bar.
- Click Fit Content to fully expand the briefing.
- Drag the horizontal handle at the bottom of the briefing to raise or tighten its height; double-click the handle to restore the default height.
- When the briefing is expanded or taller, scroll down the whole Home page to browse and operate the three-pane mail workspace below.
- The mail list and mail detail are never squeezed, and scrolling stays smooth.
- The three-pane mail area fills the full visible screen height by default. Click Pin to Top to jump the reading area to the top, or scroll down for a full-screen reading view.
- Drag the bottom handle of the mail area to stretch it taller when you want more room. Double-click the handle or click Reset Screen Height to return to screen height.
- The list opens with the newest fifty messages and quietly adds more as you scroll near the bottom, so a mailbox with thousands of messages opens instantly; changing the search text or account returns the list to the top almost immediately.

- The priority radar collapses to a single line when nothing urgent needs attention, expands when urgent mail arrives, and can be resized with the drag handle.
- Dismissed radar items stay hidden on the next visit until you clear the dismissed list.

### 2.3 Mail Detail Split View and Right-Side Vertical Split

- In mail detail, the left side is the body and the right side is the information panel; drag left and right to adjust widths.
- The right information panel has Summary / Key Facts / Locked Modification on top and Related Mail below.
- Drag the divider between them to adjust the height ratio; double-click the divider to restore the default ratio.
- Related Mail can collapse or expand in one click.
- Click the > button on the right summary panel to fold it into a slim rail and let the message fill the width; click < to bring the panel back. The left and right side panes can also be folded together for a full-width reading view.
- When a message belongs to an event chain, a read-only Event Chain tab lists the chain from oldest to newest, highlights the current message, and lets you jump to other mail or offline progress in the same chain.

### 2.4 Kilo-Style Two-Column Settings

The Settings page has a secondary navigation column on the left with live search in Chinese and English. Settings are grouped into seven modules:

1. Key Management
2. Model Assignment
3. General & Appearance
4. Accounts & AI Access Scope
5. Usage Guard & Cache
6. Local Rerun & Maintenance
7. Cleaning & Briefing Instructions

Under Model Assignment, a flexible Data Audit & Repair task slot is also available; when it is left unconfigured, a nearby task's working key is reused automatically.

## 3. Full-Format Reading and the Privacy Sandbox

### 3.1 Clean Layout View

Clean Layout extracts a clear body and keeps as much readable structure as possible:

- renders tables and lists;
- shows a calendar invite card with time, location, and organizer;
- shows an attachment list;
- folds quoted history and reports how much was folded.

- The top toolbar keeps Original, Translated, and Bilingual within reach while you read, and also offers a target-language picker and Retranslate.
- Translation works in Clean Layout, in the original web layout, and in plain text. In the web layout, pictures, tables, styles, and links stay in place; only the readable text changes and link labels follow the translation.
- A finished translation is cached locally. Reopening the same message and view shows it instantly without another request; Retranslate forces a fresh version when you want one.

### 3.2 Original Mail Safe Sandbox View

- Restores the original web layout inside an isolated sandbox and shows inline images automatically.
- Blocks remote network images by default so senders cannot use tracking pixels to learn when you read mail.
- Lets you show remote images for the current message on demand.
- Offers a plain-text view as an alternative.
- The same translation toolbar stays available in both the web layout and the plain-text view, so you can translate without leaving the original-mail reading mode.
- Supports Open in Mail Client to jump to the original message.

## 4. Direct Summaries, Field Verification, Micro Summaries, and Single-Message Reprocess

- Summaries are bottom-line-first: they lead with the core conclusion, deadline, amount, or action instead of shell phrases such as “This email is about…”.
- Ordinary notifications that do not enter deep extraction still receive a concise micro summary, never a blank field.
- Key facts appear as pills with their original-text verification state:
  - Verified: the value matches the original text.
  - No full match found in the original: shown as a clear warning, never silently ignored.
- Key facts can be copied in one click.
- The Locked Modification drawer lets you:
  - adjust category, extra tags, priority, title, summary, and fields;
  - save a locked modification so daily cleaning and reruns never overwrite it;
  - mark the sender for priority attention or reduced interruption.
- Every mail header supports Reprocess. Even a message previously marked ignored can be force-reanalyzed for that single message.

## 5. Local Multi-Word Fuzzy Search and Multi-Dimensional Filters

- Switch the viewing scope by mail account.
- Multi-word fuzzy search covers subject, sender, body, summary, category name, extracted fields, and tags.
- Search runs entirely locally and never calls AI.
- The filter drawer combines:
  - category rules;
  - uncategorized;
  - high, medium, and low priority;
  - sender keyword;
  - start and end dates;
  - has attachments;
  - locked modifications only.
- The interface shows the number of active filter conditions in real time and supports one-click clear.

## 6. Category Rule Management

- Create, edit, enable, disable, and delete rules.
- For each rule, set:
  - a custom color;
  - priority;
  - display mode;
  - recognition hints;
  - extraction fields, with required and exact-verification options.
- Before changing rules, preview the historical impact to see how many old messages are involved and the rough usage range.
- Roll back the previous rule change when needed.

- Briefing tags can display in a rule or project color as a readable colored pill.
- Turn on the fixed briefing prefix for a rule when its tag should always appear before the title.

## 7. Project Tracking and Project-Set Tree Grouping

- Manage multiple projects in a collapsible project-set tree.
- Ignored projects automatically fold into a bottom group to keep the list clean.
- Switch between Timeline and Multi-Dimensional Comparison Table:
  - the timeline is best for reviewing progress in order;
  - the table is best for comparing deadlines, amounts, status, and other key facts side by side.
- Table cells support inline editing; locked modifications are protected from AI refresh. Click the lock badge to unlock while keeping the current value.
- Add or remove columns, hide or order columns, and add or remove linked mail manually.

- Each tracked matter can show a progress timeline that combines mail updates with offline progress.
- Choose between automatic event discovery and update-only mode; in update-only mode new follow-up mail is added to an existing chain but no brand-new chain is created.
- Every chain can be viewed strictly in time order, oldest to newest or newest to oldest, and each mail keeps its own distinct subject line inside the chain.
- In mail detail, the read-only Event Chain tab follows the chain from oldest to newest, highlights the message you are reading, and opens other mail or offline progress in the same chain without any edit or delete controls.
- Each event chain can hold up to 100 progress nodes. When a chain is full, the app keeps it intact and asks you to split it or start a new one instead of silently dropping progress.
- Build a chain from a single email and let the app pull in closely related messages, or open the detailed management window to change a node's date and time, add or remove linked mail, split one chain into two, or merge several chains.
- Clean up empty or single-message clutter with one click; mail in the mail client is never touched.
- Event chains offer Batch Select at the top: tick several chains to delete or archive them in one go. Deletion asks for confirmation first and then shows Undo so an accidental delete can be restored immediately.
- Permanently deleting a chain records that cleanup, so later syncs do not automatically rebuild the same matter and bring it back.
- Archived chains stay available under Archived, where you can unarchive one at any time to return it to the list.
- Nodes inside a chain can be removed in bulk too: tick several linked messages or offline progress notes and remove them together after confirmation. Original mail is always untouched.
- Use clear status badges to see what is urgent, active, mostly done, or completed; matters with no activity for 14 days are marked.
- Give each project its own color so it is easy to recognize across the workspace.

## 8. Per-Account Earliest AI Date and Automatic Ignore Skips

Under Settings → Accounts & AI Access Scope, set an independent Earliest Processable Date for each mailbox.

The following mail is skipped automatically during sync, batch rerun, and both today and custom briefings, with zero model requests:

- mail older than that mailbox's earliest processable date;
- mail you manually ignored;
- mail from blocked senders;
- mail linked to an ignored project or an ignored project set.

## 9. Top Soft Usage Limit and One-Click Reset

- Settings provides a daily soft limit for successful calls.
- The fastest request profile is the default and runs without artificial pacing; if a free key needs protection, a gentler profile of at most 45 requests per minute is still available.
- When the limit is reached, background calls pause automatically and the top bar shows a gentle notice.
- You can:
  - click Reset Today's Count and Continue;
  - or temporarily allow the rest of today's tasks.

## 10. Data Center and Local Fine-Grained Cleanup

### 10.1 Export External Knowledge Files

- Export Markdown files for notes tools or external large-model analysis.
- Exports never contain keys.
- Filter by time, account, tag, or sender first, then export the needed range.

### 10.2 Backfill Incomplete Historical Bodies

- Backfill incomplete historical bodies in one click.
- Backfill reads bodies and attachment structure from the local mail client only; it calls no AI and never changes the original mailbox.

### 10.3 Briefing History

- Browse, download, and copy historical briefings.
- Clean briefing history by time.
- You can also ask the right-hand assistant in plain language to clean briefing history, for example "keep only the latest 10 briefings" or "remove last month's briefings"; it shows a confirmation card first.
- When cleaning, you may keep the progress anchor to avoid re-summarizing old mail later.

### 10.4 Four-Stage Local Fine-Grained Cleanup

The Data Center offers a four-stage cleanup view:

1. Pending
2. Screened only
3. Processing error
4. Deep extraction complete

Combine filters:

- tags;
- priority;
- mail account;
- time range;
- keyword;
- ignored mail only.

Download a backup before cleaning when needed. Cleanup offers two modes:

- Clear Local Records Only: re-import remains possible later.
- Clear and Record for Re-Import Blocking: future syncs skip those messages automatically.

**Important safety note: all cleanup applies only to plugin-local storage. Original mail in the mail client is never deleted or modified.**

### 10.5 Re-Import Blocking Record Management

- A collapsible Re-Import Blocking Records drawer sits at the bottom.
- Search by account or keyword.
- Restore a single record, restore filtered records in bulk, or clear everything.

### 10.6 Workspace Configuration Export and Import

- Export the workspace configuration for backup or migration.
- Import restores rules, memory, projects, and related content.
- The workspace configuration never contains keys.

- Workspace export also includes your initial organization guidance and tracked event progress, so a backup or migration keeps the full picture.

### 10.7 Data Repair

In the Data Center you can choose the repair scope by time range, by a specific mailbox account, or by the current filtered set. Repair offers two ways to work:

- Smart layered audit and repair: checks from quick screening upward through deep extraction and tags. Messages that already comply with your current instructions are skipped without extra usage, so only the parts that truly need work are repaired.
- Full re-clean: reprocesses the chosen scope completely under your current instructions.

You can stop at any time and every completed repair is kept. Switching to another page no longer interrupts a repair: return at any time and the live progress and controls are right where you left them. Routine promotions, settled receipts, and expired verification codes are finished in one quick step, while only genuinely detailed mail goes through deeper reading. **Data Repair only updates message extraction results and tags. It never alters any briefing that has already been generated, and it never touches original mail in the mail client.**

### 10.8 Tag Cleanup

- Tags are deduplicated, cleaned, and normalized automatically for every message.
- Each message keeps at most 25 tags by default (adjustable between 10 and 60); anything beyond the cap is safely trimmed.
- A one-click cleanup removes orphaned, abnormal, or stale tags while keeping valid tags and your locked modifications.
## 11. Built-In AI Assistant (Copilot)

- Switch between multiple sessions for different topics.
- The top shows context usage and warns when it runs high; compress it into a summary in one click to make room.
- The long-term memory notepad supports four scopes:
  - global;
  - current conversation only;
  - a specific project;
  - a specific category.
- Pinned notes stay visible; when the AI writes memory, a notice appears with a one-click undo.
- The assistant can:
  - search local mail;
  - read the manual and memory;
  - show a confirmation card before changing rules, organizing a comparison table, generating a custom briefing, or planning local cache cleanup.
- Every data-changing action requires your explicit confirmation; rule and memory changes support one-click undo.
- Acknowledge radar reminders in everyday phrasing with exceptions, for example "mark everything as acknowledged except internships and tolls".
- To work on the current filter, filter the mail first and then say "ignore all messages in the current filter" or "run data repair on these messages".
- Briefing history cleanup can be delegated too, for example "keep only the latest 10 briefings" or "remove last month's briefings"; it asks for confirmation before acting.

### 11.1 Instruction Diagnosis and Tuning

- When a selected message's summary, extracted facts, tags, or briefing style feels off, tell the assistant directly what is wrong in the right-hand chat.
- The assistant reads your current instructions and that message's processing state, explains the likely cause, and shows a visual difference confirmation card for the proposed change.
- After you confirm, you can click Re-analyze Selected Mail Now, or jump to Data Repair to handle a larger range under the new instructions.

### 11.2 Configuration Checkpoints and Conversation Rollback

- Create named configuration checkpoints, preview the differences between the current setup and any checkpoint, and restore any checkpoint in one click.
- Checkpoints are lightweight: they record settings, instructions, rules, memory, and projects only, and never duplicate original mail.
- Delete checkpoints you no longer need.
- Every assistant reply in the right-hand chat offers Roll back before this turn. Using it removes that turn and also reverts any instruction, rule, memory, project, or message extraction update made from that point onward.


## 12. Cleaning and Briefing Instructions

Under Settings → Cleaning & Briefing Instructions you can tune three instruction stages to match your preferences:

1. Screening & Summary Instructions: decide which mail is worth tracking and how summaries and entries should read.
2. Deep Extraction & Tagging Instructions: decide which facts matter, how they are verified, and how tags are chosen.
3. Briefing Generation Instructions: decide the tone, structure, focus, and level of detail in briefings.

For each stage you can:

- view the current content;
- edit it freely;
- compare it with the factory default;
- restore the factory default in one click.

The organization preference you enter during initial setup is folded into the screening stage automatically, while image text recognition always stays automatic and needs no separate setup.

**System safety protections stay locked automatically.** Untrusted mail is always isolated as pure data, preprocessing notices are filtered, original links are preserved, and the output format is protected. Even if you write very little, or leave one stage empty for now, minimal safety rules still apply, so custom instructions can never weaken safety.
## 13. Troubleshooting

- **A key is missing**: add the key for that task under Settings → Key Management. Other settings still save normally.
- **Connection test fails**: check the service address, key validity, and model name, then confirm the network can reach the service.
- **Some messages are unfinished**: the bottom status bar shows the count. Retry all or retry one by one; retries use locally cached content and do not download mail again.
- **A task seems stuck**: click Stop Task in the top bar or the stop button in that panel. The interface unlocks immediately, and you can start again later.
- **The estimate range is empty**: try a wider range, or check whether blocked senders or the earliest processable date are set too strictly.
- **The interface language is wrong**: choose it again under Settings → General & Appearance or in the first-run guide.
- **Remote images do not appear**: remote images are blocked by default for privacy; choose to show them for the current message.

## 14. Quick Start Checklist

- First launch: choose the interface language, then connect a working AI service.
- Import keys: prefer a named key with a connectivity test, or drop in a key file.
- Read the manual first: learn where navigation, sync, stop, and retry live.
- Start small: organize the last 7 days before trying a larger range.
- Check usage: run the zero-cost estimate before starting.
- Check key facts: verification codes, links, dates, and identifiers follow the verified result.
- Locked fallback: every AI result can be saved as a locked modification and will not be overwritten; unlocking keeps the current displayed value.
- Back up regularly: export the range you need in the Data Center before cleanup.
- Remember the safety baseline: cleanup only touches plugin-local storage, and original mail is always safe.
