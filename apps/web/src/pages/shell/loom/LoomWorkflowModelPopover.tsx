import type { ChatModelChoice, ConnectedModelChoice, ModelMark } from "@designpod/core";
import {
  chatModelChoices,
  collapseOlderModels,
  groupModelChoices,
  modelChoiceSearchText,
  modelMark,
} from "@designpod/core";
import { ListSearchInput } from "@designpod/ui-web";
import { useLingui } from "@lingui/react/macro";
import { Check, ChevronDown } from "lucide-react";
import { useMemo, useState } from "react";
import { ModelMarkIcon } from "../../../components/models/ModelMarkIcon";

function sectionMark(models: readonly ChatModelChoice[]): ModelMark | undefined {
  const first = models[0] ? modelMark(models[0]) : undefined;
  return first && models.every((model) => modelMark(model) === first) ? first : undefined;
}

function shortProviderLabel(heading: string): string {
  const trimmed = heading.replace(/\s*\([^)]*\)\s*$/, "").trim();
  return trimmed || heading;
}

export function resolveWorkflowModelDisplay(
  connectedModels: readonly ConnectedModelChoice[],
  rawModelKey: string,
  options?: {
    defaultModelKey?: string | undefined;
    modelsLoaded?: boolean | undefined;
  },
): {
  label: string;
  mark: ModelMark | undefined;
  isDefault: boolean;
  fellBackFromDeleted: boolean;
} {
  const trimmed = rawModelKey.trim();
  const defaultKey = options?.defaultModelKey?.trim() ?? "";
  const modelsLoaded = options?.modelsLoaded ?? connectedModels.length > 0;
  const choices = chatModelChoices(connectedModels, defaultKey);

  const resolveDefault = (fellBackFromDeleted: boolean) => {
    const defaultMatch = defaultKey
      ? choices.find((c) => c.key === defaultKey || c.modelId === defaultKey)
      : undefined;
    if (defaultMatch) {
      return {
        label:
          defaultMatch.title ??
          defaultMatch.modelLabel ??
          defaultMatch.modelId ??
          defaultMatch.label,
        mark: modelMark(defaultMatch),
        isDefault: true,
        fellBackFromDeleted,
      };
    }
    return {
      label: "",
      mark: undefined,
      isDefault: true,
      fellBackFromDeleted,
    };
  };

  if (!trimmed) {
    return resolveDefault(false);
  }
  const matched = choices.find((c) => c.key === trimmed || c.modelId === trimmed);
  if (matched) {
    return {
      label: matched.title ?? matched.modelLabel ?? matched.modelId ?? matched.label,
      mark: modelMark(matched),
      isDefault: false,
      fellBackFromDeleted: false,
    };
  }
  // If connected models have loaded and the card's previously remembered model no longer exists
  // (e.g. provider key removed or local CLI uninstalled), fall back cleanly to the current default.
  if (modelsLoaded) {
    return resolveDefault(true);
  }
  return {
    label: trimmed.includes("::") ? trimmed.split("::").slice(1).join("::") : trimmed,
    mark: undefined,
    isDefault: false,
    fellBackFromDeleted: false,
  };
}

export interface LoomWorkflowModelPopoverProps {
  connectedModels: readonly ConnectedModelChoice[];
  defaultModelKey?: string | undefined;
  modelsLoaded?: boolean | undefined;
  value: string;
  onSelect: (key: string) => void;
  ariaLabel?: string;
  className?: string;
}

export function LoomWorkflowModelPopover({
  connectedModels,
  defaultModelKey = "",
  modelsLoaded = true,
  value,
  onSelect,
  ariaLabel,
  className = "",
}: LoomWorkflowModelPopoverProps) {
  const { t } = useLingui();
  const resolvedAriaLabel = ariaLabel ?? t`Select model`;
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [activeProviderKey, setActiveProviderKey] = useState<string>("__auto__");

  const allChoices = useMemo(() => chatModelChoices(connectedModels, ""), [connectedModels]);

  const allProviderSections = useMemo(() => groupModelChoices(allChoices, ""), [allChoices]);

  const visibleChoices = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allChoices;
    return allChoices.filter((c) =>
      modelChoiceSearchText(c).filter(Boolean).join(" ").toLowerCase().includes(q),
    );
  }, [allChoices, query]);

  const sections = useMemo(
    () => collapseOlderModels(groupModelChoices(visibleChoices, ""), value, expanded),
    [visibleChoices, value, expanded],
  );

  const resolvedProviderKey = useMemo(() => {
    if (query.trim() || allProviderSections.length === 0) return null;
    if (
      activeProviderKey !== "__auto__" &&
      allProviderSections.some((s) => s.key === activeProviderKey)
    ) {
      return activeProviderKey;
    }
    const owning = allProviderSections.find((s) =>
      s.data.some((c) => c.key === value || c.modelId === value),
    );
    return owning?.key ?? allProviderSections[0]?.key ?? null;
  }, [activeProviderKey, allProviderSections, query, value]);

  const displayedSections = useMemo(() => {
    if (!resolvedProviderKey) return sections;
    return sections.filter((s) => s.key === resolvedProviderKey);
  }, [resolvedProviderKey, sections]);

  const stopCanvasInteraction = (e: React.SyntheticEvent) => {
    e.stopPropagation();
  };

  const trimmedQuery = query.trim();
  const displayState = useMemo(
    () =>
      resolveWorkflowModelDisplay(connectedModels, value, {
        defaultModelKey,
        modelsLoaded,
      }),
    [connectedModels, defaultModelKey, modelsLoaded, value],
  );
  const defaultDisplay = useMemo(
    () =>
      resolveWorkflowModelDisplay(connectedModels, "", {
        defaultModelKey,
        modelsLoaded,
      }),
    [connectedModels, defaultModelKey, modelsLoaded],
  );
  const effectiveValue = displayState.isDefault ? "" : value;
  const defaultModelLabel = defaultDisplay.label || t`Default chat model`;
  const showDefaultRow =
    !trimmedQuery ||
    defaultModelLabel.toLowerCase().includes(trimmedQuery.toLowerCase()) ||
    "默认对话模型".includes(trimmedQuery.toLowerCase());

  return (
    <div
      role="menu"
      aria-label={resolvedAriaLabel}
      onMouseDown={stopCanvasInteraction}
      className={`nodrag nowheel flex w-[min(328px,calc(100vw-2rem))] flex-col overflow-hidden rounded-[16px] border border-border bg-popover shadow-[0_18px_40px_rgba(20,21,24,0.12),0_2px_6px_rgba(20,21,24,0.04)] ${className}`}
    >
      {/* Platform Tabs + Search Header (Matches ChatModelPicker compact) */}
      <div className="flex flex-col gap-2 border-b border-black/[0.06] px-2.5 py-2">
        {allProviderSections.length > 0 && (
          <div
            role="tablist"
            aria-label={t`Model providers`}
            className="inline-flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {allProviderSections.map((sec) => {
              const isActive = sec.key === resolvedProviderKey;
              const providerMark = sectionMark(sec.data);
              const fullHeading = sec.heading || sec.key;
              return (
                <button
                  key={sec.key}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  title={fullHeading}
                  onClick={() => setActiveProviderKey(sec.key)}
                  className={`inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-label font-medium transition-colors ${
                    isActive
                      ? "bg-primary text-primary-foreground shadow-[0_1px_4px_rgba(20,21,24,0.14)]"
                      : "bg-background text-muted-foreground hover:bg-muted hover:text-foreground"
                  }`}
                >
                  {providerMark ? (
                    <ModelMarkIcon mark={providerMark} className="size-3.5 shrink-0" />
                  ) : null}
                  <span>{shortProviderLabel(fullHeading)}</span>
                </button>
              );
            })}
          </div>
        )}

        <ListSearchInput
          query={query}
          setQuery={setQuery}
          label={t`Search models`}
          placeholder={t`Search models...`}
          shape="default"
          size="sm"
          surface="muted"
          onKeyDown={(e) => {
            if (e.key === "Enter" && trimmedQuery) {
              e.preventDefault();
              onSelect(trimmedQuery);
            }
          }}
        />
      </div>

      {/* Model Listbox */}
      <div
        role="listbox"
        aria-label={t`Available models`}
        className="flex max-h-[300px] min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto p-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {showDefaultRow && (
          <button
            type="button"
            role="option"
            aria-selected={effectiveValue === ""}
            onClick={() => onSelect("")}
            className={`flex h-9 w-full cursor-pointer items-center justify-between gap-2.5 rounded-[10px] px-2.5 text-left transition-colors ${
              effectiveValue === ""
                ? "bg-muted text-foreground"
                : "text-foreground hover:bg-background"
            }`}
          >
            <div className="flex min-w-0 items-center gap-2">
              {defaultDisplay.mark ? (
                <ModelMarkIcon mark={defaultDisplay.mark} className="size-3.5 shrink-0" />
              ) : null}
              <span
                className={`truncate text-body-sm leading-5 ${
                  effectiveValue === "" ? "font-semibold" : "font-medium"
                }`}
              >
                {defaultModelLabel}
              </span>
              <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-caption font-medium text-muted-foreground">
                {t`Default`}
              </span>
            </div>
            <span
              className={`flex size-4 shrink-0 items-center justify-center rounded-full transition-colors ${
                effectiveValue === "" ? "bg-primary text-primary-foreground" : "text-transparent"
              }`}
            >
              <Check className="size-2.5" />
            </span>
          </button>
        )}

        {allProviderSections.length === 0 ? (
          <div className="py-5 text-center text-label text-muted-foreground">
            {t`No models connected yet. Please configure one in Settings.`}
          </div>
        ) : displayedSections.length === 0 ? (
          <div className="py-5 text-center text-label text-muted-foreground">
            {t`No matching models. Press Enter to use typed name.`}
          </div>
        ) : (
          displayedSections.map((section) => (
            <div key={section.key} className="flex flex-col gap-0.5">
              {!resolvedProviderKey && section.heading ? (
                <div className="flex items-center gap-1.5 px-2.5 pb-1 pt-1.5 text-caption font-medium text-muted-foreground">
                  {sectionMark(section.data) ? (
                    <ModelMarkIcon
                      mark={sectionMark(section.data)}
                      className="size-3.5 opacity-75"
                    />
                  ) : null}
                  <span className="truncate">{section.heading}</span>
                </div>
              ) : null}
              {section.data.map((choice) => {
                const isChecked =
                  effectiveValue !== "" &&
                  (choice.key === effectiveValue || choice.modelId === effectiveValue);
                return (
                  <button
                    key={choice.key}
                    type="button"
                    role="option"
                    aria-selected={isChecked}
                    aria-label={choice.label}
                    onClick={() => onSelect(choice.key)}
                    className={`flex h-9 w-full cursor-pointer items-center justify-between gap-2.5 rounded-[10px] px-2.5 text-left transition-colors ${
                      isChecked ? "bg-muted text-foreground" : "text-foreground hover:bg-background"
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className={`truncate text-body-sm leading-5 ${
                          isChecked ? "font-semibold" : "font-medium"
                        }`}
                      >
                        {choice.title ?? choice.label}
                      </span>
                      {choice.images === false ? (
                        <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-caption font-medium text-muted-foreground">
                          {t`Text only`}
                        </span>
                      ) : null}
                    </div>
                    <span
                      className={`flex size-4 shrink-0 items-center justify-center rounded-full transition-colors ${
                        isChecked ? "bg-primary text-primary-foreground" : "text-transparent"
                      }`}
                    >
                      <Check className="size-2.5" />
                    </span>
                  </button>
                );
              })}
              {section.collapsed ? (
                <div className="mt-1 border-t border-black/[0.06] pt-1">
                  <button
                    type="button"
                    onClick={() => setExpanded((prev) => new Set(prev).add(section.key))}
                    className="flex h-8 w-full items-center justify-between rounded-xl px-2.5 text-left text-label font-medium text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
                  >
                    <span>{t`Show more models`}</span>
                    <ChevronDown className="size-3.5" />
                  </button>
                </div>
              ) : null}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
