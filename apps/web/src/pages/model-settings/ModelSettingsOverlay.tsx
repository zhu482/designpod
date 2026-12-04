import { Trans, useLingui } from "@lingui/react/macro";
import type {
  LoomCliCatalogSnapshot,
  LoomCliProviderId,
  LoomMediaProviderId,
} from "@loom/contracts/ipc";
import type { ModelSignInCancelReason, SettingsScope } from "@opendesignbot/contracts";
import {
  canonicalPiProviderId,
  modelConnectionNames,
  modelRoleChoiceKey,
  OPENAI_COMPATIBLE_PROVIDER_ID,
  savedCompatibleEndpointMatches,
} from "@opendesignbot/contracts";
import {
  catalogEntryFor,
  connectionModels,
  connectionServesModel,
  isFirstModelConnection,
  popularModelProvidersFirst,
} from "@opendesignbot/core";
import { localizeModelEntry } from "@opendesignbot/i18n/model-provider";
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DropdownMenuItem,
  Spinner,
} from "@opendesignbot/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Search, Unplug, X } from "lucide-react";
import type { ReactNode } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { ProviderBrandIcon } from "../../components/models/ProviderBrandIcon";
import { SettingsPageHeader } from "../../components/settings/SettingsPageHeader";
import { loomCliProvidersApi, loomMediaApi } from "../../lib/loom/loom-api-client";
import type { ModelCredential } from "../../lib/models/model-auth";
import { useSpaceQueries } from "../../lib/query/query";
import { useSpaceRpc } from "../../lib/query/space-rpc";
import { CompatibleModelFields } from "./compatible-model-fields";
import { CompatibleKeyInput, ConnectionControls } from "./connection-controls";
import { DeploymentModelSettings } from "./deployment-model-settings";
import { LocalModelDiscoverySection } from "./LocalModelDiscoverySection";
import { LoomCliProviderDetailPage } from "./LoomCliProviderDetailPage";
import { LoomCliProvidersSection } from "./LoomCliProvidersSection";
import { LoomMediaConfigSection } from "./LoomMediaConfigSection";
import {
  LoomMediaProviderDetailPage,
  resolveMediaProviderStatus,
} from "./LoomMediaProviderDetailPage";
import type { ModelRoleConnectIntent } from "./ModelRoleSettings";
import { ModelRoleSettings, useModelRole } from "./ModelRoleSettings";
import { MediaModelSettings } from "./media-model-settings";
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
  { id: "grok", label: "Grok CLI" },
  { id: "gemini-cli", label: "Gemini CLI" },
  { id: "opencode", label: "OpenCode" },
  { id: "antigravity", label: "Antigravity" },
  { id: "kimi", label: "Kimi CLI" },
  { id: "hermes", label: "Hermes CLI" },
  { id: "deepseek-cli", label: "DeepSeek CLI" },
  { id: "devin", label: "Devin CLI" },
  { id: "pi", label: "Pi Agent" },
  { id: "trae-cli", label: "Trae CLI" },
];

const MEDIA_PROVIDER_TABS: ReadonlyArray<{ id: LoomMediaProviderId; label: string }> = [
  { id: "codex", label: "Codex CLI" },
  { id: "grok-cli", label: "Grok CLI" },
  { id: "volcengine", label: "火山方舟" },
  { id: "nanobanana", label: "Gemini 生图" },
  { id: "openrouter", label: "OpenRouter" },
  { id: "openai", label: "OpenAI" },
  { id: "grok", label: "xAI Grok" },
  { id: "minimax", label: "MiniMax" },
  { id: "custom-image", label: "自定义生图" },
  { id: "midjourney", label: "Midjourney" },
];

const STATIC_LOCAL_CLI_ADAPTER_IDS = new Set([
  "claude-code",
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
  "zai-global": ["zai"],
  "zhipu-coding": ["zai-coding-cn"],
  "qwen-token-cn": ["qwen-token-plan-cn", "qwen-token-plan-individual-cn"],
  "qwen-token-global": ["qwen-token-plan", "qwen-token-plan-individual"],
  "xiaomi-mimo-token": ["xiaomi-token-plan-cn"],
  "nvidia-nim": ["nvidia"],
  "together-ai": ["together"],
  "fireworks-ai": ["fireworks"],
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
  const { t } = useLingui();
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
  const [hubTab, setHubTab] = useState<"chat" | "media">("chat");
  const [hubQuery, setHubQuery] = useState("");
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
        return modelsRes.providers.filter(
          (spec) => resolveMediaProviderStatus(spec, configRes).ready,
        ).length;
      } catch {
        return null;
      }
    },
  });
  const mediaReadyCount = mediaReadyQuery.data ?? null;

  const handleMediaReadyCountChange = useCallback(
    (count: number) => {
      queryClient.setQueryData(MEDIA_READY_COUNT_QUERY_KEY, count);
    },
    [queryClient],
  );

  const accountCredentials = credentials.filter((entry) => !entry.id.startsWith("cli:"));
  const readyCliProviders = cliSnapshot
    ? cliSnapshot.providers.filter((item) => item.installed && item.loggedIn)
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
      const ready = modelsRes.providers.filter(
        (spec) => resolveMediaProviderStatus(spec, configRes).ready,
      ).length;
      queryClient.setQueryData(MEDIA_READY_COUNT_QUERY_KEY, ready);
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
          if (group.id === "openai-codex" || group.id === "github-copilot") {
            return { id: group.id, name: group.name, badge: "订阅" };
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
            return [
              {
                id: OPENAI_COMPATIBLE_PROVIDER_ID,
                name: preset.name,
                baseUrl: preset.baseUrl,
                ...(preset.category ? { category: preset.category } : {}),
                ...(preset.badge ? { badge: preset.badge } : {}),
                ...(preset.keywords ? { keywords: preset.keywords } : {}),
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
      } catch (err) {
        model.setError(err instanceof Error ? err.message : "更新 CLI 启用状态失败");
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
      } catch (err) {
        model.setError(err instanceof Error ? err.message : "更新服务商启用状态失败");
      } finally {
        setTogglingCredentialId(null);
      }
    },
    [invalidateModelQueries, model, queries.models.credentials, queryClient],
  );
  const approvalMode = useQuery(
    queries.autoReview.get.queryOptions({ input: scope === "account" ? { scope } : {} }),
  ).data?.mode;
  // Screen work runs on the main model unless it cannot read images, so the computer-use
  // list shows only then, once one is chosen, or when asked for from the main model's menu.
  const [computerOpened, setComputerOpened] = useState(false);
  const mainRole = useModelRole(me, scope, "main");
  const firstConnection = isFirstModelConnection(scope, me?.needsModel, credentials.length);
  const computerRole = useModelRole(me, scope, "computer");
  const mainChoice = mainRole?.primary ?? mainRole?.deploymentPrimary ?? null;
  // The server answers as runs do. A model it could not check may not see, so the list shows.
  const mainSeesImages = !mainChoice || mainRole?.seesImages === true;
  const showComputer =
    computerOpened ||
    !mainSeesImages ||
    Boolean(computerRole?.primary || computerRole?.backups.length);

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
        <Button
          type="button"
          variant="secondary"
          className="mt-3"
          size="sm"
          disabled={busy || !model.openAiCompatibleReady}
          onClick={() => void connectKey()}
        >
          {pending === "connect" ? <Trans>Saving…</Trans> : <Trans>Save</Trans>}
        </Button>
      </>
    ) : credential ? (
      <>
        <ConnectionControls {...model} />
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
        <ConnectionControls {...model} />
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
          primaryMenuItems={
            showComputer ? null : (
              <DropdownMenuItem onClick={() => setComputerOpened(true)}>
                <Trans>Computer-use model…</Trans>
              </DropdownMenuItem>
            )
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
            panel={connectionAt === "approval" ? panelFor(true) : null}
          />
        ) : null}
        {!firstConnection && showComputer ? (
          <ModelRoleSettings
            userId={me.userId}
            spaceId={me.spaceId}
            scope={scope}
            credentials={credentials}
            modelRole="computer"
            title={t`Computer-use model`}
            defaultLabel={
              mainSeesImages ? t`Same as main model` : t`Choose a model that can see the screen`
            }
            providers={providers}
            providerLabel={providerLabel}
            onConnect={(next, intent) => openConnection(next, intent, null, "computer")}
            onManage={(_id, credentialId) => openProvider(credentialId)}
            onManageModel={(choice) => openModel(choice.credentialId, choice.modelId, null)}
            panel={connectionAt === "computer" ? panelFor(true) : null}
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
        scope === "account" && !firstConnection ? (
          <>
            <div
              role="tablist"
              aria-label="模型与服务商分类"
              data-testid="provider-hub-tabs"
              className="mb-3 inline-flex items-center gap-1 rounded-full border border-border/60 bg-card p-1 shadow-[0_2px_8px_rgba(20,21,24,0.03)] dark:shadow-none"
            >
              <button
                type="button"
                role="tab"
                aria-selected={hubTab === "chat"}
                data-testid="provider-hub-tab-chat"
                onClick={() => setHubTab("chat")}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-medium transition-colors duration-120 ${
                  hubTab === "chat"
                    ? "bg-primary text-primary-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <span>对话服务商</span>
                {chatReadyCount > 0 ? (
                  <span
                    className={`font-mono text-[12px] tabular-nums ${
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
                aria-selected={hubTab === "media"}
                data-testid="provider-hub-tab-media"
                onClick={() => setHubTab("media")}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-medium transition-colors duration-120 ${
                  hubTab === "media"
                    ? "bg-primary text-primary-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <span>生图与视频</span>
                {mediaReadyCount !== null && mediaReadyCount > 0 ? (
                  <span
                    className={`font-mono text-[12px] tabular-nums ${
                      hubTab === "media" ? "opacity-80" : "text-muted-foreground"
                    }`}
                  >
                    {mediaReadyCount}
                  </span>
                ) : null}
              </button>
            </div>

            <div className="relative mb-6" data-testid="provider-hub-search">
              <Search
                className="pointer-events-none absolute top-1/2 start-3.5 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <input
                type="search"
                value={hubQuery}
                onChange={(event) => setHubQuery(event.target.value)}
                aria-label={t`Search providers`}
                placeholder={
                  hubTab === "chat" ? "搜索对话服务商、订阅或 CLI..." : "搜索生图或视频创作引擎..."
                }
                autoComplete="off"
                className="w-full rounded-full border border-border/60 bg-card py-2 ps-10 pe-4 text-[12px] text-foreground shadow-[0_2px_8px_rgba(20,21,24,0.03)] placeholder:text-muted-foreground focus:border-primary focus:outline-none dark:shadow-none"
              />
            </div>

            {hubTab === "chat" ? (
              <>
                {chatRoleSettings}
                <ProvidersSection
                  heading="已连接服务商与工具"
                  credentials={accountCredentials}
                  readyCliProviders={readyCliProviders}
                  togglingCliId={togglingCliId}
                  togglingCredentialId={togglingCredentialId}
                  providers={allProviders}
                  name={connectionName}
                  disabled={busy}
                  externalQuery={hubQuery}
                  onAdd={(next) => openConnection(next, null, null, "providers:add")}
                  onOpen={(entry) => openProvider(entry.id)}
                  onOpenCliProvider={(providerId) => {
                    closeConnection("replaced");
                    setPage({ kind: "cli-provider", providerId });
                  }}
                  onToggleCliEnabled={(providerId, enabled) =>
                    void handleToggleCliEnabled(providerId, enabled)
                  }
                  onToggleCredentialEnabled={(credentialId, enabled) =>
                    void handleToggleCredentialEnabled(credentialId, enabled)
                  }
                  panel={connectionAt === "providers:add" ? panelFor(true) : null}
                />
                <LoomCliProvidersSection
                  searchQuery={hubQuery}
                  externalSnapshot={cliSnapshot}
                  refreshingExternal={cliRefreshing}
                  onRefreshUpdates={() => void refreshHubCli(true)}
                  filterMode="other-only"
                  togglingCliId={togglingCliId}
                  onToggleCliEnabled={(providerId, enabled) =>
                    void handleToggleCliEnabled(providerId, enabled)
                  }
                  onOpenProvider={(providerId) => {
                    closeConnection("replaced");
                    setPage({ kind: "cli-provider", providerId });
                  }}
                />
                <LocalModelDiscoverySection
                  disabled={busy}
                  onConnectServer={(server) =>
                    openConnection(
                      {
                        id: OPENAI_COMPATIBLE_PROVIDER_ID,
                        name: server.name,
                        baseUrl: server.baseUrl,
                        category: "local",
                      },
                      null,
                      null,
                      "providers:add",
                    )
                  }
                />
                {me.isAdmin ? <DeploymentModelSettings /> : null}
              </>
            ) : (
              <>
                <LoomMediaConfigSection
                  compactTop
                  searchQuery={hubQuery}
                  onReadyCountChange={handleMediaReadyCountChange}
                  onOpenProvider={(providerId) => {
                    closeConnection("replaced");
                    setPage({ kind: "media-provider", providerId });
                  }}
                />
                <MediaModelSettings
                  userId={me.userId}
                  spaceId={me.spaceId}
                  scope={scope}
                  connectionIds={credentials.map((credential) => credential.id)}
                />
              </>
            )}
          </>
        ) : (
          <>
            {chatRoleSettings}
            {firstConnection ? null : (
              <>
                <MediaModelSettings
                  userId={me.userId}
                  spaceId={me.spaceId}
                  scope={scope}
                  connectionIds={credentials.map((credential) => credential.id)}
                />
                <LoomMediaConfigSection
                  onOpenProvider={(providerId) => {
                    closeConnection("replaced");
                    setPage({ kind: "media-provider", providerId });
                  }}
                />
              </>
            )}
          </>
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
  const rpc = useSpaceRpc();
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

  async function handleToggleModelVisibility(nextEnabledModelIds: string[], toggledId: string) {
    if (!pageCredential) return;
    setTogglingModelId(toggledId);
    model.setError(null);
    try {
      await rpc.models.connect({
        provider: pageCredential.provider,
        credentialId: pageCredential.id,
        ...(pageCredential.modelId ? { modelId: pageCredential.modelId } : {}),
        makeDefault: false,
        enabledModelIds: nextEnabledModelIds,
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
    } catch (err) {
      setDiagnosticState({
        credentialId: targetId,
        busy: false,
        result: {
          ok: false,
          message: model.connectionErrorText(err, "连接检测失败"),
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
        ? (MEDIA_PROVIDER_TABS.find((item) => item.id === page.providerId)?.label ??
          page.providerId)
        : page && pageCredential
          ? page.kind === "provider" || modelRemoved
            ? resolvedProviderTitle
            : `${connectionName(pageCredential)} › ${resolvedModelTitle}`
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
      kind?: "provider" | "cli" | "media";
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
              className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-medium transition-colors ${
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
          }}
        />
      </div>
    ) : page?.kind === "media-provider" ? (
      <div ref={pageRef}>
        {renderQuickSwitcher(
          MEDIA_PROVIDER_TABS.map((item) => ({ ...item, kind: "media" as const })),
          page.providerId,
          (nextId) => setPage({ kind: "media-provider", providerId: nextId }),
        )}
        <LoomMediaProviderDetailPage
          providerId={page.providerId}
          hideHeader={hideDetailHeader}
          onOpenCliProvider={(cliId) => setPage({ kind: "cli-provider", providerId: cliId })}
          onBack={() => {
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
                    togglingModelId,
                    onToggleModelVisibility: (nextIds, toggledId) =>
                      void handleToggleModelVisibility(nextIds, toggledId),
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
                  ? () => openConnection(addSiblingTarget, null, null, "providers:add")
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

  if (embedded) {
    return (
      <div data-testid="model-settings">
        {body}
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
            {disconnectDialog}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
