import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { uiT, type ExtractedItem, type LocaleCode, type StoredEmail } from "../../index";
import { EmailDetailSplitPane } from "../components/EmailDetailSplitPane";
import { HighPriorityRadar } from "../components/HighPriorityRadar";
import { InboxListPane } from "../components/InboxListPane";
import { OnboardingWizard } from "../components/OnboardingWizard";
import { ResizablePane } from "../components/ResizablePane";
import { TodayBriefingPanel } from "../components/TodayBriefingPanel";
import { isMailClientEnv, loadOfflineDemoWorkspace, openEmailInClient, queries } from "../services/runtime";
import { mergeEmailItemsWithOverride, useManualOverrides } from "../state/manualOverrideStore";
import { uiActions, useUiState } from "../state/uiStore";

export interface HomePageProps {
  locale: LocaleCode;
}

const BUTTON_CLASS =
  "rounded-sm border border-neutral-300 px-2 py-1 text-[11px] text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-900";
const PRIMARY_CLASS =
  "rounded-sm border border-neutral-900 bg-neutral-900 px-2 py-1 text-[11px] text-white hover:bg-neutral-800 dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900";

export function HomePage({ locale }: HomePageProps) {
  const emails = useLiveQuery(() => queries.listEmails({ filters: { excludeIgnored: false } }), []);
  const items = useLiveQuery(() => queries.listItems({ filters: { excludeIgnored: false } }), []);
  const reports = useLiveQuery(() => queries.listReports(), []);
  const namedKeys = useLiveQuery(() => queries.listNamedKeys(), []);
  const config = useLiveQuery(() => queries.getConfig(), []);
  const uiState = useUiState();
  const overrides = useManualOverrides();
  const [clientWarning, setClientWarning] = useState(false);
  const selectedEmailId = uiState.viewportContext.selected_email_id;
  const activeAccount = uiState.viewportContext.active_account;

  useEffect(() => {
    uiActions.setViewportContext({ active_account: activeAccount, selected_email_id: selectedEmailId });
  }, [activeAccount, selectedEmailId]);

  if (emails === undefined || items === undefined || reports === undefined || config === undefined || namedKeys === undefined) {
    return (
      <main className="flex h-full items-center justify-center bg-white text-xs text-neutral-500 dark:bg-neutral-950 dark:text-neutral-400">
        {uiT(locale, "common.loading")}
      </main>
    );
  }

  const emailCount = emails.length;
  const reportCount = reports.length;
  const hasConfiguredKey = namedKeys.some((key) => key.hasApiKey);
  const showOnboarding =
    emailCount === 0 &&
    reportCount === 0 &&
    !uiState.onboardingCompleted &&
    (!hasConfiguredKey || uiState.onboardingForceOpen);

  if (showOnboarding) {
    return <OnboardingWizard locale={locale} config={config} />;
  }

  const rawByEmail = new Map<string, ExtractedItem[]>();
  for (const item of items) {
    const existing = rawByEmail.get(item.emailId);
    if (existing === undefined) rawByEmail.set(item.emailId, [item]);
    else existing.push(item);
  }
  const itemsByEmail = new Map<string, ExtractedItem[]>();
  for (const email of emails) {
    itemsByEmail.set(email.id, mergeEmailItemsWithOverride(email, rawByEmail.get(email.id) ?? [], overrides[email.id]));
  }
  const effectiveItems = emails.flatMap((email) => itemsByEmail.get(email.id) ?? []);
  const rules = config.rules;
  const emptyWorkspace = emailCount === 0 && reportCount === 0;
  const selectedEmail = emails.find((email) => email.id === selectedEmailId);

  function reopenGuide(): void {
    uiActions.setOnboardingCompleted(false);
    uiActions.setOnboardingForceOpen(true);
  }

  function selectEmail(emailId: string): void {
    uiActions.setViewportContext({ selected_email_id: emailId });
  }

  function selectAccount(accountId: string | null): void {
    uiActions.setViewportContext({ active_account: accountId, selected_email_id: null });
  }

  async function handleOpenClient(email: StoredEmail): Promise<void> {
    const opened = await openEmailInClient(email.platformMessageId);
    if (!opened) setClientWarning(true);
  }

  return (
    <main className="flex h-full min-h-0 flex-col bg-white text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-neutral-200 px-4 py-2 dark:border-neutral-800">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h1 className="text-sm font-semibold tracking-tight">{uiT(locale, "nav.home")}</h1>
          <span className="text-[11px] text-neutral-500 dark:text-neutral-400">{uiT(locale, "home.statsEmails", { count: emailCount })}</span>
          <span className="text-[11px] text-neutral-500 dark:text-neutral-400">{uiT(locale, "home.statsItems", { count: items.length })}</span>
          <span className="text-[11px] text-neutral-500 dark:text-neutral-400">{uiT(locale, "home.statsReports", { count: reportCount })}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {!isMailClientEnv && emailCount === 0 ? (
            <button type="button" onClick={() => void loadOfflineDemoWorkspace(locale)} className={BUTTON_CLASS}>
              {uiT(locale, "demo.loadButton")}
            </button>
          ) : null}
          {emailCount === 0 ? (
            <button type="button" onClick={reopenGuide} className={BUTTON_CLASS}>
              {uiT(locale, "home.openGuide")}
            </button>
          ) : null}
        </div>
      </header>
      {clientWarning ? (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-amber-500 bg-amber-50 px-4 py-1 text-[11px] text-amber-800 dark:bg-amber-950 dark:text-amber-200">
          <span>{uiT(locale, "inbox.clientUnavailable")}</span>
          <button type="button" onClick={() => setClientWarning(false)} className="rounded-sm border border-amber-600 px-1.5 py-0.5 hover:bg-amber-100 dark:border-amber-500 dark:hover:bg-amber-900">
            {uiT(locale, "common.close")}
          </button>
        </div>
      ) : null}
      <div className="shrink-0 px-4 pt-2">
        <HighPriorityRadar
          emails={emails}
          effectiveItems={effectiveItems}
          rules={rules}
          locale={locale}
          onSelectEmail={selectEmail}
          onOpenClient={(email) => void handleOpenClient(email)}
        />
      </div>
      <div className="shrink-0 px-4 pt-2">
        <TodayBriefingPanel reports={reports} hasEmails={emailCount > 0} locale={locale} autoReportOnStartup={uiState.autoReportOnStartup} />
      </div>
      {emptyWorkspace ? (
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          <section className="border border-neutral-200 p-4 dark:border-neutral-800">
            <h2 className="text-sm font-semibold">{uiT(locale, "page.home.placeholderTitle")}</h2>
            <p className="mt-2 text-xs leading-5 text-neutral-500 dark:text-neutral-400">{uiT(locale, "page.home.placeholderBody")}</p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button type="button" onClick={reopenGuide} className={BUTTON_CLASS}>
                {uiT(locale, "home.openGuide")}
              </button>
              {!isMailClientEnv ? (
                <button type="button" onClick={() => void loadOfflineDemoWorkspace(locale)} className={PRIMARY_CLASS}>
                  {uiT(locale, "demo.loadButton")}
                </button>
              ) : null}
            </div>
          </section>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <ResizablePane
            storageKey="ci.pane.inboxList"
            side="left"
            defaultWidth={360}
            minWidth={260}
            maxWidth={560}
            collapsedWidth={40}
            locale={locale}
            title={uiT(locale, "inbox.allAccounts")}
          >
            <InboxListPane
              emails={emails}
              itemsByEmail={itemsByEmail}
              rules={rules}
              selectedEmailId={selectedEmailId}
              activeAccount={activeAccount}
              onSelectAccount={selectAccount}
              onSelectEmail={selectEmail}
              onOpenClient={(email) => void handleOpenClient(email)}
              locale={locale}
            />
          </ResizablePane>
          <div className="flex min-h-0 min-w-0 flex-1">
            <EmailDetailSplitPane
              email={selectedEmail}
              allEmails={emails}
              itemsByEmail={itemsByEmail}
              rules={rules}
              locale={locale}
              onSelectEmail={selectEmail}
              onOpenClient={(email) => void handleOpenClient(email)}
            />
          </div>
        </div>
      )}
    </main>
  );
}

