// Pointer rows: where a session's agents run apart from the row they sit under. In the project
// layout a pointer stands in the project; with workspace grouping it sits under the workspace row.
import { useContext } from "react";
import { Pressable, Text } from "react-native";
import { useAgent, useTranslation, useWorkspace, type AgentRef, type WorkspaceRef } from "@getpaseo/plugin/client";
import { copyText, useToast } from "@getpaseo/plugin/client/ui";
import { worktreeKey } from "../../shared/project-rpc";
import type { TreePointer } from "../../shared/tree";
import { worktreeBadge } from "../look";
import { ProviderMark, StatusMark, agentBucket } from "../marks";
import { renameFallback } from "../rename";
import { sidebarText } from "../sidebar-strings";
import { extText } from "../sidebar/ext-strings";
import type { ContextMenuItem } from "../sidebar/context-menu";
import { useKeyed } from "../keyed-store";
import { workspaceCustomTitle } from "../workspace-naming";
import { CardDiff, CardLine, CardTitle } from "./hover-card";
import { CardBranch, CardProject, CardTerminals } from "./session-rows";
import { TrailContext, type Ctx } from "./context";
import { Glyph, ProjectName, Row, titleStyle } from "./row";

/**
 * Stands in a project for its sessions that sit under another project's row (they follow the
 * session that started them). Pressing it jumps to that row; its chevron lists the sessions here.
 */
export function PointerRow({ pointer, scope, depth = 0, ctx }: { pointer: TreePointer; scope: string; depth?: number; ctx: Ctx }) {
  const rootWorkspace = ctx.workspaceRefs.get(pointer.rootKey);
  const rootAgentRef: AgentRef | string | null = pointer.rootAgent
    ? (ctx.agentRefs.get(pointer.rootAgent) ?? pointer.rootAgent)
    : null;
  if (rootWorkspace) {
    return (
      <PointerRowWithWorkspace
        pointer={pointer}
        scope={scope}
        depth={depth}
        ctx={ctx}
        rootWorkspace={rootWorkspace}
        rootAgentRef={rootAgentRef}
      />
    );
  }
  if (rootAgentRef) {
    return (
      <PointerRowWithAgent
        pointer={pointer}
        scope={scope}
        depth={depth}
        ctx={ctx}
        rootAgentRef={rootAgentRef}
      />
    );
  }
  return <PointerRowBody pointer={pointer} scope={scope} depth={depth} ctx={ctx} rootLabel="" />;
}

function PointerRowWithWorkspace({
  pointer,
  scope,
  depth,
  ctx,
  rootWorkspace,
  rootAgentRef,
}: {
  pointer: TreePointer;
  scope: string;
  depth: number;
  ctx: Ctx;
  rootWorkspace: WorkspaceRef;
  rootAgentRef: AgentRef | string | null;
}) {
  // Named as its row shows it: a workspace row reads its workspace title first. A grouped
  // workspace row falls back to its folder name, as `WorkspaceRow` does.
  const grouped = ctx.settings.groupByWorkspace;
  const workspaceTitle = useWorkspace(rootWorkspace, (w) =>
    grouped ? w.title?.trim() || renameFallback(null, w.directory).name : workspaceCustomTitle(w),
  ) ?? null;
  if (workspaceTitle || !rootAgentRef) {
    return <PointerRowBody pointer={pointer} scope={scope} depth={depth} ctx={ctx} rootLabel={workspaceTitle ?? ""} />;
  }
  return (
    <PointerRowWithAgent
      pointer={pointer}
      scope={scope}
      depth={depth}
      ctx={ctx}
      rootAgentRef={rootAgentRef}
    />
  );
}

function PointerRowWithAgent({
  pointer,
  scope,
  depth,
  ctx,
  rootAgentRef,
}: {
  pointer: TreePointer;
  scope: string;
  depth: number;
  ctx: Ctx;
  rootAgentRef: AgentRef | string;
}) {
  const agentLabel = useAgent(rootAgentRef, (a) => a.title ?? a.provider) ?? "";
  return <PointerRowBody pointer={pointer} scope={scope} depth={depth} ctx={ctx} rootLabel={agentLabel} />;
}

function PointerRowBody({
  pointer,
  scope,
  depth,
  ctx,
  rootLabel,
}: {
  pointer: TreePointer;
  scope: string;
  depth: number;
  ctx: Ctx;
  rootLabel: string;
}) {
  const { t } = useTranslation(sidebarText);
  const { p } = ctx;
  const projectRef = ctx.projectRefs.get(pointer.rootProject);
  const label = t("pointerRow", { n: pointer.agents.length, root: rootLabel });
  const listKey = `${pointer.key}\u0000${scope}`;
  const open = useKeyed(ctx.groupOpen, listKey) === true;
  const trail = useContext(TrailContext);
  return (
    <>
      <Row depth={depth} active={false} label={label} onPress={() => ctx.reveal(pointer.rootProject, pointer.rootKey)} ctx={ctx}>
        {(hovered) => (
          <>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: open }}
              accessibilityLabel={t(open ? "pointerHide" : "pointerShow")}
              hitSlop={6}
              onPress={(e) => {
                e.stopPropagation();
                ctx.guard(() => ctx.toggleGroup(listKey))();
              }}
            >
              <Glyph name={open ? "ChevronDown" : "CornerUpRight"} ctx={ctx} />
            </Pressable>
            <Text numberOfLines={1} style={{ ...titleStyle(ctx, hovered), color: hovered ? p.foreground : p.muted }}>
              {t("pointerCount", { n: pointer.agents.length })}
              {projectRef ? <ProjectName reference={projectRef} /> : null}
              {rootLabel ? ` · ${rootLabel}` : ""}
            </Text>
          </>
        )}
      </Row>
      {open
        ? pointer.agents.map((agentKey, i) => (
            <TrailContext.Provider
              key={agentKey}
              value={{ continues: [...trail.continues, !trail.last], last: i === pointer.agents.length - 1 }}
            >
              <PointedAgentRow
                agentKey={agentKey}
                depth={depth + 1}
                rootProject={pointer.rootProject}
                rootKey={pointer.rootKey}
                ctx={ctx}
              />
            </TrailContext.Provider>
          ))
        : null}
    </>
  );
}

interface PointedAgentRowProps {
  agentKey: string;
  depth: number;
  rootProject: string;
  rootKey: string;
  ctx: Ctx;
}

interface PointedWorkspaceSnapshot {
  readonly branch: string | null;
  readonly additions: number | null;
  readonly deletions: number | null;
}

/** One session a pointer row lists: opens it, which also shows it under its root. */
export function PointedAgentRow(props: PointedAgentRowProps) {
  const wsKey = props.ctx.agentWorkspace.get(props.agentKey) ?? null;
  const wsRef = wsKey ? (props.ctx.workspaceRefs.get(wsKey) ?? null) : null;
  if (wsKey && wsRef) {
    return <PointedAgentRowWithWorkspace {...props} wsKey={wsKey} wsRef={wsRef} />;
  }
  return <PointedAgentRowBody {...props} wsKey={wsKey} ws={null} />;
}

function PointedAgentRowWithWorkspace(props: PointedAgentRowProps & { wsKey: string; wsRef: WorkspaceRef }) {
  const ws = useWorkspace(props.wsRef, (w) => ({
    branch: w.branch,
    additions: w.diffStat?.additions ?? null,
    deletions: w.diffStat?.deletions ?? null,
  }));
  return <PointedAgentRowBody {...props} ws={ws} />;
}

function PointedAgentRowBody({
  agentKey,
  depth,
  rootProject,
  rootKey,
  ctx,
  wsKey,
  ws,
}: PointedAgentRowProps & { wsKey: string | null; ws: PointedWorkspaceSnapshot | null }) {
  const { p } = ctx;
  const toast = useToast();
  const { t } = useTranslation(sidebarText);
  const { t: te } = useTranslation(extText);
  const reference = ctx.agentRefs.get(agentKey);
  const agent = useAgent(reference ?? agentKey, (a) => ({
    title: a.title,
    provider: a.provider,
    status: a.status,
    requiresAttention: a.requiresAttention,
    attentionReason: a.attentionReason,
    parentAgent: a.parentAgent?.key ?? null,
    cwd: a.cwd,
  }));
  const worktree = useKeyed(ctx.worktrees, reference && agent ? worktreeKey(reference.hostId, agent.cwd) : "") ?? null;
  const badge = worktreeBadge(worktree);
  const title = agent?.title || agent?.provider || agentKey;
  const active = useKeyed(ctx.activeRow, agentKey) === true;
  const pendingPerm = useKeyed(ctx.pendingPermissions, reference?.key ?? "") === true;
  const diff = wsKey && ws && ws.additions !== null && ws.deletions !== null ? { additions: ws.additions, deletions: ws.deletions } : null;

  const buildMenuItems = (): ContextMenuItem[] => {
    const items: ContextMenuItem[] = [
      {
        id: "jump-parent",
        label: t("pointerJumpToParent"),
        icon: "CornerUpRight",
        onPress: () => ctx.reveal(rootProject, rootKey),
      },
    ];
    const unread = ctx.unreadUnder(agentKey);
    if (unread.length > 0) {
      items.push({
        id: "mark-read",
        label: unread.length === 1 ? t("markRead") : t("markReadBelow", { n: unread.length }),
        icon: "CheckCheck",
        onPress: () => ctx.markRead(unread),
      });
    }
    if (agent) {
      items.push({
        id: "copy-path",
        label: te("copyPath"),
        icon: "Folder",
        separatorBefore: true,
        onPress: () => {
          copyText(agent.cwd).then(() => toast.show(te("copiedPath"))).catch(() => toast.error(te("copyFailed")));
        },
      });
    }
    if (reference) {
      items.push({
        id: "copy-ref",
        label: te("copyRef"),
        icon: "Copy",
        separatorBefore: !agent,
        onPress: () => {
          copyText(`${title} (${reference.id})`).then(() => toast.show(te("copiedRef"))).catch(() => toast.error(te("copyFailed")));
        },
      });
    }
    return items;
  };

  const detailLines = agent ? (
    <>
      <CardProject projectKey={rootProject} ctx={ctx} />
      <CardBranch worktree={worktree} badge={badge} fallback={wsKey ? ws?.branch : null} p={p} />
      <CardLine icon="Folder" p={p}>{agent.cwd}</CardLine>
      {diff ? <CardDiff additions={diff.additions} deletions={diff.deletions} p={p} /> : null}
      <CardTerminals workspaceKey={wsKey} ctx={ctx} />
    </>
  ) : undefined;

  return (
    <Row
      depth={depth}
      active={active}
      label={title}
      onPress={() =>
        reference
          ? ctx.openAgentRow
            ? ctx.openAgentRow(reference)
            : ctx.getView().navigation.openAgent(reference)
          : undefined
      }
      onLongPress={() => ctx.openContextMenu(title, 16, 16, buildMenuItems(), detailLines)}
      onContextMenu={(x, y) => ctx.openContextMenu(title, x, y, buildMenuItems(), detailLines)}
      card={
        agent
          ? () => (
              <>
                <CardTitle mark={<ProviderMark provider={agent.provider} p={p} />} title={title} p={p} />
                {detailLines}
              </>
            )
          : undefined
      }
      ctx={ctx}
    >
      {(hovered) => (
        <>
          {agent ? <ProviderMark provider={agent.provider} p={p} /> : null}
          <Text numberOfLines={1} style={titleStyle(ctx, hovered, active)}>
            {title}
          </Text>
          {agent && reference ? <StatusMark bucket={agentBucket(agent, pendingPerm)} p={p} /> : null}
        </>
      )}
    </Row>
  );
}
