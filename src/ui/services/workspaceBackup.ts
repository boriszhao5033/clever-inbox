import { isStockFactoryDirective, PROMPT_STAGE_IDS, RulesConfigSchema } from "../../index";
import { getMemorySnapshot, memoryActions } from "../state/memoryStore";
import { flushOverridePersistence, getOverridesSnapshot, replaceAllOverrides, type ManualOverrideMap } from "../state/manualOverrideStore";
import { flushProjectPersistence, getProjectsSnapshot, projectActions } from "../state/projectStore";
import { getUiSnapshot, uiActions } from "../state/uiStore";
import { markBootstrapGuidanceCustomized } from "./promptPolicyStore";
import { engine, queries, store, stopAndDrainActiveJob } from "./runtime";
import { normalizeEventChainRecords } from "./eventChainService";
import { forceRefreshWorkspace } from "../state/workspaceLiveStore";

const IMPORT_EVENT = "ci:workspace-imported";
const INVALID_PROFILE = "INVALID_WORKSPACE_PROFILE";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function downloadTextFile(filename: string, content: string, mimeType: string): void {
  if (typeof document === "undefined") return;
  const blob = new Blob([content], { type: mimeType });
  const url =
    typeof URL !== "undefined" && typeof URL.createObjectURL === "function"
      ? URL.createObjectURL(blob)
      : `data:${mimeType};charset=utf-8,${encodeURIComponent(content)}`;
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  if (url.startsWith("blob:") && typeof URL.revokeObjectURL === "function") {
    setTimeout(() => URL.revokeObjectURL(url), 100);
  }
}

export async function exportWorkspaceProfileJson(): Promise<string> {
  const rulesConfig = await queries.getConfig();
  const promptPolicies = await store.listPromptPolicies();
  const [eventChains, eventNodes] = await Promise.all([store.event_chains.toArray(), store.event_nodes.toArray()]);
  return JSON.stringify(
    {
      profile_version: 1,
      exportedAt: new Date().toISOString(),
      rulesConfig,
      promptPolicies,
      bootstrapPrompt: getUiSnapshot().bootstrapPrompt,
      manualOverrides: getOverridesSnapshot(),
      memories: getMemorySnapshot(),
      projects: getProjectsSnapshot(),
      eventChains,
      eventNodes,
    },
    null,
    2,
  );
}

export async function importWorkspaceProfileJson(rawText: string): Promise<void> {
  await stopAndDrainActiveJob();
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error(INVALID_PROFILE);
  }
  if (!isRecord(parsed) || parsed["profile_version"] !== 1 || !isRecord(parsed["rulesConfig"])) {
    throw new Error(INVALID_PROFILE);
  }
  const result = RulesConfigSchema.safeParse(parsed["rulesConfig"]);
  if (!result.success) throw new Error(INVALID_PROFILE);
  const imported = result.data;
  const current = await queries.getConfig();
  const patch = {
    patch_version: 1,
    summary: "Import workspace profile",
    operations: [
      ...current.rules.map((rule) => ({ op: "delete_rule" as const, rule_id: rule.id })),
      ...imported.rules.map((rule) => ({ op: "add_rule" as const, rule })),
      { op: "update_global" as const, changes: imported.global },
    ],
  };
  await queries.previewPatch(patch);
  await engine.applyPatch(patch);
  const overrides = parsed["manualOverrides"];
  if (isRecord(overrides)) replaceAllOverrides(overrides as unknown as ManualOverrideMap);
  const promptPolicies = parsed["promptPolicies"];
  if (isRecord(promptPolicies)) {
    for (const stage of PROMPT_STAGE_IDS) {
      const record = promptPolicies[stage];
      if (!isRecord(record)) continue;
      const directive = record["directive"];
      if (typeof directive !== "string") continue;
      const source = record["source"];
      const safeSource = source === "copilot" || source === "rollback" || source === "manual" ? source : "manual";
      const matchesFactoryDefault = isStockFactoryDirective(stage, directive);
      if (source === "default" && matchesFactoryDefault) {
        await store.resetPromptPolicy(stage, "default");
      } else {
        await store.savePromptPolicy(stage, directive, safeSource);
      }
    }
  }
  const bootstrapPrompt = parsed["bootstrapPrompt"];
  if (typeof bootstrapPrompt === "string") {
    uiActions.setBootstrapPrompt(bootstrapPrompt);
    markBootstrapGuidanceCustomized(bootstrapPrompt);
  }
  const eventChains = parsed["eventChains"];
  const eventNodes = parsed["eventNodes"];
  if (Array.isArray(eventChains) && Array.isArray(eventNodes)) {
    const normalized = normalizeEventChainRecords(eventChains, eventNodes);
    await store.replaceAllEventChainsAndNodes(normalized.chains, normalized.nodes);
  }
  const memories = parsed["memories"];
  if (Array.isArray(memories)) memoryActions.replaceAll(memories);
  const projects = parsed["projects"];
  if (Array.isArray(projects)) projectActions.replaceAllProjects(projects);
  await Promise.all([flushProjectPersistence(), flushOverridePersistence()]);
  await forceRefreshWorkspace();
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    window.dispatchEvent(new Event(IMPORT_EVENT));
    window.dispatchEvent(new Event("ci:prompt-policy-updated"));
  }
}
