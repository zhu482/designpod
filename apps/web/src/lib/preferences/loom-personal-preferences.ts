import { createStoredPreference } from "./stored-preference";

export type ChatSortOrder = "unread_first" | "recent" | "manual";

export type NotificationMode = "all" | "mentions" | "dnd";

export type ExternalLinkBehavior = "browser_direct" | "ask_untrusted";

export type UpdateChannel = "stable" | "beta";

export type UpdatePreferences = {
  channel: UpdateChannel;
  autoDownload: boolean;
  autoInstall: boolean;
};

export type ComputerUsePreferences = {
  requireConfirmation: boolean;
  allowBackgroundControl: boolean;
};

export type AppBehaviorPreferences = {
  launchAtLogin: boolean;
  closeToTray: boolean;
  globalShortcut: string;
};

export type AgentDockPreferences = {
  enabled: boolean;
  side: "left" | "right";
  trigger: "click" | "hover";
  autoHideOnBlur: boolean;
  autoHideRail: boolean;
  shortcut: string;
  /** Vertical center offset percentage (`14..86`, default `50`). */
  offsetYPercent: number;
  /** null = default (all available bots); string[] = explicit ordered pinned bot IDs. */
  pinnedBotIds: string[] | null;
};

const DEFAULT_AGENT_DOCK: AgentDockPreferences = {
  enabled: true,
  side: "right",
  trigger: "click",
  autoHideOnBlur: true,
  autoHideRail: false,
  shortcut: "Alt+D",
  offsetYPercent: 50,
  pinnedBotIds: null,
};

const DEFAULT_APP_BEHAVIOR: AppBehaviorPreferences = {
  launchAtLogin: false,
  closeToTray: true,
  globalShortcut: "",
};

const DEFAULT_UPDATE_PREFERENCES: UpdatePreferences = {
  channel: "stable",
  autoDownload: true,
  autoInstall: false,
};

const DEFAULT_COMPUTER_USE_PREFERENCES: ComputerUsePreferences = {
  requireConfirmation: true,
  allowBackgroundControl: false,
};

function parseEnum<T extends string>(raw: string | null, allowed: readonly T[], fallback: T): T {
  return raw && (allowed as readonly string[]).includes(raw) ? (raw as T) : fallback;
}

/** How chats in each sidebar section are sorted on this device. */
export const chatSortPreference = createStoredPreference<ChatSortOrder>({
  key: "loom:chat-sort",
  parse: (raw) => parseEnum(raw, ["unread_first", "recent", "manual"], "unread_first"),
  serialize: (value) => value,
});

/** When true, message actions float on hover; when false, action bar + timestamp sit below bubbles. */
export const compactMessageActionsPreference = createStoredPreference<boolean>({
  key: "loom:compact-message-actions",
  parse: (raw) => (raw === "false" ? false : true),
  serialize: (value) => (value ? "true" : "false"),
});

/** Controls which alerts trigger desktop/browser notifications. */
export const notificationModePreference = createStoredPreference<NotificationMode>({
  key: "loom:notification-mode",
  parse: (raw) => parseEnum(raw, ["all", "mentions", "dnd"], "all"),
  serialize: (value) => value,
});

/** Plays a soft chime when a notification fires or when previewed in settings. */
export const notificationSoundPreference = createStoredPreference<boolean>({
  key: "loom:notification-sound",
  parse: (raw) => (raw === "false" ? false : true),
  serialize: (value) => (value ? "true" : "false"),
});

/** Whether external links in chat open immediately or prompt for untrusted domains. */
export const externalLinkBehaviorPreference = createStoredPreference<ExternalLinkBehavior>({
  key: "loom:external-link-behavior",
  parse: (raw) => parseEnum(raw, ["browser_direct", "ask_untrusted"], "ask_untrusted"),
  serialize: (value) => value,
});

/** Desktop launch, tray, and global shortcut preferences persisted on this device. */
export const appBehaviorPreference = createStoredPreference<AppBehaviorPreferences>({
  key: "loom:app-behavior",
  parse: (raw) => {
    if (!raw) return DEFAULT_APP_BEHAVIOR;
    try {
      const parsed = JSON.parse(raw) as Partial<AppBehaviorPreferences>;
      return {
        launchAtLogin:
          typeof parsed.launchAtLogin === "boolean"
            ? parsed.launchAtLogin
            : DEFAULT_APP_BEHAVIOR.launchAtLogin,
        closeToTray:
          typeof parsed.closeToTray === "boolean"
            ? parsed.closeToTray
            : DEFAULT_APP_BEHAVIOR.closeToTray,
        globalShortcut:
          typeof parsed.globalShortcut === "string"
            ? parsed.globalShortcut
            : DEFAULT_APP_BEHAVIOR.globalShortcut,
      };
    } catch {
      return DEFAULT_APP_BEHAVIOR;
    }
  },
  serialize: (value) => JSON.stringify(value),
});

/** Persistent settings for the floating side Agent Dock across desktop & web preview. */
export const agentDockPreference = createStoredPreference<AgentDockPreferences>({
  key: "loom:agent-dock",
  parse: (raw) => {
    if (!raw) return DEFAULT_AGENT_DOCK;
    try {
      const parsed = JSON.parse(raw) as Partial<AgentDockPreferences>;
      const pinnedBotIds = Array.isArray(parsed.pinnedBotIds)
        ? parsed.pinnedBotIds.filter((id): id is string => typeof id === "string")
        : null;
      const offsetYPercent =
        typeof parsed.offsetYPercent === "number" && Number.isFinite(parsed.offsetYPercent)
          ? Math.min(86, Math.max(14, Math.round(parsed.offsetYPercent)))
          : DEFAULT_AGENT_DOCK.offsetYPercent;
      return {
        enabled: typeof parsed.enabled === "boolean" ? parsed.enabled : DEFAULT_AGENT_DOCK.enabled,
        side: parsed.side === "left" || parsed.side === "right" ? parsed.side : DEFAULT_AGENT_DOCK.side,
        trigger:
          parsed.trigger === "click" || parsed.trigger === "hover"
            ? parsed.trigger
            : DEFAULT_AGENT_DOCK.trigger,
        autoHideOnBlur:
          typeof parsed.autoHideOnBlur === "boolean"
            ? parsed.autoHideOnBlur
            : DEFAULT_AGENT_DOCK.autoHideOnBlur,
        autoHideRail:
          typeof parsed.autoHideRail === "boolean"
            ? parsed.autoHideRail
            : DEFAULT_AGENT_DOCK.autoHideRail,
        shortcut:
          typeof parsed.shortcut === "string" ? parsed.shortcut : DEFAULT_AGENT_DOCK.shortcut,
        offsetYPercent,
        pinnedBotIds,
      };
    } catch {
      return DEFAULT_AGENT_DOCK;
    }
  },
  serialize: (value) => JSON.stringify(value),
});

export function resolveDockBotIds(
  bots: readonly { id: string }[],
  pinnedBotIds: readonly string[] | null,
): string[] {
  const existing = new Set(bots.map((b) => b.id));
  if (pinnedBotIds === null) return bots.map((b) => b.id);
  return pinnedBotIds.filter((id) => existing.has(id));
}

export function pinBotToDock(botId: string, allBotIds: readonly string[]): void {
  const current = agentDockPreference.get();
  const base = current.pinnedBotIds === null ? [...allBotIds] : current.pinnedBotIds;
  if (base.includes(botId)) {
    if (current.pinnedBotIds === null) {
      agentDockPreference.set({ ...current, pinnedBotIds: base });
    }
    return;
  }
  agentDockPreference.set({ ...current, pinnedBotIds: [...base, botId] });
}

export function unpinBotFromDock(botId: string, allBotIds: readonly string[]): void {
  const current = agentDockPreference.get();
  const base = current.pinnedBotIds === null ? [...allBotIds] : current.pinnedBotIds;
  const next = base.filter((id) => id !== botId);
  agentDockPreference.set({ ...current, pinnedBotIds: next });
}

export function reorderDockBots(
  fromId: string,
  toId: string,
  allBotIds: readonly string[],
): void {
  if (fromId === toId) return;
  const current = agentDockPreference.get();
  const base = [...(current.pinnedBotIds === null ? allBotIds : current.pinnedBotIds)];
  const fromIdx = base.indexOf(fromId);
  const toIdx = base.indexOf(toId);
  if (fromIdx < 0 || toIdx < 0) return;
  const [moved] = base.splice(fromIdx, 1);
  if (!moved) return;
  base.splice(toIdx, 0, moved);
  agentDockPreference.set({ ...current, pinnedBotIds: base });
}

const dockOpenListeners = new Set<(expanded: boolean, botId?: string) => void>();

export function requestAgentDockExpanded(expanded: boolean, botId?: string): void {
  for (const listener of dockOpenListeners) listener(expanded, botId);
}

export function subscribeAgentDockExpanded(
  listener: (expanded: boolean, botId?: string) => void,
): () => void {
  dockOpenListeners.add(listener);
  return () => dockOpenListeners.delete(listener);
}

/** Persisted desktop/device Computer Use safety and background preferences. */
export const computerUsePreferences = createStoredPreference<ComputerUsePreferences>({
  key: "loom:computer-use-preferences",
  parse: (raw) => {
    if (!raw) return DEFAULT_COMPUTER_USE_PREFERENCES;
    try {
      const parsed = JSON.parse(raw) as Partial<ComputerUsePreferences>;
      return {
        requireConfirmation:
          typeof parsed.requireConfirmation === "boolean"
            ? parsed.requireConfirmation
            : DEFAULT_COMPUTER_USE_PREFERENCES.requireConfirmation,
        allowBackgroundControl:
          typeof parsed.allowBackgroundControl === "boolean"
            ? parsed.allowBackgroundControl
            : DEFAULT_COMPUTER_USE_PREFERENCES.allowBackgroundControl,
      };
    } catch {
      return DEFAULT_COMPUTER_USE_PREFERENCES;
    }
  },
  serialize: (value) => JSON.stringify(value),
});

/** Persisted update channel and auto-download/install preferences on this device. */
export const updatePreferences = createStoredPreference<UpdatePreferences>({
  key: "loom:update-preferences",
  parse: (raw) => {
    if (!raw) return DEFAULT_UPDATE_PREFERENCES;
    try {
      const parsed = JSON.parse(raw) as Partial<UpdatePreferences>;
      return {
        channel:
          parsed.channel === "stable" || parsed.channel === "beta"
            ? parsed.channel
            : DEFAULT_UPDATE_PREFERENCES.channel,
        autoDownload:
          typeof parsed.autoDownload === "boolean"
            ? parsed.autoDownload
            : DEFAULT_UPDATE_PREFERENCES.autoDownload,
        autoInstall:
          typeof parsed.autoInstall === "boolean"
            ? parsed.autoInstall
            : DEFAULT_UPDATE_PREFERENCES.autoInstall,
      };
    } catch {
      return DEFAULT_UPDATE_PREFERENCES;
    }
  },
  serialize: (value) => JSON.stringify(value),
});

/** Plays a subtle two-note notification chime without external audio assets. */
export function playNotificationChime(): void {
  try {
    const AudioCtx =
      typeof window !== "undefined"
        ? window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        : undefined;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes = [659.25, 880];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + idx * 0.08);
      gain.gain.setValueAtTime(0.0001, now + idx * 0.08);
      gain.gain.exponentialRampToValueAtTime(0.06, now + idx * 0.08 + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.08 + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.08);
      osc.stop(now + idx * 0.08 + 0.24);
    });
    setTimeout(() => {
      void ctx.close().catch(() => undefined);
    }, 450);
  } catch {
    // Headless or blocked autoplay contexts safely ignore audio chime.
  }
}
