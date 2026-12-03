import type { ExtractedItem, LocaleCode, RulesConfig, StoredEmail } from "../../index";
import type { ReadToolTrace, ToolName } from "../state/chatStore";
import type { MemoryNote } from "../state/memoryStore";
import type { TrackedProject } from "../state/projectStore";
import type { ViewportContext } from "../state/uiStore";
import type { CopilotContextBundle } from "./copilotContext";

export interface PlannedToolCall {
  tool: ToolName;
  args: Record<string, unknown>;
}
export interface ToolCallEnvelope {
  calls: PlannedToolCall[];
  reply: string | null;
}
export interface DemoInput {
  userPrompt: string;
  locale: LocaleCode;
  viewport: ViewportContext;
  context: CopilotContextBundle;
  config: RulesConfig;
  emails: readonly StoredEmail[];
  items: readonly ExtractedItem[];
  projects: readonly TrackedProject[];
  memory: readonly MemoryNote[];
  priorTraces: readonly ReadToolTrace[];
  proposalCount: number;
  lastResult: { tool: ToolName; content: string } | null;
}
export interface DemoStep {
  calls: PlannedToolCall[];
  reply: string | null;
}
