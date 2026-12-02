import {
  type ChatModelChoice,
  type ConnectedModelChoice,
  type ModelMark,
  chatModelChoices,
  collapseOlderModels,
  groupModelChoices,
  modelChoiceSearchText,
  modelMark,
} from "@rakazo/core";
import { Check, ChevronDown, Search } from "lucide-react";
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
): { label: string; mark: ModelMark | undefined } {
  const trimmed = rawModelKey.trim();
  if (!trimmed) {
    return { label: "", mark: undefined };
  }
  const choices = chatModelChoices(connectedModels, "");
  const matched = choices.find((c) => c.key === trimmed || c.modelId === trimmed);
  if (matched) {
    return {
      label: matched.title ?? matched.modelLabel ?? matched.modelId ?? matched.label,
      mark: modelMark(matched),
    };
  }
  return {
    label: trimmed.includes("::") ? trimmed.split("::").slice(1).join("::") : trimmed,
    mark: undefined,
  };
}

export interface LoomWorkflowModelPopoverProps {
  connectedModels: readonly ConnectedModelChoice[];
  value: string;
  onSelect: (key: string) => void;
  ariaLabel?: string;
  className?: string;
}

export function LoomWorkflowModelPopover({
  connectedModels,
  value,
  onSelect,
  ariaLabel = "选择模型",
  className = "",
}: LoomWorkflowModelPopoverProps) {
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [activeProviderKey, setActiveProviderKey] = useState<string>("__auto__");

  const allChoices = useMemo(
    () => chatModelChoices(connectedModels, ""),
    [connectedModels],
  );

  const allProviderSections = useMemo(
    () => groupModelChoices(allChoices, ""),
    [allChoices],
  );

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
  const showDefaultRow =
    !trimmedQuery || "默认对话模型".includes(trimmedQuery.toLowerCase());

  return (
    <div
      role="menu"
      aria-label={ariaLabel}
      onMouseDown={stopCanvasInteraction}
      className={`nodrag nowheel flex w-[min(328px,calc(100vw-2rem))] flex-col overflow-hidden rounded-[20px] border border-black/[0.08] bg-white shadow-[0_18px_48px_rgba(20,21,24,0.12),0_2px_6px_rgba(20,21,24,0.04)] ${className}`}
    >
      {/* Platform Tabs + Search Header (Matches ChatModelPicker compact) */}
      <div className="flex flex-col gap-2 border-b border-black/[0.06] px-2.5 py-2">
        {allProviderSections.length > 0 && (
          <div
            role="tablist"
            aria-label="模型平台"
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
                  className={`inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-[12px] font-medium transition-colors ${
                    isActive
                      ? "bg-[#141518] text-white shadow-[0_1px_4px_rgba(20,21,24,0.14)]"
                      : "bg-[#F5F5F7] text-[#5B5E66] hover:bg-[#EFEFF2] hover:text-[#141518]"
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

        <div className="flex items-center gap-2 rounded-xl bg-[#F5F5F7]/85 px-2.5 py-1.5">
          <Search className="size-3.5 shrink-0 text-[#5B5E66]" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && trimmedQuery) {
                e.preventDefault();
                onSelect(trimmedQuery);
              }
            }}
            aria-label="搜索模型"
            placeholder="搜索模型..."
            className="w-full border-0 bg-transparent p-0 text-[12px] text-[#141518] placeholder:text-[#5B5E66]/75 focus:outline-none focus:ring-0"
          />
        </div>
      </div>

      {/* Model Listbox */}
      <div
        role="listbox"
        aria-label="可用模型列表"
        className="flex max-h-[300px] min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto p-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {showDefaultRow && (
          <button
            type="button"
            role="option"
            aria-selected={value === ""}
            onClick={() => onSelect("")}
            className={`flex h-9 w-full cursor-pointer items-center justify-between gap-2.5 rounded-[10px] px-2.5 text-left transition-colors ${
              value === ""
                ? "bg-[#F4F2F7] text-[#141518]"
                : "text-[#141518] hover:bg-[#F5F5F7]"
            }`}
          >
            <div className="flex min-w-0 items-center gap-2">
              <span
                className={`truncate text-[13px] leading-5 ${
                  value === "" ? "font-semibold" : "font-medium"
                }`}
              >
                默认对话模型
              </span>
              <span className="shrink-0 rounded-full bg-[#EFEFF2] px-1.5 py-0.5 text-[10.5px] font-medium text-[#5B5E66]">
                跟随工作区
              </span>
            </div>
            <span
              className={`flex size-4 shrink-0 items-center justify-center rounded-full transition-colors ${
                value === "" ? "bg-[#141518] text-white" : "text-transparent"
              }`}
            >
              <Check className="size-2.5" strokeWidth={2.75} />
            </span>
          </button>
        )}

        {allProviderSections.length === 0 ? (
          <div className="py-5 text-center text-[12px] text-[#5B5E66]">
            暂未连接模型，请先在设置中配置
          </div>
        ) : displayedSections.length === 0 ? (
          <div className="py-5 text-center text-[12px] text-[#5B5E66]">
            无匹配模型，回车可按输入名指定
          </div>
        ) : (
          displayedSections.map((section) => (
            <div key={section.key} className="flex flex-col gap-0.5">
              {!resolvedProviderKey && section.heading ? (
                <div className="flex items-center gap-1.5 px-2.5 pb-1 pt-1.5 text-[11px] font-medium text-[#5B5E66]">
                  {sectionMark(section.data) ? (
                    <ModelMarkIcon mark={sectionMark(section.data)} className="size-3.5 opacity-75" />
                  ) : null}
                  <span className="truncate">{section.heading}</span>
                </div>
              ) : null}
              {section.data.map((choice) => {
                const isChecked = choice.key === value || choice.modelId === value;
                return (
                  <button
                    key={choice.key}
                    type="button"
                    role="option"
                    aria-selected={isChecked}
                    aria-label={choice.label}
                    onClick={() => onSelect(choice.key)}
                    className={`flex h-9 w-full cursor-pointer items-center justify-between gap-2.5 rounded-[10px] px-2.5 text-left transition-colors ${
                      isChecked
                        ? "bg-[#F4F2F7] text-[#141518]"
                        : "text-[#141518] hover:bg-[#F5F5F7]"
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className={`truncate text-[13px] leading-5 ${
                          isChecked ? "font-semibold" : "font-medium"
                        }`}
                      >
                        {choice.title ?? choice.label}
                      </span>
                      {choice.images === false ? (
                        <span className="shrink-0 rounded-full bg-[#EFEFF2] px-1.5 py-0.5 text-[10.5px] font-medium text-[#5B5E66]">
                          仅文本
                        </span>
                      ) : null}
                    </div>
                    <span
                      className={`flex size-4 shrink-0 items-center justify-center rounded-full transition-colors ${
                        isChecked ? "bg-[#141518] text-white" : "text-transparent"
                      }`}
                    >
                      <Check className="size-2.5" strokeWidth={2.75} />
                    </span>
                  </button>
                );
              })}
              {section.collapsed ? (
                <div className="mt-1 border-t border-black/[0.06] pt-1">
                  <button
                    type="button"
                    onClick={() => setExpanded((prev) => new Set(prev).add(section.key))}
                    className="flex h-8 w-full items-center justify-between rounded-xl px-2.5 text-left text-[12px] font-medium text-[#5B5E66] transition-colors hover:bg-[#F5F5F7] hover:text-[#141518]"
                  >
                    <span>展开更多模型</span>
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
