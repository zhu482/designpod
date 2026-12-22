import type { AskAction } from "@designpod/contracts";
import { resolveAskChoice } from "@designpod/core";
import { t } from "@lingui/core/macro";
import type { AskBlock } from "./AskCard";

export type AskResolvedAssetForAnswer = {
  source: "canvas" | "library" | "upload";
  title: string;
  kindLabel?: string | undefined;
  canvasRef?: string | undefined;
  workspacePath?: string | undefined;
};

export function hasAskActionMedia(action: AskAction): boolean {
  return Boolean(
    action.imageUrl || action.canvasCardId || (action.colors && action.colors.length > 0),
  );
}

export function isVisualAskAction(action: AskAction): boolean {
  return Boolean(hasAskActionMedia(action) || action.description);
}

export type AskEditableOutlineRow = {
  id: string;
  title: string;
  note?: string | undefined;
  enabled: boolean;
};

export function isInteractiveMultiModeAsk(block: AskBlock): boolean {
  return Boolean(
    block.allowMultiple ||
      block.assetPicker?.enabled ||
      block.allowCustomInput ||
      (block.outline && block.outline.length > 0),
  );
}

function sourceLabelFor(source: AskResolvedAssetForAnswer["source"]): string {
  switch (source) {
    case "canvas":
      return t`Canvas`;
    case "library":
      return t`Library`;
    case "upload":
      return t`Local upload`;
  }
}

/**
 * Formats user selections from a multimodal AskCard into a single durable answer string.
 * Plain single-option answers return the bare action id to stay 100% compatible with legacy cards.
 */
export function formatMultimodalAskAnswer({
  selectedActions,
  assets,
  outline,
  customNote,
  allowMultiple,
}: {
  selectedActions: readonly AskAction[];
  assets: readonly AskResolvedAssetForAnswer[];
  outline?: readonly AskEditableOutlineRow[] | undefined;
  customNote: string;
  allowMultiple?: boolean;
}): string {
  const note = customNote.trim();
  const enabledOutline = (outline ?? []).filter((item) => item.enabled && item.title.trim());
  if (
    !allowMultiple &&
    selectedActions.length === 1 &&
    assets.length === 0 &&
    enabledOutline.length === 0 &&
    !note
  ) {
    return selectedActions[0]!.id;
  }

  const sections: string[] = [];
  if (selectedActions.length > 0) {
    const formattedChoices = selectedActions
      .map((action) => `${action.label} (${action.id})`)
      .join(", ");
    sections.push(t`Selected options: ${formattedChoices}`);
  }
  if (enabledOutline.length > 0) {
    const outlineLines = enabledOutline
      .map((item, idx) => {
        const cleanTitle = item.title.replace(/\s+/g, " ").trim();
        const cleanNote = item.note?.replace(/\s+/g, " ").trim();
        return cleanNote ? `${idx + 1}. ${cleanTitle} (${cleanNote})` : `${idx + 1}. ${cleanTitle}`;
      })
      .join("\n");
    sections.push(t`Confirmed outline:\n${outlineLines}`);
  }
  if (assets.length > 0) {
    const assetLines = assets.map((asset) => {
      const sourceLabel = sourceLabelFor(asset.source);
      const tag = asset.kindLabel ? `${sourceLabel} · ${asset.kindLabel}` : sourceLabel;
      const meta = [
        asset.canvasRef,
        asset.workspacePath ? `path: ${asset.workspacePath}` : undefined,
      ]
        .filter(Boolean)
        .join(", ");
      return `- [${tag}] ${asset.title}${meta ? ` (${meta})` : ""}`;
    });
    const joinedAssets = assetLines.join("\n");
    sections.push(t`Selected assets:\n${joinedAssets}`);
  }
  if (note) {
    sections.push(t`Additional notes: ${note}`);
  }
  return sections.join("\n");
}

export type ParsedAnsweredMultimodalSummary = {
  selectedActionIds: string[];
  outlineLines: string[];
  assetLines: string[];
  customNote?: string | undefined;
};

const OPTIONS_HEADER_RE = /^(?:Selected options:|已选选项：)/;
const OUTLINE_HEADER_RE = /^(?:Confirmed outline:|已确认大纲：)$/;
const ASSETS_HEADER_RE = /^(?:Selected assets:|已选素材：|已选资产：)$/;
const NOTES_HEADER_RE = /^(?:Additional notes:|补充说明：)/;

/** Parses stored answered text back into highlighted choice ids, outline lines, asset lines, and custom note. */
export function parseAnsweredMultimodalSummary(
  answer: string | undefined,
  actions?: readonly AskAction[],
): ParsedAnsweredMultimodalSummary {
  if (!answer) return { selectedActionIds: [], outlineLines: [], assetLines: [] };
  const exact = resolveAskChoice(answer, actions);
  if (exact) {
    return { selectedActionIds: [exact.id], outlineLines: [], assetLines: [] };
  }

  const selectedActionIds: string[] = [];
  const outlineLines: string[] = [];
  const assetLines: string[] = [];
  const customNoteLines: string[] = [];
  let section: "none" | "outline" | "assets" | "note" = "none";

  for (const rawLine of answer.split("\n")) {
    const line = rawLine.trimEnd();
    const optionsMatch = OPTIONS_HEADER_RE.exec(line);
    if (optionsMatch) {
      section = "none";
      const body = line.slice(optionsMatch[0].length);
      if (actions?.length) {
        for (const action of actions) {
          if (
            body.includes(`(${action.id})`) ||
            body
              .split(/[、,]/)
              .some((part) => part.trim().toLowerCase() === action.label.trim().toLowerCase())
          ) {
            if (!selectedActionIds.includes(action.id)) {
              selectedActionIds.push(action.id);
            }
          }
        }
      }
      continue;
    }
    if (OUTLINE_HEADER_RE.test(line)) {
      section = "outline";
      continue;
    }
    if (ASSETS_HEADER_RE.test(line)) {
      section = "assets";
      continue;
    }
    const noteMatch = NOTES_HEADER_RE.exec(line);
    if (noteMatch) {
      section = "note";
      const rest = line.slice(noteMatch[0].length).trim();
      if (rest) customNoteLines.push(rest);
      continue;
    }
    if (section === "outline" && line.trim()) {
      outlineLines.push(line.trim());
      continue;
    }
    if (section === "assets" && line.startsWith("- ")) {
      assetLines.push(line.slice(2).trim());
      continue;
    }
    if (section === "note") {
      customNoteLines.push(line);
    }
  }

  const customNote = customNoteLines.join("\n").trim() || undefined;
  return { selectedActionIds, outlineLines, assetLines, customNote };
}
