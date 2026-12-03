import type { PluginServerContext } from "@getpaseo/plugin/server";
import { deleteProject, hideProject, unhideProject, projectWorktrees, projectHostIdSchema, removeProject, type WorktreeInfo } from "../shared/project-rpc";
import { ownHostId } from "./core/host-id.ts";
import { run } from "./core/exec.ts";
import { paseoHomeArgs, resolvePaseoCommand } from "./core/paseo-bin.ts";
import { setProjectHidden } from "./project-order";
import { getWorktreeInfo } from "./core/worktree.ts";

const DELETE_TIMEOUT_MS = 60_000;

/** Removes a project from this daemon through the CLI (the SDK cannot); returns how many workspaces went with it. */
export async function deleteProjectOnThisHost(projectId: string): Promise<number> {
  const paseo = await resolvePaseoCommand();
  const result = await run(paseo, ["project", "delete", "--json", ...paseoHomeArgs(), "--", projectId], { timeoutMs: DELETE_TIMEOUT_MS });
  if (result.spawnError) throw new Error(`paseo CLI unavailable: ${result.spawnError}`);
  if (result.timedOut) throw new Error("paseo project delete timed out");
  if (result.code !== 0) throw new Error(result.stderr.trim() || result.stdout.trim() || `paseo project delete exited with ${result.code}`);
  try {
    const parsed = JSON.parse(result.stdout) as { removedWorkspaceIds?: unknown };
    return Array.isArray(parsed.removedWorkspaceIds) ? parsed.removedWorkspaceIds.length : 0;
  } catch {
    return 0;
  }
}

export function registerProject(server: PluginServerContext) {
  server.handle(deleteProject, async ({ projectId, hostId }, context) => {
    const own = await ownHostId(context?.paseo);
    if (!own || own !== hostId) throw new Error("Only projects on this plugin's own host can be removed.");
    const removedWorkspaces = await deleteProjectOnThisHost(projectId);
    return { ok: true as const, removedWorkspaces, hiddenProjects: await setProjectHidden(hostId, projectId, false) };
  });

  server.handle(projectWorktrees, async ({ cwds }, context) => {
    // Looked up alongside the folders, not before them; cached once found.
    const hostId = ownHostId(context?.paseo);
    const directories = [...new Set(cwds)];
    const entries: Array<readonly [string, WorktreeInfo]> = [];
    // Keep a sidebar full of cold entries from starting every Git subprocess at once.
    const concurrency = 16;
    for (let offset = 0; offset < directories.length; offset += concurrency) {
      const batch = directories.slice(offset, offset + concurrency);
      const found = await Promise.all(batch.map(async (cwd) => [cwd, await getWorktreeInfo(cwd)] as const));
      entries.push(...found);
    }
    return { hostId: await hostId, worktrees: Object.fromEntries(entries) };
  });

  for (const [rpc, hidden] of [[hideProject, true], [unhideProject, false], [removeProject, true]] as const) {
    server.handle(rpc, async ({ projectId, hostId }) => {
      const projectHost = projectHostIdSchema.safeParse(hostId);
      if (!projectHost.success) {
        throw new Error("Project target host is required and must be 1–256 characters without whitespace.");
      }
      // Like order keys, visibility may name any project host. Only this RPC daemon's
      // sidebar preference file changes; no connection to the project's host is needed.
      return { ok: true as const, hiddenProjects: await setProjectHidden(projectHost.data, projectId, hidden) };
    });
  }
}
