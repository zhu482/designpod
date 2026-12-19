import type { LoomPersonalAsset } from "@designpod/canvas-contracts/ipc";
import { ListSearchInput } from "@designpod/ui-web";
import { useLingui } from "@lingui/react/macro";
import { Check, FileText, Plus, Search, Upload, X } from "lucide-react";
import type { SyntheticEvent } from "react";
import { loomPersonalAssetsApi } from "../../../../lib/loom/loom-api-client";

export interface InstalledSkillChoice {
  readonly name: string;
  readonly description?: string | null | undefined;
  readonly source?: string | null | undefined;
}

export function WorkflowLlmSkillsDrawer({
  skillInput,
  onSkillInputChange,
  filteredInstalledSkills,
  mountedSkills,
  trimmedSkillQuery,
  hasExactSkillMatch,
  onToggleSkill,
  onAddCustomSkill,
  onClose,
  stopCanvasInteraction,
}: {
  skillInput: string;
  onSkillInputChange: (v: string) => void;
  filteredInstalledSkills: readonly InstalledSkillChoice[];
  mountedSkills: readonly string[];
  trimmedSkillQuery: string;
  hasExactSkillMatch: boolean;
  onToggleSkill: (name: string) => void;
  onAddCustomSkill: (name: string) => void;
  onClose: () => void;
  stopCanvasInteraction: (e: SyntheticEvent) => void;
}) {
  const { t } = useLingui();
  return (
    <aside
      aria-label={t`Attach skills`}
      onMouseDown={stopCanvasInteraction}
      className="nodrag nowheel absolute left-[calc(100%+48px)] top-0 z-50 flex w-80 flex-col gap-3 rounded-[24px] border border-border bg-card/95 p-3 shadow-2xl backdrop-blur-2xl"
    >
      <div className="flex items-center justify-between">
        <h3 className="text-body font-semibold leading-[20px] tracking-[-0.14px] text-foreground">
          {t`Attach Skills`}
        </h3>
        <button
          type="button"
          aria-label={t`Close attach skills drawer`}
          onClick={onClose}
          className="rounded-full p-0.5 text-faint-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="size-3.5" />
        </button>
      </div>
      <div className="flex items-center gap-2 rounded-[16px] border border-border bg-muted px-3 py-1.5 transition-colors duration-120 focus-within:border-foreground/30 focus-within:bg-card">
        <Search className="size-3.5 shrink-0 text-muted-foreground" />
        <input
          type="text"
          value={skillInput}
          onChange={(e) => onSkillInputChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && skillInput.trim()) {
              e.preventDefault();
              onAddCustomSkill(skillInput);
            }
          }}
          placeholder={t`Search installed skills, or type a name and press Enter...`}
          aria-label={t`Search or add skill`}
          className="w-full border-0 bg-transparent p-0 text-body-sm leading-[20px] text-foreground placeholder:text-muted-foreground focus:outline-none"
        />
      </div>

      <div className="flex max-h-60 flex-col gap-1 overflow-y-auto">
        {filteredInstalledSkills.map((sk) => {
          const isMounted = mountedSkills.includes(sk.name);
          return (
            <button
              key={sk.name}
              type="button"
              onClick={() => onToggleSkill(sk.name)}
              className={`flex w-full items-center justify-between gap-2 rounded-[12px] px-2.5 py-2 text-left transition-colors ${
                isMounted ? "bg-muted" : "hover:bg-muted/70"
              }`}
            >
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-body-sm font-medium text-foreground">
                  #{sk.name}
                </span>
                {sk.description && (
                  <span className="line-clamp-1 text-caption text-muted-foreground">
                    {sk.description}
                  </span>
                )}
              </span>
              {isMounted && <Check className="size-3.5 shrink-0 text-foreground" />}
            </button>
          );
        })}

        {trimmedSkillQuery && !hasExactSkillMatch && (
          <button
            type="button"
            onClick={() => onAddCustomSkill(trimmedSkillQuery)}
            className="flex w-full items-center gap-1.5 rounded-[12px] border border-dashed border-foreground/25 px-2.5 py-2 text-left text-label font-medium text-foreground hover:bg-muted"
          >
            <Plus className="size-3.5 shrink-0" />
            <span className="truncate">{t`Manually attach "${trimmedSkillQuery}"`}</span>
          </button>
        )}

        {filteredInstalledSkills.length === 0 && !trimmedSkillQuery && (
          <p className="py-3 text-center text-label text-muted-foreground">
            {t`No installed skills in this workspace yet. Type a name and press Enter to attach manually.`}
          </p>
        )}
      </div>
    </aside>
  );
}

export function WorkflowLlmRefsDrawer({
  refSearch,
  onRefSearchChange,
  refFilter,
  onRefFilterChange,
  filteredAssets,
  personalAssetsCount,
  assetIds,
  lockedView,
  uploadingAssets,
  canUpload,
  onTriggerUpload,
  onToggleAsset,
  onClose,
  stopCanvasInteraction,
}: {
  refSearch: string;
  onRefSearchChange: (v: string) => void;
  refFilter: "all" | "image" | "file";
  onRefFilterChange: (v: "all" | "image" | "file") => void;
  filteredAssets: readonly LoomPersonalAsset[];
  personalAssetsCount: number;
  assetIds: readonly string[];
  lockedView: boolean;
  uploadingAssets: boolean;
  canUpload: boolean;
  onTriggerUpload: () => void;
  onToggleAsset: (id: string) => void;
  onClose: () => void;
  stopCanvasInteraction: (e: SyntheticEvent) => void;
}) {
  const { t } = useLingui();
  return (
    <aside
      aria-label={t`References`}
      onMouseDown={stopCanvasInteraction}
      className="nodrag nowheel absolute left-[calc(100%+48px)] top-0 z-50 flex w-80 flex-col gap-3 rounded-[24px] border border-border bg-card/95 p-3 shadow-2xl backdrop-blur-2xl"
    >
      <div className="flex items-center justify-between">
        <h3 className="text-body font-semibold leading-[20px] tracking-[-0.14px] text-foreground">
          {t`Library`}
        </h3>
        <div className="flex items-center gap-2">
          {canUpload && (
            <button
              type="button"
              disabled={uploadingAssets || lockedView}
              onClick={onTriggerUpload}
              className="inline-flex items-center gap-1 text-label font-medium text-muted-foreground transition-colors duration-120 hover:text-foreground disabled:opacity-50"
            >
              <Upload className="size-3.5" />
              <span>{uploadingAssets ? t`Uploading` : t`Upload`}</span>
            </button>
          )}
          <button
            type="button"
            aria-label={t`Close Library`}
            onClick={onClose}
            className="rounded-full p-0.5 text-faint-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="size-3.5" />
          </button>
        </div>
      </div>

      <ListSearchInput
        query={refSearch}
        setQuery={onRefSearchChange}
        label={t`Search files`}
        placeholder={t`Search files`}
        shape="default"
        size="sm"
        surface="muted"
      />

      <div className="flex items-center gap-1">
        {(
          [
            { id: "all", label: t`Recent` },
            { id: "image", label: t`Images` },
            { id: "file", label: t`Files` },
          ] as const
        ).map((tab) => {
          const active = refFilter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onRefFilterChange(tab.id)}
              className={`rounded-full px-3 py-1 text-label font-medium leading-[16px] tracking-[0.1px] transition-colors duration-120 ${
                active
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {filteredAssets.length === 0 ? (
        <div className="rounded-[12px] bg-background py-8 text-center text-label text-faint-foreground">
          {personalAssetsCount === 0
            ? t`No assets in Library yet. Click Upload above to add.`
            : t`No matching assets`}
        </div>
      ) : (
        <div className="grid max-h-64 grid-cols-3 gap-2.5 overflow-y-auto p-1">
          {filteredAssets.map((asset) => {
            const isSel = assetIds.includes(asset.id);
            const isImage = asset.kind === "image";
            const imgUrl = isImage ? loomPersonalAssetsApi.fileUrl(asset.id) : "";
            return (
              <button
                key={asset.id}
                type="button"
                disabled={lockedView}
                onClick={() => onToggleAsset(asset.id)}
                className="group flex flex-col gap-1 text-left"
              >
                <div
                  className={`relative h-16 w-full overflow-hidden rounded-[12px] transition-all duration-120 ${
                    isSel
                      ? "border-2 border-foreground"
                      : "border border-border hover:border-foreground/30"
                  }`}
                >
                  {isImage ? (
                    <img src={imgUrl} alt={asset.name} className="size-full object-cover" />
                  ) : (
                    <div className="flex size-full items-center justify-center bg-muted text-muted-foreground">
                      <FileText className="size-4" />
                    </div>
                  )}
                  {isSel && (
                    <span className="absolute right-1 top-1 flex size-4 items-center justify-center rounded-full bg-primary text-primary-foreground">
                      <Check className="size-2.5" />
                    </span>
                  )}
                </div>
                <span className="w-full truncate text-label leading-[18px] text-foreground">
                  {asset.name}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </aside>
  );
}
