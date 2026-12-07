import type { BotAvatarSet, BotColorDef } from "@opendesignbot/contracts";
import { BOT_COLOR_LIST, BOT_COLORS } from "@opendesignbot/contracts";
import type { CroodlesAvatarSpec, LogoAvatarActivity } from "@opendesignbot/core";
import {
  avatarIdentitySeed,
  CROODLES_AVATAR_VIEWBOX,
  CROODLES_TOP_COLORS,
  croodlesSpecFromIdentity,
  DEFAULT_BOT_AVATAR_COLOR,
  isRunWorking,
  parseCroodlesAvatarValue,
  renderCroodlesSvgBody,
  resolvePersonaColorDef,
  SHIPPED_BOT_AVATAR_SHAPE_KEYS,
  SHIPPED_BOT_AVATAR_SHAPES,
} from "@opendesignbot/core";
import { memo, useMemo } from "react";
import { cn } from "./lib/utils.js";
import "./styles.css";

export type { BotColorDef };
export { BOT_COLOR_LIST, BOT_COLORS, DEFAULT_BOT_AVATAR_COLOR, resolvePersonaColorDef };

export const BOT_SHAPES = SHIPPED_BOT_AVATAR_SHAPES;
export const SHIPPED_SHAPE_KEYS = SHIPPED_BOT_AVATAR_SHAPE_KEYS;
const FALLBACK_SHAPE_PATH = BOT_SHAPES.hex ?? "";
export const BOT_MASCOT_SHAPES = SHIPPED_SHAPE_KEYS.map(
  (k) => BOT_SHAPES[k] ?? FALLBACK_SHAPE_PATH,
);

export function parseBotAvatar(
  rawColor: string,
  _identity?: string,
): {
  color: string;
  shapeIndex?: number;
  croodlesSpec?: CroodlesAvatarSpec;
  isImage: boolean;
  imageUrl?: string;
} {
  if (!rawColor) return { color: "#F97316", isImage: false };
  // Only data: image URLs are rendered. Arbitrary http(s)/blob values in `color`
  // must not become <img src> (SSRF / tracking when other members view the bot).
  if (rawColor.startsWith("data:image/")) {
    return { color: "#F97316", isImage: true, imageUrl: rawColor };
  }
  const croodles = parseCroodlesAvatarValue(rawColor);
  if (croodles) {
    return {
      color: croodles.color,
      croodlesSpec: croodles.spec,
      isImage: false,
    };
  }
  if (rawColor.includes("::shape_")) {
    const parts = rawColor.split("::shape_");
    const rawShapeIdx = parts[1] ?? "0";
    const parsedShapeIdx = /^\d+$/.test(rawShapeIdx) ? Number(rawShapeIdx) : 0;
    const shapeIdx = Number.isSafeInteger(parsedShapeIdx) ? parsedShapeIdx : 0;
    return {
      color: parts[0] || "#F97316",
      shapeIndex: shapeIdx % SHIPPED_SHAPE_KEYS.length,
      isImage: false,
    };
  }
  return { color: rawColor, isImage: false };
}

const AVATAR_HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

export function defaultBotAvatarValue(rawColor: string): string {
  const parsed = parseBotAvatar(rawColor);
  if (rawColor && !parsed.isImage && AVATAR_HEX.test(parsed.color)) return parsed.color;
  return DEFAULT_BOT_AVATAR_COLOR;
}

export interface BotAvatarProps {
  color: string;
  avatarSet?: BotAvatarSet;
  activity?: LogoAvatarActivity;
  size?: number;
  status?: string;
  identity?: string;
  className?: string;
}

export const BotAvatar = memo(function BotAvatar({
  color,
  size = 36,
  status,
  identity = "",
  className,
}: BotAvatarProps) {
  const isWorking = isRunWorking(status);

  const parsed = useMemo(() => parseBotAvatar(color, identity), [color, identity]);
  const effectiveId = identity || parsed.color || "agent";

  const colorDef = useMemo(
    () => resolvePersonaColorDef(effectiveId, parsed.color),
    [effectiveId, parsed.color],
  );

  if (parsed.isImage && parsed.imageUrl) {
    return (
      <div
        className={cn("odb-bot-avatar relative shrink-0 select-none", className)}
        data-working={isWorking}
        style={{ width: size, height: size }}
      >
        <div className="odb-bot-avatar-picture relative flex h-full w-full items-center justify-center overflow-hidden rounded-full border border-border bg-secondary">
          <img src={parsed.imageUrl} alt="" className="h-full w-full object-cover" />
        </div>
        {isWorking ? (
          <svg
            className="odb-bot-avatar-ring odb-bot-avatar-ring-working pointer-events-none absolute overflow-visible"
            style={{
              inset: -5,
              width: size + 10,
              height: size + 10,
            }}
            viewBox="0 0 56 56"
            fill="none"
            aria-hidden="true"
          >
            <circle
              cx="28"
              cy="28"
              r="24"
              className="stroke-status-working"
              strokeWidth="3"
              strokeLinecap="round"
              strokeDasharray="52 96"
            />
          </svg>
        ) : null}
      </div>
    );
  }

  // All non-photo bots across Loom render with the unified original Croodles doodle system
  // (explicit `::croodles_` specs or deterministic Croodles derived from identity + color).
  const spec = parsed.croodlesSpec ?? croodlesSpecFromIdentity(effectiveId);
  const rawTopColor = parsed.croodlesSpec ? parsed.color : colorDef.hex;
  const topColor =
    rawTopColor.toLowerCase() === "#ffffff" || rawTopColor.toLowerCase() === "#fff"
      ? (CROODLES_TOP_COLORS[avatarIdentitySeed(effectiveId) % CROODLES_TOP_COLORS.length] ??
        "#000000")
      : rawTopColor;
  return (
    <CroodlesAvatar
      spec={spec}
      topColor={topColor}
      size={size}
      isWorking={isWorking}
      className={className}
    />
  );
});

/** Original Croodles doodle portrait (Vijay Verma, CC BY 4.0). */
function CroodlesAvatar({
  spec,
  topColor,
  size,
  isWorking,
  className,
}: {
  spec: CroodlesAvatarSpec;
  topColor: string;
  size: number;
  isWorking: boolean;
  className?: string;
}) {
  const body = useMemo(() => renderCroodlesSvgBody(spec, topColor), [spec, topColor]);
  return (
    <div
      className={cn(
        "odb-bot-avatar odb-croodles-avatar relative shrink-0 select-none",
        className,
      )}
      data-working={isWorking}
      data-croodles="true"
      style={{ width: size, height: size, flex: "none" }}
    >
      <div className="relative flex h-full w-full items-center justify-center overflow-hidden rounded-full border border-border/70 bg-white">
        <svg
          viewBox={CROODLES_AVATAR_VIEWBOX}
          fill="none"
          aria-hidden="true"
          className="h-full w-full"
          style={{ width: size, height: size, flex: "none" }}
          dangerouslySetInnerHTML={{
            __html: `<g transform="translate(0 8)">${body}</g>`,
          }}
        />
      </div>
      {isWorking ? (
        <svg
          className="odb-bot-avatar-ring odb-bot-avatar-ring-working pointer-events-none absolute overflow-visible"
          style={{
            inset: -5,
            width: size + 10,
            height: size + 10,
          }}
          viewBox="0 0 56 56"
          fill="none"
          aria-hidden="true"
        >
          <circle
            cx="28"
            cy="28"
            r="24"
            className="stroke-status-working"
            strokeWidth="3"
            strokeLinecap="round"
            strokeDasharray="52 96"
          />
        </svg>
      ) : null}
    </div>
  );
}

/** Kept as a compatibility export rendering a Croodles avatar button. */
export function BotShapePreview({
  shapeIndex,
  identity,
  label,
  color,
  selected,
  onClick,
}: {
  shapeIndex?: number;
  identity?: string;
  label?: string;
  color: string;
  selected?: boolean;
  onClick?: () => void;
}) {
  const previewIdentity =
    identity ?? (shapeIndex !== undefined ? `shape-preview-${shapeIndex}` : "preview");
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label ?? previewIdentity}
      aria-pressed={selected ?? false}
      className={cn(
        "relative flex size-11 items-center justify-center rounded-xl transition-transform hover:scale-105 active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-popover",
        selected
          ? "ring-2 ring-primary ring-offset-2 ring-offset-popover bg-white/10"
          : "hover:bg-white/5",
      )}
    >
      <BotAvatar color={color} identity={previewIdentity} size={32} />
    </button>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <div className={cn("flex items-center gap-3", className)}>
      <span className="inline-flex h-11 w-11 items-center justify-center overflow-hidden rounded-2xl border border-border/80 bg-white shadow-xs">
        <img src="/favicon.png" alt="" className="h-full w-full object-cover" draggable={false} />
      </span>
      {/* off-scale: wordmark sized to the 44px logo mark */}
      <span className="font-[Aeonik,ui-sans-serif] text-[28px] tracking-tight text-foreground">
        Open DesignBot
      </span>
    </div>
  );
}
