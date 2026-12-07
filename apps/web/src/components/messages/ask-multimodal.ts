import { t } from "@lingui/core/macro";
import type { AskAction } from "@opendesignbot/contracts";
import { resolveAskChoice } from "@opendesignbot/core";
import type { AskBlock } from "./AskCard";

export type AskResolvedAssetForAnswer = {
  source: "canvas" | "library" | "upload";
  title: string;
  kindLabel?: string | undefined;
  canvasRef?: string | undefined;
  workspacePath?: string | undefined;
};

export function isVisualAskAction(action: AskAction): boolean {
  return Boolean(
    action.imageUrl ||
      action.canvasCardId ||
      (action.colors && action.colors.length > 0) ||
      action.description,
  );
}

export function isInteractiveMultiModeAsk(block: AskBlock): boolean {
  return Boolean(block.allowMultiple || block.assetPicker?.enabled || block.allowCustomInput);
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
  customNote,
  allowMultiple,
}: {
  selectedActions: readonly AskAction[];
  assets: readonly AskResolvedAssetForAnswer[];
  customNote: string;
  allowMultiple?: boolean;
}): string {
  const note = customNote.trim();
  if (!allowMultiple && selectedActions.length === 1 && assets.length === 0 && !note) {
    return selectedActions[0]!.id;
  }

  const sections: string[] = [];
  if (selectedActions.length > 0) {
    const formattedChoices = selectedActions
      .map((action) => `${action.label} (${action.id})`)
      .join(", ");
    sections.push(t`Selected options: ${formattedChoices}`);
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
  assetLines: string[];
  customNote?: string | undefined;
};

/** Parses stored answered text back into highlighted choice ids, asset lines, and custom note. */
export function parseAnsweredMultimodalSummary(
  answer: string | undefined,
  actions?: readonly AskAction[],
): ParsedAnsweredMultimodalSummary {
  if (!answer) return { selectedActionIds: [], assetLines: [] };
  const exact = resolveAskChoice(answer, actions);
  if (exact) {
    return { selectedActionIds: [exact.id], assetLines: [] };
  }

  const selectedActionIds: string[] = [];
  const assetLines: string[] = [];
  const customNoteLines: string[] = [];
  let section: "none" | "assets" | "note" = "none";

  for (const rawLine of answer.split("\n")) {
    const line = rawLine.trimEnd();
    const optionsPrefix = ["Selected options:", "已选选项："].find((prefix) =>
      line.startsWith(prefix),
    );
    if (optionsPrefix) {
      section = "none";
      const body = line.slice(optionsPrefix.length);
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
    if (line === "Selected assets:" || line === "已选资产：") {
      section = "assets";
      continue;
    }
    const notePrefix = ["Additional notes:", "补充说明："].find((prefix) =>
      line.startsWith(prefix),
    );
    if (notePrefix) {
      section = "note";
      const rest = line.slice(notePrefix.length).trim();
      if (rest) customNoteLines.push(rest);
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
  return { selectedActionIds, assetLines, customNote };
}
