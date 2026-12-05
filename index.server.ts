import type { PluginServerContext } from "@getpaseo/plugin/server";
import { sidebarSettings } from "./shared/sidebar-settings";
import { createLocalDaemonPool } from "./server/core/local-daemon";
import { registerChat } from "./server/chat";
import { registerAgent } from "./server/agent";
import { registerProject } from "./server/project";
import { registerProjectOrder } from "./server/project-order";
import { registerRetitle } from "./server/retitle";
import { registerTitleFollow } from "./server/title-follow";
import { registerSidebarState } from "./server/sidebar-state";

export default function contribute(server: PluginServerContext) {
  const daemon = createLocalDaemonPool();
  const settings = server.registerSettings(sidebarSettings);
  registerChat(server);
  registerAgent(server, daemon);
  registerProject(server, daemon);
  registerProjectOrder(server);
  registerRetitle(server);
  const stopTitleFollow = registerTitleFollow(server, daemon, async () => {
    const state = await settings.read();
    return state.status !== "ready" || !state.values.groupByWorkspace;
  });
  registerSidebarState(server);
  return () => {
    stopTitleFollow();
    void daemon.stop();
  };
}
