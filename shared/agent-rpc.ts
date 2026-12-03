import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { projectHostIdSchema } from "./project-rpc";

/** Longest agent name the sidebar sends; the dialog caps input at the same length. */
export const MAX_AGENT_NAME_LENGTH = 80;

/**
 * Renames an agent on the daemon this plugin runs in. Paseo's daemon and CLI can rename agents
 * (`paseo agent update --name`), but the plugin SDK's agent handle has no call for it yet, so the
 * server runs the CLI. Other hosts' agents are refused rather than renamed on the wrong daemon.
 */
export const renameAgent = defineRpc({
  name: "tree-sidebar-ws.agent.rename",
  input: z.object({
    agentId: z.string().min(1).max(256),
    hostId: projectHostIdSchema,
    name: z.string().trim().min(1).max(MAX_AGENT_NAME_LENGTH),
  }),
  output: z.object({ ok: z.literal(true) }),
});

/**
 * Clears the unread mark of agents on the daemon this plugin runs in. The plugin SDK has no call
 * for it, so the server talks to its own daemon. Other hosts' agents are left alone: `done` false.
 */
export const markAgentsRead = defineRpc({
  name: "tree-sidebar-ws.agent.mark-read",
  input: z.object({
    hostId: projectHostIdSchema,
    agentIds: z.array(z.string().min(1).max(256)).min(1).max(500),
  }),
  output: z.object({ done: z.boolean() }),
});

// Only read or clear metadata owned by this installation.
export const AGENT_PINNED_AT = "tree-sidebar-ws.pinnedAt";

const pinTime = (value: unknown): string | null => (typeof value === "string" && value.length > 0 ? value : null);

export function agentPinnedAt(metadata: Readonly<Record<string, unknown>> | null | undefined): string | null {
  return pinTime(metadata?.[AGENT_PINNED_AT]);
}
