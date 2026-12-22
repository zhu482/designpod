import type { LoomMediaModelsResult, LoomPersonalAsset } from "@designpod/canvas-contracts/ipc";
import type { LoomNotificationChannel } from "@designpod/canvas-contracts/workflow-graph";
import { onLoomCanvasEvent } from "@designpod/canvas-workbench";
import type { ConnectedModelChoice } from "@designpod/core";
import { modelOptionKey, resolveSelectableModelId } from "@designpod/core";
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
import { collectReadyModelsForSurface } from "../../../model-settings/LoomMediaConfigSection";

export function useWorkflowResources(options?: {
  activeModelProvider?: string | null | undefined;
  activeModelId?: string | null | undefined;
}) {
  const [personalAssets, setPersonalAssets] = useState<readonly LoomPersonalAsset[]>([]);
  const [mediaModels, setMediaModels] = useState<LoomMediaModelsResult | null>(null);
  const queries = useSpaceQueries();

  const agentSkillsQuery = useQuery(queries.agentSkills.list.queryOptions());
  const meQuery = useQuery(queries.me.queryOptions());
  const credentialsQuery = useQuery(queries.models.credentials.queryOptions());
  const catalogQuery = useQuery(queries.models.list.queryOptions());
  const notificationChannelsQuery = useQuery({
    queryKey: DESIGNPOD_NOTIFICATION_CHANNELS_QUERY_KEY,
    queryFn: () => loomNotificationChannelsApi.list(),
    refetchOnWindowFocus: true,
  });

  const connectedModels: readonly ConnectedModelChoice[] = useMemo(() => {
    if (!credentialsQuery.data || !catalogQuery.data) return [];
    return connectedModelOptions(credentialsQuery.data, catalogQuery.data);
  }, [credentialsQuery.data, catalogQuery.data]);

  const modelsLoaded = Boolean(credentialsQuery.data && catalogQuery.data);

  const defaultModelKey = useMemo(() => {
    const resolveKey = (provider?: string | null, modelId?: string | null): string => {
      if (!provider || !modelId) return "";
      const resolvedId = catalogQuery.data
        ? resolveSelectableModelId(catalogQuery.data, provider, modelId)
        : modelId;
      return modelOptionKey(provider, resolvedId);
    };

    const activeKey = resolveKey(options?.activeModelProvider, options?.activeModelId);
    if (activeKey) {
      if (!modelsLoaded) return activeKey;
      const isConnected = connectedModels.some(
        (m) =>
          modelOptionKey(m.provider, m.modelId) === activeKey ||
          m.modelId === options?.activeModelId,
      );
      if (isConnected) return activeKey;
    }

    const me = meQuery.data;
    return resolveKey(me?.defaultProvider, me?.defaultModel);
  }, [
    catalogQuery.data,
    connectedModels,
    meQuery.data,
    modelsLoaded,
    options?.activeModelId,
    options?.activeModelProvider,
  ]);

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

  return {
    personalAssets,
    mediaModels,
    connectedModels,
    defaultModelKey,
    modelsLoaded,
    installedSkills,
    notificationChannels,
    refreshAssets,
  };
}
