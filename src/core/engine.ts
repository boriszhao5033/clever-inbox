import type { MailAdapter } from "../types/adapter";
import type { ConfigSnapshot, ModelSlotConfig, NamedKeySummary, RulesConfig } from "../types/config";
import type {
  CoreEngineAPI,
  ExtractedItem,
  GenerateReportParams,
  ReportFilters,
  ReportTimeScope,
  StoredEmail,
  StoredReport,
} from "../types/email";
import type { LocaleCode } from "../types/i18n";
import {
  applyPatch,
  buildExternalAIPack,
  validateAndDiffPatch,
  type ValidatedPatchPlan,
} from "./patcher";
import { exportData } from "./exporter";
import type { LLMClientOptions } from "./llmClient";
import { runGenerateReport, runRerunAI, runSyncNew } from "./runner";
import { selectScopedData } from "./scopeFilter";
import type { CleanupTombstoneRecord, CleverInboxStore, MaskedSlotSummary } from "./store";

export interface CoreEngineDeps {
  store: CleverInboxStore;
  adapter: MailAdapter;
  llmOptions?: LLMClientOptions;
  initialLocale?: LocaleCode;
  getBootstrapPrompt?: () => string | undefined;
  getAcceleratorSlots?: () => Promise<readonly ModelSlotConfig[]>;
  onHeartbeat?: () => void;
  isHttp11ProxyClamped?: (baseUrl: string) => boolean;
}

export function createCoreEngine(deps: CoreEngineDeps): CoreEngineAPI {
  const api: CoreEngineAPI = {
    syncNew: (opts) => runSyncNew(deps, opts),
    rerunAI: (emailIds, opts) => runRerunAI(deps, emailIds, opts),
    setIgnored: (target, ignored) => deps.store.setIgnored(target, ignored),
    generateReport: (params: GenerateReportParams) => runGenerateReport(deps, params),
    exportData: (params) => exportData(deps.store, params, deps.initialLocale),
    applyPatch: (patchJson, selectedOpIndices) =>
      applyPatch(deps.store, patchJson, selectedOpIndices, deps.initialLocale),
  };
  return Object.freeze(api);
}

export interface CoreReadQueries {
  getConfig(): Promise<RulesConfig>;
  listSnapshots(): Promise<ConfigSnapshot[]>;
  listMaskedSlots(): Promise<MaskedSlotSummary[]>;
  listNamedKeys(): Promise<NamedKeySummary[]>;
  listEmails(opts?: {
    timeScope?: ReportTimeScope;
    filters?: ReportFilters;
  }): Promise<StoredEmail[]>;
  listItems(opts?: {
    timeScope?: ReportTimeScope;
    filters?: ReportFilters;
  }): Promise<ExtractedItem[]>;
  listReports(): Promise<StoredReport[]>;
  listTombstones(): Promise<CleanupTombstoneRecord[]>;
  previewPatch(
    rawInput: unknown,
    selectedOpIndices?: readonly number[],
  ): Promise<ValidatedPatchPlan>;
  buildAIPack(locale?: LocaleCode): Promise<string>;
}

export function createCoreQueries(store: CleverInboxStore, initialLocale?: LocaleCode): CoreReadQueries {
  const queries: CoreReadQueries = {
    getConfig: () => store.getConfig(initialLocale),
    listSnapshots: () => store.listSnapshots(),
    listMaskedSlots: () => store.listMaskedSlots(),
    listNamedKeys: () => store.listNamedKeys(),
    listEmails: async (opts) => {
      const selection = await selectScopedData(store, opts?.timeScope, opts?.filters);
      return [...selection.emails].sort((left, right) => right.receivedAt - left.receivedAt);
    },
    listItems: async (opts) => {
      const selection = await selectScopedData(store, opts?.timeScope, opts?.filters);
      return [...selection.items].sort(
        (left, right) =>
          right.importanceScore - left.importanceScore ||
          right.receivedAt - left.receivedAt,
      );
    },
    listReports: async () => {
      const reports = await store.reports.toArray();
      return reports.sort((left, right) => right.createdAt - left.createdAt);
    },
    listTombstones: () => store.listTombstones(),
    previewPatch: async (rawInput, selectedOpIndices) =>
      validateAndDiffPatch(await store.getConfig(initialLocale), rawInput, selectedOpIndices),
    buildAIPack: async (locale) => buildExternalAIPack(await store.getConfig(initialLocale), locale),
  };
  return Object.freeze(queries);
}