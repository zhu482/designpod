import type { OpenUiQuickTweakPayload } from "@designpod/core/openui";
import { bestEffort } from "@designpod/logging/best-effort";
import {
  Badge,
  Button,
  cn,
  InlineFieldError,
  ToggleGroup,
  ToggleGroupItem,
} from "@designpod/ui-web";
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Moon, RefreshCw, Sun } from "lucide-react";
import { useState } from "react";
import { loomCanvasAiApi } from "../../../lib/loom/loom-api-client";
import { useSave } from "../../../lib/query/query";
import { errorText } from "../../../lib/query/user-error";
import { BuiCard } from "../../ai/primitives";
import type { OpenUiBlock } from "../OpenUiBlockCard";

export function OpenUiQuickTweakCard({
  payload,
  messageId,
  canInteract,
}: {
  readonly block: OpenUiBlock;
  readonly payload: OpenUiQuickTweakPayload;
  readonly messageId?: string | undefined;
  readonly canInteract: boolean;
}) {
  const [tone, setTone] = useState<"light" | "dark">(payload.defaultTone);
  const [accent, setAccent] = useState(payload.defaultAccent);
  const [ratioIdx, setRatioIdx] = useState(() =>
    Math.max(0, payload.ratios.indexOf(payload.defaultRatio)),
  );
  const [version, setVersion] = useState(1);

  const ratio = payload.ratios[ratioIdx] ?? payload.defaultRatio;

  const rerollSave = useSave<void, number>({
    save: async () => {
      const nextVer = version + 1;
      await loomCanvasAiApi.startGenerateArtifactJob({
        agentId: payload.agentId,
        prompt: `${payload.prompt}\n\n[Quick Tweak Variant v${nextVer}]\nTone: ${tone}\nAccent: ${accent}\nAspect ratio: ${ratio}`,
        format: "html",
        outputPath: payload.outputPath,
        ...(payload.projectId ? { projectId: payload.projectId } : {}),
        ...(payload.cardId ? { cardId: payload.cardId } : {}),
        title: payload.title,
        images: [],
      });
      if (messageId) {
        await bestEffort(
          "openui-tweak-record",
          loomCanvasAiApi.recordPreflightState({
            agentId: payload.agentId,
            messageId,
            status: "submitted",
            summary: `${payload.title} · v${nextVer} · ${ratio}`,
          }),
        );
      }
      return nextVer;
    },
    onSaved: (nextVer) => {
      setVersion(nextVer);
    },
  });

  const disabled = !canInteract || rerollSave.pending;
  const isPortrait = ratio === "9:16" || ratio === "3:4";

  return (
    <BuiCard className="overflow-hidden p-0" data-testid="openui-tweak-card">
      {/* Canvas card inline preview header & stage */}
      <div className="space-y-2.5 p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate text-body-sm font-semibold text-foreground">
              {payload.title}
            </span>
            <Badge variant="secondary" className="shrink-0">
              {payload.kindLabel}
            </Badge>
          </div>
          <span className="shrink-0 font-mono text-caption text-muted-foreground tabular-nums">
            v{version} · {ratio}
          </span>
        </div>

        <div
          className={cn(
            "relative mx-auto overflow-hidden rounded-xl border border-border/70 transition-all duration-200",
            isPortrait ? "aspect-[3/4] max-w-52" : "aspect-[16/9] w-full",
            tone === "dark" ? "bg-foreground text-background" : "bg-secondary/50 text-foreground",
          )}
        >
          {payload.thumbnailUrl ? (
            <img
              src={payload.thumbnailUrl}
              alt={payload.title}
              loading="lazy"
              className={cn(
                "h-full w-full object-cover transition-opacity",
                tone === "dark" ? "opacity-80 invert-[0.88] hue-rotate-180" : "opacity-100",
              )}
            />
          ) : null}
          <div
            className="absolute right-3 bottom-3 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-caption font-medium text-primary-foreground shadow-sm"
            style={{ backgroundColor: accent }}
          >
            <Trans>Primary CTA</Trans>
          </div>
        </div>
      </div>

      {rerollSave.error ? (
        <div className="px-4 pb-2">
          <InlineFieldError message={errorText(rerollSave.error)} />
        </div>
      ) : null}

      {/* Compact bottom quick-tweak extension bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 bg-secondary/30 px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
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
            <ToggleGroupItem value="light" disabled={disabled}>
              <Sun className="size-3.5" aria-hidden="true" />
              <span>
                <Trans>Light</Trans>
              </span>
            </ToggleGroupItem>
            <ToggleGroupItem value="dark" disabled={disabled}>
              <Moon className="size-3.5" aria-hidden="true" />
              <span>
                <Trans>Dark</Trans>
              </span>
            </ToggleGroupItem>
          </ToggleGroup>

          <fieldset
            className="flex items-center gap-1.5 rounded-full border border-border bg-card px-2 py-1"
            aria-label={t`Accent color`}
          >
            {payload.accents.map((color, idx) => (
              <button
                key={`${color}-${idx}`}
                type="button"
                disabled={disabled}
                aria-label={t`Select accent ${idx + 1}`}
                aria-pressed={accent === color}
                onClick={() => setAccent(color)}
                className={cn(
                  "size-3.5 rounded-full border border-border/80 transition cursor-pointer",
                  accent === color
                    ? "ring-2 ring-primary ring-offset-1 scale-110"
                    : "opacity-80 hover:opacity-100",
                )}
                style={{ backgroundColor: color }}
              />
            ))}
          </fieldset>

          {payload.ratios.length > 1 ? (
            <Button
              type="button"
              variant="outline"
              size="xs"
              className="rounded-full font-mono tabular-nums"
              disabled={disabled}
              onClick={() => setRatioIdx((prev) => (prev + 1) % payload.ratios.length)}
            >
              {ratio}
            </Button>
          ) : null}
        </div>

        <Button
          type="button"
          size="sm"
          className="rounded-full px-3.5"
          disabled={disabled}
          onClick={() => rerollSave.run()}
        >
          <RefreshCw
            className={cn("size-3.5", rerollSave.pending && "animate-spin")}
            aria-hidden="true"
          />
          <span>
            {rerollSave.pending ? <Trans>Generating…</Trans> : <Trans>New variant</Trans>}
          </span>
        </Button>
      </div>
    </BuiCard>
  );
}
