// A grouped workspace row: drawn like a project header (fold chevron on the left, muted semibold
// name), one level in. It covers the workspace's agents, so it carries no agent state of its own.
import { memo, useEffect, useMemo } from "react";
import { Pressable, Text, View } from "react-native";
import { useAgent, usePaseo, useTranslation, useWorkspace, type AgentRef } from "@getpaseo/plugin/client";
import { copyText, useToast } from "@getpaseo/plugin/client/ui";
import { worktreeKey } from "../../shared/project-rpc";
import { type TreeNode } from "../../shared/tree";
import { move } from "../../shared/project-order";
import { worktreeBadge, type Bucket } from "../look";
import { StatusMark } from "../marks";
import { ArchiveModal, useArchive, type ArchiveTarget } from "../archive";
import { RenameModal, renameFallback, useCarrierRename } from "../rename";
import { runAiRetitle } from "../retitle";
import { sidebarText } from "../sidebar-strings";
import { useKeyed } from "../keyed-store";
import { type ContextMenuItem } from "../sidebar/context-menu";
import { extText } from "../sidebar/ext-strings";
import { CardDiff, CardLine, CardTitle } from "./hover-card";
import { type Ctx, type WorkspaceOrderScope } from "./context";
import {
  Glyph,
  HeaderChevron,
  HoverActions,
  PinnedProjectChip,
  Row,
  headerTitleStyle,
  levelPinItem,
  pinnedProject,
  readSelectionModifiers,
} from "./row";
import { CardBranch, CardProject, CardTerminals } from "./session-rows";

interface WorkspaceGroupRowProps {
  node: Extract<TreeNode, { kind: "workspace" }>;
  depth: number;
  open: boolean;
  /** Whether anything folds under it: agent rows or pointer rows. */
  foldable: boolean;
  workspaceOrder?: WorkspaceOrderScope;
  ctx: Ctx;
}

/** Only a workspace with agents subscribes to one, for its first agent's title (the label fallback). */
export const WorkspaceGroupRow = memo(function WorkspaceGroupRow(props: WorkspaceGroupRowProps) {
  const firstAgent = props.node.groupAgents?.[0];
  const firstRef = firstAgent ? props.ctx.agentRefs.get(firstAgent) : undefined;
  if (firstRef) return <WorkspaceGroupRowWithFirstAgent {...props} firstAgent={firstRef} />;
  return <WorkspaceGroupRowBody {...props} firstTitle={null} />;
});

function WorkspaceGroupRowWithFirstAgent(props: WorkspaceGroupRowProps & { firstAgent: AgentRef }) {
  const firstTitle = useAgent(props.firstAgent, (a) => a.title) ?? null;
  return <WorkspaceGroupRowBody {...props} firstTitle={firstTitle} />;
}

function WorkspaceGroupRowBody({
  node,
  depth,
  open,
  foldable,
  workspaceOrder,
  ctx,
  firstTitle,
}: WorkspaceGroupRowProps & { firstTitle: string | null }) {
  const reference = ctx.workspaceRefs.get(node.key);
  const ws = useWorkspace(reference ?? node.key, (w) => ({
    title: w.title,
    name: w.title ?? w.name,
    branch: w.branch,
    directory: w.directory,
    indicator: w.indicator,
    kind: w.kind,
    pinned: w.pinnedAt !== null,
    additions: w.diffStat?.additions ?? null,
    deletions: w.diffStat?.deletions ?? null,
  }));
  const paseo = usePaseo();
  const toast = useToast();
  const { t } = useTranslation(sidebarText);
  const { t: te } = useTranslation(extText);
  const summary = useKeyed(ctx.descendantSummary, node.key);
  const hasActiveDescendants = summary?.hasActiveDescendants ?? false;
  // Folded, the header stands in for its rows, as a project header does.
  const urgent: Bucket = !open ? (summary?.urgentBelow ?? "done") : "done";
  const active = useKeyed(ctx.activeRow, node.key) === true;
  const rowSelected = useKeyed(ctx.selectedRows, node.key) === true;
  const worktree = useKeyed(ctx.worktrees, reference && ws ? worktreeKey(reference.hostId, ws.directory) : "") ?? null;
  const label = ws ? ws.title?.trim() || firstTitle?.trim() || renameFallback(null, ws.directory).name : undefined;
  const target: ArchiveTarget | null = useMemo(
    () =>
      reference && ws
        ? {
            kind: "workspace",
            ref: reference,
            rootAgent: null,
            worktree: ws.kind === "worktree",
            hasChanges: (ws.additions ?? 0) + (ws.deletions ?? 0) > 0,
          }
        : null,
    [reference, ws?.kind, ws?.additions, ws?.deletions],
  );
  const archive = useArchive(target);
  const rename = useCarrierRename(reference ?? null, null, ws?.title ?? null, ctx.ownHost);
  const canArchive = ws ? ws.indicator !== "running" && !hasActiveDescendants : false;
  const setRowDescriptor = ctx.setRowDescriptor;
  useEffect(() => {
    if (!ws || !reference || label === undefined) {
      setRowDescriptor(node.key, null);
      return;
    }
    setRowDescriptor(node.key, {
      key: node.key,
      kind: "workspace",
      label,
      workspaceRef: reference,
      agentRef: null,
      pinned: ws.pinned,
      canArchive,
      worktree: ws.kind === "worktree",
      hasChanges: (ws.additions ?? 0) + (ws.deletions ?? 0) > 0,
      archiveTarget: target,
      activeTurn: ws.indicator === "running",
      copyRefId: reference.id,
    });
  }, [setRowDescriptor, node.key, ws?.pinned, ws?.kind, ws?.additions, ws?.deletions, ws?.indicator, reference, label, canArchive, target]);
  useEffect(() => () => setRowDescriptor(node.key, null), [setRowDescriptor, node.key]);
  if (!ws || !reference || label === undefined) return null;
  const { p, g } = ctx;

  const toggleFold = () => ctx.toggleNode(node.key, true);
  const openWorkspace = () => {
    if (ctx.openWorkspaceRow) ctx.openWorkspaceRow(reference, null);
    else ctx.getView().navigation.openWorkspace(reference);
  };
  const togglePin = () => {
    paseo.workspaces.ref(reference).setPinned(!ws.pinned).catch(() => toast.error(te("pinFailed")));
  };
  const canRetitle = ctx.retitleAvailable(reference.hostId);
  const triggerAiRetitle = () => runAiRetitle(paseo, reference, undefined, toast, te);
  const agentCount = node.groupAgents?.length ?? 0;

  const buildMenuItems = (): ContextMenuItem[] => {
    const items: ContextMenuItem[] = [
      { id: "open", label: t("openRow", { name: label }), icon: "SquareArrowOutUpRight", onPress: openWorkspace },
      {
        id: "select",
        label: rowSelected ? te("deselectItem") : te("selectItem"),
        icon: rowSelected ? "Square" : "CheckSquare",
        onPress: () => ctx.toggleSelectRow(node.key, true),
      },
      {
        id: "pin",
        label: ws.pinned ? te("unpin") : te("pin"),
        icon: ws.pinned ? "PinOff" : "Pin",
        separatorBefore: true,
        onPress: togglePin,
      },
      levelPinItem(node.key, ctx, te),
    ];
    if (workspaceOrder) {
      const { projectKey, keys } = workspaceOrder;
      const index = keys.indexOf(node.key);
      items.push(
        {
          id: "move-up",
          label: t("moveUp"),
          icon: "ArrowUp",
          separatorBefore: true,
          disabled: index <= 0,
          onPress: () => ctx.saveWorkspaceOrder(projectKey, move(keys, [], node.key, -1)),
        },
        {
          id: "move-down",
          label: t("moveDown"),
          icon: "ArrowDown",
          disabled: index >= keys.length - 1,
          onPress: () => ctx.saveWorkspaceOrder(projectKey, move(keys, [], node.key, 1)),
        },
      );
    }
    const unread = ctx.unreadUnder(node.key);
    if (unread.length > 0) {
      items.push({
        id: "mark-read",
        label: unread.length === 1 ? t("markRead") : t("markReadBelow", { n: unread.length }),
        icon: "CheckCheck",
        onPress: () => ctx.markRead(unread),
      });
    }
    items.push({ id: "rename", label: t("rename"), icon: "Pencil", onPress: rename.begin });
    if (canRetitle) items.push({ id: "ai-retitle", label: te("aiRetitle"), icon: "Sparkles", onPress: triggerAiRetitle });
    if (foldable) {
      items.push({
        id: "toggle-children",
        label: open ? te("collapse") : te("expand"),
        icon: open ? "ChevronUp" : "ChevronDown",
        onPress: toggleFold,
      });
    }
    items.push(
      {
        id: "copy-path",
        label: te("copyPath"),
        icon: "Folder",
        separatorBefore: true,
        onPress: () => {
          copyText(ws.directory).then(() => toast.show(te("copiedPath"))).catch(() => toast.error(te("copyFailed")));
        },
      },
      {
        id: "copy-ref",
        label: te("copyRef"),
        icon: "Copy",
        onPress: () => {
          copyText(`${ws.name} (${reference.id})`).then(() => toast.show(te("copiedRef"))).catch(() => toast.error(te("copyFailed")));
        },
      },
      {
        id: "archive",
        label: t("archive"),
        icon: "Archive",
        separatorBefore: true,
        disabled: !canArchive,
        disabledReason: !canArchive ? te("archiveBlocked") : undefined,
        danger: true,
        onPress: archive.begin,
      },
    );
    return items;
  };

  const detailLines = (
    <>
      <CardProject projectKey={pinnedProject(node, depth, ctx)} ctx={ctx} />
      <CardBranch worktree={worktree} badge={worktreeBadge(worktree)} fallback={ws.branch} p={p} />
      <CardLine icon="Folder" p={p}>{ws.directory}</CardLine>
      {ws.additions !== null && ws.deletions !== null ? <CardDiff additions={ws.additions} deletions={ws.deletions} p={p} /> : null}
      <CardTerminals workspaceKey={node.key} ctx={ctx} />
    </>
  );

  return (
    <>
      {archive.confirming && target ? (
        <ArchiveModal state={archive} title={label} target={target} descendants={agentCount} danger={target.worktree} p={p} />
      ) : null}
      {rename.editing ? (
        <RenameModal
          state={rename}
          fallback={renameFallback(null, ws.directory)}
          p={p}
          onAiRetitle={canRetitle ? triggerAiRetitle : undefined}
        />
      ) : null}
      <Row
        depth={depth}
        active={active}
        selected={rowSelected}
        onToggleSelect={() => ctx.toggleSelectRow(node.key)}
        label={t("openRow", { name: label })}
        onPress={(e) => {
          if (ctx.handleRowSelect(node.key, readSelectionModifiers(e))) openWorkspace();
        }}
        onLongPress={() => (rowSelected ? ctx.openBatchContextMenu(16, 16) : ctx.openContextMenu(label, 16, 16, buildMenuItems(), detailLines))}
        onContextMenu={(x, y) => (rowSelected ? ctx.openBatchContextMenu(x, y) : ctx.openContextMenu(label, x, y, buildMenuItems(), detailLines))}
        card={() => (
          <>
            <CardTitle mark={<Glyph name="FolderGit2" ctx={ctx} />} title={label} p={p} />
            {detailLines}
          </>
        )}
        ctx={ctx}
      >
        {(hovered) => {
          const actions = hovered && !archive.confirming && !rename.editing;
          return (
            <>
              {foldable ? (
                // The fold sits where a project header keeps its own; the row's press still opens the workspace.
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={open ? te("collapse") : te("expand")}
                  accessibilityState={{ expanded: open }}
                  hitSlop={ctx.compact ? 10 : 6}
                  onPress={(e) => {
                    e.stopPropagation();
                    ctx.guard(toggleFold)();
                  }}
                >
                  <HeaderChevron name={open ? "ChevronDown" : "ChevronRight"} emphasized={hovered || active} height={g.titleLine} ctx={ctx} />
                </Pressable>
              ) : (
                <Glyph name="FolderGit2" ctx={ctx} />
              )}
              <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "flex-start", gap: 6 }}>
                <Text numberOfLines={1} selectable={false} style={{ ...headerTitleStyle(ctx, hovered || active), lineHeight: g.titleLine }}>
                  {label}
                </Text>
                <PinnedProjectChip node={node} depth={depth} ctx={ctx} />
                {actions ? (
                  <View style={{ flexDirection: "row", gap: 2 }}>
                    <HoverActions items={buildMenuItems()} unpin={ws.pinned ? togglePin : undefined} ctx={ctx} />
                  </View>
                ) : urgent !== "done" ? (
                  <StatusMark bucket={urgent} p={p} />
                ) : null}
              </View>
            </>
          );
        }}
      </Row>
    </>
  );
}
