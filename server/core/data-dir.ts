// Keep the fork state separate in every daemon home.
import { homedir } from "node:os";
import { join } from "node:path";

/** This plugin's folder under the Paseo home. */
export const DATA_DIR_NAME = "tree-sidebar-ws";

/** Read when called, so a test (or a second daemon home) can set PASEO_HOME first. */
export function paseoHome(): string {
  return process.env.PASEO_HOME ?? join(homedir(), ".paseo");
}

export function dataFile(name: string): string {
  return join(paseoHome(), DATA_DIR_NAME, name);
}
