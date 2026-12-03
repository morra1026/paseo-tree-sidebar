// Whether Tree Sidebar's AI rename has a title plugin to answer it, and the shared press handler.
import { useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { usePaseo, useRpc } from "@getpaseo/plugin/client";
import { requestAndConfirmAiRetitle, retitleAvailability, type WorkspaceMetadataHandle } from "../shared/retitle-signal";
import { useOwnHost } from "./own-host";

const AVAILABILITY_REFRESH_MS = 30_000;

/**
 * Whether to offer AI rename for rows on `hostId`. Only this plugin's own daemon can say whether a
 * title plugin is enabled, so its rows follow that answer (hidden until it arrives); rows on other
 * hosts stay offered and rely on the press confirming the request was picked up.
 */
export function useRetitleAvailable(): (hostId: string | null | undefined) => boolean {
  const ask = useRpc(retitleAvailability);
  const ownHost = useOwnHost();
  const query = useQuery({
    queryKey: ["tree-sidebar-ws", "retitle", "availability"],
    queryFn: () => ask({}),
    staleTime: AVAILABILITY_REFRESH_MS,
    refetchInterval: AVAILABILITY_REFRESH_MS,
    refetchIntervalInBackground: false,
    retry: 1,
  });
  const answer = query.data;
  return useCallback(
    (hostId) => {
      const answeredFor = answer?.hostId ?? ownHost;
      if (hostId && answeredFor && hostId !== answeredFor) return true;
      return answer?.available ?? false;
    },
    [answer, ownHost],
  );
}

type Paseo = ReturnType<typeof usePaseo>;
type Toast = { show(message: string): void; error(message: string): void };
type Translate = (key: "aiRetitleRequested" | "aiRetitleFailed" | "aiRetitleUnanswered") => string;

/** Sends the request, then reports whether a title plugin took it instead of claiming success up front. */
export function runAiRetitle(
  paseo: Pick<Paseo, "workspaces">,
  reference: Parameters<Paseo["workspaces"]["ref"]>[0],
  agentId: string | null | undefined,
  toast: Toast,
  te: Translate,
): void {
  const handle = paseo.workspaces.ref(reference) as unknown as WorkspaceMetadataHandle;
  requestAndConfirmAiRetitle(handle, agentId)
    .then((outcome) => (outcome === "taken" ? toast.show(te("aiRetitleRequested")) : toast.error(te("aiRetitleUnanswered"))))
    .catch(() => toast.error(te("aiRetitleFailed")));
}
