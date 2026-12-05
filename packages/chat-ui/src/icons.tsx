import { Check, Copy, Globe, Image, LOOM_ICON_STROKE_WIDTH } from "@opendesignbot/ui-web/icons";

export function CopyIcon() {
  return <Copy size={14} strokeWidth={LOOM_ICON_STROKE_WIDTH} aria-hidden="true" />;
}

export function CheckIcon() {
  return <Check size={14} strokeWidth={LOOM_ICON_STROKE_WIDTH} aria-hidden="true" />;
}

export function ImageIcon() {
  return <Image size={14} strokeWidth={LOOM_ICON_STROKE_WIDTH} aria-hidden="true" />;
}

export function GlobeIcon() {
  return <Globe size={16} strokeWidth={LOOM_ICON_STROKE_WIDTH} aria-hidden="true" />;
}
