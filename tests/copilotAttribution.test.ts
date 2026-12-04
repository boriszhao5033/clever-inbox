import { describe, expect, it } from "vitest";
import { buildCopilotSystemPrompt } from "../src/ui/copilot/copilotContext";
import { MEMORY_ATTRIBUTION_RULE } from "../src/ui/services/copilotRuntime";
import { buildViewportSnapshot } from "../src/ui/copilot/copilotContext";

describe("copilot memory attribution", () => {
  it("puts the memory citation hard rule in the system prompt", () => {
    const prompt = buildCopilotSystemPrompt("en-US", buildViewportSnapshot(), null);
    expect(prompt).toContain(MEMORY_ATTRIBUTION_RULE);
    expect(prompt).toContain("exact title");
    expect(prompt).toContain("cite");
    expect(prompt).toContain("memory note");
  });
});
