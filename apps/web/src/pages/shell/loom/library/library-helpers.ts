import type { LoomLibraryModalityFilter } from "@designpod/canvas-contracts/library";
import type { MessageDescriptor } from "@lingui/core";
import { t as coreT, msg } from "@lingui/core/macro";
import type { LibraryItem } from "../LoomLibraryDetailModal";

export type LibraryViewMode = "masonry" | "list" | "graph";
export type CollectionFilter = "all" | "recent" | "starred" | "unorganized";

export const LIBRARY_PAGE_SIZE = 60;

export const MODALITY_FILTER_LABELS: Partial<Record<LoomLibraryModalityFilter, MessageDescriptor>> =
  {
    all: msg`All`,
    image: msg`Images`,
    video: msg`Videos`,
    webpage: msg`Webpages`,
    presentation: msg`Slides`,
    whiteboard: msg`Whiteboards`,
    doc: msg`Docs`,
    audio: msg`Audio`,
    table: msg`Tables`,
    code: msg`Code`,
    "design-systems": msg`Design Specs`,
  };

export function extFromName(name: string, mime: string): string {
  const m = /\.([a-zA-Z0-9]{1,8})$/.exec(name.trim());
  if (m?.[1]) return m[1].toUpperCase();
  if (mime.includes("png")) return "PNG";
  if (mime.includes("jpeg") || mime.includes("jpg")) return "JPG";
  if (mime.includes("webp")) return "WEBP";
  if (mime.includes("pdf")) return "PDF";
  if (mime.includes("markdown")) return "MD";
  if (mime.includes("csv") || mime.includes("spreadsheet")) return "XLSX";
  if (mime.includes("mpeg") || mime.includes("mp3")) return "MP3";
  if (mime.includes("wav")) return "WAV";
  if (mime.includes("mp4")) return "MP4";
  return "FILE";
}

export function formatDateBucketLabel(ms: number): string {
  const d = new Date(ms);
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const dayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((todayStart - dayStart) / 86_400_000);
  if (diffDays === 0) return coreT`Today`;
  if (diffDays === 1) return coreT`Yesterday`;
  if (d.getFullYear() === now.getFullYear()) {
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

export function formatTimeHHmm(ms: number): string {
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function getFileExtBadge(item: LibraryItem): string {
  if (item.extLabel && item.extLabel !== "FILE") return item.extLabel;
  switch (item.modality) {
    case "doc":
      return coreT`Text`;
    case "audio":
      return coreT`Audio`;
    case "table":
      return coreT`Table`;
    case "code":
      return coreT`Code`;
    case "video":
      return item.subkind === "clip" ? coreT`Clip` : coreT`Video`;
    case "webpage":
      return coreT`Web`;
    case "presentation":
      return "PPT";
    case "whiteboard":
      return coreT`Board`;
    default:
      return coreT`File`;
  }
}
