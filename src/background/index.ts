import { createCoreEngine, createCoreQueries, type CoreReadQueries } from "../core/engine";
import { CleverInboxStore } from "../core/store";
import { ThunderbirdAdapter, type ThunderbirdMessenger } from "../adapters/thunderbird";
import type { CoreEngineAPI } from "../types/email";

interface ThunderbirdAction {
  onClicked: { addListener(listener: () => void): void };
}

interface ThunderbirdTabs {
  create(createProperties: { url: string }): Promise<unknown>;
}

export type BackgroundMessenger = ThunderbirdMessenger & {
  action?: ThunderbirdAction;
  tabs?: ThunderbirdTabs;
};

function resolveMessenger(): BackgroundMessenger | undefined {
  const scope = globalThis as unknown as {
    messenger?: BackgroundMessenger;
    browser?: BackgroundMessenger;
  };
  return scope.messenger ?? scope.browser;
}

export interface BackgroundRuntime {
  store: CleverInboxStore;
  adapter: ThunderbirdAdapter;
  engine: CoreEngineAPI;
  queries: CoreReadQueries;
}

export function bootstrapBackground(messengerOverride?: BackgroundMessenger): BackgroundRuntime {
  const messenger = messengerOverride ?? resolveMessenger();
  const store = new CleverInboxStore();
  const adapter = new ThunderbirdAdapter({
    messenger,
    getIncludedFolderTypes: async () => (await store.getConfig()).global.included_folder_types,
    getBlockedEmailIds: () => store.getTombstoneIdSet(),
  });
  const engine = createCoreEngine({ store, adapter });
  const queries = createCoreQueries(store);
  const tabs = messenger?.tabs;
  messenger?.action?.onClicked.addListener(() => {
    if (tabs !== undefined) void tabs.create({ url: "dashboard.html" });
  });
  return { store, adapter, engine, queries };
}

const activeMessenger = resolveMessenger();
if (activeMessenger !== undefined) bootstrapBackground(activeMessenger);
