import "./helpers/isolated-home.ts";
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { inspectBackgroundWork } from "../shared/agent-rpc.ts";
import {
  EMPTY_LOG_BUFFER,
  appendLogChunk,
  cleanTerminalOutput,
  formatCadenceInterval,
} from "../shared/background-work-log.ts";
import {
  claudeProjectSlug,
  extractRawTaskId,
  readOutputFileSlice,
  resolveClaudeTaskOutputFile,
  trimIncompleteUtf8Tail,
} from "../server/core/background-work-log.ts";
import { registerAgent } from "../server/agent.ts";
import { createLocalDaemonPool, type LocalDaemon } from "../server/core/local-daemon.ts";
import { createReact, findAll, loadClient, plain, stubModule, textOf } from "./helpers/client-sandbox.ts";

describe("shared background-work-log helpers", () => {
  test("cleanTerminalOutput strips ANSI escapes, normalizes CRLF, and resolves progress-bar carriage overwrites", () => {
    const raw =
      "\x1b[32mBuilding\x1b[0m...\r\n" +
      "0% [          ]\r50% [=====     ]\r100% [==========]\n" +
      "\x1b]0;window-title\x07Done\r";
    assert.equal(cleanTerminalOutput(raw), "Building...\n100% [==========]\nDone");
  });

  test("appendLogChunk appends incrementally, resets on rotation, and trims head cleanly on line boundary", () => {
    let state = EMPTY_LOG_BUFFER;
    state = appendLogChunk(state, { chunk: "line-1\nline-2\n", reset: true, truncatedHead: false }, 100);
    assert.deepEqual(state, { text: "line-1\nline-2\n", truncatedHead: false });

    const unchanged = appendLogChunk(state, { chunk: "", reset: false, truncatedHead: false }, 100);
    assert.equal(unchanged, state, "empty delta preserves reference identity");

    state = appendLogChunk(state, { chunk: "\x1b[31mline-3\x1b[0m\nline-4\n", reset: false, truncatedHead: false }, 18);
    assert.equal(state.truncatedHead, true);
    assert.equal(state.text, "line-3\nline-4\n");

    const rotated = appendLogChunk(state, { chunk: "fresh\n", reset: true, truncatedHead: false }, 100);
    assert.deepEqual(rotated, { text: "fresh\n", truncatedHead: false });
  });

  test("formatCadenceInterval formats seconds, minutes, hours, and days", () => {
    assert.equal(formatCadenceInterval(45_000), "45s");
    assert.equal(formatCadenceInterval(300_000), "5m");
    assert.equal(formatCadenceInterval(5_400_000), "1h 30m");
    assert.equal(formatCadenceInterval(90_000_000), "1d 1h");
  });
});

describe("server Claude task .output resolution, safety boundaries, and incremental UTF-8 reading", () => {
  test("extractRawTaskId strips provider: escape and rejects traversal or daemon ids", () => {
    assert.equal(extractRawTaskId("b4y3fts8f"), "b4y3fts8f");
    assert.equal(extractRawTaskId("provider:task_123-abc"), "task_123-abc");
    assert.equal(extractRawTaskId("heartbeat:sch_1"), null);
    assert.equal(extractRawTaskId("daemon:change-request-watch:1"), null);
    assert.equal(extractRawTaskId("../etc/passwd"), null);
    assert.equal(extractRawTaskId("a/b"), null);
    assert.equal(extractRawTaskId(""), null);
  });

  test("resolveClaudeTaskOutputFile locates session task .output and blocks symlinks escaping claude-<uid>", async () => {
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), "tree-sidebar-bg-log-")));
    try {
      const uid = typeof process.getuid === "function" ? process.getuid() : null;
      const claudeDir = join(root, uid !== null ? `claude-${uid}` : "claude");
      const cwd = "/workspace/acme.web/app";
      const slug = claudeProjectSlug(cwd);
      assert.equal(slug, "-workspace-acme-web-app");

      const tasksDir = join(claudeDir, slug, "sess_01", "tasks");
      mkdirSync(tasksDir, { recursive: true });
      const outputFile = join(tasksDir, "task_ok.output");
      writeFileSync(outputFile, "hello world\n");

      const found = await resolveClaudeTaskOutputFile({
        cwd,
        sessionIds: ["sess_01"],
        itemId: "provider:task_ok",
        tmpDirs: [root],
        uid,
      });
      assert.ok(found);
      assert.equal(found.filePath, outputFile);

      const outside = join(root, "outside");
      mkdirSync(outside);
      writeFileSync(join(outside, "task_escape.output"), "secret\n");
      const linkedTasks = join(claudeDir, slug, "sess_escape", "tasks");
      mkdirSync(dirname(linkedTasks), { recursive: true });
      symlinkSync(outside, linkedTasks, process.platform === "win32" ? "junction" : "dir");

      const escaped = await resolveClaudeTaskOutputFile({
        cwd,
        sessionIds: ["sess_escape"],
        itemId: "task_escape",
        tmpDirs: [root],
        uid,
      });
      assert.equal(escaped, null, "symlink outside claude-<uid> is refused");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("readOutputFileSlice reads incremental offsets, avoids split multi-byte UTF-8, and handles truncation", async () => {
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), "tree-sidebar-slice-")));
    try {
      const file = join(root, "job.output");
      writeFileSync(file, "step 1\n");

      const first = await readOutputFileSlice(file);
      assert.deepEqual(first, {
        chunk: "step 1\n",
        nextOffset: 7,
        totalBytes: 7,
        reset: true,
        truncatedHead: false,
      });

      const idle = await readOutputFileSlice(file, { offset: first.nextOffset });
      assert.equal(idle.chunk, "");
      assert.equal(idle.nextOffset, 7);
      assert.equal(idle.reset, false);

      // Write only the first 2 bytes of a 3-byte UTF-8 character ("中" = e4 b8 ad), then finish it.
      appendFileSync(file, Buffer.from([0xe4, 0xb8]));
      const partial = await readOutputFileSlice(file, { offset: first.nextOffset });
      assert.equal(partial.chunk, "");
      assert.equal(partial.nextOffset, 7, "holds back incomplete multi-byte UTF-8 tail");

      appendFileSync(file, Buffer.from([0xad, 0x0a]));
      const completed = await readOutputFileSlice(file, { offset: partial.nextOffset });
      assert.equal(completed.chunk, "中\n");
      assert.equal(completed.nextOffset, 11);
      assert.equal(completed.reset, false);

      // File recreated smaller than offset -> resets cleanly.
      writeFileSync(file, "ok\n");
      const afterReset = await readOutputFileSlice(file, { offset: completed.nextOffset });
      assert.equal(afterReset.reset, true);
      assert.equal(afterReset.chunk, "ok\n");
      assert.equal(afterReset.nextOffset, 3);

      // Large file (> 1024 min slice) truncates head cleanly at newline boundary.
      const manyLines = Array.from({ length: 120 }, (_, i) => `row-${String(i).padStart(3, "0")}-payload`).join("\n") + "\n";
      writeFileSync(file, manyLines);
      const tailed = await readOutputFileSlice(file, { maxBytes: 1024 });
      assert.equal(tailed.reset, true);
      assert.equal(tailed.truncatedHead, true);
      assert.ok(tailed.chunk.startsWith("row-"), `starts cleanly on a line boundary: ${tailed.chunk.slice(0, 20)}`);
      assert.ok(tailed.chunk.endsWith("row-119-payload\n"));

      assert.equal(trimIncompleteUtf8Tail(Buffer.from([0x61, 0xe4, 0xb8])), 1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("agent.background-work.inspect RPC handler", () => {
  test("serves Claude .output slices with path caching, inspects heartbeats on ownHost, and refuses other hosts", async () => {
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), "tree-sidebar-inspect-rpc-")));
    const uid = typeof process.getuid === "function" ? process.getuid() : null;
    const claudeDir = join(root, uid !== null ? `claude-${uid}` : "claude");
    const cwd = "/workspace/demo";
    const slug = claudeProjectSlug(cwd);
    const outDir = join(claudeDir, slug, "sess_claude_1", "tasks");
    mkdirSync(outDir, { recursive: true });
    const outFile = join(outDir, "b_run_1.output");
    writeFileSync(outFile, "compiling...\n");

    let fetchAgentCalls = 0;
    const handlers = new Map<string, (input: unknown) => Promise<unknown>>();
    const server = {
      handle(contract: { name: string }, h: (input: unknown) => Promise<unknown>) {
        handlers.set(contract.name, h);
      },
    } as unknown as PluginServerContext;

    const pool = createLocalDaemonPool(async (): Promise<LocalDaemon> => ({
      connect: async () => {},
      close: async () => {},
      getLastServerInfoMessage: () => ({ serverId: "srv_own" }),
      clearAgentAttention: async () => {},
      updateAgent: async () => {},
      removeProject: async () => ({ removedWorkspaceIds: [] }),
      fetchAgent: async (agentId: string) => {
        fetchAgentCalls++;
        if (agentId === "ag_claude") {
          return {
            agent: {
              id: "ag_claude",
              provider: "claude",
              cwd,
              runtimeInfo: { provider: "claude", sessionId: "sess_claude_1" },
            },
          };
        }
        if (agentId === "ag_codex") {
          return {
            agent: { id: "ag_codex", provider: "codex", cwd },
          };
        }
        return { agent: null };
      },
      scheduleInspect: async ({ id }: { id: string }) => {
        if (id !== "sch_hb_1") return { schedule: null, error: "not found" };
        return {
          error: null,
          schedule: {
            id: "sch_hb_1",
            name: "PR check",
            prompt: "Check CI status and summarize failures.",
            status: "active",
            cadence: { type: "every", everyMs: 300_000 },
            nextRunAt: "2026-04-17T10:05:00.000Z",
            lastRunAt: "2026-04-17T10:00:00.000Z",
            target: { type: "agent", agentId: "ag_claude" },
            runs: [
              {
                id: "run_1",
                scheduledFor: "2026-04-17T09:55:00.000Z",
                startedAt: "2026-04-17T09:55:01.000Z",
                endedAt: "2026-04-17T09:55:09.000Z",
                status: "succeeded",
                output: "All checks green.",
                error: null,
              },
              {
                id: "run_2",
                scheduledFor: "2026-04-17T10:00:00.000Z",
                startedAt: "2026-04-17T10:00:01.000Z",
                endedAt: "2026-04-17T10:00:04.000Z",
                status: "failed",
                output: null,
                error: "Timeout contacting runner",
              },
            ],
          },
        };
      },
    }));

    const stop = registerAgent(server, pool, { tmpDirs: [root], uid });
    const call = (raw: unknown) =>
      handlers.get(inspectBackgroundWork.name)!(inspectBackgroundWork.input.parse(raw)) as Promise<
        ReturnType<typeof inspectBackgroundWork.output.parse>
      >;

    try {
      // 1. Remote host is refused cleanly without touching local agent info or files.
      const remote = await call({ hostId: "srv_remote", agentId: "ag_claude", itemId: "b_run_1" });
      assert.equal(remote.done, false);
      assert.equal(fetchAgentCalls, 0);

      // 2. Claude background task returns initial slice, then reuses cached path on delta poll without re-calling fetchAgent.
      const first = inspectBackgroundWork.output.parse(
        await call({ hostId: "srv_own", agentId: "ag_claude", itemId: "b_run_1" }),
      );
      assert.equal(first.done, true);
      assert.equal(first.source, "output-file");
      assert.equal(first.provider, "claude");
      assert.equal(first.log?.chunk, "compiling...\n");
      assert.equal(fetchAgentCalls, 1);

      appendFileSync(outFile, "[exited with code 0]\n");
      const second = inspectBackgroundWork.output.parse(
        await call({
          hostId: "srv_own",
          agentId: "ag_claude",
          itemId: "b_run_1",
          offset: first.log!.nextOffset,
        }),
      );
      assert.equal(second.log?.chunk, "[exited with code 0]\n");
      assert.equal(second.log?.reset, false);
      assert.equal(fetchAgentCalls, 1, "cached output path skips redundant fetchAgent RPC");

      // 3. Heartbeat item inspects schedule and returns runs newest-first; wrong target agent is rejected.
      const hb = inspectBackgroundWork.output.parse(
        await call({ hostId: "srv_own", agentId: "ag_claude", itemId: "heartbeat:sch_hb_1" }),
      );
      assert.equal(hb.source, "heartbeat");
      assert.equal(hb.heartbeat?.prompt, "Check CI status and summarize failures.");
      assert.deepEqual(
        hb.heartbeat?.runs.map((r) => r.id),
        ["run_2", "run_1"],
      );

      const wrongAgentHb = await call({ hostId: "srv_own", agentId: "ag_codex", itemId: "heartbeat:sch_hb_1" });
      assert.equal(wrongAgentHb.source, "none");

      // 4. Non-Claude provider without output files returns source: "none" with provider name.
      const codex = await call({ hostId: "srv_own", agentId: "ag_codex", itemId: '["thr_1","proc_1"]' });
      assert.equal(codex.done, true);
      assert.equal(codex.provider, "codex");
      assert.equal(codex.source, "none");
    } finally {
      await stop();
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("workspace-layout background-work focus tracking, openPanel fallback, and BackgroundWorkPanel UI", () => {
  test("tracks focused tree-sidebar-ws/tree-sidebar-ws-background-work tabs, binds selected items, and falls back to openPanel on 0.16–0.18", async () => {
    const { react } = createReact();
    const sharedBgLog = await import("../shared/background-work-log.ts");
    const bgStore = loadClient<Record<string, unknown>>("client/background-work-store.ts", [], { react });
    const wl = loadClient<{
      readFocusedRunningTabKey(state: unknown, hostId: string): string | null;
      parseFocusedRunningTab(raw: string | null): Record<string, unknown> | null;
      openBackgroundWorkTab(input: Record<string, unknown>): boolean;
      backgroundWorkTabKey(h: string, p: string, i: string): string;
    }>("client/workspace-layout.ts", [], {
      react,
      modules: {
        "../shared/background-work-log": sharedBgLog,
        "./background-work-store": bgStore,
      },
    });

    const parentRef = { kind: "agent", key: '["srv_a","ag_1"]', hostId: "srv_a", id: "ag_1" };
    const wsRef = { kind: "workspace", key: '["srv_a","ws_1"]', hostId: "srv_a", id: "ws_1" };
    const item = {
      id: "bg_shell_1",
      kind: "shell",
      description: "Run integration suite",
      command: "npm test",
      startedAt: "2026-04-17T10:00:00.000Z",
      canStop: true,
    };

    const events: string[] = [];
    const opened = wl.openBackgroundWorkTab({
      parent: parentRef,
      item,
      ownHost: "srv_a",
      workspaceRef: wsRef,
      activeWorkspaceKey: wsRef.key,
      workspaceLayout: (wsId: string) => ({
        open(target: { panelId: string; params?: Record<string, string> }) {
          events.push(`layout:${wsId}:${target.panelId}:${target.params?.agentId}`);
          return { tabId: "tab_bg_1", paneId: "pane_1" };
        },
      }),
      navigation: { openWorkspace: () => {}, openAgent: () => {}, openTerminal: () => {}, openProject: () => {} },
      dismiss: () => events.push("dismiss"),
    });
    assert.equal(opened, true);
    assert.deepEqual(plain(events), ["layout:ws_1:tree-sidebar-ws-background-work:ag_1", "dismiss"]);

    const rawFocused = wl.readFocusedRunningTabKey(
      {
        focusedTabId: "tab_bg_1",
        tabs: [{ id: "tab_bg_1", paneId: "pane_1", panelId: "tree-sidebar-ws/tree-sidebar-ws-background-work", params: { agentId: "ag_1" } }],
      },
      "srv_a",
    );
    assert.equal(rawFocused, wl.backgroundWorkTabKey("srv_a", "ag_1", "bg_shell_1"));
    assert.deepEqual(plain(wl.parseFocusedRunningTab(rawFocused)), {
      kind: "background",
      rowKey: wl.backgroundWorkTabKey("srv_a", "ag_1", "bg_shell_1"),
      hostId: "srv_a",
      parentAgentId: "ag_1",
      entryKey: "bg:bg_shell_1",
    });

    // Legacy Paseo 0.16.1–0.18.x without workspaceLayout falls back to client.openPanel.
    events.length = 0;
    const legacyOpened = wl.openBackgroundWorkTab({
      parent: parentRef,
      item,
      ownHost: "srv_a",
      workspaceRef: wsRef,
      activeWorkspaceKey: wsRef.key,
      openPanel: (panelId: string, opts: { workspaceId: string; agentId?: string }) => {
        events.push(`openPanel:${panelId}:${opts.workspaceId}:${opts.agentId}`);
      },
      navigation: { openWorkspace: () => {}, openAgent: () => {}, openTerminal: () => {}, openProject: () => {} },
      dismiss: () => events.push("dismiss"),
    });
    assert.equal(legacyOpened, true);
    assert.deepEqual(plain(events), ["openPanel:tree-sidebar-ws-background-work:ws_1:ag_1", "dismiss"]);
  });

  test("BackgroundWorkPanel renders multi-task pills, command block, finished retention, and stop/copy controls", async () => {
    const { react, mount } = createReact();
    const sharedRunning = await import("../shared/running-items.ts");
    const sharedBgLog = await import("../shared/background-work-log.ts");
    const look = loadClient<Record<string, unknown>>("client/look.ts", [], { react });
    const bgStoreMod = loadClient<{
      backgroundWorkStore: {
        rememberLiveItems(h: string, a: string, items: unknown[], now?: number): void;
        selectItem(h: string, a: string, item: unknown, tabId?: string): number;
      };
      parsePersistedBackgroundWorkTabState: unknown;
      useAgentBackgroundHistory: unknown;
      useSelectedAgentBackgroundWork: unknown;
    }>("client/background-work-store.ts", [], { react });

    const copied: string[] = [];
    const stopped: string[] = [];
    let liveList = [
      {
        id: "bg_1",
        kind: "shell",
        description: "Build web bundle",
        command: "npm run build -- --watch",
        startedAt: "2026-04-17T10:00:00.000Z",
        canStop: true,
      },
      {
        id: "bg_2",
        kind: "monitor",
        description: "Watch CI status",
        command: "until gh run view; do sleep 5; done",
        startedAt: "2026-04-17T10:01:00.000Z",
        canStop: true,
      },
    ];
    bgStoreMod.backgroundWorkStore.rememberLiveItems("srv_a", "ag_1", liveList, Date.parse("2026-04-17T10:02:00.000Z"));
    bgStoreMod.backgroundWorkStore.selectItem("srv_a", "ag_1", liveList[0]!, "tab_1");

    const panelMod = loadClient<{
      BackgroundWorkPanel: (props: Record<string, unknown>) => unknown;
    }>("client/background-work-panel.tsx", [], {
      react,
      modules: {
        "@getpaseo/plugin/client": stubModule({
          useTranslation: () => ({ t: (k: string) => k }),
          useAgent: () => ({
            ref: { kind: "agent", key: '["srv_a","ag_1"]', hostId: "srv_a", id: "ag_1" },
            provider: "claude",
            backgroundWork: { count: liveList.length },
          }),
          useRpc: () => async () => ({ done: true, provider: "claude", source: "none", log: null, heartbeat: null }),
        }),
        "@getpaseo/plugin/client/ui": stubModule({
          Icon: "Icon",
          ScrollView: "ScrollView",
          copyText: async (txt: string) => {
            copied.push(txt);
          },
          useToast: () => ({ show: () => {}, error: () => {} }),
        }),
        "../shared/background-work-log": sharedBgLog,
        "../shared/running-items": sharedRunning,
        "./background-work-store": bgStoreMod,
        "./look": look,
        "./running-items": {
          useBackgroundWorkWithStatus: () => ({ items: liveList, ready: true }),
          stopBackgroundWork: async (_ref: unknown, item: { id: string }) => {
            stopped.push(item.id);
          },
        },
      },
    });

    const expand = (node: unknown): unknown => {
      if (node === null || node === undefined || typeof node !== "object") return node;
      if (Array.isArray(node)) return node.map(expand);
      const el = node as { type: unknown; props: Record<string, unknown> };
      if (typeof el.type === "function") return expand((el.type as (p: Record<string, unknown>) => unknown)(el.props));
      return { type: el.type, props: { ...el.props, children: expand(el.props?.children) } };
    };

    const panelProps = {
      context: "agent",
      workspaceId: "ws_1",
      agentId: "ag_1",
      params: { agentId: "ag_1" },
      revision: 0,
      tab: { id: "tab_1", state: undefined, setState: () => {}, setModified: () => {} },
      host: { id: "srv_a", label: "Local" },
      layout: { compact: false, platform: "web" },
      theme: {
        colors: {
          surface0: "#111111",
          surface1: "#1a1a1a",
          surface2: "#262626",
          foreground: "#f0f0f0",
          foregroundMuted: "#888888",
          border: "#333333",
          accent: "#3b82f6",
          accentForeground: "#ffffff",
        },
      },
      navigation: { openAgent: () => {}, openWorkspace: () => {} },
    };

    const mounted = mount(panelMod.BackgroundWorkPanel, panelProps);
    const tree1 = expand(mounted.tree());
    const rendered1 = textOf(tree1);
    assert.ok(rendered1.includes("Build web bundle"), "shows first task title");
    assert.ok(rendered1.includes("Watch CI status"), "shows second task pill in multi-task bar");
    assert.ok(rendered1.includes("npm run build -- --watch"), "shows full command");
    assert.ok(rendered1.includes("runningStatusRunning"), "shows live running status");

    const copyCmdBtn = findAll(tree1, (el) => el.props?.accessibilityLabel === "runningCopyCommand")[0]!;
    await copyCmdBtn.props.onPress();
    assert.deepEqual(plain(copied), ["npm run build -- --watch"]);

    const stopBtn = findAll(tree1, (el) => el.props?.accessibilityLabel === "runningStop")[0]!;
    await stopBtn.props.onPress();
    assert.deepEqual(plain(stopped), ["bg_1"]);

    // When bg_1 finishes, the panel retains its snapshot and switches status to runningStatusFinished.
    liveList = [liveList[1]!];
    bgStoreMod.backgroundWorkStore.rememberLiveItems("srv_a", "ag_1", liveList, Date.parse("2026-04-17T10:03:00.000Z"));
    const tree2 = expand(mounted.update({ ...panelProps, revision: 1 }));
    const rendered2 = textOf(tree2);
    assert.ok(rendered2.includes("Build web bundle"), "retains finished task details instead of blanking");
    assert.ok(rendered2.includes("runningStatusFinished"), "transitions status badge to Finished");

    // Dismissing the finished bg_1 pill removes it and switches focus to the remaining live bg_2 task.
    const dismissBtns = findAll(tree2, (el) => el.props?.accessibilityLabel === "runningDismiss");
    assert.equal(dismissBtns.length, 1, "only finished pill renders a dismiss button");
    dismissBtns[0]!.props.onPress();
    const tree3 = expand(mounted.tree());
    const rendered3 = textOf(tree3);
    assert.equal(rendered3.includes("Build web bundle"), false, "dismissed finished task is removed");
    assert.ok(rendered3.includes("Watch CI status"), "switches to remaining live task");
    assert.ok(rendered3.includes("runningStatusRunning"));
  });

  test("RowCard keeps its document.body clone synced when child elements mutate (e.g. live elapsed timer)", () => {
    const layoutEffects: (() => void | (() => void))[] = [];
    const base = createReact();
    let fakeNodeText = "14s";
    interface FakeClone {
      text: string;
      removed: boolean;
      attrs: Record<string, string>;
      style: Record<string, string>;
      offsetHeight: number;
      cloneNode(): FakeClone;
      setAttribute(k: string, v: string): void;
      replaceWith(next: FakeClone): void;
      remove(): void;
    }
    const bodyNodes: FakeClone[] = [];
    let observerCallback: (() => void) | null = null;
    let observerDisconnected = false;

    const sourceNode = {
      offsetHeight: 72,
      style: {} as Record<string, string>,
      setAttribute() {},
      remove() {},
      cloneNode(): FakeClone {
        const clone: FakeClone = {
          text: fakeNodeText,
          removed: false,
          attrs: {} as Record<string, string>,
          style: {} as Record<string, string>,
          offsetHeight: 72,
          cloneNode: () => clone,
          setAttribute(k: string, v: string) {
            clone.attrs[k] = v;
          },
          replaceWith(next: FakeClone) {
            const idx = bodyNodes.indexOf(clone);
            if (idx !== -1) bodyNodes[idx] = next;
            clone.removed = true;
          },
          remove() {
            const idx = bodyNodes.indexOf(clone);
            if (idx !== -1) bodyNodes.splice(idx, 1);
            clone.removed = true;
          },
        };
        return clone;
      },
    };

    class FakeMutationObserver {
      constructor(cb: () => void) {
        observerCallback = cb;
      }
      observe() {}
      disconnect() {
        observerDisconnected = true;
      }
    }

    const customReact = {
      ...base.react,
      useRef: () => ({ current: sourceNode }),
      useLayoutEffect: (fn: () => void | (() => void)) => {
        layoutEffects.push(fn);
      },
    };

    const hoverMod = loadClient<{
      RowCard: (props: Record<string, unknown>) => unknown;
    }>("client/tree/hover-card.tsx", [], {
      react: customReact,
      modules: { "@getpaseo/plugin/client/ui": stubModule({ Icon: "Icon" }) },
      globals: {
        document: {
          body: {
            appendChild(n: (typeof bodyNodes)[number]) {
              bodyNodes.push(n);
            },
          },
        },
        innerWidth: 1280,
        innerHeight: 800,
        MutationObserver: FakeMutationObserver,
      },
    });

    hoverMod.RowCard({
      anchor: { x: 12, y: 100, width: 240, height: 32 },
      p: { guide: "#333", background: "#111", foreground: "#eee", muted: "#888", success: "#0f0", danger: "#f00" },
      children: null,
    });
    assert.equal(layoutEffects.length, 1);
    const cleanup = layoutEffects[0]!();
    assert.equal(bodyNodes.length, 1);
    assert.equal(bodyNodes[0]!.text, "14s");

    // Simulate child text mutation (14s -> 15s) without re-rendering RowCard itself.
    fakeNodeText = "15s";
    assert.ok(observerCallback);
    (observerCallback as () => void)();
    assert.equal(bodyNodes.length, 1);
    assert.equal(bodyNodes[0]!.text, "15s");

    if (typeof cleanup === "function") cleanup();
    assert.equal(observerDisconnected, true);
    assert.equal(bodyNodes.length, 0);
  });
});
