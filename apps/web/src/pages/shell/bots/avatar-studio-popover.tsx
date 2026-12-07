import { Trans, useLingui } from "@lingui/react/macro";
import type { BotAvatarSet } from "@opendesignbot/contracts";
import type { CroodlesAvatarSpec } from "@opendesignbot/core";
import {
  botLookState,
  CROODLES_TOP_COLORS,
  croodlesSpecFromIdentity,
  encodeCroodlesAvatarValue,
  parseCroodlesAvatarValue,
  randomCroodlesSpec,
} from "@opendesignbot/core";
import {
  BotAvatar,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@opendesignbot/ui-web";
import { Button } from "@opendesignbot/ui-web/components/ui/button";
import {
  Check,
  Pencil,
  Shuffle,
  Upload,
  X,
} from "lucide-react";
import type { ClipboardEvent, DragEvent } from "react";
import { useRef, useState } from "react";

/** Single-row color palette: 6 original Croodles colors + 2 studio accents. */
const CROODLES_ROW_COLORS: readonly string[] = [
  ...CROODLES_TOP_COLORS,
  "#FF5EB1",
  "#1CC3B0",
];

function randomRowColor(exclude?: string): string {
  const pool = exclude
    ? CROODLES_ROW_COLORS.filter((c) => c.toLowerCase() !== exclude.toLowerCase())
    : CROODLES_ROW_COLORS;
  return pool[Math.floor(Math.random() * pool.length)] ?? CROODLES_ROW_COLORS[0] ?? "#0FA958";
}

function generateSixRandomChoices(firstValue?: string | null): string[] {
  const list: string[] = [];
  const usedColors: string[] = [];
  if (firstValue && parseCroodlesAvatarValue(firstValue)) {
    list.push(firstValue);
    const parsed = parseCroodlesAvatarValue(firstValue);
    if (parsed) usedColors.push(parsed.color);
  }
  while (list.length < 6) {
    const color = randomRowColor(usedColors[usedColors.length - 1]);
    usedColors.push(color);
    list.push(encodeCroodlesAvatarValue(color, randomCroodlesSpec()));
  }
  return list;
}

function cropImageFileToDataUrl(file: File, onReady: (dataUrl: string) => void) {
  if (!file.type.startsWith("image/")) return;
  const reader = new FileReader();
  reader.onload = (event) => {
    const src = event.target?.result as string;
    if (!src) return;
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d");
      const targetSize = 256;
      canvas.width = targetSize;
      canvas.height = targetSize;
      if (!ctx) return;

      ctx.beginPath();
      ctx.arc(targetSize / 2, targetSize / 2, targetSize / 2, 0, Math.PI * 2);
      ctx.clip();

      const minDim = Math.min(img.width, img.height);
      const sx = (img.width - minDim) / 2;
      const sy = (img.height - minDim) / 2;
      ctx.drawImage(img, sx, sy, minDim, minDim, 0, 0, targetSize, targetSize);

      onReady(canvas.toDataURL("image/webp", 0.9));
    };
    img.src = src;
  };
  reader.readAsDataURL(file);
}

/**
 * Simplified Bot look picker:
 * - 6 randomized Croodles quick-pick avatars (each with its own random look & color)
 * - "Randomize" button refreshes all 6 picks + colors and selects a fresh avatar
 * - "Upload avatar" custom image upload button
 * - Single-row color dots
 */
export function BotLookPicker({
  value,
  identity,
  onChange,
}: {
  value: string;
  identity?: string;
  organicIdentities?: readonly string[];
  avatarSet?: BotAvatarSet;
  onAvatarSetChange?: (set: BotAvatarSet, value: string) => void;
  onChange: (value: string, identity?: string) => void;
}) {
  const { t } = useLingui();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { photo } = botLookState(value);
  const parsedCroodles = parseCroodlesAvatarValue(value);
  const activeSpec: CroodlesAvatarSpec =
    parsedCroodles?.spec ?? croodlesSpecFromIdentity(identity || "loom-bot");
  const activeColor = parsedCroodles?.color ?? CROODLES_ROW_COLORS[0] ?? "#0FA958";

  const [choices, setChoices] = useState<string[]>(() =>
    generateSixRandomChoices(parsedCroodles ? value : null),
  );

  function handleRandomizeAll() {
    const nextChoices = generateSixRandomChoices(null);
    setChoices(nextChoices);
    if (nextChoices[0]) {
      onChange(nextChoices[0]);
    }
  }

  function handlePickColor(color: string) {
    const nextVal = encodeCroodlesAvatarValue(color, activeSpec);
    setChoices((prev) =>
      prev.map((item) => (item === value ? nextVal : item)),
    );
    onChange(nextVal);
  }

  return (
    <div className="space-y-3.5" data-testid="croodles-look-picker">
      {/* 6 randomized Croodles quick picks */}
      <div className="grid grid-cols-6 place-items-center gap-2">
        {choices.map((choiceVal, index) => {
          const selected = !photo && value === choiceVal;
          return (
            <button
              key={`${index}-${choiceVal}`}
              type="button"
              aria-label={t`Random avatar option ${index + 1}`}
              aria-pressed={selected}
              onClick={() => onChange(choiceVal)}
              className={`flex size-12 items-center justify-center rounded-full p-0.5 transition-transform hover:scale-105 active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                selected ? "ring-2 ring-foreground ring-offset-2 ring-offset-popover" : ""
              }`}
            >
              <BotAvatar color={choiceVal} size={44} />
            </button>
          );
        })}
      </div>

      {/* Primary actions: Random Avatar + Custom Image Upload */}
      <div className="grid grid-cols-2 gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-testid="croodles-randomize-btn"
          onClick={handleRandomizeAll}
          className="h-9 gap-1.5 rounded-full text-label font-medium"
        >
          <Shuffle size={14} />
          {t`Randomize`}
        </Button>

        <Button
          type="button"
          variant="outline"
          size="sm"
          data-testid="avatar-upload-btn"
          onClick={() => fileInputRef.current?.click()}
          className="h-9 gap-1.5 rounded-full text-label font-medium"
        >
          <Upload size={14} />
          {photo ? t`Change avatar` : t`Upload avatar`}
        </Button>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) {
              cropImageFileToDataUrl(file, (dataUrl) => onChange(dataUrl));
            }
            event.target.value = "";
          }}
        />
      </div>

      {/* Single-row color dots */}
      <div className="flex items-center justify-center gap-2.5 pt-0.5">
        {CROODLES_ROW_COLORS.map((color) => {
          const selected = !photo && activeColor.toLowerCase() === color.toLowerCase();
          return (
            <button
              key={color}
              type="button"
              onClick={() => handlePickColor(color)}
              aria-label={t`Color ${color}`}
              aria-pressed={selected}
              className={`size-6 shrink-0 rounded-full border transition-transform hover:scale-110 active:scale-95 focus-visible:ring-2 focus-visible:ring-ring ${
                selected
                  ? "scale-105 border-transparent ring-2 ring-foreground ring-offset-2 ring-offset-popover"
                  : "border-border"
              }`}
              style={{ backgroundColor: color }}
            />
          );
        })}
      </div>
    </div>
  );
}

export interface AvatarStudioPopoverProps {
  value: string;
  identity?: string;
  status?: string;
  avatarSet?: BotAvatarSet;
  size?: number;
  onChange: (value: string, avatarSet?: BotAvatarSet) => void;
  disabled?: boolean;
}

export function AvatarStudioPopover({
  value,
  identity,
  status,
  avatarSet = "croodles",
  size = 72,
  onChange,
  disabled = false,
}: AvatarStudioPopoverProps) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragOver(false);
    const file = event.dataTransfer.files?.[0];
    if (file) cropImageFileToDataUrl(file, (dataUrl) => onChange(dataUrl));
  }

  function handlePaste(event: ClipboardEvent<HTMLDivElement>) {
    const items = event.clipboardData?.items;
    if (!items) return;
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      if (!item?.type.startsWith("image/")) continue;
      const file = item.getAsFile();
      if (file) {
        cropImageFileToDataUrl(file, (dataUrl) => onChange(dataUrl));
        break;
      }
    }
  }

  return (
    <>
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen(true)}
        className="group relative cursor-pointer rounded-full outline-none transition-transform hover:scale-[1.03] focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={t`Customize bot avatar`}
        data-testid="avatar-studio-trigger"
      >
        <BotAvatar
          color={value}
          identity={identity}
          size={size}
          status={status}
          avatarSet={avatarSet}
        />
        <div className="absolute -right-1 -bottom-1 flex size-6 items-center justify-center rounded-full border-2 border-background bg-secondary text-foreground shadow-md opacity-0 transition group-hover:scale-110 group-hover:opacity-100 group-focus-visible:opacity-100 [@media(hover:none)]:opacity-100">
          <Pencil size={12} />
        </div>
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          showCloseButton={false}
          className="w-[384px] max-w-full gap-4 overflow-hidden rounded-3xl p-6 sm:max-w-[384px]"
          data-testid="avatar-studio"
          onDragOver={(event) => {
            event.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
          onPaste={handlePaste}
        >
          <DialogHeader className="flex-row items-center justify-between space-y-0">
            <DialogTitle className="text-body font-semibold tracking-tight">
              <Trans>Avatar Studio</Trans>
            </DialogTitle>
            <DialogDescription className="sr-only">
              <Trans>Choose a bot avatar, randomize, or upload an image</Trans>
            </DialogDescription>
            <Button
              variant="ghost"
              size="icon-sm"
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-full text-muted-foreground"
              aria-label={t`Close`}
            >
              <X size={16} />
            </Button>
          </DialogHeader>

          <div
            className={`flex flex-col items-center justify-center rounded-2xl py-2 transition-colors ${
              dragOver ? "bg-primary/10 ring-1 ring-primary/40" : ""
            }`}
          >
            <BotAvatar
              color={value}
              identity={identity}
              size={92}
              status={status}
              avatarSet={avatarSet}
            />
          </div>

          <BotLookPicker
            value={value}
            identity={identity}
            avatarSet={avatarSet}
            onChange={(next) => onChange(next)}
          />

          <DialogFooter className="rounded-b-3xl border-border sm:justify-end">
            <Button variant="secondary" size="sm" type="button" onClick={() => setOpen(false)}>
              <Check size={14} />
              <Trans>Done</Trans>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
