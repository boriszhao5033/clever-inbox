import { beforeEach, describe, expect, it, vi } from "vitest";
import { saveEmailOverride } from "../src/ui/state/manualOverrideStore";
import { chatActions, createTurn, findSession, type ToolProposal } from "../src/ui/state/chatStore";
import { applyToolProposal } from "../src/ui/copilot/copilotApply";

const runtimeMocks = vi.hoisted(() => ({
  applyPatch: vi.fn(),
  runRerunJob: vi.fn(),
  runReportJob: vi.fn(),
}));

vi.mock("../src/ui/services/runtime", () => ({
  engine: { applyPatch: runtimeMocks.applyPatch },
  runReportJob: runtimeMocks.runReportJob,
  runRerunJob: runtimeMocks.runRerunJob,
  store: { rollbackToSnapshot: vi.fn() },
}));

const PATCH = {
  patch_version: 1,
  summary: "Change invoice rule",
  operations: [{ op: "update_rule", rule_id: "rule_a", changes: { match_hint: "invoice" } }],
};

function seedProposal(): { sessionId: string; turnId: string; proposalId: string } {
  const session = chatActions.createSession();
  const turn = createTurn("assistant", "Prepared a rule change.");
  const proposal: ToolProposal = {
    id: "proposal_rerun_test",
    tool: "propose_rule_patch",
    status: "pending",
    summary: "Change invoice rule",
    payload: { patch: PATCH, diffs: [{ index: 0, label: "Update rule" }], selectedOpIndices: [0] },
  };
  turn.proposals = [proposal];
  chatActions.appendTurn(session.id, turn);
  return { sessionId: session.id, turnId: turn.id, proposalId: proposal.id };
}

beforeEach(() => {
  runtimeMocks.applyPatch.mockReset().mockResolvedValue({ appliedCount: 1, snapshotId: 11 });
  runtimeMocks.runRerunJob.mockReset().mockResolvedValue(true);
  runtimeMocks.runReportJob.mockReset();
});

describe("copilot rule-patch apply and rerun", () => {
  it("applies the patch first, then reruns deduplicated unlocked old mail", async () => {
    saveEmailOverride({ emailId: "email_locked", user_locked: true, updatedAt: Date.now() });
    const ids = seedProposal();
    await applyToolProposal(ids.sessionId, ids.turnId, ids.proposalId, [0], {
      scope: "matched",
      emailIds: ["email_a", "email_locked", "email_a"],
    });
    expect(runtimeMocks.applyPatch).toHaveBeenCalledWith(PATCH, [0]);
    expect(runtimeMocks.runRerunJob).toHaveBeenCalledWith(["email_a"]);
    const proposal = findSession(ids.sessionId)?.turns.flatMap((turn) => turn.proposals ?? [])
      .find((entry) => entry.id === ids.proposalId);
    expect(proposal?.status).toBe("applied");
    expect(proposal?.resultNote).toContain("Re-analyzed 1");
  });

  it("skips rerun for the default future-only scope", async () => {
    const ids = seedProposal();
    await applyToolProposal(ids.sessionId, ids.turnId, ids.proposalId, [0]);
    expect(runtimeMocks.applyPatch).toHaveBeenCalledWith(PATCH, [0]);
    expect(runtimeMocks.runRerunJob).not.toHaveBeenCalled();
  });
});
