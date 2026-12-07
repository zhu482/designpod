import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { OPENAI_COMPATIBLE_PROVIDER_ID } from "@opendesignbot/contracts";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  ListSearchInput,
} from "@opendesignbot/ui-web";
import { ArrowLeft, ChevronRight, Plug, Search, X } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useMemo, useState } from "react";
import { ProviderBrandIcon } from "../../components/models/ProviderBrandIcon";
import type { ModelCredential } from "../../lib/models/model-auth";
import { LocalModelDiscoverySection } from "./LocalModelDiscoverySection";
import type { ConnectableProvider } from "./role-model-picker";

export type AddProviderTab = "subscription" | "api";
type ApiFilter = "all" | "coding-plan" | "domestic" | "global" | "local";

const SUBSCRIPTION_META: Record<
  string,
  { title: ReturnType<typeof msg>; subtitle: ReturnType<typeof msg> }
> = {
  "openai-codex": {
    title: msg`ChatGPT Subscription`,
    subtitle: msg`Authorize Plus / Pro account in browser, no key needed`,
  },
  anthropic: {
    title: msg`Claude Subscription`,
    subtitle: msg`Use Claude Pro / Max quota directly`,
  },
  "kimi-coding": {
    title: msg`Kimi Code Subscription`,
    subtitle: msg`Authorize Kimi Code coding plan quota`,
  },
  "minimax-cn": {
    title: msg`MiniMax CN Subscription`,
    subtitle: msg`Authorize MiniMax China Coding plan`,
  },
  openrouter: {
    title: msg`OpenRouter One-Click Auth`,
    subtitle: msg`Connect 400+ models with one account via OAuth`,
  },
  "github-copilot": {
    title: msg`GitHub Copilot`,
    subtitle: msg`Reuse your GitHub Copilot subscription quota`,
  },
  xai: {
    title: msg`SuperGrok / X Subscription`,
    subtitle: msg`Authorize SuperGrok or X Premium account`,
  },
  minimax: {
    title: msg`MiniMax Global Subscription`,
    subtitle: msg`Authorize MiniMax Global Coding plan`,
  },
  meta: {
    title: msg`Meta Muse Subscription`,
    subtitle: msg`Authorize Meta model subscription account`,
  },
  radius: {
    title: msg`Radius`,
    subtitle: msg`Authorize Radius gateway subscription account`,
  },
};

const SUBSCRIPTION_PRIORITY = Object.keys(SUBSCRIPTION_META);

const DOMESTIC_PROVIDER_IDS = new Set([
  "deepseek",
  "moonshotai-cn",
  "minimax-cn",
  "kimi-coding",
  "zai-coding-cn",
  "qwen-token-plan-cn",
  "qwen-token-plan-individual-cn",
  "xiaomi",
  "xiaomi-token-plan-cn",
  "ant-ling",
]);

const DOMESTIC_PRESET_URL_MATCH =
  /volces\.com|dashscope\.aliyuncs|bigmodel\.cn|moonshot\.cn|kimi\.com|minimaxi\.com|siliconflow\.cn|baidubce\.com|stepfun\.com|xiaomimimo\.com|maas\.qianwen/i;

const OAUTH_ONLY_PROVIDER_IDS = new Set(["openai-codex", "github-copilot"]);

const API_FILTER_CHIPS: ReadonlyArray<{ id: ApiFilter; label: ReturnType<typeof msg> }> = [
  { id: "all", label: msg`All` },
  { id: "coding-plan", label: msg`Coding Plans` },
  { id: "domestic", label: msg`China Official` },
  { id: "global", label: msg`Global Official` },
  { id: "local", label: msg`Local Servers` },
];

function isCustomApiProvider(provider: ConnectableProvider): boolean {
  return provider.id === OPENAI_COMPATIBLE_PROVIDER_ID && !provider.baseUrl;
}

function isDomesticProvider(provider: ConnectableProvider): boolean {
  if (DOMESTIC_PROVIDER_IDS.has(provider.id)) return true;
  if (provider.baseUrl && DOMESTIC_PRESET_URL_MATCH.test(provider.baseUrl)) return true;
  return (provider.keywords ?? []).some((kw) =>
    /国内|volc|aliyun|zhipu|kimi|minimax|siliconflow|baidu|stepfun|xiaomi/i.test(kw),
  );
}

function matchesApiFilter(provider: ConnectableProvider, filter: ApiFilter): boolean {
  if (filter === "all") return true;
  if (filter === "coding-plan") return provider.category === "coding-plan";
  if (filter === "local") return provider.category === "local";
  if (filter === "domestic") return provider.category !== "local" && isDomesticProvider(provider);
  return provider.category !== "local" && !isDomesticProvider(provider);
}

export function AddProviderModal({
  open,
  tab,
  lockedTab = null,
  picking,
  selectedProvider,
  selectedProviderName,
  providers,
  credentials,
  disabled,
  connectionPanel,
  onTabChange,
  onPick,
  onBack,
  onClose,
}: {
  open: boolean;
  tab: AddProviderTab;
  lockedTab?: AddProviderTab | null;
  picking: boolean;
  selectedProvider?: ConnectableProvider | null;
  selectedProviderName: string;
  providers: ConnectableProvider[];
  credentials: ModelCredential[];
  disabled?: boolean;
  connectionPanel: ReactNode;
  onTabChange: (tab: AddProviderTab) => void;
  onPick: (provider: ConnectableProvider, authMode: AddProviderTab) => void;
  onBack: () => void;
  onClose: () => void;
}) {
  const { t, i18n } = useLingui();
  const [apiQuery, setApiQuery] = useState("");
  const [apiFilter, setApiFilter] = useState<ApiFilter>("all");

  useEffect(() => {
    if (!open) {
      setApiQuery("");
      setApiFilter("all");
    }
  }, [open]);

  const isGenericCustomApi = Boolean(selectedProvider && isCustomApiProvider(selectedProvider));

  const connectedByProvider = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of credentials) {
      counts.set(entry.provider, (counts.get(entry.provider) ?? 0) + 1);
    }
    return counts;
  }, [credentials]);

  const subscriptionOptions = useMemo(() => {
    const list = providers.filter((item) => item.category === "subscription");
    return [...list].sort((left, right) => {
      const a = SUBSCRIPTION_PRIORITY.indexOf(left.id);
      const b = SUBSCRIPTION_PRIORITY.indexOf(right.id);
      if (a !== -1 || b !== -1) {
        return (a === -1 ? 999 : a) - (b === -1 ? 999 : b);
      }
      return left.name.localeCompare(right.name);
    });
  }, [providers]);

  const customApiOption = useMemo(() => providers.find(isCustomApiProvider) ?? null, [providers]);

  const apiOptions = useMemo(() => {
    const needle = apiQuery.trim().toLowerCase();
    return providers.filter((item) => {
      if (isCustomApiProvider(item)) return false;
      if (OAUTH_ONLY_PROVIDER_IDS.has(item.id)) return false;
      if (!matchesApiFilter(item, apiFilter)) return false;
      if (!needle) return true;
      const haystack = [item.name, item.id, item.badge, ...(item.keywords ?? [])]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(needle);
    });
  }, [apiFilter, apiQuery, providers]);

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        size="md"
        data-testid="add-provider-modal"
        className={`${
          picking ? "w-[700px]" : "w-[540px]"
        } max-w-[calc(100%-2rem)] rounded-3xl border border-border/60 bg-card shadow-[0_14px_36px_rgba(20,21,24,0.12)] dark:shadow-none`}
      >
        <DialogHeader className="flex-row items-center justify-between gap-3 border-b border-border/50 px-6 py-4">
          <div className="flex min-w-0 items-center gap-2.5">
            {!picking ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-testid="add-provider-back"
                onClick={onBack}
                className="-ms-2 rounded-full px-2.5 text-muted-foreground hover:text-foreground"
              >
                <ArrowLeft className="size-4" />
                <span>{t`Back`}</span>
              </Button>
            ) : null}
            {!picking && selectedProvider && !isGenericCustomApi ? (
              <ProviderBrandIcon
                providerId={selectedProvider.id}
                name={selectedProviderName}
                baseUrl={selectedProvider.baseUrl}
                kind="provider"
                size="sm"
              />
            ) : null}
            <div className="flex min-w-0 items-center gap-2">
              <DialogTitle
                className={`truncate font-semibold tracking-[-0.01em] text-foreground ${
                  !picking && isGenericCustomApi ? "text-body-lg" : "text-[16px]"
                }`}
              >
                {picking
                  ? lockedTab === "subscription"
                    ? t`Add official subscription`
                    : lockedTab === "api"
                      ? t`Add API & Plans`
                      : t`Add provider`
                  : isGenericCustomApi
                    ? t`OpenAI / Anthropic Compatible`
                    : t`Connect ${selectedProviderName}`}
              </DialogTitle>
              <DialogDescription className="sr-only">
                {picking
                  ? t`Authorize an official subscription or add an API key, coding plan, or compatible endpoint.`
                  : isGenericCustomApi
                    ? t`Enter compatible Base URL, protocol, and model ID to connect`
                    : t`Configure and connect ${selectedProviderName}`}
              </DialogDescription>
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t`Close add provider dialog`}
            onClick={onClose}
          >
            <X />
          </Button>
        </DialogHeader>

        <div className="rk-scroll max-h-[76vh] overflow-y-auto px-6 py-5">
          {picking ? (
            <>
              {!lockedTab ? (
                <div
                  role="tablist"
                  aria-label={t`Connection methods`}
                  data-testid="add-provider-tabs"
                  className="mb-4 inline-flex items-center gap-0.5 rounded-full bg-muted p-0.5"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tab === "subscription"}
                    data-testid="add-provider-tab-subscription"
                    onClick={() => onTabChange("subscription")}
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full px-4 py-1.5 text-label font-medium transition-colors duration-120 ${
                      tab === "subscription"
                        ? "bg-primary text-primary-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <span>{t`Subscriptions`}</span>
                    {subscriptionOptions.length > 0 ? (
                      <span
                        className={`font-mono text-caption tabular-nums ${
                          tab === "subscription" ? "opacity-80" : "text-muted-foreground"
                        }`}
                      >
                        {subscriptionOptions.length}
                      </span>
                    ) : null}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tab === "api"}
                    data-testid="add-provider-tab-api"
                    onClick={() => onTabChange("api")}
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full px-4 py-1.5 text-label font-medium transition-colors duration-120 ${
                      tab === "api"
                        ? "bg-primary text-primary-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <span>{t`API / Plans`}</span>
                  </button>
                </div>
              ) : null}

              {tab === "subscription" ? (
                <div className="space-y-3" data-testid="add-provider-subscription-list">
                  <p className="text-label leading-[18px] text-muted-foreground">
                    {t`Connect your existing official subscription directly with no platform markup. Local CLI tools are auto-scanned on the main page.`}
                  </p>
                  {subscriptionOptions.length === 0 ? (
                    <div className="rounded-2xl border border-border/60 bg-muted/30 px-4 py-6 text-center text-body-sm text-muted-foreground">
                      {t`No authorizable subscription providers are currently enabled in this catalog.`}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      {subscriptionOptions.map((item) => {
                        const meta = SUBSCRIPTION_META[item.id];
                        const title = meta ? i18n._(meta.title) : item.name;
                        const subtitle = meta
                          ? i18n._(meta.subtitle)
                          : t`Authorize your ${item.name} account`;
                        const connectedCount = connectedByProvider.get(item.id) ?? 0;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            disabled={disabled}
                            data-testid={`add-provider-option-${item.id}`}
                            onClick={() => onPick(item, "subscription")}
                            className="group flex items-center gap-3 rounded-2xl border border-border/60 bg-background/60 px-4 py-3 text-start transition-colors hover:border-foreground/30 hover:bg-accent/50 disabled:opacity-50"
                          >
                            <ProviderBrandIcon providerId={item.id} name={title} kind="provider" />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <span className="truncate text-body-sm font-semibold text-foreground">
                                  {title}
                                </span>
                                {connectedCount > 0 ? (
                                  <span className="shrink-0 rounded-full bg-success/10 px-2 py-0.5 text-caption font-medium text-success">
                                    {t`${connectedCount} connected`}
                                  </span>
                                ) : null}
                              </div>
                              <p className="mt-0.5 truncate text-label text-muted-foreground">
                                {subtitle}
                              </p>
                            </div>
                            <ChevronRight
                              className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                              aria-hidden
                            />
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-3.5" data-testid="add-provider-api-list">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div
                      className="flex flex-wrap items-center gap-1.5"
                      data-testid="add-provider-api-filters"
                    >
                      {API_FILTER_CHIPS.map((chip) => {
                        const active = apiFilter === chip.id;
                        return (
                          <button
                            key={chip.id}
                            type="button"
                            data-testid={`add-provider-filter-${chip.id}`}
                            onClick={() => setApiFilter(chip.id)}
                            className={`rounded-full px-3 py-1 text-label font-medium transition-colors duration-120 ${
                              active
                                ? "bg-primary text-primary-foreground"
                                : "border border-border/60 bg-background/60 text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            {i18n._(chip.label)}
                          </button>
                        );
                      })}
                    </div>

                    {customApiOption ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={disabled}
                        data-testid="add-provider-option-custom-api"
                        onClick={() => onPick(customApiOption, "api")}
                        className="h-7 shrink-0 rounded-full border-border/70 bg-background/80 px-3 text-label font-medium text-foreground hover:border-foreground/35 hover:bg-accent"
                      >
                        <Plug className="size-3.5 text-muted-foreground" aria-hidden />
                        <span>{t`Custom API`}</span>
                      </Button>
                    ) : null}
                  </div>

                  {apiFilter === "local" ? (
                    <LocalModelDiscoverySection
                      mode="tab"
                      disabled={disabled}
                      onConnectServer={(server) =>
                        onPick(
                          {
                            id: OPENAI_COMPATIBLE_PROVIDER_ID,
                            name: server.name,
                            baseUrl: server.baseUrl,
                            category: "local",
                          },
                          "api",
                        )
                      }
                    />
                  ) : (
                    <>
                      <ListSearchInput
                        query={apiQuery}
                        setQuery={setApiQuery}
                        data-testid="add-provider-api-search"
                        label={t`Search API providers or plans`}
                        placeholder={t`Search coding plans, official APIs, or relay gateways…`}
                        shape="pill"
                        size="default"
                        surface="card"
                      />

                      {apiOptions.length === 0 ? (
                        <div className="rounded-2xl border border-border/60 bg-muted/30 px-4 py-6 text-center text-body-sm text-muted-foreground">
                          {t`No matching API providers. Try another keyword or click Custom API in the top right.`}
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          {apiOptions.map((item) => {
                            const connectedCount = item.baseUrl
                              ? 0
                              : (connectedByProvider.get(item.id) ?? 0);
                            const labelBadge =
                              item.badge &&
                              item.badge !== "订阅" &&
                              item.badge !== "一键登录" &&
                              item.badge !== "Subscription" &&
                              item.badge !== "One-click login"
                                ? item.badge
                                : item.category === "coding-plan"
                                  ? t`Plan`
                                  : item.category === "local"
                                    ? t`Local`
                                    : undefined;
                            return (
                              <button
                                key={`${item.id}:${item.baseUrl ?? ""}`}
                                type="button"
                                disabled={disabled}
                                data-testid={`add-provider-option-${item.id}${
                                  item.baseUrl ? `:preset` : ""
                                }`}
                                onClick={() => onPick(item, "api")}
                                className="group flex items-center gap-2.5 rounded-2xl border border-border/60 bg-background/60 px-3.5 py-2.5 text-start transition-colors hover:border-foreground/30 hover:bg-accent/50 disabled:opacity-50"
                              >
                                <ProviderBrandIcon
                                  providerId={item.id}
                                  name={item.name}
                                  baseUrl={item.baseUrl}
                                  kind="provider"
                                  size="sm"
                                />
                                <span className="min-w-0 flex-1 truncate text-body-sm font-medium text-foreground">
                                  {item.name}
                                </span>
                                {connectedCount > 0 ? (
                                  <span className="shrink-0 rounded-full bg-success/10 px-2 py-0.5 text-caption font-medium text-success">
                                    {t`${connectedCount} connected`}
                                  </span>
                                ) : labelBadge ? (
                                  <span className="shrink-0 rounded-full bg-secondary/85 px-2 py-0.5 text-caption text-muted-foreground">
                                    {labelBadge}
                                  </span>
                                ) : null}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </>
          ) : (
            <div data-testid="add-provider-form">{connectionPanel}</div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
