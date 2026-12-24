import { onLoomCanvasEvent } from "@designpod/canvas-workbench/events";
import type { Bot, Connection, ConnectionCatalogItem, Group, Routine } from "@designpod/contracts";
import {
  buildComposerMentionOptions,
  connectedAppMarks,
  createRoutineMentionBatcher,
  mentionConnectorsFrom,
} from "@designpod/core";
import { cronLabels } from "@designpod/i18n/cron";
import { useLingui } from "@lingui/react/macro";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  loomDesignSystemsApi,
  loomPersonalAssetsApi,
  loomProjectsApi,
  loomWorkflowsApi,
} from "../../../lib/loom/loom-api-client";
import { DESIGNPOD_QUERY_KEYS } from "../../../lib/loom/loom-query-keys";
import type { SpaceQueries } from "../../../lib/query/query";
import { queryClient } from "../../../lib/query/query";
import type { createSpaceRpc } from "../../../lib/query/rpc";
import { selectedSpaceId } from "../../../lib/query/rpc";
import { useBoundSpaceId } from "../../../lib/query/space-rpc";
import {
  buildDesignSystemMentions,
  buildLibraryAssetMentions,
  buildWorkflowMentions,
  extractCanvasCardMentions,
} from "./loom-composer-ecosystem";

function routineListData(results: Array<{ data?: Routine[] }>) {
  return results.map((result) => result.data);
}

function connectedAppMarksOf(
  data: { catalog: ConnectionCatalogItem[] | null; connections: Connection[] | null } | undefined,
) {
  return data?.catalog && data.connections ? connectedAppMarks(data.catalog, data.connections) : [];
}

/** What the composer can @mention, and the connected apps the sidebar footer shows. */
export function useComposerMentions({
  rpc,
  queries,
  bots,
  groups,
  inGroup,
  groupId,
  integrationsOpen,
  initialBotsLoaded,
  loomAgentId,
  activeLoomProjectId,
}: {
  rpc: ReturnType<typeof createSpaceRpc>;
  queries: SpaceQueries;
  bots: Bot[];
  groups: Group[];
  inGroup: boolean;
  groupId: string | undefined;
  integrationsOpen: boolean;
  initialBotsLoaded: boolean;
  loomAgentId?: string | undefined;
  activeLoomProjectId?: string | null | undefined;
}) {
  const { i18n } = useLingui();
  const loadRoutineMentions = useMemo(
    () =>
      createRoutineMentionBatcher(
        (botIds, signal) => rpc.routines.listForMentions({ botIds }, { signal }),
        (botId, signal) => rpc.routines.list({ botId }, { signal }),
      ),
    [rpc],
  );
  const routineLists = useQueries({
    queries: bots.map((bot) => ({
      ...queries.routines.list.queryOptions({ input: { botId: bot.id } }),
      queryFn: ({ signal }: { signal: AbortSignal }) => loadRoutineMentions(bot.id, signal),
    })),
    combine: routineListData,
  });
  const mentionRoutines = useMemo(
    () =>
      bots.flatMap((bot, index) =>
        (routineLists[index] ?? []).map((routine) => ({ ...routine, botName: bot.name })),
      ),
    [bots, routineLists],
  );
  const composerConnections = useQuery({
    queryKey: [...queries.connections.catalog.queryKey({ input: {} }), "with-connections"],
    // The catalog call reconciles connection rows, so list them after it.
    queryFn: async () => {
      const catalog = await rpc.connections.catalog({}).catch(() => null);
      const connections = await rpc.connections.list().catch(() => null);
      return { catalog, connections };
    },
    enabled: initialBotsLoaded,
  });
  // Apps can change in the integrations overlay; leaving it refreshes what the composer offers.
  const wasIntegrationsOpen = useRef(integrationsOpen);
  useEffect(() => {
    if (wasIntegrationsOpen.current && !integrationsOpen) {
      void queryClient.invalidateQueries({ queryKey: queries.connections.key() });
    }
    wasIntegrationsOpen.current = integrationsOpen;
  }, [integrationsOpen, queries]);
  // A changed roster refreshes connection data too.
  const mentionBotsKey = useMemo(
    () => bots.map((bot) => `${bot.id}:${bot.name}`).join(","),
    [bots],
  );
  const connectionsRoster = useRef<string | null>(null);
  useEffect(() => {
    if (!initialBotsLoaded) return;
    const previous = connectionsRoster.current;
    connectionsRoster.current = mentionBotsKey;
    if (previous !== null && previous !== mentionBotsKey) void composerConnections.refetch();
  }, [initialBotsLoaded, mentionBotsKey]);
  const [footerLogos, setFooterLogos] = useState(() =>
    connectedAppMarksOf(composerConnections.data),
  );
  useEffect(() => {
    if (composerConnections.data?.catalog && composerConnections.data.connections) {
      setFooterLogos(connectedAppMarksOf(composerConnections.data));
    }
  }, [composerConnections.data]);
  const mentionConnectors = useMemo(() => {
    const { catalog, connections } = composerConnections.data ?? {};
    return bots.length === 0 ? [] : mentionConnectorsFrom(connections ?? [], catalog ?? []);
  }, [bots.length, composerConnections.data]);
  const resolvedProjectId = activeLoomProjectId ?? undefined;
  const boundSpaceId = useBoundSpaceId();
  const activeSpaceId = boundSpaceId === undefined ? selectedSpaceId() : boundSpaceId;
  const loomCanvasQuery = useQuery({
    queryKey: DESIGNPOD_QUERY_KEYS.canvasState(
      loomAgentId ?? "",
      resolvedProjectId ?? "active",
      activeSpaceId,
    ),
    queryFn: () => loomProjectsApi.getCanvasState(loomAgentId!, resolvedProjectId),
    enabled: Boolean(loomAgentId),
    staleTime: 10_000,
    retry: false,
  });
  useEffect(() => {
    if (!loomAgentId) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const off = onLoomCanvasEvent("loom:canvas-refresh-now", (_detail, event) => {
      const phase =
        event instanceof CustomEvent && event.detail && typeof event.detail === "object"
          ? (event.detail as { phase?: unknown }).phase
          : undefined;
      if (phase === "streaming") return;
      if (timer !== null) return;
      timer = setTimeout(() => {
        timer = null;
        void queryClient.invalidateQueries({
          queryKey: DESIGNPOD_QUERY_KEYS.canvasStateForAgent(loomAgentId),
        });
      }, 600);
    });
    return () => {
      off();
      if (timer !== null) clearTimeout(timer);
    };
  }, [loomAgentId]);

  const loomAssetsQuery = useQuery({
    queryKey: DESIGNPOD_QUERY_KEYS.personalAssetsMentions,
    queryFn: () => loomPersonalAssetsApi.list().catch(() => null),
    enabled: Boolean(loomAgentId),
    staleTime: 2 * 60_000,
    refetchOnWindowFocus: false,
    refetchOnMount: false,
  });

  const loomWorkflowsQuery = useQuery({
    queryKey: DESIGNPOD_QUERY_KEYS.workflowsMentions,
    queryFn: () => loomWorkflowsApi.list().catch(() => null),
    enabled: Boolean(loomAgentId),
    staleTime: 2 * 60_000,
    refetchOnWindowFocus: false,
    refetchOnMount: false,
  });

  const loomDesignSystemsQuery = useQuery({
    queryKey: DESIGNPOD_QUERY_KEYS.designSystemsMentions,
    queryFn: () => loomDesignSystemsApi.list({ scope: "library" }).catch(() => null),
    enabled: Boolean(loomAgentId),
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    refetchOnMount: false,
  });

  const loomEcosystemMentions = useMemo(() => {
    if (!loomAgentId) return [];
    const canvasCards = extractCanvasCardMentions(
      loomCanvasQuery.data?.state,
      resolvedProjectId ?? "active",
      loomAgentId,
    );
    const libraryAssets = buildLibraryAssetMentions(loomAssetsQuery.data?.assets ?? []);
    const designSystems = buildDesignSystemMentions(loomDesignSystemsQuery.data?.assets ?? []);
    const workflows = buildWorkflowMentions(loomWorkflowsQuery.data?.workflows ?? []);
    return [...canvasCards, ...libraryAssets, ...designSystems, ...workflows];
  }, [
    loomAgentId,
    loomAssetsQuery.data?.assets,
    loomCanvasQuery.data?.state,
    loomDesignSystemsQuery.data?.assets,
    loomWorkflowsQuery.data?.workflows,
    resolvedProjectId,
  ]);

  const groupMembers = groups.find((group) => group.id === groupId)?.members;
  const composerMentionTargets = useMemo(
    () => [
      ...loomEcosystemMentions,
      ...buildComposerMentionOptions({
        query: "",
        includeEveryone: inGroup,
        currentGroupId: groupId,
        groupMemberNames: groupMembers?.map((member) => member.name),
        groupMemberBotIds: groupMembers?.map((member) => member.botId),
        bots: bots.map((bot) => ({
          id: bot.id,
          name: bot.name,
          color: bot.color,
          avatarSet: bot.avatarSet,
        })),
        groups: groups.map((group) => ({ id: group.id, name: group.name })),
        routines: mentionRoutines.map((routine) => ({
          id: routine.id,
          name: routine.name,
          crons: routine.crons,
          botId: routine.botId,
          botName: routine.botName,
        })),
        connectors: mentionConnectors,
        cronLabels: cronLabels(i18n.locale),
      }),
    ],
    [
      bots,
      groupId,
      groupMembers,
      groups,
      i18n.locale,
      inGroup,
      loomEcosystemMentions,
      mentionConnectors,
      mentionRoutines,
    ],
  );
  return { composerMentionTargets, footerLogos, setFooterLogos };
}
