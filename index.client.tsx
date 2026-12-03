import type { PluginClientContext } from "@getpaseo/plugin/client";
import { NestedSidebar } from "./client/nested-sidebar";
import { sidebarText } from "./client/sidebar-strings";
import { SidebarSettingsScreen } from "./client/sidebar/settings-screen";
import { registerWorktreeBadge } from "./client/worktree-badge-item";

export default function contribute(client: PluginClientContext) {
  const removeSidebar = client.addSidebarView({
    id: "tree-sidebar-ws",
    title: "Tree Sidebar (Workspaces)",
    description: sidebarText.message("viewDescription"),
    Component: NestedSidebar,
  });
  const removeSettings = client.addSettingsScreen({
    id: "tree-sidebar-ws-settings",
    title: "Tree Sidebar (Workspaces)",
    icon: "SlidersHorizontal",
    Component: SidebarSettingsScreen,
  });
  // Paseo's own sidebar rows get the worktree badge too; a toggle in its Show menu.
  const removeWorktreeBadge = registerWorktreeBadge(client);
  return () => {
    void removeSidebar();
    void removeSettings();
    removeWorktreeBadge();
  };
}
