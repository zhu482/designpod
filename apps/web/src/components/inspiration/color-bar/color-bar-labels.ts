import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import type { GalleryColorName } from "./color-bar-model";

/** zhFallback covers descriptors that are not yet compiled into the zh-CN catalog. */
export const GALLERY_COLOR_NAME_LABELS: Record<
  GalleryColorName,
  { readonly label: MessageDescriptor; readonly zhFallback: string }
> = {
  black: { label: msg({ id: "gallery.color.black", message: "Black" }), zhFallback: "\u9ed1" },
  gray: { label: msg({ id: "gallery.color.gray", message: "Gray" }), zhFallback: "\u7070" },
  white: { label: msg({ id: "gallery.color.white", message: "White" }), zhFallback: "\u767d" },
  pink: { label: msg({ id: "gallery.color.pink", message: "Pink" }), zhFallback: "\u7c89" },
  red: { label: msg({ id: "gallery.color.red", message: "Red" }), zhFallback: "\u7ea2" },
  orange: { label: msg({ id: "gallery.color.orange", message: "Orange" }), zhFallback: "\u6a59" },
  yellow: { label: msg({ id: "gallery.color.yellow", message: "Yellow" }), zhFallback: "\u9ec4" },
  green: { label: msg({ id: "gallery.color.green", message: "Green" }), zhFallback: "\u7eff" },
  cyan: { label: msg({ id: "gallery.color.cyan", message: "Cyan" }), zhFallback: "\u9752" },
  blue: { label: msg({ id: "gallery.color.blue", message: "Blue" }), zhFallback: "\u84dd" },
  purple: { label: msg({ id: "gallery.color.purple", message: "Purple" }), zhFallback: "\u7d2b" },
};

export const GALLERY_COLOR_SECTION_LABEL = {
  label: msg({ id: "gallery.section.color", message: "Color" }),
  zhFallback: "\u989c\u8272",
} as const;
