import type { LoomPersonalAsset } from "@designpod/canvas-contracts/ipc";
import { loomPersonalAssetsApi } from "../../../../lib/loom/loom-api-client";

export interface LinkedAssetTile {
  asset: LoomPersonalAsset;
  isImage: boolean;
  alias: string;
  ext: string;
}

export function serializeMentionEditor(root: HTMLElement): string {
  if (
    !root.textContent?.replace(/\u200B/g, "").trim() &&
    root.querySelectorAll("[data-mention-alias]").length === 0
  ) {
    return root.textContent?.replace(/\u200B/g, "") ?? "";
  }
  let out = "";
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      out += (node.textContent ?? "").replace(/\u00A0/g, " ").replace(/\u200B/g, "");
      return;
    }
    if (!(node instanceof HTMLElement)) return;
    const alias = node.dataset.mentionAlias;
    if (alias) {
      out += `@${alias}`;
      return;
    }
    if (node.tagName === "BR") {
      out += "\n";
      return;
    }
    const isBlock = node !== root && (node.tagName === "DIV" || node.tagName === "P");
    if (isBlock && out.length > 0 && !out.endsWith("\n")) {
      out += "\n";
    }
    node.childNodes.forEach(walk);
  };
  root.childNodes.forEach(walk);
  return out;
}

export function createMentionChipElement(tile: LinkedAssetTile): HTMLSpanElement {
  const chip = document.createElement("span");
  chip.contentEditable = "false";
  chip.dataset.mentionAlias = tile.alias;
  chip.className =
    "inline-flex items-center gap-1 align-middle mx-0.5 rounded-[7px] border border-border bg-card px-1.5 py-0.5 text-label font-medium leading-[16px] text-foreground shadow-2xs select-none";

  if (tile.isImage) {
    const img = document.createElement("img");
    img.src = loomPersonalAssetsApi.fileUrl(tile.asset.id);
    img.alt = tile.asset.name;
    img.className = "size-4 shrink-0 rounded-[4px] object-cover pointer-events-none";
    chip.appendChild(img);
  } else {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("class", "size-3.5 shrink-0 text-muted-foreground pointer-events-none");
    const p1 = document.createElementNS("http://www.w3.org/2000/svg", "path");
    p1.setAttribute("d", "M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z");
    const p2 = document.createElementNS("http://www.w3.org/2000/svg", "path");
    p2.setAttribute("d", "M14 2v4a2 2 0 0 0 2 2h4");
    svg.appendChild(p1);
    svg.appendChild(p2);
    chip.appendChild(svg);
  }

  const label = document.createElement("span");
  label.textContent = `@${tile.alias}`;
  chip.appendChild(label);
  return chip;
}

export function hydrateMentionEditor(
  root: HTMLElement,
  text: string,
  tilesByAlias: ReadonlyMap<string, LinkedAssetTile>,
) {
  root.innerHTML = "";
  if (!text) return;
  const parts = text.split(/(@(?:图\d+|图片\d+|文件\d+|文档\d+|Image\d+|File\d+)|\n)/g);
  for (const part of parts) {
    if (!part) continue;
    if (part === "\n") {
      root.appendChild(document.createElement("br"));
      continue;
    }
    if (part.startsWith("@")) {
      const tile = tilesByAlias.get(part.slice(1));
      if (tile) {
        root.appendChild(createMentionChipElement(tile));
        continue;
      }
    }
    root.appendChild(document.createTextNode(part));
  }
}
