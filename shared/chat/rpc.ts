// Free chat: agents that run in one scratch folder on the daemon, outside any real project.
import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

/**
 * Returns the chat folder's absolute path on the daemon, creating it first unless `create` is
 * false (General turned off: the path is still needed to leave that folder's project out).
 */
export const ensureChatDir = defineRpc({
  name: "tree-sidebar-ws.chat.ensure-dir",
  input: z.object({ create: z.boolean().optional() }),
  output: z.object({ path: z.string() }),
});
