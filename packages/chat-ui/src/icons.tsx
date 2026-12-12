import { Check, Copy, Globe, Image, DESIGNPOD_ICON_STROKE_WIDTH } from "@designpod/ui-web/icons";

export function CopyIcon() {
  return <Copy size={14} strokeWidth={DESIGNPOD_ICON_STROKE_WIDTH} aria-hidden="true" />;
}

export function CheckIcon() {
  return <Check size={14} strokeWidth={DESIGNPOD_ICON_STROKE_WIDTH} aria-hidden="true" />;
}

export function ImageIcon() {
  return <Image size={14} strokeWidth={DESIGNPOD_ICON_STROKE_WIDTH} aria-hidden="true" />;
}

export function GlobeIcon() {
  return <Globe size={16} strokeWidth={DESIGNPOD_ICON_STROKE_WIDTH} aria-hidden="true" />;
}
