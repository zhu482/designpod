import type { WorkspaceMode } from "../../pages/shell/chat/chat-header";
import { createStoredPreference } from "./stored-preference";

export const WORKSPACE_MODE_STORAGE_KEY = "loom.workspaceMode";

/** Normalizes any stored workspace mode value to `"chat"` or `"canvas"`. */
export function normalizeWorkspaceMode(raw: string | null | undefined): WorkspaceMode {
  return raw?.trim().toLowerCase() === "canvas" ? "canvas" : "chat";
}

export const workspaceModePreference = createStoredPreference<WorkspaceMode>({
  key: WORKSPACE_MODE_STORAGE_KEY,
  parse: normalizeWorkspaceMode,
  serialize: normalizeWorkspaceMode,
});
