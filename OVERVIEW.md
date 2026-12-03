Tree Sidebar (Workspaces) is a local fork of NightWatcher314/tree-sidebar v0.12.0. It adds a workspace level between each Paseo project and its agent trees.

## Agent tree sidebar

Turn it on under Settings, Sidebar, Sidebar view, Tree Sidebar (Workspaces). Lineage comes first: sub-agents show under the agent that started them, at any depth, even when they run in another worktree or another project. Rows show the provider and whether an agent is running, waiting for permission or failed.

- Each workspace gets a group row, including workspaces with one agent or no agents. It opens the workspace and carries its title, worktree badge, diff, terminal and script counts, and pins.
- Agents stay below their parents. A workspace whose agents are all shown under another group still appears with pointers to their parent trees.
- `groupByWorkspace` defaults to on. Turn off **Group by workspace** in the plugin settings to show the original agent-first layout. With grouping on, the Inactive section folds a workspace only when all of its agents and their displayed descendants are old enough. Empty workspaces stay in the main list.
- A sub-agent that finished is not marked unread, on its row or folded above it: the agent that started it takes the result. Its failures, questions and running turns still show.
- Mark as read, in a row's menu, clears the unread mark of the row and everything below it; a project's menu does the whole project. It works for sessions on this plugin's host and does not start sessions that are closed.
- Rows that appear when you open something fade in; the running mark turns on one shared animation. Both hold still when the system asks for reduced motion.
- Worktree badges show which `git worktree` and branch each session works in, with one color per worktree. Paseo’s default sidebar can also show the badge from its Show menu.
- Drag projects and sessions to set your own order, which every client sees; a project added later joins at the end. On mobile, long-press a project header instead.
- Workspace groups rename the Paseo workspace title. Agent rows rename the agent on the plugin’s host.
- A row with anything under it carries one capsule, such as "● 2 / 27": how many are busy (or waiting for input) out of how many, counting nested sessions and the agent's own running work together. Folded, it turns amber or red when one below waits or failed, and the line under the row names the busiest branches. Press the capsule to fold or open the row; the row keeps its provider's logo.
- Work an agent runs inside its own session (provider sub-agents, shells, monitors, heartbeats) shows under its row. On a row without nested sessions it starts open while something works and folded when it only waits; heartbeats between runs do not spin.
- Choose the buttons a row shows on hover in the plugin settings: pin within this level, rename, AI rename, copy reference, copy path and archive. On hover a row's pins join the buttons; press one to unpin.
- Pin a row within its level to keep it first among its siblings (grey pin), or pin it to the top to keep it in the pinned section (accent-colored pin). A project's top row pinned to the top shows only there; nested rows stay under their parent. Pinned rows are the same rows, nested sessions included, and fold on their own.
- Workspace group archive confirms before it archives the workspace. Agent archive follows the agent lifecycle. Archiving a Paseo worktree workspace can remove its folder.
- Hide a project from the Tree Sidebar and bring it back from Hidden projects; nothing in Paseo changes. Remove from Paseo (projects on this plugin's host) archives the project's sessions, stopping running ones, closes its terminals and removes the project from Paseo. Folders and files on disk stay.
- Chats that belong to no project live in General, drawn like any project with the same rows, menus and pins. It sits last until you move it, and its quiet chats fold into its Inactive group. New chats start from its + button. Settings can turn General off: it is then not shown and `~/.paseo-chat` is not created.

## Setup

Requires Paseo 0.16.1 or later. Only the tree needs to be turned on (see above).

- Worktree badges need `git` on the daemon host and are left out without it.

The sidebar follows the app language and supports English, Simplified Chinese, and Korean. Other app languages show English.

## Data access and limits

Tree Sidebar runs on the daemon host with your user's permissions. It sends nothing to its author and collects no telemetry.

**Network requests**

None of its own. It reads sessions, workspaces and projects through the Paseo plugin API.

**Commands it runs on the daemon host** (separate processes, no shell, each argument passed on its own)

- The Paseo CLI against this daemon's home (`--home` from `PASEO_HOME`): `agent update --name` when you rename a row or an AI title arrives, and `project delete` only after you confirm Remove from Paseo.
- Read-only `git` (`rev-parse`, `worktree list`, `symbolic-ref`, `for-each-ref`) in each session's folder for worktree badges and the default branch. It runs against the session's folder, not any `GIT_DIR` or similar variables set for the daemon, and each folder's answer is reused for a few seconds.

**Connection to its own daemon**

- Mark as read needs a call the plugin API lacks, so the plugin opens one local connection to the daemon it runs in, using Paseo's own client from the installed Paseo, and asks it to clear the unread mark of the sessions you chose. It never connects to other hosts.

**Files it reads**

- `~/.paseo/config.json` (or `$PASEO_HOME/config.json`) to see whether the Custom Title plugin is enabled, for AI rename. Tree Sidebar checks `$PASEO_HOME/server-id` when the daemon API cannot provide its host ID for worktree badges and project visibility changes.

**Files it writes**

- `$PASEO_HOME/tree-sidebar-ws/project-order.json` stores project and session order and hidden project IDs.
- `$PASEO_HOME/tree-sidebar-ws/sidebar-state.json` stores expanded and collapsed rows, level pins and agent top pins. Workspace top pins use Paseo’s workspace state.
- The `~/.paseo-chat` folder for General chats (not created while General is turned off).
