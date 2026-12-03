# Tree Sidebar (Workspaces) for Paseo

Local fork of NightWatcher314/tree-sidebar v0.12.0 for [Paseo](https://paseo.sh). The sidebar shows projects, workspace groups, and agent trees. Workspaces with zero or one agent get their own rows. Sub-agents stay below their parents and leave pointers in their own workspace when needed.

In the plugin settings, **Group by workspace** (`groupByWorkspace`) defaults to on. Turn it off for the original agent-first layout. Use **Group by workspace** in the project header menu (right-click or long press on compact layouts), or run **Toggle workspace grouping** in the Command Center. Select **Tree Sidebar (Workspaces)** under **Settings > Sidebar > Sidebar view**.

Upstream agent-first layout:

![Paseo's default sidebar next to Tree Sidebar: five agents across four worktrees, nested under the agent that started them](assets/listing-01-before-after.jpg)

## What it does

- **A tree by who started what.** Nested sessions, provider sub-agents, shells and heartbeats show under their parent. Agents drawn under a different workspace group leave a pointer in their own workspace.
- **Quiet unless something needs you.** A finished sub-agent is not unread; its parent takes the result. One capsule per row counts what is busy below it and turns amber or red when something waits or failed.
- **Mark as read** clears a row, everything below it, or a whole project.
- **Tidy up in one go.** Inactive groups fold whole workspace groups based on their newest agent activity. Empty workspaces stay in the main list.
- **Worktree badges** show the branch and worktree folder of each session, one color per worktree.
- **Pins, drag to reorder, rename, archive, hide projects**, and a General project for chats outside any project.
- In **Manual** sort mode, drag workspace groups within a project or use **Move up** and **Move down** from the row menu (long-press on mobile). The daemon shares the saved order across clients, and new workspaces follow the saved ones.

The sidebar follows the Paseo app language and supports English, Simplified Chinese, and Korean. See [OVERVIEW.md](OVERVIEW.md) ([中文](OVERVIEW.zh-CN.md)) for the full description.

## Install

Needs Paseo 0.16.1 or later, and `git` on the daemon host for worktree badges.

```bash
paseo plugin install /absolute/path/to/tree-sidebar-ws --id tree-sidebar-ws
```

Then pick **Settings → Sidebar → Sidebar view → Tree Sidebar (Workspaces)**. Switch back the same way at any time.

## Privacy

No telemetry and no network requests of its own. It runs read-only `git` for badges, the `paseo` CLI to rename agents and remove projects you confirm, and talks to its own local daemon to mark sessions read. Its state lives in `$PASEO_HOME/tree-sidebar-ws/`. Every command and file is listed in [OVERVIEW.md](OVERVIEW.md#data-access-and-limits).

## Development

```bash
npm install && npm run typecheck && npm test
paseo plugin reload tree-sidebar-ws
```

Releases: [RELEASING.md](RELEASING.md). Changes: [CHANGELOG.md](CHANGELOG.md).

Upstream Tree Sidebar began as a fork of [Mr-DooSun/atrium](https://github.com/Mr-DooSun/atrium). This fork starts with its own preferences. Ideas for mark as read and shared animation loops came from the Project Groups, Agent Observatory and Workspace Organizer plugins.

## License

[MIT](LICENSE)
