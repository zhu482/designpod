export type Panel = "workspace" | "pages" | "settings" | "create-group" | "group-settings" | null;
export type RightPanelState = { panel: Panel };

/** Panels that are safe to remember across reloads. */
const durablePanels: readonly (string | null)[] = [
  "workspace",
  "computer",
  "routines",
  "pages",
  "settings",
  "routine",
  "group-settings",
  null,
];

export function rightPanelStorageKey(
  userId: string,
  spaceId: string,
  kind: "bot" | "group",
  targetId: string,
): string {
  return `rakazo:right-panel-state-v2:${userId}:${spaceId}:${kind}:${targetId}`;
}

export function readRightPanelState(key: string): RightPanelState {
  try {
    const raw = localStorage.getItem(key);
    // Default to the Loom-style Workspace Hub on desktop when no preference is stored yet.
    if (raw === null) {
      return {
        panel: typeof window !== "undefined" && window.innerWidth >= 1100 ? "workspace" : null,
      };
    }
    const value: unknown = JSON.parse(raw);
    if (
      !value ||
      typeof value !== "object" ||
      !("panel" in value) ||
      !durablePanels.includes(value.panel as string | null)
    )
      return { panel: null };
    return {
      panel: restoredPanel(value.panel as string | null),
    };
  } catch {
    return { panel: null };
  }
}

/**
 * Legacy side-panel views (`computer`, `routines`, `routine`, `pages`) reopen on the Workspace Hub.
 */
function restoredPanel(panel: string | null): Panel {
  return panel === "computer" || panel === "routines" || panel === "routine" || panel === "pages"
    ? "workspace"
    : (panel as Panel);
}

export function writeRightPanelState(key: string, panel: Panel) {
  // Keep the last durable preference while create-group is open.
  if (panel === "create-group") return;
  try {
    localStorage.setItem(key, JSON.stringify({ panel }));
  } catch {
    // Restricted storage must not prevent opening or closing the panel.
  }
}
