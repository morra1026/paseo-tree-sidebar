// A connection to the daemon this plugin runs in, for the calls the plugin SDK does not offer yet
// (clearing an agent's unread mark). It loads Paseo's own client from the host's installation, as
// the Project Groups plugin does, so nothing extra ships with the plugin. One connection is shared
// and closed when the plugin unloads; a failed call drops it so the next one reconnects.
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

export interface LocalDaemon {
  connect(): Promise<void>;
  close(): Promise<void>;
  getLastServerInfoMessage(): { serverId?: string } | null;
  clearAgentAttention(agentId: string | string[]): Promise<void>;
}

const TIMEOUT_MS = 10_000;

export async function connectLocalDaemon(clientId = "cid_tree_sidebar_ws"): Promise<LocalDaemon> {
  const entry = process.argv[1];
  if (!entry) throw new Error("Paseo host modules are unavailable");
  const require = createRequire(entry);
  // Computed specifiers on purpose: these modules come from the host, never from the plugin.
  const load = (name: string) => import(pathToFileURL(require.resolve(name)).href);
  const [client, control, ws] = await Promise.all([
    load("@getpaseo/client/internal/daemon-client"),
    load("@getpaseo/server/daemon-control"),
    load("ws"),
  ]);
  const home = process.env.PASEO_HOME || control.resolvePaseoHome(process.env);
  const listen: string | undefined = (await control.readDaemonInstance(home))?.listen?.trim();
  if (!listen) throw new Error("Paseo daemon address is unavailable");
  const socketPath = listen.startsWith("unix://") || listen.startsWith("/") ? listen.replace(/^unix:\/\//, "") : undefined;
  const WebSocket = ws.default ?? ws.WebSocket;
  const daemon: LocalDaemon = new client.DaemonClient({
    url: socketPath ? `ws+unix://${socketPath}:/ws` : `ws://${listen}/ws`,
    clientId,
    clientType: "cli",
    localCredential: () => control.readLocalCredentialForTarget(home, listen) ?? undefined,
    connectTimeoutMs: TIMEOUT_MS,
    reconnect: { enabled: false },
    webSocketFactory: (target: string, config?: { headers?: Record<string, string>; protocols?: string[] }) =>
      new WebSocket(target, config?.protocols, { headers: config?.headers, ...(socketPath ? { socketPath } : {}) }),
  });
  try {
    await daemon.connect();
    return daemon;
  } catch (error) {
    await daemon.close().catch(() => {});
    throw error;
  }
}

/** Runs calls on this host's daemon over one shared connection. */
export function createLocalDaemonPool(connect: () => Promise<LocalDaemon> = () => connectLocalDaemon()) {
  let connection: Promise<LocalDaemon> | null = null;
  let stopped = false;
  const drop = async (pending: Promise<LocalDaemon>) => {
    if (connection === pending) connection = null;
    await pending.then((daemon) => daemon.close()).catch(() => {});
  };
  return {
    /** Null when `hostId` is not this daemon: another host's ids must never be used here. */
    async onHost<T>(hostId: string, call: (daemon: LocalDaemon) => Promise<T>): Promise<T | null> {
      if (stopped) return null;
      const pending = (connection ??= connect());
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          pending.then((daemon) => (stopped || daemon.getLastServerInfoMessage()?.serverId !== hostId ? null : call(daemon))),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error("Paseo daemon request timed out")), TIMEOUT_MS);
          }),
        ]);
      } catch (error) {
        await drop(pending);
        throw error;
      } finally {
        clearTimeout(timer);
      }
    },
    async stop() {
      stopped = true;
      if (connection) await drop(connection);
    },
  };
}
