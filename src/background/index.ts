import { createCoreEngine, createCoreQueries } from "../core/engine";
import { CleverInboxStore } from "../core/store";
import { ThunderbirdAdapter, type ThunderbirdMessenger } from "../adapters/thunderbird";

interface ThunderbirdAction {
  onClicked: { addListener(listener: () => void): void };
}

interface ThunderbirdTabs {
  create(createProperties: { url: string }): Promise<unknown>;
}

type BackgroundMessenger = ThunderbirdMessenger & {
  action?: ThunderbirdAction;
  tabs?: ThunderbirdTabs;
};

function resolveMessenger(): BackgroundMessenger | undefined {
  return (globalThis as unknown as { messenger?: BackgroundMessenger }).messenger;
}

const store = new CleverInboxStore();
const adapter = new ThunderbirdAdapter({
  getIncludedFolderTypes: async () => (await store.getConfig()).global.included_folder_types,
});
const engine = createCoreEngine({ store, adapter });
const queries = createCoreQueries(store);

const messenger = resolveMessenger();
const tabs = messenger?.tabs;
messenger?.action?.onClicked.addListener(() => {
  if (tabs !== undefined) void tabs.create({ url: "dashboard.html" });
});

export { store, adapter, engine, queries };