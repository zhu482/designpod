import type {
  LoomCliCatalogSnapshot,
  LoomCliProviderId,
  LoomMediaProviderId,
} from "@designpod/canvas-contracts/ipc";
import { getBaseCustomMediaProviderId } from "@designpod/canvas-contracts/ipc";
import { emitLoomCanvasEvent } from "@designpod/canvas-workbench/events";
import type { ModelSignInCancelReason, SettingsScope } from "@designpod/contracts";
import {
  canonicalPiProviderId,
  modelConnectionNames,
  modelRoleChoiceKey,
  OPENAI_COMPATIBLE_PROVIDER_ID,
  savedCompatibleEndpointMatches,
} from "@designpod/contracts";
import {
  catalogEntryFor,
  connectionModels,
  connectionServesModel,
  isFirstModelConnection,
  popularModelProvidersFirst,
} from "@designpod/core";
import { localizeEndpointPreset, localizeModelEntry } from "@designpod/i18n/model-provider";
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
  ListSearchInput,
  Spinner,
} from "@designpod/ui-web";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, RefreshCw, Search, Unplug, X } from "lucide-react";
import type { ReactNode } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { ProviderBrandIcon } from "../../components/models/ProviderBrandIcon";
import { SettingsPageHeader } from "../../components/settings/SettingsPageHeader";
import { loomCliProvidersApi, loomMediaApi } from "../../lib/loom/loom-api-client";
import type { ModelCredential } from "../../lib/models/model-auth";
import { useSpaceQueries } from "../../lib/query/query";
import { useSpaceRpc } from "../../lib/query/space-rpc";
import type { AddProviderTab } from "./AddProviderModal";
import { AddProviderModal } from "./AddProviderModal";
import { CompatibleModelFields } from "./compatible-model-fields";
import { CompatibleKeyInput, ConnectionControls } from "./connection-controls";
import { DeploymentModelSettings } from "./deployment-model-settings";
import { LoomCliProviderDetailPage } from "./LoomCliProviderDetailPage";
import { LoomCliProvidersSection } from "./LoomCliProvidersSection";
import type { LoomMediaModalityTab, LoomMediaReadyCounts } from "./LoomMediaConfigSection";
import { computeMediaReadyCounts, LoomMediaConfigSection } from "./LoomMediaConfigSection";
import { LoomMediaProviderDetailPage } from "./LoomMediaProviderDetailPage";
import type { ModelRoleConnectIntent } from "./ModelRoleSettings";
import { ModelRoleSettings, useModelRole } from "./ModelRoleSettings";
import { ModelSettingsPanel } from "./model-settings-panel";
import { ProviderPage } from "./provider-page";
import { ConnectionNameField, ProvidersSection } from "./providers-section";
import type { ConnectableProvider } from "./role-model-picker";
import { SpaceBotsModelButton } from "./space-bots-model";
import { useModelSettings } from "./use-model-settings";

/** A connection's page, a model's page, a CLI provider page, or a media engine detail page. */
type SettingsPage =
  | { kind: "provider"; credentialId: string }
  | { kind: "model"; credentialId: string; modelId: string; back: SettingsPage | null }
  | { kind: "media-provider"; providerId: LoomMediaProviderId }
  | { kind: "cli-provider"; providerId: LoomCliProviderId };

const CLI_PROVIDER_TABS: ReadonlyArray<{ id: LoomCliProviderId; label: string }> = [
  { id: "claude-code", label: "Claude Code" },
  { id: "codex", label: "Codex CLI" },
  { id: "cursor-agent", label: "Cursor Agent" },
  { id: "antigravity", label: "Antigravity CLI" },
  { id: "grok", label: "Grok CLI" },
  { id: "dreamina-cli", label: "Dreamina CLI" },
  { id: "kling-cli", label: "Kling CLI" },
  { id: "pixverse-cli", label: "PixVerse CLI" },
  { id: "minimax-cli", label: "MiniMax CLI" },
  { id: "ark-cli", label: "Volcengine Ark CLI" },
  { id: "opencode", label: "OpenCode" },
  { id: "kimi", label: "Kimi CLI" },
  { id: "hermes", label: "Hermes CLI" },
  { id: "deepseek-cli", label: "DeepSeek CLI" },
  { id: "devin", label: "Devin CLI" },
  { id: "trae-cli", label: "Trae CLI" },
];

const MEDIA_PROVIDER_TABS: ReadonlyArray<{
  id: LoomMediaProviderId;
  label: ReturnType<typeof msg>;
  capabilities: readonly LoomMediaModalityTab[];
}> = [
  { id: "codex", label: msg`Codex CLI`, capabilities: ["image"] },
  { id: "grok-cli", label: msg`Grok CLI`, capabilities: ["image", "video"] },
  { id: "dreamina-cli", label: msg`Dreamina CLI`, capabilities: ["image", "video"] },
  { id: "kling-cli", label: msg`Kling CLI`, capabilities: ["image", "video"] },
  { id: "pixverse-cli", label: msg`PixVerse CLI`, capabilities: ["image", "video"] },
  { id: "minimax-cli", label: msg`MiniMax Hailuo CLI`, capabilities: ["image", "video"] },
  { id: "ark-cli", label: msg`Volcengine Ark CLI`, capabilities: ["image", "video"] },
  { id: "fal", label: msg`FAL.ai`, capabilities: ["image", "video", "music"] },
  { id: "replicate", label: msg`Replicate`, capabilities: ["image", "video", "music"] },
  { id: "openrouter", label: msg`OpenRouter`, capabilities: ["image", "video"] },
  { id: "volcengine", label: msg`Volcengine Ark`, capabilities: ["image", "video"] },
  { id: "nanobanana", label: msg`Google Gemini`, capabilities: ["image", "video", "music"] },
  { id: "openai", label: msg`OpenAI`, capabilities: ["image", "video"] },
  { id: "grok", label: msg`xAI Grok`, capabilities: ["image", "video"] },
  { id: "minimax", label: msg`MiniMax`, capabilities: ["image", "video", "music"] },
  { id: "kling", label: msg`Kling`, capabilities: ["image", "video"] },
  { id: "dashscope", label: msg`Alibaba DashScope`, capabilities: ["image", "video"] },
  { id: "siliconflow", label: msg`SiliconFlow`, capabilities: ["image", "video"] },
  { id: "bfl", label: msg`FLUX (BFL)`, capabilities: ["image"] },
  { id: "ideogram", label: msg`Ideogram`, capabilities: ["image"] },
  { id: "recraft", label: msg`Recraft`, capabilities: ["image"] },
  { id: "runway", label: msg`Runway`, capabilities: ["image", "video"] },
  { id: "luma", label: msg`Luma`, capabilities: ["image", "video"] },
  { id: "vidu", label: msg`Vidu`, capabilities: ["video"] },
  { id: "elevenlabs", label: msg`ElevenLabs`, capabilities: ["music"] },
  { id: "midjourney", label: msg`Midjourney`, capabilities: ["image"] },
  { id: "suno", label: msg`Suno Gateway`, capabilities: ["music"] },
  { id: "custom-image", label: msg`Custom Image`, capabilities: ["image"] },
  { id: "custom-video", label: msg`Custom Video`, capabilities: ["video"] },
  { id: "custom-music", label: msg`Custom Music`, capabilities: ["music"] },
];

const STATIC_LOCAL_CLI_ADAPTER_IDS = new Set([
  "claude-code",
  "codex-cli",
  "cursor-agent-cli",
  "deepseek-cli",
  "devin-cli",
  "opencode-cli",
  "antigravity-cli",
  "gemini-cli",
  "grok-cli",
  "kimi-cli",
  "hermes-cli",
  "trae-cli",
]);

const PRESET_DUPLICATE_OF_OFFICIAL: Record<string, readonly string[]> = {
  "deepseek-compat": ["deepseek"],
  "minimax-cn": ["minimax-cn"],
  "minimax-global": ["minimax"],
  "moonshot-cn": ["moonshotai-cn"],
  "moonshot-global": ["moonshotai"],
  "kimi-code-cn": ["kimi-coding"],
  "zai-coding": ["zai"],
  "zhipu-coding": ["zai-coding-cn"],
  "qwen-token-cn": ["qwen-token-plan-cn", "qwen-token-plan-individual-cn"],
  "qwen-token-global": ["qwen-token-plan", "qwen-token-plan-individual"],
  "xiaomi-mimo-token": ["xiaomi"],
  "nvidia-nim": ["nvidia"],
  "together-ai": ["together"],
  "fireworks-ai": ["fireworks"],
};

const OFFICIAL_CODING_PLAN_BADGE: Record<string, string> = {
  "kimi-coding": "Coding Plan",
  "opencode-go": "Coding Plan",
  "qwen-token-plan": "Token Plan",
  "qwen-token-plan-cn": "Token Plan",
  "qwen-token-plan-individual": "Token Plan",
  "qwen-token-plan-individual-cn": "Token Plan",
  "xiaomi-token-plan-ams": "Token Plan",
  "xiaomi-token-plan-cn": "Token Plan",
  "xiaomi-token-plan-sgp": "Token Plan",
  zai: "Coding Plan",
  "zai-coding-cn": "Coding Plan",
};

const CUSTOM_API_KEYWORDS = [
  "自定义",
  "custom",
  "api",
  "兼容",
  "中转",
  "代理",
  "url",
  "openai-compatible",
  "anthropic",
] as const;

const CLI_SNAPSHOT_QUERY_KEY = ["loom", "cli-providers"] as const;
const MEDIA_READY_COUNT_QUERY_KEY = ["loom", "media-ready-count"] as const;

export type ModelSettingsDetailBreadcrumb = {
  title: string;
  onBack: () => void;
};

export function ModelSettingsOverlay({
  onClose,
  embedded = false,
  scope,
  onDetailChange,
}: {
  onClose: () => void;
  /** Render the content only, inside the shared Settings shell's scroller. */
  embedded?: boolean;
  /**
   * The account's models, or the bound Space's own when it overrides them. Connections are
   * account-wide, so a Space shows only its role lists.
   */
  scope: SettingsScope;
  /** Notifies the outer Settings shell header when a provider / CLI / media detail page is open. */
  onDetailChange?: (detail: ModelSettingsDetailBreadcrumb | null) => void;
}) {
  const { t, i18n } = useLingui();
  const model = useModelSettings(onClose, scope);
  const {
    baseUrl,
    busy,
    catalog,
    cancelOAuthAttempt,
    confirmDisconnect,
    connectKey,
    credential,
    credentialByProvider,
    credentials,
    disconnectCredential,
    disconnectName,
    disconnectPreviewLoading,
    disconnectWarning,
    endpointPresets,
    error,
    groups,
    handleClose,
    hostCredentialSource,
    intentRef,
    isOpenAiCompatible,
    loading,
    me,
    notice,
    pending,
    provider,
    refresh,
    selected,
    selectedConnectionName,
    selectedProviderName,
    setConfirmDisconnect,
    settingsDirty,
  } = model;
  // Where a new connection's form opens: under a role's list, or at the end of Providers.
  // The rest of the page stays where it was.
  const [connectionAt, setConnectionAt] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    panelRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [connectionAt]);
  // A connection's or a model's own page, opened in place of the lists.
  const [page, setPage] = useState<SettingsPage | null>(null);
  const [mediaDetailLabel, setMediaDetailLabel] = useState<string | null>(null);
  const [hubTab, setHubTab] = useState<"chat" | LoomMediaModalityTab>("chat");
  const [hubQuery, setHubQuery] = useState("");
  const [addModal, setAddModal] = useState<{
    open: boolean;
    tab: AddProviderTab;
    locked: boolean;
    picking: boolean;
    pickedProvider: ConnectableProvider | null;
  }>({ open: false, tab: "subscription", locked: false, picking: true, pickedProvider: null });
  const [cliRefreshing, setCliRefreshing] = useState(false);
  const [togglingCliId, setTogglingCliId] = useState<LoomCliProviderId | null>(null);
  const [togglingCredentialId, setTogglingCredentialId] = useState<string | null>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const onDetailChangeRef = useRef(onDetailChange);
  onDetailChangeRef.current = onDetailChange;

  const queries = useSpaceQueries();
  const queryClient = useQueryClient();

  const cliQuery = useQuery({
    queryKey: CLI_SNAPSHOT_QUERY_KEY,
    enabled: scope === "account",
    staleTime: 30_000,
    retry: false,
    queryFn: async () => {
      try {
        return await loomCliProvidersApi.list(false);
      } catch {
        return null;
      }
    },
  });
  const cliSnapshot = cliQuery.data ?? null;

  const mediaReadyQuery = useQuery({
    queryKey: MEDIA_READY_COUNT_QUERY_KEY,
    enabled: scope === "account",
    staleTime: 60_000,
    retry: false,
    queryFn: async () => {
      try {
        const [modelsRes, configRes] = await Promise.all([
          loomMediaApi.getModels(),
          loomMediaApi.getConfig(false),
        ]);
        return computeMediaReadyCounts(modelsRes.providers, configRes);
      } catch {
        return null;
      }
    },
  });
  const mediaReadyCounts = mediaReadyQuery.data ?? null;

  const handleMediaReadyCountsChange = useCallback(
    (counts: LoomMediaReadyCounts) => {
      queryClient.setQueryData(MEDIA_READY_COUNT_QUERY_KEY, counts);
    },
    [queryClient],
  );

  const accountCredentials = credentials.filter((entry) => !entry.id.startsWith("cli:"));
  const subscriptionCredentials = accountCredentials.filter((entry) => entry.authKind === "oauth");
  const apiCredentials = accountCredentials.filter((entry) => entry.authKind !== "oauth");
  const readyCliProviders = cliSnapshot
    ? cliSnapshot.providers.filter(
        (item) =>
          item.category !== "media" &&
          item.installed &&
          (item.loggedIn || item.authOptional === true),
      )
    : [];
  const chatReadyCount =
    accountCredentials.filter((entry) => !entry.disabled).length +
    readyCliProviders.filter((item) => item.enabled).length;

  const refreshHubCli = useCallback(
    async (checkUpdates = false) => {
      if (checkUpdates) setCliRefreshing(true);
      try {
        const next = await loomCliProvidersApi.list(checkUpdates);
        queryClient.setQueryData(CLI_SNAPSHOT_QUERY_KEY, next);
      } catch {
        // Gracefully ignore when CLI routes are unavailable (e.g. unit test mocks).
      } finally {
        setCliRefreshing(false);
      }
    },
    [queryClient],
  );

  const refreshHubMediaCount = useCallback(async () => {
    try {
      const [modelsRes, configRes] = await Promise.all([
        loomMediaApi.getModels(),
        loomMediaApi.getConfig(false),
      ]);
      queryClient.setQueryData(
        MEDIA_READY_COUNT_QUERY_KEY,
        computeMediaReadyCounts(modelsRes.providers, configRes),
      );
      emitLoomCanvasEvent("loom:media-config-saved");
    } catch {
      // Gracefully ignore when media routes are unavailable.
    }
  }, [queryClient]);

  useEffect(() => {
    pageRef.current?.scrollIntoView?.({ block: "start" });
  }, [page]);

  // Adding another account is open to every provider, connected or not.
  const localCliAdapterIds = new Set(STATIC_LOCAL_CLI_ADAPTER_IDS);
  for (const item of cliSnapshot?.providers ?? []) {
    if (item.adapterProviderId) localCliAdapterIds.add(item.adapterProviderId);
  }
  const officialGroupIds = new Set(groups.map((group) => group.id));
  const seenPresetUrls = new Set<string>();
  const allProviders = popularModelProvidersFirst<ConnectableProvider>(
    [
      ...groups
        .filter((group) => !localCliAdapterIds.has(group.id))
        .map((group): ConnectableProvider => {
          if (group.id === OPENAI_COMPATIBLE_PROVIDER_ID) {
            return {
              id: group.id,
              name: group.name,
              keywords: CUSTOM_API_KEYWORDS,
            };
          }
          const supportsSignIn = group.entries.some((entry) => entry.signIn !== undefined);
          if (supportsSignIn) {
            return {
              id: group.id,
              name: group.name,
              category: "subscription",
              badge: group.id === "openrouter" ? t`One-click login` : t`Subscription`,
            };
          }
          const planBadge = OFFICIAL_CODING_PLAN_BADGE[group.id];
          if (planBadge) {
            return {
              id: group.id,
              name: group.name,
              category: "coding-plan",
              badge: planBadge,
            };
          }
          if (group.id === "openai" && officialGroupIds.has("openai-codex")) {
            return { id: group.id, name: group.name, badge: "API Key" };
          }
          return { id: group.id, name: group.name };
        }),
      ...(officialGroupIds.has(OPENAI_COMPATIBLE_PROVIDER_ID)
        ? endpointPresets.flatMap((preset) => {
            const officialDupes = preset.id ? PRESET_DUPLICATE_OF_OFFICIAL[preset.id] : undefined;
            if (officialDupes?.some((id) => officialGroupIds.has(id))) {
              return [];
            }
            const normalizedUrl = preset.baseUrl.trim().replace(/\/+$/, "").toLowerCase();
            if (seenPresetUrls.has(normalizedUrl)) return [];
            seenPresetUrls.add(normalizedUrl);
            const localizedPreset = localizeEndpointPreset(preset, i18n.locale);
            const keywords = [
              ...(preset.keywords ?? []),
              ...(localizedPreset.name !== preset.name ? [preset.name] : []),
            ];
            return [
              {
                id: OPENAI_COMPATIBLE_PROVIDER_ID,
                name: localizedPreset.name,
                baseUrl: preset.baseUrl,
                ...(preset.category ? { category: preset.category } : {}),
                ...(localizedPreset.badge ? { badge: localizedPreset.badge } : {}),
                ...(keywords.length > 0 ? { keywords } : {}),
              },
            ];
          })
        : []),
    ],
    (entry) => entry.id,
    (entry) => entry.name,
  );
  const providers = allProviders.filter((entry) =>
    entry.baseUrl
      ? !savedCompatibleEndpointMatches(
          credentialByProvider.get(OPENAI_COMPATIBLE_PROVIDER_ID)?.baseUrl ?? "",
          entry.baseUrl,
        )
      : !credentialByProvider.has(entry.id),
  );
  const connectionName = (entry: ModelCredential) => {
    const group = groups.find((item) => item.id === entry.provider);
    return modelConnectionNames(
      localizeModelEntry(group?.entries[0] ?? { provider: entry.provider }),
      entry,
    ).connectionName;
  };
  const providerLabel = (id: string) =>
    credentialByProvider.get(id)?.endpointName ??
    groups.find((group) => group.id === id)?.name ??
    id;
  const invalidateModelQueries = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: queries.models.credentials.key() });
    void queryClient.invalidateQueries({ queryKey: queries.models.list.key() });
    void queryClient.invalidateQueries({ queryKey: queries.models.forRole.key() });
    emitLoomCanvasEvent("loom:media-config-saved");
  }, [queryClient, queries]);

  const handleToggleCliEnabled = useCallback(
    async (providerId: LoomCliProviderId, enabled: boolean) => {
      setTogglingCliId(providerId);
      model.setError(null);
      try {
        const updated = await loomCliProvidersApi.saveConfig(providerId, { enabled });
        queryClient.setQueryData<LoomCliCatalogSnapshot | null>(CLI_SNAPSHOT_QUERY_KEY, (prev) =>
          prev
            ? {
                ...prev,
                providers: prev.providers.map((item) => (item.id === providerId ? updated : item)),
              }
            : prev,
        );
        invalidateModelQueries();
        void queryClient.invalidateQueries({ queryKey: MEDIA_READY_COUNT_QUERY_KEY });
      } catch (err) {
        model.setError(err instanceof Error ? err.message : t`Failed to update CLI enabled state`);
      } finally {
        setTogglingCliId(null);
      }
    },
    [invalidateModelQueries, model, queryClient],
  );

  const handleToggleCredentialEnabled = useCallback(
    async (credentialId: string, enabled: boolean) => {
      setTogglingCredentialId(credentialId);
      model.setError(null);
      try {
        await loomCliProvidersApi.setCredentialEnabled(credentialId, enabled);
        queryClient.setQueryData<ModelCredential[] | undefined>(
          queries.models.credentials.queryKey(),
          (prev) =>
            prev?.map((entry) =>
              entry.id === credentialId ? { ...entry, disabled: !enabled } : entry,
            ),
        );
        invalidateModelQueries();
        void queryClient.invalidateQueries({ queryKey: MEDIA_READY_COUNT_QUERY_KEY });
      } catch (err) {
        model.setError(
          err instanceof Error ? err.message : t`Failed to update provider enabled state`,
        );
      } finally {
        setTogglingCredentialId(null);
      }
    },
    [invalidateModelQueries, model, queries.models.credentials, queryClient],
  );
  const approvalMode = useQuery(
    queries.autoReview.get.queryOptions({ input: scope === "account" ? { scope } : {} }),
  ).data?.mode;
  const mainRole = useModelRole(me, scope, "main");
  const firstConnection = isFirstModelConnection(scope, me?.needsModel, credentials.length);
  const mainChoice = mainRole?.primary ?? mainRole?.deploymentPrimary ?? null;

  // A hosted preset shares the compatible provider id with a saved local server.
  const connected = Boolean(
    credential &&
      (!isOpenAiCompatible || savedCompatibleEndpointMatches(baseUrl, credential.baseUrl)),
  );

  /** Opens a connection by id, or connects a new one for the provider. */
  function openConnection(
    next: ConnectableProvider,
    intent: ModelRoleConnectIntent | null,
    credentialId: string | null,
    at: string,
  ) {
    setPage(null);
    model.chooseProvider(next.id, next.baseUrl, credentialId);
    intentRef.current = {
      makeDefault: intent?.makeDefault ?? false,
      onConnected: async (choice) => {
        setConnectionAt(null);
        intentRef.current = null;
        await intent?.onConnected(choice);
      },
    };
    setConnectionAt(at);
  }

  function closeConnection(reason: ModelSignInCancelReason = "left") {
    cancelOAuthAttempt(reason);
    intentRef.current = null;
    setConnectionAt(null);
  }

  function openAddModal(tab: AddProviderTab = "subscription", locked = false) {
    closeConnection("replaced");
    setAddModal({ open: true, tab, locked, picking: true, pickedProvider: null });
  }

  function closeAddModal(reason: ModelSignInCancelReason = "left") {
    closeConnection(reason);
    setAddModal({
      open: false,
      tab: "subscription",
      locked: false,
      picking: true,
      pickedProvider: null,
    });
  }

  function pickProviderInModal(
    next: ConnectableProvider,
    authMode: AddProviderTab,
    locked?: boolean,
  ) {
    openConnection(
      next,
      {
        makeDefault: accountCredentials.length === 0,
        onConnected: async () => {
          setAddModal({
            open: false,
            tab: authMode,
            locked: false,
            picking: true,
            pickedProvider: null,
          });
        },
      },
      null,
      "modal:add",
    );
    setAddModal((prev) => ({
      open: true,
      tab: authMode,
      locked: locked ?? prev.locked,
      picking: false,
      pickedProvider: next,
    }));
  }

  function openProvider(credentialId: string) {
    if (credentialId.startsWith("cli:")) {
      const adapterId = credentialId.slice(4);
      const matchedCli = cliSnapshot?.providers.find(
        (entry) => entry.adapterProviderId === adapterId,
      );
      closeConnection("replaced");
      setPage({
        kind: "cli-provider",
        providerId: matchedCli?.id ?? (adapterId as LoomCliProviderId),
      });
      return;
    }
    const target = credentials.find((entry) => entry.id === credentialId);
    if (!target) return;
    closeConnection("replaced");
    model.chooseProvider(target.provider, undefined, target.id);
    setPage({ kind: "provider", credentialId });
  }

  function openModel(credentialId: string, modelId: string, back: SettingsPage | null) {
    closeConnection("replaced");
    setPage({ kind: "model", credentialId, modelId, back });
  }

  const providerModels = (entry: ModelCredential) => connectionModels(entry, catalog);

  const catalogEntry = (provider: string, modelId: string) =>
    catalogEntryFor(catalog, provider, modelId);

  // Always the last thing on a connection's page.
  const connectionFooter =
    connected && credential ? (
      <div className="mt-8 flex flex-wrap items-center gap-2 border-t border-border pt-4">
        <ConnectionNameField key={credential.id} credential={credential} disabled={busy} />
        <Button
          type="button"
          variant="destructive-secondary"
          size="sm"
          disabled={busy}
          onClick={() => setConfirmDisconnect(true)}
        >
          <Unplug data-icon="inline-start" />
          {pending === "disconnect" ? <Trans>Disconnecting…</Trans> : <Trans>Disconnect</Trans>}
        </Button>
      </div>
    ) : null;

  const connection = selected ? (
    isOpenAiCompatible ? (
      <>
        <CompatibleModelFields {...model} keyField={<CompatibleKeyInput {...model} />} />
        <div className="mt-5 flex items-center justify-end border-t border-border/50 pt-4">
          <Button
            type="button"
            variant="default"
            size="sm"
            className="h-9 rounded-full px-5 font-semibold"
            disabled={busy || !model.openAiCompatibleReady}
            onClick={() => void connectKey()}
          >
            {pending === "connect" ? <Trans>Saving…</Trans> : <Trans>Save</Trans>}
          </Button>
        </div>
      </>
    ) : credential ? (
      <>
        <ConnectionControls
          {...model}
          preferredAuthMode={connectionAt === "modal:add" ? addModal.tab : undefined}
        />
        {settingsDirty ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="mt-4"
            disabled={busy}
            onClick={() => void connectKey({ settingsOnly: true })}
          >
            {pending === "settings" ? <Trans>Saving…</Trans> : <Trans>Save</Trans>}
          </Button>
        ) : null}
      </>
    ) : (
      <>
        {provider === me?.hostCredentialProvider ? (
          <p className="mb-5 text-body-sm leading-[1.5] text-muted-foreground">
            <Trans>
              Uses this server's own {hostCredentialSource} credentials to access{" "}
              {selectedProviderName}.
            </Trans>
          </p>
        ) : null}
        <ConnectionControls
          {...model}
          preferredAuthMode={connectionAt === "modal:add" ? addModal.tab : undefined}
        />
      </>
    )
  ) : null;

  // Under its own Providers row the row is the heading, so the form sits there unframed.
  const panelFrame = ({
    framed,
    testId,
    title,
    onClose,
    children,
  }: {
    framed: boolean;
    testId: string;
    title: ReactNode;
    onClose: () => void;
    children: ReactNode;
  }) => (
    <div
      ref={panelRef}
      className={framed ? "mt-3 rounded-2xl border border-border/70 bg-card px-4 py-4" : "pt-1"}
      data-testid={testId}
    >
      <div className={framed ? "mb-3 flex items-center justify-between gap-3" : "sr-only"}>
        <h4
          data-testid={`${testId}-title`}
          className="flex min-w-0 items-baseline gap-2 text-body-lg font-medium text-foreground"
        >
          {title}
        </h4>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="-me-1.5 shrink-0 text-muted-foreground"
          aria-label={t`Close`}
          tabIndex={framed ? undefined : -1}
          onClick={onClose}
        >
          <X />
        </Button>
      </div>
      {children}
    </div>
  );

  const panelFor = (framed: boolean) =>
    panelFrame({
      framed,
      testId: "model-connection",
      title: (
        <span className="truncate">
          {connected ? selectedConnectionName : <Trans>Connect {selectedProviderName}</Trans>}
        </span>
      ),
      onClose: () => closeConnection(),
      children: (
        <>
          {connectionPanel}
          {connectionFooter}
        </>
      ),
    });

  const connectionPanel = (
    <>
      {error ? (
        <p className="mb-4 text-body text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="mb-4 text-body text-success" role="status">
          {notice}
        </p>
      ) : null}
      {/* Edits made while a save is in flight would be replaced by what it saved. */}
      <fieldset className="contents" disabled={pending === "connect" || pending === "settings"}>
        {connection}
      </fieldset>
    </>
  );

  const rpc = useSpaceRpc();
  const [refreshingModels, setRefreshingModels] = useState(false);

  async function handleRefreshModelCatalog(provider?: string) {
    setRefreshingModels(true);
    model.setError(null);
    try {
      if (typeof rpc.models.refreshCatalog === "function") {
        await rpc.models.refreshCatalog(provider ? { provider } : {});
      }
      await refresh({ keepForm: true });
      invalidateModelQueries();
      if (!provider) {
        void refreshHubCli(true);
      }
    } catch (err) {
      model.setError(model.connectionErrorText(err, t`Could not refresh models`));
    } finally {
      setRefreshingModels(false);
    }
  }

  const chatRoleSettings =
    me && !loading ? (
      <>
        <ModelRoleSettings
          userId={me.userId}
          spaceId={me.spaceId}
          scope={scope}
          credentials={credentials}
          title={t`Main model`}
          hideHeading={firstConnection}
          defaultLabel={firstConnection ? t`Connect a model` : t`Choose a model`}
          providers={providers}
          providerLabel={providerLabel}
          onConnect={(next, intent) => openConnection(next, intent, null, "main")}
          onManage={(_id, credentialId) => openProvider(credentialId)}
          onManageModel={(choice) => openModel(choice.credentialId, choice.modelId, null)}
          panel={connectionAt === "main" ? panelFor(true) : null}
          thinking
          surface={scope === "space" && embedded ? "inset" : "card"}
          onChanged={() => void refresh()}
          headerAction={
            // Waits for the main role so its first key is what was already saved.
            mainRole && !me.needsModel ? (
              <SpaceBotsModelButton
                mainModelKey={`${me.spaceId}:${
                  mainChoice
                    ? modelRoleChoiceKey(mainChoice)
                    : `${me.defaultProvider ?? ""}:${me.defaultModel ?? ""}`
                }`}
              />
            ) : null
          }
        />
        {!firstConnection && approvalMode === "auto" ? (
          <ModelRoleSettings
            userId={me.userId}
            spaceId={me.spaceId}
            scope={scope}
            credentials={credentials}
            modelRole="approval"
            title={t`Approval model`}
            defaultLabel={t`Choose a model`}
            providers={providers}
            providerLabel={providerLabel}
            onConnect={(next, intent) => openConnection(next, intent, null, "approval")}
            onManage={(_id, credentialId) => openProvider(credentialId)}
            onManageModel={(choice) => openModel(choice.credentialId, choice.modelId, null)}
            surface={scope === "space" && embedded ? "inset" : "card"}
            panel={connectionAt === "approval" ? panelFor(true) : null}
          />
        ) : null}
      </>
    ) : null;

  const content = (
    <>
      {error && !connectionAt ? (
        <p className="mb-4 text-body text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      {notice && !connectionAt ? (
        <p className="mb-4 text-body text-success" role="status">
          {notice}
        </p>
      ) : null}
      {me && !loading ? (
        scope === "account" ? (
          <>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <div
                role="tablist"
                aria-label={t`Model and provider categories`}
                data-testid="provider-hub-tabs"
                className="inline-flex items-center gap-0.5 rounded-full bg-muted p-0.5"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={hubTab === "chat"}
                  data-testid="provider-hub-tab-chat"
                  onClick={() => setHubTab("chat")}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-label font-medium transition-colors duration-120 ${
                    hubTab === "chat"
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <span>{t`Chat Providers`}</span>
                  {chatReadyCount > 0 ? (
                    <span
                      className={`font-mono text-label tabular-nums ${
                        hubTab === "chat" ? "opacity-80" : "text-muted-foreground"
                      }`}
                    >
                      {chatReadyCount}
                    </span>
                  ) : null}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={hubTab === "image"}
                  data-testid="provider-hub-tab-image"
                  onClick={() => setHubTab("image")}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-label font-medium transition-colors duration-120 ${
                    hubTab === "image"
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <span>{t`Image`}</span>
                  {mediaReadyCounts && mediaReadyCounts.image > 0 ? (
                    <span
                      className={`font-mono text-label tabular-nums ${
                        hubTab === "image" ? "opacity-80" : "text-muted-foreground"
                      }`}
                    >
                      {mediaReadyCounts.image}
                    </span>
                  ) : null}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={hubTab === "video"}
                  data-testid="provider-hub-tab-video"
                  onClick={() => setHubTab("video")}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-label font-medium transition-colors duration-120 ${
                    hubTab === "video"
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <span>{t`Video`}</span>
                  {mediaReadyCounts && mediaReadyCounts.video > 0 ? (
                    <span
                      className={`font-mono text-label tabular-nums ${
                        hubTab === "video" ? "opacity-80" : "text-muted-foreground"
                      }`}
                    >
                      {mediaReadyCounts.video}
                    </span>
                  ) : null}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={hubTab === "music"}
                  data-testid="provider-hub-tab-music"
                  onClick={() => setHubTab("music")}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-label font-medium transition-colors duration-120 ${
                    hubTab === "music"
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <span>{t`Music`}</span>
                  {mediaReadyCounts && mediaReadyCounts.music > 0 ? (
                    <span
                      className={`font-mono text-label tabular-nums ${
                        hubTab === "music" ? "opacity-80" : "text-muted-foreground"
                      }`}
                    >
                      {mediaReadyCounts.music}
                    </span>
                  ) : null}
                </button>
              </div>

              {hubTab === "chat" ? (
                <div className="flex items-center gap-2">
                  {credentials.length > 0 ? (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      data-testid="refresh-model-catalog-button"
                      disabled={busy || refreshingModels}
                      onClick={() => void handleRefreshModelCatalog()}
                      className="rounded-full px-3.5 text-label font-medium"
                    >
                      <RefreshCw
                        className={`size-3.5 ${refreshingModels ? "animate-spin" : ""}`}
                        aria-hidden
                      />
                      <span>{refreshingModels ? t`Refreshing…` : t`Refresh models`}</span>
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    data-testid="add-provider-button"
                    disabled={busy}
                    onClick={() => openAddModal("subscription")}
                    className="h-9 rounded-full bg-primary px-4 text-label font-semibold text-primary-foreground shadow-xs hover:bg-primary/90"
                  >
                    <Plus className="size-3.5" aria-hidden />
                    <span>{t`Add provider`}</span>
                  </Button>
                </div>
              ) : null}
            </div>

            <div className="mb-6" data-testid="provider-hub-search">
              <ListSearchInput
                query={hubQuery}
                setQuery={setHubQuery}
                label={t`Search providers`}
                placeholder={
                  hubTab === "chat"
                    ? t`Search subscriptions, API plans, or local CLIs...`
                    : hubTab === "image"
                      ? t`Search image engines or models (e.g. FAL, FLUX, Kling, Seedream)...`
                      : hubTab === "video"
                        ? t`Search video engines or models (e.g. Sora, Veo, Seedance, Runway)...`
                        : t`Search music or SFX engines (e.g. MiniMax, ElevenLabs, Suno)...`
                }
                shape="pill"
                size="default"
                surface="card"
              />
            </div>

            {hubTab === "chat" ? (
              <>
                <ProvidersSection
                  heading={t`Subscriptions`}
                  sectionTestId="provider-section-subscriptions"
                  hideAddRow
                  emptyMessage={t`No official subscriptions connected yet (ChatGPT, Claude, Kimi Code, MiniMax, OpenRouter, etc.)`}
                  emptyActionLabel={t`Authorize`}
                  onEmptyAction={() => openAddModal("subscription", true)}
                  headerAction={
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={busy}
                      onClick={() => openAddModal("subscription", true)}
                      className="rounded-full text-label text-muted-foreground hover:text-foreground"
                    >
                      <Plus className="size-3.5" aria-hidden />
                      <span>{t`Add subscription`}</span>
                    </Button>
                  }
                  credentials={subscriptionCredentials}
                  providers={[]}
                  name={connectionName}
                  disabled={busy}
                  externalQuery={hubQuery}
                  onAdd={(next) => pickProviderInModal(next, "subscription", true)}
                  onOpen={(entry) => openProvider(entry.id)}
                  onToggleCredentialEnabled={(credentialId, enabled) =>
                    void handleToggleCredentialEnabled(credentialId, enabled)
                  }
                />

                <ProvidersSection
                  heading={t`APIs & Plans`}
                  sectionTestId="provider-section-apis"
                  hideAddRow
                  emptyMessage={t`No API keys, coding plans, custom endpoints, or local models configured yet`}
                  emptyActionLabel={t`Add`}
                  onEmptyAction={() => openAddModal("api", true)}
                  headerAction={
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={busy}
                      onClick={() => openAddModal("api", true)}
                      className="rounded-full text-label text-muted-foreground hover:text-foreground"
                    >
                      <Plus className="size-3.5" aria-hidden />
                      <span>{t`Add API`}</span>
                    </Button>
                  }
                  credentials={apiCredentials}
                  providers={allProviders}
                  name={connectionName}
                  disabled={busy}
                  externalQuery={hubQuery}
                  onAdd={(next) =>
                    pickProviderInModal(
                      next,
                      next.category === "subscription" ? "subscription" : "api",
                      true,
                    )
                  }
                  onOpen={(entry) => openProvider(entry.id)}
                  onToggleCredentialEnabled={(credentialId, enabled) =>
                    void handleToggleCredentialEnabled(credentialId, enabled)
                  }
                />

                <LoomCliProvidersSection
                  searchQuery={hubQuery}
                  externalSnapshot={cliSnapshot}
                  refreshingExternal={cliRefreshing}
                  onRefreshUpdates={() => void refreshHubCli(true)}
                  filterMode="all"
                  togglingCliId={togglingCliId}
                  onToggleCliEnabled={(providerId, enabled) =>
                    void handleToggleCliEnabled(providerId, enabled)
                  }
                  onOpenProvider={(providerId) => {
                    closeConnection("replaced");
                    setPage({ kind: "cli-provider", providerId });
                  }}
                />

                {me.isAdmin ? <DeploymentModelSettings /> : null}
              </>
            ) : (
              <LoomMediaConfigSection
                modality={hubTab}
                compactTop
                searchQuery={hubQuery}
                onReadyCountsChange={handleMediaReadyCountsChange}
                onOpenProvider={(providerId) => {
                  closeConnection("replaced");
                  setMediaDetailLabel(null);
                  setPage({ kind: "media-provider", providerId });
                }}
              />
            )}
          </>
        ) : (
          chatRoleSettings
        )
      ) : loading ? (
        <div className="grid place-items-center py-10">
          <Spinner
            className="size-5 text-muted-foreground"
            aria-label={t`Loading model catalog…`}
          />
        </div>
      ) : catalog.length ? null : (
        <p className="text-body-sm leading-[1.5] text-muted-foreground">
          <Trans>No model catalog is available.</Trans>
        </p>
      )}
    </>
  );

  const disconnectDialog = (
    <ConfirmDialog
      open={confirmDisconnect}
      onCancel={() => setConfirmDisconnect(false)}
      title={<Trans>Disconnect {disconnectName}?</Trans>}
      description={
        <>
          <Trans>This removes the connection from every space.</Trans>
          {disconnectWarning ? <> {disconnectWarning}</> : null}
        </>
      }
      confirmDisabled={pending === "disconnect" || disconnectPreviewLoading}
      onConfirm={() => {
        setConfirmDisconnect(false);
        setConnectionAt(null);
        setPage(null);
        intentRef.current = null;
        void disconnectCredential();
      }}
      confirmLabel={<Trans>Disconnect</Trans>}
    />
  );

  const [togglingModelId, setTogglingModelId] = useState<string | null>(null);
  const [diagnosticState, setDiagnosticState] = useState<{
    credentialId: string;
    busy: boolean;
    result: { ok: boolean; latencyMs?: number; message: string } | null;
  } | null>(null);
  const pageCredential =
    page && page.kind !== "media-provider" && page.kind !== "cli-provider"
      ? credentials.find((entry) => entry.id === page.credentialId)
      : undefined;
  const catalogProviderModels =
    pageCredential && pageCredential.provider !== OPENAI_COMPATIBLE_PROVIDER_ID
      ? catalog
          .filter(
            (entry) =>
              canonicalPiProviderId(entry.provider) ===
                canonicalPiProviderId(pageCredential.provider) &&
              !entry.placeholder &&
              (!entry.credentialIds || entry.credentialIds.includes(pageCredential.id)),
          )
          .filter((entry, index, list) => list.findIndex((item) => item.id === entry.id) === index)
          .map((entry) => ({
            id: entry.id,
            label: entry.label,
            isDefault: entry.id === pageCredential.modelId,
          }))
      : [];

  async function handleToggleDisabledModels(nextDisabledModelIds: string[], toggledId: string) {
    if (!pageCredential) return;
    setTogglingModelId(toggledId);
    model.setError(null);
    try {
      await rpc.models.connect({
        provider: pageCredential.provider,
        credentialId: pageCredential.id,
        ...(pageCredential.modelId ? { modelId: pageCredential.modelId } : {}),
        makeDefault: false,
        disabledModelIds: nextDisabledModelIds,
      });
      await refresh({ keepForm: true });
    } catch (err) {
      model.setError(model.connectionErrorText(err, t`Could not update model settings`));
    } finally {
      setTogglingModelId(null);
    }
  }

  async function handleTestProviderConnection() {
    if (!pageCredential) return;
    const targetId = pageCredential.id;
    setDiagnosticState({ credentialId: targetId, busy: true, result: null });
    try {
      const targetModelId = model.modelId.trim() || pageCredential.modelId;
      const result = await rpc.models.testConnection({
        provider: pageCredential.provider,
        credentialId: targetId,
        ...(model.apiKey.trim() ? { apiKey: model.apiKey.trim() } : {}),
        ...(isOpenAiCompatible && model.baseUrl.trim() ? { baseUrl: model.baseUrl.trim() } : {}),
        ...(isOpenAiCompatible ? { apiProtocol: model.apiProtocol } : {}),
        ...(targetModelId ? { modelId: targetModelId } : {}),
      });
      setDiagnosticState({ credentialId: targetId, busy: false, result });
      if (result.ok) {
        await refresh({ keepForm: true });
        invalidateModelQueries();
      }
    } catch (err) {
      setDiagnosticState({
        credentialId: targetId,
        busy: false,
        result: {
          ok: false,
          message: model.connectionErrorText(err, t`Connection check failed`),
        },
      });
    }
  }

  const canTestConnection = Boolean(
    pageCredential &&
      (pageCredential.provider === OPENAI_COMPATIBLE_PROVIDER_ID ||
        pageCredential.authKind === "api_key" ||
        model.acceptsKey),
  );
  const activeDiagnostic =
    pageCredential && diagnosticState?.credentialId === pageCredential.id ? diagnosticState : null;
  const modelRemoved =
    page?.kind === "model" &&
    pageCredential &&
    !loading &&
    !connectionServesModel(pageCredential, catalog, page.modelId);
  useEffect(() => {
    if (modelRemoved && page?.kind === "model")
      setPage({ kind: "provider", credentialId: page.credentialId });
  }, [modelRemoved, page]);
  const siblingAccounts = pageCredential
    ? credentials
        .filter((entry) => entry.provider === pageCredential.provider)
        .sort((left, right) => connectionName(left).localeCompare(connectionName(right)))
        .map((entry) => ({
          id: entry.id,
          label: connectionName(entry),
          active: entry.id === pageCredential.id,
          reconnectRequired: entry.reconnectRequired,
        }))
    : undefined;
  const addSiblingTarget =
    scope === "account" && pageCredential
      ? (allProviders.find((entry) =>
          entry.baseUrl
            ? entry.id === pageCredential.provider &&
              savedCompatibleEndpointMatches(entry.baseUrl, pageCredential.baseUrl)
            : entry.id === pageCredential.provider && !entry.baseUrl,
        ) ?? allProviders.find((entry) => entry.id === pageCredential.provider))
      : undefined;

  const hideDetailHeader = Boolean(onDetailChange);
  const resolvedProviderTitle = pageCredential
    ? connected
      ? selectedConnectionName
      : connectionName(pageCredential)
    : undefined;
  const resolvedModelTitle =
    page?.kind === "model" && pageCredential
      ? (catalogEntry(pageCredential.provider, page.modelId)?.label ?? page.modelId)
      : undefined;
  const detailKey =
    page?.kind === "cli-provider"
      ? `cli:${page.providerId}`
      : page?.kind === "media-provider"
        ? `media:${page.providerId}`
        : page && pageCredential
          ? page.kind === "provider" || modelRemoved
            ? `provider:${pageCredential.id}`
            : `model:${pageCredential.id}:${page.modelId}`
          : "";
  const detailTitle =
    page?.kind === "cli-provider"
      ? (CLI_PROVIDER_TABS.find((item) => item.id === page.providerId)?.label ?? page.providerId)
      : page?.kind === "media-provider"
        ? (() => {
            if (mediaDetailLabel) return mediaDetailLabel;
            const tab = MEDIA_PROVIDER_TABS.find(
              (item) =>
                item.id === page.providerId ||
                item.id === getBaseCustomMediaProviderId(page.providerId),
            );
            return tab ? i18n._(tab.label) : page.providerId;
          })()
        : page && pageCredential
          ? page.kind === "provider" || modelRemoved
            ? resolvedProviderTitle
            : `${connectionName(pageCredential)} / ${resolvedModelTitle}`
          : undefined;
  const detailBackRef = useRef<() => void>(() => setPage(null));
  detailBackRef.current = () => {
    if (page?.kind === "model") {
      if (page.back?.kind === "provider") {
        openProvider(page.back.credentialId);
      } else {
        setPage(page.back);
      }
      return;
    }
    if (page?.kind === "cli-provider" || page?.kind === "media-provider") {
      setPage(null);
      void refreshHubCli(false);
      void refreshHubMediaCount();
      invalidateModelQueries();
      return;
    }
    setPage(null);
  };
  useEffect(() => {
    const notify = onDetailChangeRef.current;
    if (!notify) return;
    if (!detailKey || !detailTitle) {
      notify(null);
      return;
    }
    notify({
      title: detailTitle,
      onBack: () => detailBackRef.current(),
    });
    return () => {
      onDetailChangeRef.current?.(null);
    };
  }, [detailKey, detailTitle]);

  const renderQuickSwitcher = <T extends string>(
    items: ReadonlyArray<{
      id: T;
      label: string;
      providerId?: string;
      baseUrl?: string;
      kind?: "provider" | "cli" | "media" | "video" | "music";
    }>,
    activeId: T,
    onSelect: (id: T) => void,
  ) =>
    items.length > 1 ? (
      <div
        data-testid="provider-detail-switcher"
        className="mb-5 flex items-center gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {items.map((item) => {
          const active = item.id === activeId;
          return (
            <button
              key={item.id}
              type="button"
              aria-current={active ? "page" : undefined}
              onClick={() => {
                if (!active) onSelect(item.id);
              }}
              className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-label font-medium transition-colors ${
                active
                  ? "bg-primary text-primary-foreground shadow-xs"
                  : "border border-border/60 bg-card/85 text-muted-foreground hover:bg-muted/60 hover:text-foreground dark:bg-card"
              }`}
            >
              <ProviderBrandIcon
                providerId={item.providerId ?? item.id}
                name={item.label}
                baseUrl={item.baseUrl}
                kind={item.kind ?? "provider"}
                size="sm"
              />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>
    ) : null;

  const body =
    page?.kind === "cli-provider" ? (
      <div ref={pageRef}>
        {renderQuickSwitcher(
          CLI_PROVIDER_TABS.map((item) => ({ ...item, kind: "cli" as const })),
          page.providerId,
          (nextId) => setPage({ kind: "cli-provider", providerId: nextId }),
        )}
        <LoomCliProviderDetailPage
          providerId={page.providerId}
          hideHeader={hideDetailHeader}
          onChanged={invalidateModelQueries}
          onBack={() => {
            setPage(null);
            void refreshHubCli(false);
            void refreshHubMediaCount();
            invalidateModelQueries();
            void queryClient.invalidateQueries({ queryKey: MEDIA_READY_COUNT_QUERY_KEY });
          }}
        />
      </div>
    ) : page?.kind === "media-provider" ? (
      <div ref={pageRef}>
        {renderQuickSwitcher(
          (() => {
            const baseItems = MEDIA_PROVIDER_TABS.filter(
              (item) =>
                hubTab === "chat" ||
                item.capabilities.includes(hubTab) ||
                item.id === page.providerId,
            ).map((item) => ({
              id: item.id,
              label: i18n._(item.label),
              kind:
                hubTab === "video"
                  ? ("video" as const)
                  : hubTab === "music"
                    ? ("music" as const)
                    : ("media" as const),
            }));
            if (!baseItems.some((item) => item.id === page.providerId)) {
              baseItems.push({
                id: page.providerId,
                label: detailTitle ?? page.providerId,
                kind:
                  hubTab === "video"
                    ? ("video" as const)
                    : hubTab === "music"
                      ? ("music" as const)
                      : ("media" as const),
              });
            }
            return baseItems;
          })(),
          page.providerId,
          (nextId) => {
            setMediaDetailLabel(null);
            setPage({ kind: "media-provider", providerId: nextId });
          },
        )}
        <LoomMediaProviderDetailPage
          providerId={page.providerId}
          hideHeader={hideDetailHeader}
          onLabelChange={setMediaDetailLabel}
          onOpenCliProvider={(cliId) => setPage({ kind: "cli-provider", providerId: cliId })}
          onBack={() => {
            setMediaDetailLabel(null);
            setPage(null);
            void refreshHubCli(false);
            void refreshHubMediaCount();
          }}
        />
      </div>
    ) : page && pageCredential ? (
      <div ref={pageRef}>
        {page.kind === "provider" || modelRemoved ? (
          <>
            {credentials.length > 1
              ? renderQuickSwitcher(
                  [...credentials]
                    .sort((left, right) =>
                      connectionName(left).localeCompare(connectionName(right)),
                    )
                    .map((entry) => ({
                      id: entry.id,
                      label: connectionName(entry),
                      providerId: entry.provider,
                      ...(entry.baseUrl ? { baseUrl: entry.baseUrl } : {}),
                      kind: "provider" as const,
                    })),
                  pageCredential.id,
                  (nextCredentialId) => openProvider(nextCredentialId),
                )
              : null}
            <ProviderPage
              title={resolvedProviderTitle ?? connectionName(pageCredential)}
              connection={connectionPanel}
              footer={connectionFooter}
              models={providerModels(pageCredential)}
              accounts={siblingAccounts}
              hideHeader={hideDetailHeader}
              {...(catalogProviderModels.length >= 2
                ? {
                    catalogModels: catalogProviderModels,
                    enabledModelIds: pageCredential.enabledModelIds,
                    disabledModelIds: pageCredential.disabledModelIds,
                    togglingModelId,
                    onToggleDisabledModels: (nextIds, toggledId) =>
                      void handleToggleDisabledModels(nextIds, toggledId),
                  }
                : {})}
              {...(pageCredential.provider !== OPENAI_COMPATIBLE_PROVIDER_ID
                ? {
                    modelCatalogRefresh: {
                      busy: refreshingModels,
                      onRefresh: () => void handleRefreshModelCatalog(pageCredential.provider),
                    },
                  }
                : {})}
              {...(canTestConnection
                ? {
                    connectionDiagnostic: {
                      busy: activeDiagnostic?.busy ?? false,
                      result: activeDiagnostic?.result ?? null,
                      onTest: () => void handleTestProviderConnection(),
                    },
                  }
                : {})}
              onSelectAccount={(credentialId) => openProvider(credentialId)}
              onAddAccount={
                addSiblingTarget
                  ? () =>
                      pickProviderInModal(
                        addSiblingTarget,
                        pageCredential.authKind === "oauth" ? "subscription" : "api",
                        true,
                      )
                  : undefined
              }
              onBack={() => setPage(null)}
              onOpenModel={(modelId) => openModel(pageCredential.id, modelId, page)}
            />
          </>
        ) : (
          <div data-testid="model-settings-page">
            {!hideDetailHeader ? (
              <div className="mb-6">
                <SettingsPageHeader
                  title={resolvedModelTitle ?? page.modelId}
                  subtitle={connectionName(pageCredential)}
                  onBack={() =>
                    page.back?.kind === "provider"
                      ? openProvider(page.back.credentialId)
                      : setPage(page.back)
                  }
                />
              </div>
            ) : null}
            <ModelSettingsPanel
              key={`${pageCredential.id}:${page.modelId}`}
              credential={pageCredential}
              modelId={page.modelId}
              entry={catalogEntry(pageCredential.provider, page.modelId)}
            />
          </div>
        )}
      </div>
    ) : (
      content
    );

  const addProviderDialog = (
    <AddProviderModal
      open={addModal.open}
      tab={addModal.tab}
      lockedTab={addModal.locked ? addModal.tab : null}
      picking={addModal.picking}
      selectedProvider={addModal.pickedProvider}
      selectedProviderName={selectedProviderName}
      providers={allProviders}
      credentials={accountCredentials}
      disabled={busy}
      connectionPanel={connectionPanel}
      onTabChange={(nextTab) => setAddModal((prev) => ({ ...prev, tab: nextTab }))}
      onPick={(next, authMode) => pickProviderInModal(next, authMode)}
      onBack={() => {
        closeConnection("replaced");
        setAddModal((prev) => ({ ...prev, picking: true, pickedProvider: null }));
      }}
      onClose={() => closeAddModal("left")}
    />
  );

  if (embedded) {
    return (
      <div data-testid="model-settings">
        {body}
        {addProviderDialog}
        {disconnectDialog}
      </div>
    );
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) handleClose();
      }}
    >
      <DialogContent showCloseButton={false} size="2xl" className="bg-card">
        <DialogHeader className="flex-row items-start justify-between px-6 pt-6 sm:px-8 sm:pt-7">
          <DialogTitle className="text-heading2 font-medium text-foreground">
            <Trans>Models</Trans>
          </DialogTitle>
          <DialogClose
            render={<Button variant="ghost" size="icon-sm" aria-label={t`Close model settings`} />}
          >
            <X />
          </DialogClose>
        </DialogHeader>
        <div className="rk-scroll min-h-0 flex-1 overflow-y-auto px-6 py-6 sm:px-8">
          <div className="max-w-[600px]">
            {body}
            {addProviderDialog}
            {disconnectDialog}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
