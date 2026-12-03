import type { PluginServerContext } from "@getpaseo/plugin/server";
import { markAgentsRead, renameAgent } from "../shared/agent-rpc";
import { createLocalDaemonPool } from "./core/local-daemon.ts";
import { ownHostId } from "./core/host-id.ts";
import { run } from "./core/exec.ts";
import { paseoHomeArgs, resolvePaseoCommand } from "./core/paseo-bin.ts";

const RENAME_TIMEOUT_MS = 15_000;

/**
 * Sets an agent's name (its Paseo title) on this daemon. The SDK has no agent rename, so this goes
 * through the CLI, pointed at this daemon's home.
 */
export async function renameAgentOnThisHost(agentId: string, name: string): Promise<void> {
  const paseo = await resolvePaseoCommand();
  const result = await run(paseo, ["agent", "update", `--name=${name}`, "--json", ...paseoHomeArgs(), "--", agentId], { timeoutMs: RENAME_TIMEOUT_MS });
  if (result.spawnError) throw new Error(`paseo CLI unavailable: ${result.spawnError}`);
  if (result.timedOut) throw new Error("paseo agent update timed out");
  if (result.code !== 0) throw new Error(result.stderr.trim() || `paseo agent update exited with ${result.code}`);
}

export function registerAgent(server: PluginServerContext): () => Promise<void> {
  server.handle(renameAgent, async ({ agentId, hostId, name }, context) => {
    const own = await ownHostId(context?.paseo);
    if (!own || own !== hostId) throw new Error("Renaming is only available for agents on this plugin's own host.");
    await renameAgentOnThisHost(agentId, name);
    return { ok: true as const };
  });
  const daemon = createLocalDaemonPool();
  server.handle(markAgentsRead, async ({ hostId, agentIds }) => {
    const done = await daemon.onHost(hostId, async (client) => {
      await client.clearAgentAttention([...new Set(agentIds)]);
      return true;
    });
    return { done: done === true };
  });
  return () => daemon.stop();
}
