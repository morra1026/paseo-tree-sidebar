import { settingsRpc } from "@getpaseo/plugin";
import type { PluginClientContext, PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { BACKGROUND_WORK_PANEL_ID } from "./shared/background-work-log";
import { BackgroundWorkPanel } from "./client/background-work-panel";
import { NestedSidebar } from "./client/nested-sidebar";
import { sidebarText } from "./client/sidebar-strings";
import { SidebarSettingsScreen } from "./client/sidebar/settings-screen";
import {
  OpenPanelContext,
  WorkspaceLayoutContext,
  extractOpenPanel,
  extractWorkspaceLayout,
} from "./client/workspace-layout";
import { registerWorktreeBadge } from "./client/worktree-badge-item";
import { extText } from "./client/sidebar/ext-strings";
import { patchSidebarSetting, sidebarSettings } from "./shared/sidebar-settings";

const sidebarSettingsRpc = settingsRpc(sidebarSettings.id);

export default function contribute(client: PluginClientContext) {
  const workspaceLayout = extractWorkspaceLayout(client);
  const openPanel = extractOpenPanel(client);
  const Sidebar =
    workspaceLayout || openPanel
      ? function TreeSidebarWithLayout(props: PluginSidebarViewProps) {
          return (
            <WorkspaceLayoutContext.Provider value={workspaceLayout}>
              <OpenPanelContext.Provider value={openPanel}>
                <NestedSidebar {...props} />
              </OpenPanelContext.Provider>
            </WorkspaceLayoutContext.Provider>
          );
        }
      : NestedSidebar;
  const removeSidebar = client.addSidebarView({
    id: "tree-sidebar-ws",
    title: "Tree Sidebar (Workspaces)",
    description: sidebarText.message("viewDescription"),
    Component: Sidebar,
  });
  const removeSettings = client.addSettingsScreen({
    id: "tree-sidebar-ws-settings",
    title: "Tree Sidebar (Workspaces)",
    icon: "SlidersHorizontal",
    Component: SidebarSettingsScreen,
  });
  const removeBackgroundWorkPanel = client.addAgentPanel({
    id: BACKGROUND_WORK_PANEL_ID,
    title: sidebarText.message("backgroundWorkPanelTitle"),
    icon: "Terminal",
    Component: BackgroundWorkPanel,
  });
  const removeGroupingCommand = client.addCommandCenterItem({
    id: "tree-sidebar-ws-toggle-workspace-grouping",
    title: extText.message("toggleWorkspaceGrouping"),
    icon: "Layers",
    context: "global",
    async onSelect({ rpc }) {
      const current = await rpc(sidebarSettingsRpc.read, {});
      if (current.status !== "ready") throw new Error(current.error);
      const settings = sidebarSettings.schema.parse(current.values);
      const result = await rpc(sidebarSettingsRpc.write, {
        revision: current.revision,
        values: patchSidebarSetting(settings, "groupByWorkspace", !settings.groupByWorkspace),
      });
      if (result.status !== "saved") throw new Error(result.error);
    },
  });
  // Paseo's own sidebar rows get the worktree badge too; a toggle in its Show menu.
  const removeWorktreeBadge = registerWorktreeBadge(client);
  return () => {
    void removeSidebar();
    void removeSettings();
    void removeBackgroundWorkPanel();
    void removeGroupingCommand();
    removeWorktreeBadge();
  };
}
