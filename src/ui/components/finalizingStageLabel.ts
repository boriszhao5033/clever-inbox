import type { FinalizingStage, UiKey } from "../../index";

const FINALIZING_STAGE_KEYS: Record<FinalizingStage, UiKey> = {
  reconciling_chains: "status.finalizingChains",
  cleaning_tags: "status.finalizingTags",
  refreshing_views: "status.finalizingViews",
};

export function finalizingStageKey(stage: FinalizingStage | null): UiKey | null {
  if (stage === null) return null;
  return FINALIZING_STAGE_KEYS[stage];
}