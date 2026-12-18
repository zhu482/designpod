import type { ThreadMessage } from "@designpod/contracts";
import type {
  DesignPreflightDirection,
  DesignPreflightPayload,
  DesignPreflightPptPace,
  DesignPreflightTone,
  DesignPreflightViewport,
} from "@designpod/core/openui";
import {
  formatPreflightSummary,
  OPENUI_ALLOWED_COMPONENTS,
  parseAuditComparePayload,
  parseDesignPreflightPayload,
  parseInspirationWallPayload,
  parseOpenUiStream,
  parseOutlineEditorPayload,
  parseQuickTweakPayload,
} from "@designpod/core/openui";
import { bestEffort } from "@designpod/logging/best-effort";
import {
  Badge,
  Button,
  Checkbox,
  cn,
  InlineFieldError,
  Textarea,
  ToggleGroup,
  ToggleGroupItem,
} from "@designpod/ui-web";
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { ArrowUpRight, Check, Monitor, Moon, Smartphone, Sparkles, Sun } from "lucide-react";
import { useMemo, useState } from "react";
import { loomCanvasAiApi } from "../../lib/loom/loom-api-client";
import { useOpenCanvasCard } from "../../lib/loom/loom-canvas-navigation";
import { useSave } from "../../lib/query/query";
import { errorText } from "../../lib/query/user-error";
import { BuiCard } from "../ai/primitives";
import { OpenUiAuditCompareCard } from "./openui/OpenUiAuditCompareCard";
import { OpenUiInspirationWallCard } from "./openui/OpenUiInspirationWallCard";
import { OpenUiOutlineEditorCard } from "./openui/OpenUiOutlineEditorCard";
import { OpenUiQuickTweakCard } from "./openui/OpenUiQuickTweakCard";

export type OpenUiBlock = Extract<ThreadMessage["blocks"][number], { kind: "openui" }>;

export interface OpenUiBlockCardProps {
  readonly block: OpenUiBlock;
  readonly messageId?: string | undefined;
  readonly compact?: boolean | undefined;
  readonly canInteract?: boolean | undefined;
}

function buildConfirmedPrompt(
  basePrompt: string,
  viewport: DesignPreflightViewport,
  tone: DesignPreflightTone,
  customNote: string,
): string {
  const lines = [
    viewport === "mobile"
      ? "Target viewport: mobile portrait (390x844)."
      : "Target viewport: desktop widescreen (1440px).",
    tone === "dark" ? "Color polarity: dark theme." : "Color polarity: light theme.",
  ];
  const note = customNote.trim();
  if (note) lines.push(`Additional preference: ${note}`);
  return `${basePrompt.trim()}\n\n[Confirmed Design Direction]\n${lines.join("\n")}`;
}

function DirectionOptionTile({
  direction,
  selected,
  disabled,
  onSelect,
}: {
  readonly direction: DesignPreflightDirection;
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly onSelect: () => void;
}) {
  const sourceLabel =
    direction.source === "canvas"
      ? t`Canvas`
      : direction.source === "custom"
        ? t`Saved`
        : t`Preset`;
  return (
    <button
      type="button"
      disabled={disabled}
      aria-pressed={selected}
      onClick={onSelect}
      className={cn(
        "group flex flex-col gap-2 rounded-xl border p-2 text-left transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-60",
        selected
          ? "border-primary bg-card ring-1 ring-primary shadow-xs"
          : "border-border/80 bg-secondary/40 hover:bg-secondary/70",
      )}
    >
      <div className="relative overflow-hidden rounded-lg border border-border/60 bg-secondary/50 aspect-[16/10] w-full">
        {direction.thumbnailUrl ? (
          <img
            src={direction.thumbnailUrl}
            alt={direction.name}
            loading="lazy"
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="flex h-full w-full flex-col justify-between p-2.5">
            <div className="flex items-center justify-between gap-1">
              <span className="h-1.5 w-10 rounded-full bg-foreground/25" />
              <span className="h-1.5 w-4 rounded-full bg-foreground/15" />
            </div>
            <div className="flex items-center gap-1.5">
              {direction.palette.slice(0, 4).map((swatch, idx) => (
                <span
                  key={`${direction.id}-swatch-${idx}`}
                  className="h-4 w-4 rounded-full border border-border/80"
                  style={{ backgroundColor: swatch }}
                />
              ))}
            </div>
          </div>
        )}
        {direction.recommended ? (
          <span className="absolute top-1.5 left-1.5 rounded-full bg-card/90 px-2 py-0.5 text-[10px] font-medium text-foreground shadow-xs backdrop-blur-xs">
            <Trans>Recommended</Trans>
          </span>
        ) : null}
        {selected ? (
          <span className="absolute top-1.5 right-1.5 inline-flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground ring-2 ring-card shadow-xs">
            <Check className="size-3" strokeWidth={2.4} aria-hidden="true" />
          </span>
        ) : null}
      </div>

      <div className="min-w-0 space-y-1 px-0.5">
        <div className="truncate text-body-sm font-medium text-foreground">{direction.name}</div>
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-caption text-muted-foreground">{sourceLabel}</span>
          {direction.palette.length > 0 ? (
            <span className="flex shrink-0 items-center -space-x-1" aria-hidden="true">
              {direction.palette.slice(0, 4).map((swatch, idx) => (
                <span
                  key={`${direction.id}-dot-${idx}`}
                  className="size-3 rounded-full border border-border/80 ring-1 ring-card"
                  style={{ backgroundColor: swatch }}
                />
              ))}
            </span>
          ) : null}
        </div>
      </div>
    </button>
  );
}

function PreflightInteractiveCard({
  block,
  payload,
  messageId,
  compact,
  canInteract,
}: {
  readonly block: OpenUiBlock;
  readonly payload: DesignPreflightPayload;
  readonly messageId?: string | undefined;
  readonly compact?: boolean | undefined;
  readonly canInteract: boolean;
}) {
  const openCanvasCard = useOpenCanvasCard();
  const [selectedDirectionId, setSelectedDirectionId] = useState(payload.defaultDirectionId);
  const [viewport, setViewport] = useState<DesignPreflightViewport>(payload.defaultViewport);
  const [tone, setTone] = useState<DesignPreflightTone>(payload.defaultTone);
  const [pptPace, setPptPace] = useState<DesignPreflightPptPace>(
    payload.defaultPptPace ?? "keynote",
  );
  const [pptSlides, setPptSlides] = useState<number>(payload.defaultPptSlides ?? 8);
  const [imageAspect, setImageAspect] = useState<string>(payload.defaultImageAspect ?? "3:4");
  const [imageCount, setImageCount] = useState<number>(payload.defaultImageCount ?? 2);
  const [selectedAssets, setSelectedAssets] = useState<ReadonlySet<string>>(
    () => new Set(payload.assets.filter((a) => a.selectedByDefault).map((a) => a.id)),
  );
  const [showNote, setShowNote] = useState(false);
  const [customNote, setCustomNote] = useState("");
  const [localOutcome, setLocalOutcome] = useState<{
    readonly status: "submitted" | "dismissed";
    readonly summary: string;
    readonly resultCardId?: string | undefined;
  } | null>(null);

  const effectiveStatus = localOutcome?.status ?? block.status ?? "pending";
  const effectiveSummary = localOutcome?.summary ?? block.summary;
  const effectiveCardId = localOutcome?.resultCardId ?? block.resultCardId;

  const confirmSave = useSave<
    { readonly action: "confirm" | "dismiss" },
    {
      readonly status: "submitted" | "dismissed";
      readonly summary: string;
      readonly cardId?: string;
    }
  >({
    save: async ({ action }) => {
      if (action === "dismiss") {
        const summary = t`Skipped preflight`;
        if (messageId) {
          await bestEffort(
            "openui-preflight-dismiss",
            loomCanvasAiApi.recordPreflightState({
              agentId: payload.execution.agentId,
              messageId,
              status: "dismissed",
              summary,
            }),
          );
        }
        return { status: "dismissed", summary };
      }

      const selection = {
        directionId: selectedDirectionId,
        viewport,
        tone,
        ...(payload.channel === "presentation" ? { pptPace, pptSlides } : {}),
        ...(payload.channel === "image" ? { imageAspect, imageCount } : {}),
        selectedAssetIds: Array.from(selectedAssets),
        customNote: customNote.trim() || undefined,
      };
      const summary = formatPreflightSummary(payload, selection);
      const lockedPrompt = buildConfirmedPrompt(
        payload.execution.prompt,
        viewport,
        tone,
        customNote,
      );
      const { job } = await loomCanvasAiApi.startGenerateArtifactJob({
        agentId: payload.execution.agentId,
        prompt: lockedPrompt,
        format: payload.channel === "presentation" ? "presentation" : "html",
        outputPath: payload.execution.outputPath,
        designSystemId: selectedDirectionId,
        ...(payload.execution.projectId ? { projectId: payload.execution.projectId } : {}),
        title: payload.execution.title,
        images: [],
      });

      if (messageId) {
        await bestEffort(
          "openui-preflight-submit",
          loomCanvasAiApi.recordPreflightState({
            agentId: payload.execution.agentId,
            messageId,
            status: "submitted",
            summary,
            ...(job.cardId ? { resultCardId: job.cardId } : {}),
          }),
        );
      }

      return { status: "submitted", summary, cardId: job.cardId };
    },
    onSaved: (result) => {
      setLocalOutcome({
        status: result.status,
        summary: result.summary,
        resultCardId: result.cardId,
      });
    },
  });

  if (effectiveStatus === "submitted" || effectiveStatus === "dismissed") {
    return (
      <BuiCard className="p-3.5" data-testid="openui-preflight-receipt">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-secondary text-foreground">
              <Check className="size-3" strokeWidth={2} aria-hidden="true" />
            </span>
            <span className="truncate text-body-sm font-medium text-foreground">
              {effectiveStatus === "dismissed" ? (
                <Trans>Preflight skipped</Trans>
              ) : (
                <Trans>Direction locked and generating</Trans>
              )}
            </span>
          </div>
          {effectiveCardId && payload.execution.projectId && openCanvasCard ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() =>
                openCanvasCard({
                  projectId: payload.execution.projectId!,
                  cardId: effectiveCardId,
                })
              }
            >
              <span>
                <Trans>View on canvas</Trans>
              </span>
              <ArrowUpRight className="size-3.5" aria-hidden="true" />
            </Button>
          ) : null}
        </div>
        {effectiveSummary ? (
          <p className="mt-1.5 text-caption text-muted-foreground">{effectiveSummary}</p>
        ) : null}
      </BuiCard>
    );
  }

  const controlsDisabled = !canInteract || confirmSave.pending;

  return (
    <BuiCard className="space-y-3.5 p-4" data-testid="openui-preflight-card">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Sparkles className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <h3 className="truncate text-body-md font-semibold text-foreground">{payload.heading}</h3>
        </div>
        <Badge variant="outline" className="shrink-0">
          {payload.channel === "app-ui" ? (
            <Trans>App UI</Trans>
          ) : payload.channel === "presentation" ? (
            <Trans>Slides</Trans>
          ) : payload.channel === "image" ? (
            <Trans>Image</Trans>
          ) : (
            <Trans>Webpage</Trans>
          )}
        </Badge>
      </div>

      {/* Visual direction candidates */}
      <div
        className={cn(
          "grid gap-2.5",
          compact
            ? "grid-cols-1"
            : payload.directions.length >= 3
              ? "grid-cols-1 sm:grid-cols-3"
              : "grid-cols-1 sm:grid-cols-2",
        )}
      >
        {payload.directions.map((dir) => (
          <DirectionOptionTile
            key={dir.id}
            direction={dir}
            selected={selectedDirectionId === dir.id}
            disabled={controlsDisabled}
            onSelect={() => {
              setSelectedDirectionId(dir.id);
              setTone(dir.tone);
            }}
          />
        ))}
      </div>

      {/* Compact key parameters (scoped per creation modality) */}
      <div className="flex flex-wrap items-center gap-3 pt-0.5">
        {payload.channel === "presentation" ? (
          <>
            <div className="flex items-center gap-2">
              <span className="text-caption font-medium text-muted-foreground">
                <Trans>Pacing</Trans>
              </span>
              <ToggleGroup
                variant="segmented"
                size="sm"
                value={[pptPace]}
                onValueChange={(values) => {
                  const next = values[0];
                  if (next === "keynote" || next === "reading") setPptPace(next);
                }}
                aria-label={t`Deck pacing`}
              >
                <ToggleGroupItem value="keynote" disabled={controlsDisabled}>
                  <Trans>Keynote</Trans>
                </ToggleGroupItem>
                <ToggleGroupItem value="reading" disabled={controlsDisabled}>
                  <Trans>Reading</Trans>
                </ToggleGroupItem>
              </ToggleGroup>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-caption font-medium text-muted-foreground">
                <Trans>Pages</Trans>
              </span>
              <ToggleGroup
                variant="segmented"
                size="sm"
                value={[String(pptSlides)]}
                onValueChange={(values) => {
                  const next = Number(values[0]);
                  if (Number.isFinite(next) && next > 0) setPptSlides(next);
                }}
                aria-label={t`Slide count`}
              >
                {[6, 8, 12].map((count) => (
                  <ToggleGroupItem key={count} value={String(count)} disabled={controlsDisabled}>
                    <span className="font-mono tabular-nums">{count}</span>
                    <Trans>slides</Trans>
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
          </>
        ) : payload.channel === "image" ? (
          <>
            <div className="flex items-center gap-2">
              <span className="text-caption font-medium text-muted-foreground">
                <Trans>Aspect</Trans>
              </span>
              <ToggleGroup
                variant="segmented"
                size="sm"
                value={[imageAspect]}
                onValueChange={(values) => {
                  if (values[0]) setImageAspect(values[0]);
                }}
                aria-label={t`Aspect ratio`}
              >
                {["3:4", "16:9", "1:1"].map((ratio) => (
                  <ToggleGroupItem key={ratio} value={ratio} disabled={controlsDisabled}>
                    <span className="font-mono tabular-nums">{ratio}</span>
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-caption font-medium text-muted-foreground">
                <Trans>Count</Trans>
              </span>
              <ToggleGroup
                variant="segmented"
                size="sm"
                value={[String(imageCount)]}
                onValueChange={(values) => {
                  const next = Number(values[0]);
                  if (Number.isFinite(next) && next > 0) setImageCount(next);
                }}
                aria-label={t`Image count`}
              >
                {[1, 2, 4].map((count) => (
                  <ToggleGroupItem key={count} value={String(count)} disabled={controlsDisabled}>
                    <span className="font-mono tabular-nums">{count}</span>
                    <Trans>imgs</Trans>
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center gap-2">
              <span className="text-caption font-medium text-muted-foreground">
                <Trans>Viewport</Trans>
              </span>
              <ToggleGroup
                variant="segmented"
                size="sm"
                value={[viewport]}
                onValueChange={(values) => {
                  const next = values[0];
                  if (next === "desktop" || next === "mobile") setViewport(next);
                }}
                aria-label={t`Target viewport`}
              >
                <ToggleGroupItem value="desktop" disabled={controlsDisabled}>
                  <Monitor className="size-3.5" aria-hidden="true" />
                  <span>
                    <Trans>Desktop</Trans>
                  </span>
                </ToggleGroupItem>
                <ToggleGroupItem value="mobile" disabled={controlsDisabled}>
                  <Smartphone className="size-3.5" aria-hidden="true" />
                  <span>
                    <Trans>Mobile</Trans>
                  </span>
                </ToggleGroupItem>
              </ToggleGroup>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-caption font-medium text-muted-foreground">
                <Trans>Tone</Trans>
              </span>
              <ToggleGroup
                variant="segmented"
                size="sm"
                value={[tone]}
                onValueChange={(values) => {
                  const next = values[0];
                  if (next === "light" || next === "dark") setTone(next);
                }}
                aria-label={t`Color tone`}
              >
                <ToggleGroupItem value="light" disabled={controlsDisabled}>
                  <Sun className="size-3.5" aria-hidden="true" />
                  <span>
                    <Trans>Light</Trans>
                  </span>
                </ToggleGroupItem>
                <ToggleGroupItem value="dark" disabled={controlsDisabled}>
                  <Moon className="size-3.5" aria-hidden="true" />
                  <span>
                    <Trans>Dark</Trans>
                  </span>
                </ToggleGroupItem>
              </ToggleGroup>
            </div>
          </>
        )}
      </div>

      {/* Auto-matched personal assets */}
      {payload.assets.length > 0 ? (
        <div className="space-y-1.5 border-t border-border/70 pt-3">
          <span className="text-caption font-medium text-muted-foreground">
            <Trans>Matched brand assets</Trans>
          </span>
          <div className="flex flex-wrap gap-2">
            {payload.assets.map((asset) => {
              const checked = selectedAssets.has(asset.id);
              const checkboxId = `openui-asset-${asset.id}`;
              return (
                <label
                  key={asset.id}
                  htmlFor={checkboxId}
                  className={cn(
                    "inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-caption transition-colors cursor-pointer",
                    checked
                      ? "border-primary/60 bg-secondary/60 text-foreground"
                      : "border-border bg-card text-muted-foreground",
                  )}
                >
                  <Checkbox
                    id={checkboxId}
                    checked={checked}
                    disabled={controlsDisabled}
                    onCheckedChange={(next) => {
                      setSelectedAssets((prev) => {
                        const copy = new Set(prev);
                        if (next) copy.add(asset.id);
                        else copy.delete(asset.id);
                        return copy;
                      });
                    }}
                  />
                  <span className="max-w-44 truncate">{asset.title}</span>
                </label>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* Progressive disclosure note */}
      {showNote ? (
        <Textarea
          value={customNote}
          disabled={controlsDisabled}
          onChange={(event) => setCustomNote(event.target.value)}
          placeholder={t`Optional adjustment (for example: emphasize pricing or keep hero minimal)`}
          rows={2}
        />
      ) : null}

      {confirmSave.error ? <InlineFieldError message={errorText(confirmSave.error)} /> : null}

      {/* Action Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3">
        <div className="flex items-center gap-1.5">
          {!showNote ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={controlsDisabled}
              onClick={() => setShowNote(true)}
            >
              <Trans>Add note</Trans>
            </Button>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={controlsDisabled}
            onClick={() => confirmSave.run({ action: "dismiss" })}
          >
            <Trans>Skip</Trans>
          </Button>
        </div>

        <Button
          type="button"
          size="sm"
          className="rounded-full px-4"
          disabled={controlsDisabled}
          onClick={() => confirmSave.run({ action: "confirm" })}
        >
          {confirmSave.pending ? (
            <Trans>Starting generation…</Trans>
          ) : (
            <Trans>Generate with direction</Trans>
          )}
        </Button>
      </div>
    </BuiCard>
  );
}

/**
 * Renders a streaming-safe OpenUI interactive card block in chat.
 * Validates incoming OpenUI line-DSL against the component whitelist and falls back calmly on unknown payloads.
 */
export function OpenUiBlockCard({
  block,
  messageId,
  compact = false,
  canInteract = true,
}: OpenUiBlockCardProps) {
  const parsed = useMemo(
    () =>
      parseOpenUiStream(block.source, {
        allowedComponents: OPENUI_ALLOWED_COMPONENTS,
      }),
    [block.source],
  );
  const preflight = useMemo(() => parseDesignPreflightPayload(block.data), [block.data]);
  const inspirationWall = useMemo(() => parseInspirationWallPayload(block.data), [block.data]);
  const auditCompare = useMemo(() => parseAuditComparePayload(block.data), [block.data]);
  const quickTweak = useMemo(() => parseQuickTweakPayload(block.data), [block.data]);
  const outlineEditor = useMemo(() => parseOutlineEditorPayload(block.data), [block.data]);

  if (parsed.root?.name === "PreflightCard" && preflight) {
    return (
      <PreflightInteractiveCard
        block={block}
        payload={preflight}
        messageId={messageId}
        compact={compact}
        canInteract={canInteract}
      />
    );
  }
  if (parsed.root?.name === "InspirationWallCard" && inspirationWall) {
    return (
      <OpenUiInspirationWallCard
        block={block}
        payload={inspirationWall}
        messageId={messageId}
        compact={compact}
        canInteract={canInteract}
      />
    );
  }
  if (parsed.root?.name === "AuditCompareCard" && auditCompare) {
    return (
      <OpenUiAuditCompareCard
        block={block}
        payload={auditCompare}
        messageId={messageId}
        compact={compact}
        canInteract={canInteract}
      />
    );
  }
  if (parsed.root?.name === "QuickTweakCard" && quickTweak) {
    return (
      <OpenUiQuickTweakCard
        block={block}
        payload={quickTweak}
        messageId={messageId}
        canInteract={canInteract}
      />
    );
  }
  if (parsed.root?.name === "OutlineEditorCard" && outlineEditor) {
    return (
      <OpenUiOutlineEditorCard
        block={block}
        payload={outlineEditor}
        messageId={messageId}
        canInteract={canInteract}
      />
    );
  }

  return (
    <BuiCard className="p-3.5" data-testid="openui-fallback-card">
      <p className="text-body-sm text-muted-foreground">
        {block.summary ?? t`Interactive design card`}
      </p>
    </BuiCard>
  );
}
