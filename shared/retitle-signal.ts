import { z } from "zod";
import { defineRpc } from "@getpaseo/plugin";

/**
 * Zero-dependency metadata signal understood by title-generation plugins
 * such as `paseo-custom-title`. Writing this key via Paseo's native workspace
 * metadata API broadcasts a `workspace_update` event without coupling Tree Sidebar
 * to any other plugin at compile or runtime.
 */
export const RETITLE_REQUEST_META_KEY = "paseo-custom-title.retitleRequest";

/** How long a listener has to pick a request up (it clears the key) before Tree Sidebar calls it unanswered. */
export const RETITLE_ACK_TIMEOUT_MS = 8_000;
const RETITLE_ACK_POLL_MS = 500;

export type RetitleRequestPayload = Record<string, string | number>;

export interface WorkspaceMetadataHandle {
  setMetadata?: (patch: Record<string, RetitleRequestPayload | null>) => Promise<void>;
  refresh?: () => Promise<{ metadata?: Record<string, unknown> | null } | null>;
}

/**
 * Whether this daemon has a title plugin that answers the signal. Only the plugin's own daemon can
 * look at its configuration, so the answer names that host; other hosts stay unknown.
 */
export const retitleAvailability = defineRpc({
  name: "tree-sidebar-ws.retitle.availability",
  input: z.object({}),
  output: z.object({ hostId: z.string().nullable(), available: z.boolean() }),
});

export function buildRetitleMetadataPatch(
  agentId?: string | null,
  now: number = Date.now(),
): Record<string, RetitleRequestPayload> {
  const trimmedAgentId = agentId?.trim();
  return {
    [RETITLE_REQUEST_META_KEY]: trimmedAgentId ? { at: now, agentId: trimmedAgentId } : { at: now },
  };
}

/** Writes the signal and returns the `at` it carries, which identifies this request. */
export async function requestWorkspaceAiRetitle(
  handle: WorkspaceMetadataHandle,
  agentId?: string | null,
  now: number = Date.now(),
): Promise<number> {
  if (typeof handle.setMetadata !== "function") {
    throw new Error("Host does not support workspace metadata.");
  }
  await handle.setMetadata(buildRetitleMetadataPatch(agentId, now));
  return now;
}

/** True once the key no longer carries this request: a listener took it (and cleared it) or a newer one replaced it. */
export function retitleRequestTaken(metadata: Record<string, unknown> | null | undefined, at: number): boolean {
  const value = metadata?.[RETITLE_REQUEST_META_KEY];
  if (value === undefined || value === null) return true;
  return !(typeof value === "object" && (value as { at?: unknown }).at === at);
}

/**
 * Waits for a title plugin to take the request. A listener clears the key as soon as it starts, so a
 * key still holding this request after the timeout means nobody is listening. A host that cannot be
 * read back is treated as answered: Tree Sidebar cannot tell, and it should not cry wolf.
 */
export async function waitForRetitleAck(
  handle: WorkspaceMetadataHandle,
  at: number,
  options: { timeoutMs?: number; pollMs?: number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<boolean> {
  if (typeof handle.refresh !== "function") return true;
  const timeoutMs = options.timeoutMs ?? RETITLE_ACK_TIMEOUT_MS;
  const pollMs = options.pollMs ?? RETITLE_ACK_POLL_MS;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  for (let waited = 0; waited < timeoutMs; waited += pollMs) {
    await sleep(pollMs);
    try {
      const workspace = await handle.refresh();
      if (workspace === null) return true;
      if (retitleRequestTaken(workspace.metadata, at)) return true;
    } catch {
      // A failed read says nothing either way; keep waiting.
    }
  }
  return false;
}

export type RetitleOutcome = "taken" | "unanswered";

/** Requests a retitle and reports whether a title plugin picked it up. Rejects when the request cannot be written. */
export async function requestAndConfirmAiRetitle(
  handle: WorkspaceMetadataHandle,
  agentId?: string | null,
  now?: number,
  options?: Parameters<typeof waitForRetitleAck>[2],
): Promise<RetitleOutcome> {
  const at = await requestWorkspaceAiRetitle(handle, agentId, now);
  return (await waitForRetitleAck(handle, at, options)) ? "taken" : "unanswered";
}
