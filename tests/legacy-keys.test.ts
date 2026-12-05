import { test } from "node:test";
import assert from "node:assert/strict";
import { AGENT_PINNED_AT, agentPinnedAt } from "../shared/agent-rpc.ts";

test("upstream agent metadata pins are ignored by the fork", () => {
  for (const key of ["atrium.pinnedAt", "tree-sidebar.pinnedAt"]) {
    assert.equal(agentPinnedAt({ [key]: "2026-11-01T00:00:00.000Z" }), null);
  }
  assert.equal(AGENT_PINNED_AT, "tree-sidebar-ws.pinnedAt");
});
