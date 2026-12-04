import type { LocaleCode, PatchOperation } from "../../index";
import { DEMO_ENDPOINT_URL, DEMO_STARTER_RULES } from "./demoResponder";
import { cleanupLegacyDemoData, seedGoldenEmails, seedGoldenReport } from "./demoSeedData";
import { seedGoldenLockedOverride, seedGoldenMemories, seedGoldenProjects } from "./demoSeedWorkspace";
import { engine, isMailClientEnv, queries, store } from "./runtime";

async function ensureDemoRules(): Promise<void> {
  const config = await queries.getConfig();
  const existingIds = new Set(config.rules.map((rule) => rule.id));
  const operations: PatchOperation[] = [];
  for (const rule of DEMO_STARTER_RULES) {
    if (!existingIds.has(rule.id)) operations.push({ op: "add_rule", rule });
  }
  if (operations.length === 0) return;
  const patch = { patch_version: 1, summary: "Load offline demo categories", operations };
  await queries.previewPatch(patch);
  await engine.applyPatch(patch);
}

async function ensureDemoKey(locale: LocaleCode): Promise<void> {
  const masked = await queries.listMaskedSlots();
  const tier1 = masked.find((row) => row.slot === "tier1");
  if (tier1?.hasApiKey === true) return;
  const name = locale.startsWith("zh") ? "离线演示" : "Offline Demo";
  const key = await store.saveNamedKey({ name, baseUrl: DEMO_ENDPOINT_URL, apiKey: "offline-demo-key" });
  await store.saveSlotBinding({ slot: "tier1", keyId: key.id, model: "clever-demo" });
}

export async function loadOfflineDemoWorkspace(locale: LocaleCode): Promise<boolean> {
  if (isMailClientEnv) return false;
  await ensureDemoRules();
  await ensureDemoKey(locale);
  await cleanupLegacyDemoData();
  await seedGoldenEmails();
  await seedGoldenReport(locale);
  const internshipProjectId = seedGoldenProjects();
  seedGoldenMemories(internshipProjectId);
  seedGoldenLockedOverride();
  return true;
}