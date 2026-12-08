import assert from "node:assert/strict";
import { describe, test } from "node:test";
import * as projectOrder from "../shared/project-order.ts";
import { createReact, findAll, loadClient, typeName } from "./helpers/client-sandbox.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

const keyed = (entries: Record<string, unknown> = {}) => ({ get: (key: string) => entries[key] });

function loadGroupRow(calls: { useAgent: number }) {
  const { react } = createReact();
  return loadClient<Any>("client/tree/workspace-group-row.tsx", [], {
    react,
    modules: {
      "@getpaseo/plugin/client": {
        useAgent: (_ref: unknown, sel: (a: Any) => Any) => {
          calls.useAgent += 1;
          return sel({ title: "First agent" });
        },
        useWorkspace: (_ref: unknown, sel: (w: Any) => Any) =>
          sel({ title: null, name: "ws", kind: "worktree", indicator: "done", branch: "main", directory: "/repo/ws", pinnedAt: 1, diffStat: null }),
        usePaseo: () => ({ workspaces: { ref: () => ({ setPinned: async () => {} }) } }),
        useTranslation: () => ({ t: (key: string) => key }),
      },
      "@getpaseo/plugin/client/ui": { copyText: async () => {}, useToast: () => ({ show() {}, error() {} }) },
      "../keyed-store": { useKeyed: (store: Any, key: string) => store.get(key) },
      "../archive": { ArchiveModal: "ArchiveModal", useArchive: () => ({ confirming: false, begin() {} }) },
      "../rename": {
        RenameModal: "RenameModal",
        renameFallback: () => ({ kind: "folder", name: "ws" }),
        useCarrierRename: () => ({ editing: false, begin() {} }),
      },
      "../marks": { StatusMark: "StatusMark" },
      "../look": { worktreeBadge: () => null },
      "../../shared/project-order": projectOrder,
      "./hover-card": { CardDiff: "CardDiff", CardLine: "CardLine", CardTitle: "CardTitle" },
      "./session-rows": { CardBranch: "CardBranch", CardProject: "CardProject", CardTerminals: "CardTerminals" },
      "./row": {
        Glyph: "Glyph",
        HeaderChevron: "HeaderChevron",
        HoverActions: "HoverActions",
        PinnedProjectChip: "PinnedProjectChip",
        Row: "Row",
        headerTitleStyle: (_ctx: unknown, emphasized: boolean) => ({ emphasized }),
        levelPinItem: () => ({ id: "level-pin", label: "unpinLevel", icon: "PinOff", onPress() {} }),
        pinnedProject: () => undefined,
        readSelectionModifiers: () => ({}),
      },
    },
  });
}

const wsKey = '["h1","ws1"]';
const agentKey = '["h1","ag1"]';

function makeCtx(overrides: Record<string, unknown> = {}) {
  const log: Any[] = [];
  // No `subagents` or `backgroundWorkAgents`: a group row that reads running work would throw.
  const ctx: Any = {
    p: { muted: "m", foreground: "f" },
    g: { titleLine: 20 },
    settings: { groupByWorkspace: true, hoverActions: [] },
    compact: false,
    agentRefs: new Map([[agentKey, { key: agentKey, id: "ag1", hostId: "h1" }]]),
    workspaceRefs: new Map([[wsKey, { key: wsKey, id: "ws1", hostId: "h1" }]]),
    descendantSummary: keyed(),
    activeRow: keyed(),
    selectedRows: keyed(),
    worktrees: keyed(),
    levelPinned: keyed({ [wsKey]: true }),
    ownHost: "h1",
    unreadUnder: () => [],
    retitleAvailable: () => false,
    setRowDescriptor() {},
    handleRowSelect: () => true,
    toggleNode: (key: string, hasChildren: boolean) => log.push(["toggleNode", key, hasChildren]),
    guard: (fn: () => void) => fn,
    getView: () => ({ navigation: { openWorkspace: (ref: Any) => log.push(["openWorkspace", ref.id]) } }),
    ...overrides,
  };
  return { ctx, log };
}

/** Calls function components down to the first host element (or fragment). */
function render(el: Any): Any {
  let current = el;
  while (current && typeof current.type === "function") current = current.type(current.props);
  return current;
}

function rowContent(tree: Any, hovered: boolean) {
  const [row] = findAll(tree, (el) => el.type === "Row");
  assert.ok(row, "renders a Row");
  return { row, content: row.props.children(hovered) };
}

const groupNode = (groupAgents: string[], children: Any[] = []) => ({ kind: "workspace", key: wsKey, agentKey: null, groupAgents, children });

describe("grouped workspace row reads like a project header", () => {
  test("open: chevron on the left, no status dot, no count capsule, no resting pin marks", () => {
    const calls = { useAgent: 0 };
    const { WorkspaceGroupRow } = loadGroupRow(calls);
    const { ctx } = makeCtx();
    const tree = render(WorkspaceGroupRow({ node: groupNode([agentKey]), depth: 0, open: true, foldable: true, ctx }));
    const { content } = rowContent(tree, false);
    const names = findAll(content, () => true).map(typeName);
    const chevrons = findAll(content, (el) => el.type === "HeaderChevron");
    assert.equal(chevrons.length, 1);
    assert.equal(chevrons[0].props.name, "ChevronDown");
    assert.ok(names.indexOf("HeaderChevron") < names.indexOf("Text"), "chevron before the name");
    for (const gone of ["StatusMark", "RowCapsule", "PinMark", "WorktreeBadge", "DiffCount", "TerminalChips"]) {
      assert.equal(names.includes(gone), false, `${gone} not drawn`);
    }
    const [title] = findAll(content, (el) => el.type === "Text");
    assert.equal(title.props.children, "First agent");
    assert.equal(calls.useAgent, 1, "reads the first agent's title only");
  });

  test("folded: shows the most urgent state below, which hover buttons take over", () => {
    const { WorkspaceGroupRow } = loadGroupRow({ useAgent: 0 });
    const { ctx } = makeCtx({ descendantSummary: keyed({ [wsKey]: { urgentBelow: "needs_input", hasActiveDescendants: false } }) });
    const tree = render(WorkspaceGroupRow({ node: groupNode([agentKey]), depth: 0, open: false, foldable: true, ctx }));
    const rest = rowContent(tree, false).content;
    const [mark] = findAll(rest, (el) => el.type === "StatusMark");
    assert.equal(mark?.props.bucket, "needs_input");
    assert.equal(findAll(rest, (el) => el.type === "HeaderChevron")[0].props.name, "ChevronRight");
    const hovered = rowContent(tree, true).content;
    assert.equal(findAll(hovered, (el) => el.type === "StatusMark").length, 0);
    const [actions] = findAll(hovered, (el) => el.type === "HoverActions");
    assert.ok(actions, "hover buttons");
    assert.equal(typeof actions.props.unpin, "function", "a pinned workspace unpins from its hover buttons");
  });

  test("the chevron folds; the row press still opens the workspace", () => {
    const { WorkspaceGroupRow } = loadGroupRow({ useAgent: 0 });
    const { ctx, log } = makeCtx();
    const tree = render(WorkspaceGroupRow({ node: groupNode([agentKey]), depth: 0, open: true, foldable: true, ctx }));
    const { row, content } = rowContent(tree, false);
    const [fold] = findAll(content, (el) => el.props?.accessibilityState?.expanded === true);
    let stopped = false;
    fold.props.onPress({ stopPropagation: () => { stopped = true; } });
    assert.equal(stopped, true);
    row.props.onPress({});
    assert.deepEqual(log, [["toggleNode", wsKey, true], ["openWorkspace", "ws1"]]);
  });

  test("the row press takes the optimistic workspace path when the tree provides it", () => {
    const { WorkspaceGroupRow } = loadGroupRow({ useAgent: 0 });
    const { ctx, log } = makeCtx({
      openWorkspaceRow: (ref: Any, rootAgent: Any) => log.push(["openWorkspaceRow", ref.id, rootAgent]),
    });
    const tree = render(WorkspaceGroupRow({ node: groupNode([agentKey]), depth: 0, open: true, foldable: true, ctx }));
    rowContent(tree, false).row.props.onPress({});
    assert.deepEqual(log, [["openWorkspaceRow", "ws1", null]]);
  });

  test("menu: open, move within its section, and fold", () => {
    const { WorkspaceGroupRow } = loadGroupRow({ useAgent: 0 });
    let items: Any[] = [];
    const saved: Any[] = [];
    const { ctx } = makeCtx({
      openContextMenu: (_label: string, _x: number, _y: number, menu: Any[]) => { items = menu; },
      saveWorkspaceOrder: (projectKey: string, keys: readonly string[]) => saved.push([projectKey, [...keys]]),
    });
    const workspaceOrder = { projectKey: "p1", keys: ["other", wsKey] };
    const tree = render(WorkspaceGroupRow({ node: groupNode([agentKey]), depth: 0, open: true, foldable: true, workspaceOrder, ctx }));
    rowContent(tree, false).row.props.onContextMenu(1, 2);
    const ids = items.map((item) => item.id);
    assert.equal(ids[0], "open");
    for (const id of ["move-up", "move-down", "toggle-children", "archive"]) assert.ok(ids.includes(id), id);
    assert.equal(items.find((item) => item.id === "move-down").disabled, true);
    items.find((item) => item.id === "move-up").onPress();
    assert.deepEqual(saved, [["p1", [wsKey, "other"]]]);
  });

  test("an empty workspace subscribes to no agent and has nothing to fold", () => {
    const calls = { useAgent: 0 };
    const { WorkspaceGroupRow } = loadGroupRow(calls);
    const { ctx } = makeCtx();
    const tree = render(WorkspaceGroupRow({ node: groupNode([]), depth: 0, open: false, foldable: false, ctx }));
    const { content } = rowContent(tree, false);
    assert.equal(calls.useAgent, 0);
    assert.equal(findAll(content, (el) => el.type === "HeaderChevron").length, 0);
    assert.equal(findAll(content, (el) => el.type === "Glyph")[0]?.props.name, "FolderGit2");
  });
});

test("Node draws grouped workspaces with the group row and others with the session row", () => {
  const { react } = createReact();
  const { Node } = loadClient<Any>("client/tree/node.tsx", [], {
    react,
    modules: {
      "../keyed-store": { useKeyed: (store: Any, key: string) => store.get(key) },
      "../../shared/running-items": {
        capEntries: () => ({ visible: [], hidden: 0 }),
        entryTrails: () => [],
        isWaitingEntry: () => false,
        runningOpenByDefault: () => false,
      },
      "./context": {
        EMPTY_LAST_TRAIL: { continues: [], last: true },
        NO_NODES: [],
        NO_POINTERS: [],
        TrailContext: { Provider: "TrailProvider" },
        DragTargetContext: { Provider: "DragProvider" },
        PINNED_GROUP: "pinned",
      },
      "./row": { DragItem: "DragItem" },
      "./batch-row": { SessionBatchRow: "SessionBatchRow" },
      "./running": { runningFoldKeys: () => ({ closed: "c", opened: "o" }), useRunning: () => [], RunningRow: "RunningRow", RunningMoreRow: "RunningMoreRow" },
      "./session-rows": { WorkspaceRow: "WorkspaceRow", AgentRow: "AgentRow" },
      "./workspace-group-row": { WorkspaceGroupRow: "WorkspaceGroupRow" },
      "./pointer": { PointerRow: "PointerRow" },
    },
  });
  const ctx: Any = {
    g: { slotX: () => 0 },
    settings: { keepActiveVisibleWhenCollapsed: false, maxRunningRows: 3 },
    nodeOpen: keyed(),
    activeNodeChild: keyed(),
    groupCaps: keyed(),
    lanes: keyed(),
    groupOpen: keyed(),
    focusedSubagentEntry: keyed(),
    agentRefs: new Map(),
    agentWorkspace: new Map(),
    pinnedScope: false,
    toggleGroup() {},
    toggleNode() {},
  };
  const draw = (node: Any) => findAll(Node({ node, group: "g", depth: 0, place: null, trailContinues: [], trailLast: true, ctx }), () => true).map(typeName);
  const grouped = draw({ kind: "workspace", key: "w", agentKey: null, groupAgents: [], children: [] });
  assert.ok(grouped.includes("WorkspaceGroupRow"));
  assert.equal(grouped.includes("WorkspaceRow"), false);
  const plainRow = draw({ kind: "workspace", key: "w", agentKey: null, children: [] });
  assert.ok(plainRow.includes("WorkspaceRow"));
  assert.equal(plainRow.includes("WorkspaceGroupRow"), false);
});
