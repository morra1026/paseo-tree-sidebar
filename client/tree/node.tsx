// One node of the tree with the rows under it, and its copy in the pinned section.
import { memo, useCallback, useMemo, useState } from "react";
import { type TreeNode } from "../../shared/tree";
import { capEntries, entryTrails, isWaitingEntry, runningOpenByDefault } from "../../shared/running-items";
import { useKeyed } from "../keyed-store";
import {
  type Trail,
  EMPTY_LAST_TRAIL,
  NO_NODES,
  NO_POINTERS,
  TrailContext,
  DragTargetContext,
  type WorkspaceOrderScope,
  type Ctx,
  PINNED_GROUP,
  type RunningBadge,
} from "./context";
import { DragItem } from "./row";
import { SessionBatchRow } from "./batch-row";
import { runningFoldKeys, useRunning, RunningRow, RunningMoreRow } from "./running";
import { WorkspaceRow, AgentRow } from "./session-rows";
import { PointerRow } from "./pointer";
import { WorkspaceGroupRow } from "./workspace-group-row";

/** `place`: the workspace the parent row lives in, so a row names its own only when it differs. */
export const Node = memo(function Node({
  node,
  group,
  depth,
  place,
  trailContinues,
  trailLast,
  workspaceOrder,
  ctx,
}: {
  node: TreeNode;
  /** The group it is dragged in: its parent's key, or its project's for a top row. */
  group: string;
  depth: number;
  place: string | null;
  trailContinues: readonly boolean[];
  trailLast: boolean;
  workspaceOrder?: WorkspaceOrderScope;
  ctx: Ctx;
}) {
  // A grouped workspace row also folds the pointer rows to its agents shown under other rows.
  const pointers = node.kind === "workspace" && node.pointers ? node.pointers : NO_POINTERS;
  const hasChildNodes = node.children.length > 0;
  const hasChildren = hasChildNodes || pointers.length > 0;
  const open = useKeyed(ctx.nodeOpen, hasChildren ? node.key : "") === true;
  const activeChildKey = useKeyed(ctx.activeNodeChild, hasChildNodes && !open ? node.key : "") ?? null;
  const rawVisibleChildren = open
    ? node.children
    : hasChildNodes && ctx.settings.keepActiveVisibleWhenCollapsed && activeChildKey !== null
      ? node.children.filter((child) => child.key === activeChildKey)
      : NO_NODES;
  const childBatchKey = `${ctx.pinnedScope ? "pin:" : ""}node:${node.key}`;
  const cappedChildren = useKeyed(ctx.groupCaps, open && hasChildNodes ? childBatchKey : "") ?? null;
  const visibleChildren = open && cappedChildren ? cappedChildren.visible : rawVisibleChildren;
  const showChildBatchRow = open && cappedChildren !== null && (cappedChildren.hiddenCount > 0 || cappedChildren.canCollapse);
  const visiblePointers = open ? pointers : NO_POINTERS;
  const lane = useKeyed(ctx.lanes, node.key) ?? null;
  const here = node.kind === "workspace" ? node.key : (ctx.agentWorkspace.get(node.key) ?? place);
  const trail = useMemo<Trail>(() => ({ continues: trailContinues, last: trailLast }), [trailContinues, trailLast]);
  const childContinues = useMemo(() => [...trailContinues, !trailLast], [trailContinues, trailLast]);
  const workspaceProject = workspaceOrder?.projectKey;
  const target = useMemo(() => ({ group, key: node.key, workspaceProject }), [group, node.key, workspaceProject]);
  const runningRef = node.kind === "agent" ? ctx.agentRefs.get(node.key) : node.agentKey ? ctx.agentRefs.get(node.agentKey) : undefined;
  const running = useRunning(runningRef ?? null, ctx);
  const [showAllRunning, setShowAllRunning] = useState(false);
  // A row with nested sessions folds its running work with them. A row without folds it on its
  // own: open by default while something works, folded when it only waits (a heartbeat).
  const runningKeys = runningFoldKeys(node.key, ctx.pinnedScope);
  const runningDefault = runningOpenByDefault(running);
  const runningWatchKey = running.length > 0 && !hasChildren ? (runningDefault ? runningKeys.closed : runningKeys.opened) : "";
  const runningGroupFlag = useKeyed(ctx.groupOpen, runningWatchKey) === true;
  const runningOpen = runningDefault ? !runningGroupFlag : runningGroupFlag;
  const toggleRunning = useCallback(
    () => ctx.toggleGroup(runningDefault ? runningKeys.closed : runningKeys.opened),
    [ctx, runningDefault, runningKeys.closed, runningKeys.opened],
  );
  const focusedEntryKey = useKeyed(ctx.focusedSubagentEntry, runningRef?.key ?? "") ?? null;
  const holdsFocusedSubagent = focusedEntryKey !== null;
  const keepFocusedSubagentOpen = holdsFocusedSubagent && ctx.settings.keepActiveVisibleWhenCollapsed;
  const runningShown = running.length > 0 && ((hasChildren ? open : runningOpen) || keepFocusedSubagentOpen);
  const capped = showAllRunning
    ? { visible: running, hidden: 0 }
    : capEntries(running, ctx.settings.maxRunningRows, focusedEntryKey);
  const runningTrails = runningShown
    ? entryTrails(capped.visible, capped.hidden > 0 || visibleChildren.length > 0 || showChildBatchRow || visiblePointers.length > 0)
    : [];
  const runningBadge = useMemo<RunningBadge | null>(
    () =>
      running.length > 0
        ? {
            count: running.length,
            active: running.filter((e) => !isWaitingEntry(e) && !(e.type === "subagent" && e.subagent.status === "failed")).length,
            failedCount: running.filter((e) => e.type === "subagent" && e.subagent.status === "failed").length,
            open: runningShown,
            toggle: hasChildren ? () => ctx.toggleNode(node.key, true) : toggleRunning,
          }
        : null,
    [running, runningShown, hasChildren, toggleRunning, ctx, node.key],
  );
  // The row and everything under it move as one.
  return (
    <DragItem target={target} inset={ctx.g.slotX(depth) - 6} ctx={ctx}>
      <TrailContext.Provider value={trail}>
        <DragTargetContext.Provider value={target}>
          {node.kind === "workspace" && node.groupAgents !== undefined ? (
            <WorkspaceGroupRow node={node} depth={depth} open={open} foldable={hasChildren} workspaceOrder={workspaceOrder} ctx={ctx} />
          ) : node.kind === "workspace" ? (
            <WorkspaceRow node={node} depth={depth} open={open} lane={lane} runningBadge={runningBadge} ctx={ctx} />
          ) : (
            <AgentRow node={node} depth={depth} open={open} away={here !== place ? here : null} lane={lane} runningBadge={runningBadge} ctx={ctx} />
          )}
        </DragTargetContext.Provider>
      </TrailContext.Provider>
      {runningShown && runningRef
        ? capped.visible.map((entry, i) => (
            <TrailContext.Provider
              key={entry.key}
              value={{ continues: [...childContinues, ...runningTrails[i].continues], last: runningTrails[i].last }}
            >
              <RunningRow entry={entry} parent={runningRef} depth={depth + 1 + entry.depth} ctx={ctx} />
            </TrailContext.Provider>
          ))
        : null}
      {runningShown && capped.hidden > 0 ? (
        <TrailContext.Provider value={{ continues: childContinues, last: visibleChildren.length === 0 && !showChildBatchRow && visiblePointers.length === 0 }}>
          <RunningMoreRow hidden={capped.hidden} depth={depth + 1} onPress={() => setShowAllRunning(true)} ctx={ctx} />
        </TrailContext.Provider>
      ) : null}
      {visibleChildren.map((child, i) => (
        <Node
          key={child.key}
          node={child}
          group={node.key}
          depth={depth + 1}
          place={here}
          trailContinues={childContinues}
          trailLast={i === visibleChildren.length - 1 && !showChildBatchRow && visiblePointers.length === 0}
          ctx={ctx}
        />
      ))}
      {showChildBatchRow && cappedChildren ? (
        <TrailContext.Provider value={{ continues: childContinues, last: visiblePointers.length === 0 }}>
          <SessionBatchRow
            hiddenCount={cappedChildren.hiddenCount}
            canCollapse={cappedChildren.canCollapse}
            hiddenStatus={cappedChildren.hiddenStatus}
            depth={depth + 1}
            onExpand={() => ctx.expandGroupBatch(childBatchKey, rawVisibleChildren, new Set(cappedChildren.visible.map((n) => n.key)))}
            onCollapse={() => ctx.collapseGroupBatch(childBatchKey)}
            ctx={ctx}
          />
        </TrailContext.Provider>
      ) : null}
      {visiblePointers.map((pointer, i) => (
        <TrailContext.Provider
          key={pointer.key}
          value={{ continues: childContinues, last: i === visiblePointers.length - 1 }}
        >
          <PointerRow pointer={pointer} scope={node.key} depth={depth + 1} ctx={ctx} />
        </TrailContext.Provider>
      ))}
    </DragItem>
  );
});

/** A pinned row from the tree, with the rows under it, in the pinned section (see `pinnedCtx`). */
export function PinnedTreeRow({ node, ctx }: { node: TreeNode; ctx: Ctx }) {
  return (
    <Node
      node={node}
      group={PINNED_GROUP}
      depth={0}
      place={null}
      trailContinues={EMPTY_LAST_TRAIL.continues}
      trailLast
      ctx={ctx}
    />
  );
}
