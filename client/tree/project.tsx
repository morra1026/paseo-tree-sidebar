// A project block: its header and menu, its rows, pointer rows and the folded groups at its end.
import { memo, useContext, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useHosts, useProject, useTranslation, type ProjectRef } from "@getpaseo/plugin/client";
import { Icon, copyText, useToast } from "@getpaseo/plugin/client/ui";
import { type ProjectTree, type TreeNode } from "../../shared/tree";
import { type Bucket } from "../look";
import { StatusMark } from "../marks";
import { chatText } from "../chat-strings";
import { DeleteProjectModal, HideProjectModal, useDeleteProject, useHideProject } from "../hide-project";
import { MoveButton } from "../project-order";
import { sidebarText } from "../sidebar-strings";
import { useKeyed } from "../keyed-store";
import { ContextMenuArea, type ContextMenuItem } from "../sidebar/context-menu";
import { extText } from "../sidebar/ext-strings";
import {
  EMPTY_LAST_TRAIL,
  TrailContext,
  DragTargetContext,
  type Ctx,
  type WorkspaceOrderScope,
  NO_POINTERS,
  NO_NODES,
  IDLE_CONTINUES,
  EMPTY_MID_TRAIL,
} from "./context";
import { DragItem, Row, titleStyle, Glyph, useDragSource } from "./row";
import { ArchiveButton } from "../archive";
import { SessionBatchRow } from "./batch-row";
import { Node } from "./node";
import { PointerRow } from "./pointer";

/** The head of one host's section, shown when more than one host is configured. */
export const HostHeader = memo(function HostHeader({ hostId, first, ctx }: { hostId: string; first: boolean; ctx: Ctx }) {
  const status = useHosts().find((h) => h.serverId === hostId)?.status;
  const label = ctx.hostLabel(hostId) ?? hostId;
  const { p, g } = ctx;
  return (
    <View
      accessibilityRole="header"
      accessibilityLabel={label}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingLeft: 8,
        paddingRight: 8,
        marginTop: first ? 6 : g.projectBlockGap,
        marginBottom: 4,
        opacity: status === "online" ? 1 : 0.6,
      }}
    >
      <Icon name="Server" size={12} color={p.muted} />
      <Text numberOfLines={1} selectable={false} style={{ flex: 1, color: p.muted, fontSize: 11, fontWeight: "600", letterSpacing: 0.4 }}>
        {label}
      </Text>
    </View>
  );
});

const DEFAULT_PROJECT_INDEX = { index: 0, last: 0 } as const;

/** A project: its header, then its rows on the indented rail; an empty project offers a new chat. */
export const ProjectBlock = memo(function ProjectBlock({ project, ctx }: { project: ProjectTree & { readonly movedOut?: number }; ctx: Ctx }) {
  const ref = ctx.projectRefs.get(project.projectKey);
  // While reordering only the headers show, so the whole list fits and moves read clearly.
  const projectOpen = useKeyed(ctx.projectOpen, ctx.reordering ? "" : project.projectKey) ?? true;
  const open = !ctx.reordering && projectOpen;
  const { p, g } = ctx;
  const { t } = useTranslation(sidebarText);
  const pointers = !ctx.reordering && open ? (project.pointers ?? NO_POINTERS) : NO_POINTERS;
  const chat = ctx.isChatProject(project.projectKey);
  // Rows moved to the pinned section still belong here: the project is not empty for them.
  const empty = project.roots.length === 0 && (project.pointers?.length ?? 0) === 0 && !project.movedOut;
  const activeRootKey = useKeyed(ctx.activeProjectRoot, project.projectKey) ?? null;
  const partition = useKeyed(ctx.projectPartitions, open ? project.projectKey : "") ?? null;
  const shownRoots = ctx.reordering
    ? NO_NODES
    : open
      ? project.roots
      : ctx.settings.keepActiveVisibleWhenCollapsed && activeRootKey !== null
        ? project.roots.filter((root) => root.key === activeRootKey)
        : NO_NODES;
  const activeRoots = open ? (partition?.activeRoots ?? shownRoots) : shownRoots;
  // General's empty workspaces are chats never started (each new chat opens one): not worth a row.
  const inactive = open ? (partition?.inactive ?? (!chat ? (project.idle ?? NO_NODES) : NO_NODES)) : NO_NODES;
  const batchGroupKey = `proj:${project.projectKey}`;
  const capped = useKeyed(ctx.groupCaps, open ? batchGroupKey : "") ?? null;
  const visibleRoots = open && capped ? capped.visible : activeRoots;
  const showBatchRow = open && capped !== null && (capped.hiddenCount > 0 || capped.canCollapse);
  // The key the idle-workspaces group used, so a group someone opened stays open.
  const inactiveKey = `idle:${project.projectKey}`;
  const inactiveOpen = useKeyed(ctx.groupOpen, open && inactive.length > 0 ? inactiveKey : "") === true;
  const inactiveBatchKey = `inactive:${project.projectKey}`;
  const cappedInactive = useKeyed(ctx.groupCaps, open && inactiveOpen && inactive.length > 0 ? inactiveBatchKey : "") ?? null;
  const visibleInactive = open && inactiveOpen && cappedInactive ? cappedInactive.visible : inactive;
  const showInactiveBatchRow =
    open && inactiveOpen && cappedInactive !== null && (cappedInactive.hiddenCount > 0 || cappedInactive.canCollapse);
  const hasVisibleBody = visibleRoots.length > 0 || showBatchRow || pointers.length > 0 || inactive.length > 0 || (open && empty);
  const projectsGroup = ctx.projectsGroup(project.projectKey);
  const target = useMemo(() => ({ group: projectsGroup, key: project.projectKey }), [projectsGroup, project.projectKey]);
  const group = ctx.rootGroup(project.projectKey);
  const groupedManual = ctx.settings.groupByWorkspace && ctx.canDragSessions;
  // Grouped workspace rows move within their visible section; level pins stay above the others.
  // Memoized so `Node` keeps its memo while the section's rows do not change. Level pins reorder
  // the roots, so a pin change also changes `visibleRoots`.
  const workspaceOrders = useMemo(() => {
    if (!groupedManual) return null;
    const scope = (nodes: readonly TreeNode[]): WorkspaceOrderScope => ({
      projectKey: project.projectKey,
      keys: nodes.map((node) => node.key),
    });
    const pinned = (node: TreeNode) => ctx.levelPinned.get(node.key) === true;
    return {
      levelPinned: scope(visibleRoots.filter(pinned)),
      unpinned: scope(visibleRoots.filter((node) => !pinned(node))),
      inactive: scope(inactive),
    };
  }, [groupedManual, project.projectKey, visibleRoots, inactive, ctx.levelPinned]);
  const projectPending = useKeyed(ctx.projectPendingPermissions, project.projectKey) ?? false;
  const hasPendingPermission = !open && projectPending;
  if (!ref) return null;
  return (
    <DragItem target={target} inset={0} paddingBottom={hasVisibleBody ? g.projectBlockGap : 2} ctx={ctx}>
      <DragTargetContext.Provider value={target}>
        <ProjectRow reference={ref} open={open} hasPendingPermission={hasPendingPermission} ctx={ctx} />
      </DragTargetContext.Provider>
      {hasVisibleBody ? (
        // The project's line leaves its chevron and runs down to the first row.
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            left: g.x0 - 0.5,
            // From just under the chevron (centred in the header) to the first row's top.
            top: g.rowMinHeight / 2 + 8,
            height: Math.max(0, g.rowMinHeight / 2 - 8 + g.projectGapBelow + 2),
            width: 1,
            backgroundColor: p.guide,
          }}
        />
      ) : null}
      {open && empty ? (
        <TrailContext.Provider value={EMPTY_LAST_TRAIL}>
          <StartChatRow reference={ref} ctx={ctx} />
        </TrailContext.Provider>
      ) : null}
      {visibleRoots.map((node, i) => {
        const levelPin = workspaceOrders !== null && ctx.levelPinned.get(node.key) === true;
        return (
          <Node
            key={node.key}
            node={node}
            group={levelPin ? `${group}\u0000level-pinned` : group}
            depth={0}
            place={null}
            trailContinues={EMPTY_LAST_TRAIL.continues}
            trailLast={i === visibleRoots.length - 1 && !showBatchRow && pointers.length === 0 && inactive.length === 0}
            workspaceOrder={workspaceOrders ? (levelPin ? workspaceOrders.levelPinned : workspaceOrders.unpinned) : undefined}
            ctx={ctx}
          />
        );
      })}
      {showBatchRow && capped ? (
        <TrailContext.Provider value={pointers.length === 0 && inactive.length === 0 ? EMPTY_LAST_TRAIL : EMPTY_MID_TRAIL}>
          <SessionBatchRow
            hiddenCount={capped.hiddenCount}
            canCollapse={capped.canCollapse}
            hiddenStatus={capped.hiddenStatus}
            depth={0}
            onExpand={() => ctx.expandGroupBatch(batchGroupKey, activeRoots, new Set(capped.visible.map((n) => n.key)))}
            onCollapse={() => ctx.collapseGroupBatch(batchGroupKey)}
            ctx={ctx}
          />
        </TrailContext.Provider>
      ) : null}
      {pointers.map((pointer, i) => (
        <TrailContext.Provider key={pointer.key} value={i === pointers.length - 1 && inactive.length === 0 ? EMPTY_LAST_TRAIL : EMPTY_MID_TRAIL}>
          <PointerRow pointer={pointer} scope={project.projectKey} ctx={ctx} />
        </TrailContext.Provider>
      ))}
      {inactive.length > 0 ? (
        <TrailContext.Provider value={EMPTY_LAST_TRAIL}>
          <FoldGroupRow
            label={t("inactiveGroup", { n: inactive.length })}
            open={inactiveOpen}
            onPress={() => ctx.toggleGroup(inactiveKey)}
            onArchiveAll={() => {
              // The rows register what archiving them takes only once drawn.
              if (!inactiveOpen) ctx.toggleGroup(inactiveKey);
              ctx.expandGroupAll(inactiveBatchKey, inactive.length);
              ctx.archiveRows(inactive.map((node) => node.key));
            }}
            ctx={ctx}
          />
        </TrailContext.Provider>
      ) : null}
      {inactive.length > 0 && inactiveOpen
        ? visibleInactive.map((node, i) => (
            <Node
              key={node.key}
              node={node}
              group={inactiveKey}
              depth={1}
              place={null}
              trailContinues={IDLE_CONTINUES}
              trailLast={i === visibleInactive.length - 1 && !showInactiveBatchRow}
              workspaceOrder={workspaceOrders?.inactive}
              ctx={ctx}
            />
          ))
        : null}
      {showInactiveBatchRow && cappedInactive ? (
        <TrailContext.Provider value={{ continues: IDLE_CONTINUES, last: true }}>
          <SessionBatchRow
            hiddenCount={cappedInactive.hiddenCount}
            canCollapse={cappedInactive.canCollapse}
            hiddenStatus={cappedInactive.hiddenStatus}
            depth={1}
            onExpand={() =>
              ctx.expandGroupBatch(inactiveBatchKey, inactive, new Set(cappedInactive.visible.map((n) => n.key)))
            }
            onCollapse={() => ctx.collapseGroupBatch(inactiveBatchKey)}
            ctx={ctx}
          />
        </TrailContext.Provider>
      ) : null}
    </DragItem>
  );
});

function markReadItem(unread: readonly string[], ctx: Ctx, t: (key: "markReadBelow", options: { n: number }) => string): ContextMenuItem[] {
  return unread.length === 0
    ? []
    : [{ id: "mark-read", label: t("markReadBelow", { n: unread.length }), icon: "CheckCheck", onPress: () => ctx.markRead(unread) }];
}

/** The project's "Inactive" group, closed by default: quiet sessions and empty workspaces. Its
 *  archive button (on hover, or the menu) archives the whole group after the batch dialog. */
export function FoldGroupRow({
  label,
  open,
  onPress,
  onArchiveAll,
  ctx,
}: {
  label: string;
  open: boolean;
  onPress(): void;
  onArchiveAll?: () => void;
  ctx: Ctx;
}) {
  const { p } = ctx;
  const { t } = useTranslation(sidebarText);
  const menu = (): ContextMenuItem[] =>
    onArchiveAll ? [{ id: "archive-all", label: t("inactiveArchiveAll"), icon: "Archive", danger: true, onPress: onArchiveAll }] : [];
  const usable = onArchiveAll && !ctx.reordering;
  return (
    <Row
      depth={0}
      active={false}
      label={label}
      onPress={onPress}
      onLongPress={usable ? () => ctx.openContextMenu(label, 16, 16, menu()) : undefined}
      onContextMenu={usable ? (x, y) => ctx.openContextMenu(label, x, y, menu()) : undefined}
      ctx={ctx}
    >
      {(hovered) => (
        <>
          <Glyph name={open ? "ChevronDown" : "ChevronRight"} ctx={ctx} />
          <Text numberOfLines={1} style={{ ...titleStyle(ctx, hovered), color: hovered ? p.foreground : p.muted }}>
            {label}
          </Text>
          {usable && hovered ? <ArchiveButton onPress={ctx.guard(onArchiveAll)} label={t("inactiveArchiveAll")} p={p} /> : null}
        </>
      )}
    </Row>
  );
}

/** The one row of a project with no sessions: opens Paseo's new workspace screen for it. */
export function StartChatRow({ reference, ctx }: { reference: ProjectRef; ctx: Ctx }) {
  const { t } = useTranslation(sidebarText);
  const { p } = ctx;
  return (
    <Row depth={0} active={false} label={t("startChat")} onPress={() => ctx.getView().navigation.openProject(reference)} ctx={ctx}>
      {(hovered) => (
        <>
          <Glyph name="SquarePen" ctx={ctx} />
          <Text numberOfLines={1} style={{ ...titleStyle(ctx, hovered), color: hovered ? p.foreground : p.muted }}>
            {t("startChat")}
          </Text>
        </>
      )}
    </Row>
  );
}

/** Project header: a chevron where Paseo draws the project tile, then the muted name. The
 *  project's connector line starts under the chevron. */
export const ProjectRow = memo(function ProjectRow({
  reference,
  open,
  hasPendingPermission,
  ctx,
}: {
  reference: ProjectRef;
  open: boolean;
  hasPendingPermission: boolean;
  ctx: Ctx;
}) {
  const toast = useToast();
  const { t } = useTranslation(sidebarText);
  const { t: te } = useTranslation(extText);
  const { t: tc } = useTranslation(chatText);
  const project = useProject(reference, (pr) => ({ displayName: pr.displayName, rootPath: pr.rootPath }));
  const chat = ctx.isChatProject(reference.key);
  const displayName = chat ? tc("title") : project?.displayName;
  const host = ctx.hostLabel(reference.hostId);
  // Menus and the hide dialog name the host too, so the right one of two same-named projects is meant.
  const name = displayName && host ? `${displayName} · ${host}` : displayName;
  const [hovered, setHovered] = useState(false);
  const hide = useHideProject(reference);
  const removal = useDeleteProject(reference, ctx.ownHost);
  const { index, last } = useKeyed(ctx.projectIndex, reference.key) ?? DEFAULT_PROJECT_INDEX;
  const dragTarget = useContext(DragTargetContext);
  const dragSource = useDragSource(dragTarget, ctx);
  // Folded, the header stands in for its rows: it shows the most urgent state among them.
  const projectUrgency = useKeyed(ctx.projectUrgent, reference.key);
  const workspaceUrgency: Bucket = !open ? (projectUrgency ?? "done") : "done";
  const urgent = hasPendingPermission ? "needs_input" : workspaceUrgency;
  // Folded over the workspace that is open right now: the header is the only place left to show it.
  const activeInProject = useKeyed(ctx.activeWorkspaceProject, reference.key) === true;
  const holdsActive = !open && activeInProject;
  const { p, g } = ctx;
  if (!name || !project) return null;

  const buildMenuItems = (): ContextMenuItem[] => [
    {
      id: "new-session",
      label: chat ? tc("newChat") : te("newSession"),
      icon: "SquarePen",
      onPress: () => ctx.getView().navigation.openProject(reference),
    },
    {
      id: "toggle-project",
      label: open ? te("collapse") : te("expand"),
      icon: open ? "ChevronUp" : "ChevronDown",
      onPress: () => ctx.toggleProject(reference.key),
    },
    {
      id: "group-by-workspace",
      label: te("groupByWorkspace"),
      checked: ctx.settings.groupByWorkspace,
      onPress: ctx.toggleWorkspaceGrouping,
    },
    ...markReadItem(ctx.unreadInProject(reference.key), ctx, t),
    {
      id: "copy-path",
      label: te("copyPath"),
      icon: "Folder",
      separatorBefore: true,
      onPress: () => {
        copyText(project.rootPath).then(() => toast.show(te("copiedPath"))).catch(() => toast.error(te("copyFailed")));
      },
    },
    {
      id: "move-up",
      label: t("moveUp"),
      icon: "ArrowUp",
      separatorBefore: true,
      disabled: index === 0,
      onPress: () => ctx.moveProject(reference.key, -1),
    },
    {
      id: "move-down",
      label: t("moveDown"),
      icon: "ArrowDown",
      disabled: index >= last,
      onPress: () => ctx.moveProject(reference.key, 1),
    },
    {
      id: "reorder",
      label: t("reorder"),
      icon: "ArrowUpDown",
      onPress: ctx.startReorder,
    },
    {
      id: "hide",
      label: t("hide"),
      icon: "EyeOff",
      separatorBefore: true,
      onPress: hide.begin,
    },
    // General's folder holds every free chat; removing it from Paseo would archive them all.
    ...(chat
      ? []
      : [
          {
            id: "remove-project",
            label: t("removeFromPaseo"),
            icon: "Trash2",
            danger: true,
            disabled: !removal.available,
            disabledReason: removal.available ? undefined : t("removeProjectOtherHost"),
            onPress: removal.begin,
          },
        ]),
  ];

  const actionTop = Math.max(2, Math.round((g.rowMinHeight - 24) / 2));

  return (
    <>
    <HideProjectModal name={name} state={hide} p={p} />
    <DeleteProjectModal
      name={name}
      state={removal}
      inProject={(workspaceKey) => ctx.workspaceProject.get(workspaceKey) === reference.key}
      p={p}
    />
    <ContextMenuArea
      onContextMenu={!ctx.reordering ? (x, y) => ctx.openContextMenu(name, x, y, buildMenuItems()) : undefined}
    >
    {/* Hover is tracked on the whole header so moving onto its buttons keeps them shown. */}
    <View
      {...dragSource}
      style={{ marginBottom: g.projectGapBelow }}
      onPointerEnter={ctx.compact ? undefined : () => setHovered(true)}
      onPointerLeave={ctx.compact ? undefined : () => setHovered(false)}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open, selected: holdsActive }}
        accessibilityLabel={name}
        onPress={ctx.guard(() => (ctx.reordering ? undefined : ctx.toggleProject(reference.key)))}
        onLongPress={ctx.compact && !ctx.reordering ? () => ctx.openContextMenu(name, 16, 16, buildMenuItems()) : undefined}
        style={({ pressed }) => ({
          minHeight: g.rowMinHeight,
          paddingVertical: g.rowPaddingY,
          paddingLeft: 8,
          paddingRight: 64,
          borderRadius: 7,
          flexDirection: "row",
          alignItems: "center",
          gap: 7,
          backgroundColor: pressed ? p.pressed : hovered ? p.hover : "transparent",
        })}
      >
        <View style={{ width: 16, height: 16, alignItems: "center", justifyContent: "center" }}>
          <Icon
            name={ctx.reordering ? "GripVertical" : open ? "ChevronDown" : "ChevronRight"}
            size={14}
            color={hovered ? p.foreground : p.muted}
          />
        </View>
        {/* Not selectable, so dragging the header never selects its name. */}
        <Text
          numberOfLines={1}
          selectable={false}
          style={{
            flex: 1,
            color: holdsActive ? p.foreground : p.muted,
            fontSize: g.titleFontSize,
            fontWeight: "600",
            textAlign: "left",
          }}
        >
          {displayName}
        </Text>
      </Pressable>
      {ctx.reordering ? (
        <View style={{ position: "absolute", right: 6, top: actionTop, flexDirection: "row", gap: 2 }}>
          <MoveButton up disabled={index === 0} onPress={() => ctx.moveProject(reference.key, -1)} p={p} />
          <MoveButton up={false} disabled={index >= last} onPress={() => ctx.moveProject(reference.key, 1)} p={p} />
        </View>
      ) : (
      <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={chat ? tc("newChat") : t("newWorkspaceIn", { name })}
        hitSlop={6}
        onPress={ctx.guard(() => ctx.getView().navigation.openProject(reference))}
        style={({ pressed }) => ({
          position: "absolute",
          right: 6,
          top: actionTop,
          width: 24,
          height: 24,
          borderRadius: 6,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: pressed ? p.pressed : "transparent",
        })}
      >
        <Icon name="Plus" size={14} color={p.muted} />
      </Pressable>
      {!open && !ctx.reordering && urgent !== "done" && !(hovered && !hide.confirming) ? (
        // Same slot as the hide button, which takes it over on hover, as rows do with archive.
        <View pointerEvents="none" style={{ position: "absolute", right: 38, top: g.rowPaddingY }}>
          <StatusMark bucket={urgent} p={p} />
        </View>
      ) : null}
      {hovered && !hide.confirming ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("hide")}
          hitSlop={6}
          onPress={ctx.guard(hide.begin)}
          style={({ pressed }) => ({
            position: "absolute",
            right: 34,
            top: actionTop,
            width: 24,
            height: 24,
            borderRadius: 6,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: pressed ? p.pressed : "transparent",
          })}
        >
          <Icon name="EyeOff" size={14} color={p.muted} />
        </Pressable>
      ) : null}
      </>
      )}
    </View>
    </ContextMenuArea>
    </>
  );
});
