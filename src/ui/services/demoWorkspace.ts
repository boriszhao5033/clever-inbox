import type { LocaleCode } from "../../index";
import { DEMO_ENDPOINT_URL, DEMO_STARTER_RULES } from "./demoResponder";
import { engine, isMailClientEnv, queries, runSyncJob, store } from "./runtime";

export async function loadOfflineDemoWorkspace(locale: LocaleCode): Promise<boolean> {
  if (isMailClientEnv) return false;
  const config = await queries.getConfig();
  if (config.rules.length === 0) {
    const patch = {
      patch_version: 1,
      summary: "Load offline demo categories",
      operations: DEMO_STARTER_RULES.map((rule) => ({ op: "add_rule" as const, rule })),
    };
    await queries.previewPatch(patch);
    await engine.applyPatch(patch);
  }
  const masked = await queries.listMaskedSlots();
  const tier1 = masked.find((row) => row.slot === "tier1");
  if (tier1?.hasApiKey !== true) {
    const name = locale.startsWith("zh") ? "离线演示" : "Offline Demo";
    const key = await store.saveNamedKey({ name, baseUrl: DEMO_ENDPOINT_URL, apiKey: "offline-demo-key" });
    await store.saveSlotBinding({ slot: "tier1", keyId: key.id, model: "clever-demo" });
  }
  const synced = await runSyncJob({ manualOverride: true });
  if (!synced) return false;
  try {
    await engine.generateReport({ timeScope: { mode: "since_last_report" } });
  } catch {
    return true;
  }
  return true;
}