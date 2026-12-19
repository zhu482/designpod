import type { LoomMediaModelsResult, LoomPersonalAsset } from "@designpod/canvas-contracts/ipc";
import type { LoomNotificationChannel } from "@designpod/canvas-contracts/workflow-graph";
import { onLoomCanvasEvent } from "@designpod/canvas-workbench";
import type { ConnectedModelChoice } from "@designpod/core";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  DESIGNPOD_NOTIFICATION_CHANNELS_QUERY_KEY,
  loomMediaApi,
  loomNotificationChannelsApi,
  loomPersonalAssetsApi,
} from "../../../../lib/loom/loom-api-client";
import { connectedModelOptions } from "../../../../lib/models/model-catalog";
import { useSpaceQueries } from "../../../../lib/query/query";
import { useSpaceRpc } from "../../../../lib/query/space-rpc";
import { collectReadyModelsForSurface } from "../../../model-settings/LoomMediaConfigSection";

export function useWorkflowResources() {
  const [personalAssets, setPersonalAssets] = useState<readonly LoomPersonalAsset[]>([]);
  const [mediaModels, setMediaModels] = useState<LoomMediaModelsResult | null>(null);
  const [connectedModels, setConnectedModels] = useState<readonly ConnectedModelChoice[]>([]);
  const queries = useSpaceQueries();
  const rpc = useSpaceRpc();

  const agentSkillsQuery = useQuery(queries.agentSkills.list.queryOptions());
  const notificationChannelsQuery = useQuery({
    queryKey: DESIGNPOD_NOTIFICATION_CHANNELS_QUERY_KEY,
    queryFn: () => loomNotificationChannelsApi.list(),
    refetchOnWindowFocus: true,
  });

  const notificationChannels: readonly LoomNotificationChannel[] =
    notificationChannelsQuery.data ?? [];

  const installedSkills = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{ name: string; description?: string | null; source?: string | null }> = [];
    for (const s of agentSkillsQuery.data ?? []) {
      const name = s.name?.trim();
      if (!name || seen.has(name)) continue;
      seen.add(name);
      list.push({ name, description: s.description ?? null, source: s.source ?? null });
    }
    return list;
  }, [agentSkillsQuery.data]);

  const refreshAssets = useCallback(async () => {
    try {
      const res = await loomPersonalAssetsApi.list();
      setPersonalAssets(res.assets);
    } catch {
      // Non-fatal if library hasn't been initialized yet.
    }
  }, []);

  const loadReadyMediaModels = useCallback(async () => {
    try {
      const [modelsRes, configRes] = await Promise.all([
        loomMediaApi.getModels(),
        loomMediaApi.getConfig(false).catch(() => null),
      ]);
      if (!configRes) {
        setMediaModels(modelsRes);
        return;
      }
      setMediaModels({
        ...modelsRes,
        image: collectReadyModelsForSurface("image", modelsRes, configRes).map((e) => e.model),
        video: collectReadyModelsForSurface("video", modelsRes, configRes).map((e) => e.model),
        music: collectReadyModelsForSurface("music", modelsRes, configRes).map((e) => e.model),
      });
    } catch {
      // Non-fatal if media bridge is unavailable
    }
  }, []);

  useEffect(() => {
    void refreshAssets();
    void loadReadyMediaModels();
  }, [refreshAssets, loadReadyMediaModels]);

  useEffect(() => {
    return onLoomCanvasEvent("loom:media-config-saved", () => {
      void loadReadyMediaModels();
    });
  }, [loadReadyMediaModels]);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([rpc.models.credentials(), rpc.models.list()])
      .then(([creds, catalog]) => {
        if (!cancelled) setConnectedModels(connectedModelOptions(creds, catalog));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [rpc]);

  return {
    personalAssets,
    mediaModels,
    connectedModels,
    installedSkills,
    notificationChannels,
    refreshAssets,
  };
}
