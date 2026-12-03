import "./helpers/isolated-home.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getProjectOrder, projectOrderKey, rootsGroup, setNodeOrder, setProjectOrder } from "../shared/project-order.ts";

const oldData = '{"order":["old"],"nodes":{"group":["child"]}}';
const newData = '{"order":["new"],"nodes":{}}';

for (const scenario of ["original", "existing", "empty"] as const) {
  test(`fork project order state: ${scenario}`, async () => {
    const home = await mkdtemp(join(tmpdir(), "tree-sidebar-order-"));
    const previous = process.env.PASEO_HOME;
    process.env.PASEO_HOME = home;
    try {
      const legacy = join(home, "nested-agents", "project-order.json");
      const current = join(home, "tree-sidebar-ws", "project-order.json");
      if (scenario !== "empty") {
        await mkdir(join(home, "nested-agents"));
        await writeFile(legacy, oldData);
      }
      if (scenario === "existing") {
        await mkdir(join(home, "tree-sidebar-ws"));
        await writeFile(current, newData);
      }
      const { registerProjectOrder } = await import(`../server/project-order.ts?scenario=${scenario}`);
      const handlers = new Map();
      registerProjectOrder({ handle: (rpc: unknown, handler: unknown) => handlers.set(rpc, handler) } as never);
      const result = await handlers.get(getProjectOrder)({});
      assert.deepEqual(result, scenario === "existing" ? { ...JSON.parse(newData), hiddenProjects: [] } : { order: [], nodes: {}, hiddenProjects: [] });
      if (scenario !== "existing") {
        await assert.rejects(readFile(current), { code: "ENOENT" });
        await handlers.get(setProjectOrder)({ order: ["first"] });
        assert.deepEqual(JSON.parse(await readFile(current, "utf8")), { order: ["first"], nodes: {}, hiddenProjects: [] });
      } else {
        assert.equal(await readFile(current, "utf8"), newData);
        assert.equal(await readFile(legacy, "utf8"), oldData);
      }
    } finally {
      if (previous === undefined) delete process.env.PASEO_HOME;
      else process.env.PASEO_HOME = previous;
      await rm(home, { recursive: true, force: true });
    }
  });
}

test("project order: a file with hiddenProjects keeps it through reads and order edits; files without it load as []", async () => {
  const home = await mkdtemp(join(tmpdir(), "tree-sidebar-order-hidden-"));
  const previous = process.env.PASEO_HOME;
  process.env.PASEO_HOME = home;
  try {
    const current = join(home, "tree-sidebar-ws", "project-order.json");
    await mkdir(join(home, "tree-sidebar-ws"));
    const hidden = [{ hostId: "srv_a", projectId: "p1" }];
    await writeFile(current, JSON.stringify({ order: ["o"], nodes: {}, hiddenProjects: hidden }));
    const { registerProjectOrder } = await import(`../server/project-order.ts?scenario=${"hidden"}`);
    const handlers = new Map();
    registerProjectOrder({ handle: (rpc: unknown, handler: unknown) => handlers.set(rpc, handler) } as never);
    assert.deepEqual(await handlers.get(getProjectOrder)({}), { order: ["o"], nodes: {}, hiddenProjects: hidden });
    await handlers.get(setProjectOrder)({ order: ["n"] });
    assert.deepEqual(JSON.parse(await readFile(current, "utf8")), { order: ["n"], nodes: {}, hiddenProjects: hidden });
    // An older client's schema default: output parsing fills in [] when the field is absent.
    assert.deepEqual(getProjectOrder.output.parse({ order: [], nodes: {} }).hiddenProjects, []);
  } finally {
    if (previous === undefined) delete process.env.PASEO_HOME;
    else process.env.PASEO_HOME = previous;
    await rm(home, { recursive: true, force: true });
  }
});

test("workspace order round-trips through the existing daemon store beside older session orders", async () => {
  const home = await mkdtemp(join(tmpdir(), "tree-sidebar-workspace-order-"));
  const previous = process.env.PASEO_HOME;
  process.env.PASEO_HOME = home;
  try {
    const current = join(home, "tree-sidebar-ws", "project-order.json");
    const project = projectOrderKey("local", "/repo");
    const sessionGroup = rootsGroup(project);
    const workspaceGroup = rootsGroup(project, true);
    const legacy = { order: [project], nodes: { [sessionGroup]: ["a", "b"], a: ["child"] } };
    await mkdir(join(home, "tree-sidebar-ws"));
    await writeFile(current, JSON.stringify(legacy));

    const { registerProjectOrder } = await import(`../server/project-order.ts?scenario=${"workspaces"}`);
    const handlers = new Map();
    registerProjectOrder({ handle: (rpc: unknown, handler: unknown) => handlers.set(rpc, handler) } as never);
    await handlers.get(setNodeOrder)(setNodeOrder.input.parse({ group: workspaceGroup, order: ["b", "a"] }));

    const expected = { ...legacy, nodes: { ...legacy.nodes, [workspaceGroup]: ["b", "a"] }, hiddenProjects: [] };
    assert.deepEqual(getProjectOrder.output.parse(await handlers.get(getProjectOrder)({})), expected);
    assert.deepEqual(JSON.parse(await readFile(current, "utf8")), expected);
  } finally {
    if (previous === undefined) delete process.env.PASEO_HOME;
    else process.env.PASEO_HOME = previous;
    await rm(home, { recursive: true, force: true });
  }
});

test("the fork never imports settings from the three upstream data directories", async () => {
  const home = await mkdtemp(join(tmpdir(), "tree-sidebar-isolation-"));
  const previous = process.env.PASEO_HOME;
  process.env.PASEO_HOME = home;
  try {
    const oldState = JSON.stringify({ collapsedProjects: ["p"], expandedNodes: ["idle:p"], collapsedNodes: [] });
    const originalDirs = ["atrium", "nested-agents", "tree-sidebar"];
    for (const dir of originalDirs) {
      await mkdir(join(home, dir));
      await writeFile(join(home, dir, "project-order.json"), oldData);
      await writeFile(join(home, dir, "sidebar-state.json"), oldState);
    }
    const { registerProjectOrder } = await import(`../server/project-order.ts?scenario=${"isolation"}`);
    const handlers = new Map();
    registerProjectOrder({ handle: (rpc: unknown, handler: unknown) => handlers.set(rpc, handler) } as never);
    assert.deepEqual(await handlers.get(getProjectOrder)({}), { order: [], nodes: {}, hiddenProjects: [] });
    await handlers.get(setProjectOrder)({ order: ["fork"] });
    const { createSidebarStateStore } = await import(`../server/sidebar-state.ts?scenario=${"isolation"}`);
    const store = createSidebarStateStore();
    const state = await store.read();
    assert.deepEqual(state.collapsedProjects, []);
    await store.write({ ...state, collapsedProjects: ["fork"] });
    for (const dir of originalDirs) {
      assert.equal(await readFile(join(home, dir, "project-order.json"), "utf8"), oldData);
      assert.equal(await readFile(join(home, dir, "sidebar-state.json"), "utf8"), oldState);
    }
  } finally {
    if (previous === undefined) delete process.env.PASEO_HOME;
    else process.env.PASEO_HOME = previous;
    await rm(home, { recursive: true, force: true });
  }
});
