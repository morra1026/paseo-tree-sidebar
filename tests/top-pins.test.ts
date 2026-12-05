import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EMPTY_COLLAPSE_STATE, getSidebarState, mergeMigratedPins, setTopPins } from "../shared/sidebar-state.ts";
import { AGENT_PINNED_AT } from "../shared/agent-rpc.ts";
import { registerSidebarState } from "../server/sidebar-state.ts";
import { clearOwnHostId } from "../server/core/host-id.ts";

test("top pins: a new pin goes last (newest), re-pinning moves it, unpinning drops it", () => {
  let state = setTopPins(EMPTY_COLLAPSE_STATE, ["a"], true);
  state = setTopPins(state, ["b", "c"], true);
  assert.deepEqual(state.topPins, ["a", "b", "c"]);
  state = setTopPins(state, ["a"], true);
  assert.deepEqual(state.topPins, ["b", "c", "a"]);
  state = setTopPins(state, ["b", "x"], false);
  assert.deepEqual(state.topPins, ["c", "a"]);
});

test("top pins: moved pins go before the saved ones and mark the move done", () => {
  const state = mergeMigratedPins({ ...EMPTY_COLLAPSE_STATE, topPins: ["new"] }, ["old1", "old2", "new"]);
  assert.deepEqual(state.topPins, ["old1", "old2", "new"]);
  assert.equal(state.agentPinsMigrated, true);
});

function fakePaseo(agents: { id: string; metadata?: Record<string, unknown> }[]) {
  const cleared: string[] = [];
  const paseo = {
    hosts: { list: async () => ({ self: { serverId: "host-1" } }) },
    agents: {
      list: async () => ({ entries: agents.map((agent) => ({ agent })), pageInfo: { hasMore: false, nextCursor: null } }),
      ref: (id: string) => ({
        setMetadata: async (patch: Record<string, unknown>) => {
          assert.deepEqual(patch, { [AGENT_PINNED_AT]: null });
          cleared.push(id);
        },
      }),
    },
  };
  return { paseo, cleared };
}

test("pins saved in agent metadata move into the sidebar state once, oldest first, and are cleared", async () => {
  clearOwnHostId();
  const dir = await mkdtemp(join(tmpdir(), "tree-sidebar-top-pins-"));
  try {
    const file = join(dir, "sidebar-state.json");
    await writeFile(file, JSON.stringify({ collapsedProjects: [], expandedNodes: [], collapsedNodes: [], levelPins: ["l"] }));
    const handlers = new Map<unknown, (input: unknown, context?: unknown) => Promise<any>>();
    registerSidebarState({ handle: (rpc: unknown, handler: never) => handlers.set(rpc, handler) } as never, file);
    const { paseo, cleared } = fakePaseo([
      { id: "late", metadata: { [AGENT_PINNED_AT]: "2026-11-02T00:00:00.000Z" } },
      { id: "plain", metadata: {} },
      { id: "early", metadata: { [AGENT_PINNED_AT]: "2026-11-01T00:00:00.000Z" } },
      { id: "original-plugin", metadata: { "tree-sidebar.pinnedAt": "2026-10-31T00:00:00.000Z" } },
    ]);
    const get = handlers.get(getSidebarState)!;

    const state = await get({}, { paseo });
    assert.deepEqual(state.topPins, [JSON.stringify(["host-1", "early"]), JSON.stringify(["host-1", "late"])]);
    assert.equal(state.agentPinsMigrated, true);
    assert.deepEqual(state.levelPins, ["l"]);
    assert.deepEqual(JSON.parse(await readFile(file, "utf8")).topPins, state.topPins);
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(cleared.sort(), ["early", "late"]);

    // Done once: a pin the user removed later does not come back from stale metadata.
    const again = fakePaseo([{ id: "late", metadata: { [AGENT_PINNED_AT]: "2026-11-02T00:00:00.000Z" } }]);
    await writeFile(file, JSON.stringify({ ...state, topPins: [] }));
    assert.deepEqual((await get({}, { paseo: again.paseo })).topPins, []);
    assert.deepEqual(again.cleared, []);
  } finally {
    clearOwnHostId();
    await rm(dir, { recursive: true, force: true });
  }
});

test("the move waits while this daemon's host id is unknown", async () => {
  clearOwnHostId();
  const dir = await mkdtemp(join(tmpdir(), "tree-sidebar-top-pins-"));
  const previous = process.env.PASEO_HOME;
  delete process.env.PASEO_HOME;
  try {
    const file = join(dir, "sidebar-state.json");
    const handlers = new Map<unknown, (input: unknown, context?: unknown) => Promise<any>>();
    registerSidebarState({ handle: (rpc: unknown, handler: never) => handlers.set(rpc, handler) } as never, file);
    const { paseo } = fakePaseo([{ id: "a", metadata: { [AGENT_PINNED_AT]: "2026-11-02T00:00:00.000Z" } }]);
    const noHost = { ...paseo, hosts: { list: async () => ({ self: null }) } };
    const state = await handlers.get(getSidebarState)!({}, { paseo: noHost });
    assert.deepEqual(state.topPins, []);
    assert.equal(state.agentPinsMigrated, false);
  } finally {
    if (previous !== undefined) process.env.PASEO_HOME = previous;
    clearOwnHostId();
    await rm(dir, { recursive: true, force: true });
  }
});
