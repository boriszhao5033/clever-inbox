import type { CleverInboxStore, EventChainRecord } from "../../index";
import { didProjectsHydrationFail, getProjectsSnapshot, projectActions, type TrackedProject } from "../state/projectStore";
import { getDismissedRadarIds, replaceDismissedRadarIds } from "../state/radarStore";
import { pruneOrphanOverrides } from "../state/manualOverrideStore";

const FREE_PROJECT_ALIASES: ReadonlySet<string> = new Set<string>([
  "", "null", "none", "nil", "free", "unassigned", "free_chains", "__free__", "__free_chains__",
  "free event chains", "free event chain", "free event chains (unassigned)",
  "自由事件链", "自由事件链（未归入项目）", "自由事件链(未归入项目)", "自由链", "无项目", "无项目归属", "未归入项目", "不属于任何项目",
].map((entry) => entry.trim().toLowerCase()));

export interface HealOrphanOptions {
  knownProjects?: readonly TrackedProject[];
}

export function isObviousFreeChainProjectValue(rawValue: string): boolean {
  return FREE_PROJECT_ALIASES.has(rawValue.trim().toLowerCase());
}

export async function healOrphanChainProjectIds(
  store: CleverInboxStore,
  validProjectIds: ReadonlySet<string> | null,
): Promise<number> {
  const chains = await store.event_chains.toArray();
  const healed: EventChainRecord[] = [];
  for (const chain of chains) {
    if (chain.projectId === null) continue;
    const dangling = validProjectIds === null
      ? isObviousFreeChainProjectValue(chain.projectId)
      : !validProjectIds.has(chain.projectId);
    if (!dangling) continue;
    healed.push({ ...chain, projectId: null });
  }
  if (healed.length > 0) await store.event_chains.bulkPut(healed);
  return healed.length;
}

export async function healWorkspaceOrphanReferences(
  targetStore?: CleverInboxStore,
  opts?: HealOrphanOptions,
): Promise<void> {
  const runtimeModule = await import("./runtime");
  const runtimeStore = runtimeModule.store;
  const store = targetStore ?? runtimeStore;
  const isRuntimeStore = store === runtimeStore;

  const knownProjects = opts?.knownProjects ?? (isRuntimeStore ? getProjectsSnapshot() : undefined);
  const validProjectIds = knownProjects === undefined ? null : new Set(knownProjects.map((project) => project.id));
  if (!didProjectsHydrationFail()) {
    await healOrphanChainProjectIds(store, validProjectIds);
  }

  if (!isRuntimeStore) return;

  const emailIds = new Set((await store.emails.toCollection().primaryKeys()).map((id) => String(id)));
  const itemIds = new Set((await store.items.toCollection().primaryKeys()).map((id) => String(id)));
  const hasEmailLibrary = emailIds.size > 0;

  const dismissed = getDismissedRadarIds();
  if (dismissed.length > 0) {
    const kept = dismissed.filter((id) => emailIds.has(id) || itemIds.has(id));
    if (kept.length !== dismissed.length) replaceDismissedRadarIds(kept);
  }

  const config = await store.getConfig();
  const ruleIds = new Set(config.rules.map((rule) => rule.id));
  for (const project of getProjectsSnapshot()) {
    const changes: Partial<Omit<TrackedProject, "id">> = {};
    let projectChanged = false;
    if (hasEmailLibrary) {
      const included = project.includedEmailIds.filter((id) => emailIds.has(id));
      const excludedBase = project.excludedEmailIds.filter((id) => emailIds.has(id));
      const includedSet = new Set(included);
      const excluded = excludedBase.filter((id) => !includedSet.has(id));
      if (included.length !== project.includedEmailIds.length || excluded.length !== project.excludedEmailIds.length) {
        changes.includedEmailIds = included;
        changes.excludedEmailIds = excluded;
        projectChanged = true;
      }
    } else if (project.includedEmailIds.some((id) => project.excludedEmailIds.includes(id))) {
      const includedSet = new Set(project.includedEmailIds);
      changes.excludedEmailIds = project.excludedEmailIds.filter((id) => !includedSet.has(id));
      projectChanged = true;
    }
    const linkedRuleIds = project.linkedRuleIds.filter((id) => ruleIds.has(id));
    if (linkedRuleIds.length !== project.linkedRuleIds.length) {
      changes.linkedRuleIds = linkedRuleIds;
      projectChanged = true;
    }
    if (projectChanged) projectActions.updateProject(project.id, changes);
  }

  if (hasEmailLibrary) pruneOrphanOverrides(emailIds);
}
