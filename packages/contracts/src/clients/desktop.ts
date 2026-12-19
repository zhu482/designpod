import type { PageAbility } from "../artifacts/page-abilities.js";
import type { AppIcon } from "./app-icons.js";

/**
 * `unsupported` covers an unpackaged build and a repository with no published releases, which is
 * the normal state for a fork. It is not an error the user needs to act on. Automatic checks stay
 * frozen after an empty feed; a manual check may retry when the install itself supports updates.
 */
export type DesktopUpdatePhase =
  | "idle"
  | "checking"
  | "available"
  | "downloading"
  | "ready"
  | "unsupported"
  | "error";

export interface DesktopUpdateState {
  phase: DesktopUpdatePhase;
  /** The installed desktop release, which can drift from the server this app points at. */
  currentVersion: string;
  availableVersion: string | null;
  /** Download progress 0-100, only while `downloading`. */
  percent: number | null;
  message: string | null;
  checkedAt: string | null;
}

export interface OdbDesktopUpdate {
  state: () => Promise<DesktopUpdateState>;
  check: () => Promise<DesktopUpdateState>;
  download: () => Promise<DesktopUpdateState>;
  /** Quits and relaunches into the downloaded release; only useful once `phase` is `ready`. */
  install: () => Promise<DesktopUpdateState>;
}

export interface OdbDesktopOAuthCallback {
  code: string;
  state?: string;
}

/**
 * A per-server MCP sign-in window is named this prefix plus its server id, so
 * the desktop shell can give it that server's own browser session.
 */
export const MCP_SIGNIN_WINDOW_PREFIX = "odb-mcp-signin:";

/** A code the app's own MCP callback page carried, captured before that page loads. */
export interface OdbDesktopMcpOAuthCallback {
  serverId: string;
  /** Null when the provider refused or the user declined. */
  code: string | null;
  state: string;
}

export interface OdbDesktopDevice {
  /** Null until paired. */
  deviceId: string | null;
  name: string;
  allowed: boolean;
}

/**
 * What the system recognizer reports for one listening session, shaped after Web Speech:
 * `result` carries the session's whole text so far, `error` a Web Speech error code,
 * and `end` always comes last.
 */
export type OdbDesktopSpeechEvent =
  | { session: number; type: "result"; text: string }
  | { session: number; type: "error"; error: string }
  | { session: number; type: "end" };

/** App menu items the page carries out; each matches a shortcut the page also handles itself. */
export const DESKTOP_MENU_COMMANDS = [
  "new",
  "command-menu",
  "search",
  "toggle-sidebar",
  "back",
  "forward",
  "next-bot",
  "previous-bot",
  "new-group",
  "integrations",
  "chat-panel",
  "shortcuts",
  "find",
] as const;

export type DesktopMenuCommand = (typeof DESKTOP_MENU_COMMANDS)[number];

export function isDesktopMenuCommand(value: unknown): value is DesktopMenuCommand {
  return (DESKTOP_MENU_COMMANDS as readonly unknown[]).includes(value);
}

export interface OdbDesktopPageApp {
  appId: string;
  pageId: string;
  title: string;
}

export interface OdbDesktopPageAppInstall extends OdbDesktopPageApp {
  /** The app's own token from `pageApps.install`; only the desktop's main process keeps it. */
  token: string;
  abilities: PageAbility[];
  /** Square PNGs, base64, at each icon size the platform wants. */
  icon: { size: number; png: string }[];
}

export interface OdbDesktopAppBehavior {
  launchAtLogin: boolean;
  closeToTray: boolean;
  globalShortcut: string;
}

export interface OdbDesktopScreenshotConfig {
  enabled: boolean;
  shortcut: string;
  hideWindowOnCapture: boolean;
  autoCopy: boolean;
  autoAiSummary: boolean;
}

export type OdbDesktopScreenshotPermissionStatus =
  | "granted"
  | "denied"
  | "not-determined"
  | "restricted"
  | "unknown";

export type OdbDesktopScreenshotAction =
  | "send-to-ai"
  | "add-to-canvas"
  | "save-to-library"
  | "copy";

export interface OdbDesktopScreenshotActionPayload {
  action: OdbDesktopScreenshotAction;
  dataUrl: string;
  width: number;
  height: number;
}

export interface OdbDesktopScreenshotCaptureResult {
  ok: boolean;
  dataUrl?: string;
  width?: number;
  height?: number;
  error?: string;
  permissionDenied?: boolean;
}

export interface OdbDesktopHtmlThumbnailInput {
  url?: string;
  html?: string;
  baseUrl?: string;
  isPresentation?: boolean;
  outputWidth?: number;
  /** Capture the full vertical page height (capped by maxHeight) for tall canvas webpage cards. */
  fullPage?: boolean;
  /** Layout viewport width in CSS pixels before capture (defaults to 1280). */
  viewportWidth?: number;
  /** Maximum vertical CSS height in fullPage mode (defaults to 4800). */
  maxHeight?: number;
  /** High priority (canvas/hover) preempts low priority (drawer background thumbnails). */
  priority?: "high" | "low";
}

export interface OdbDesktopHtmlThumbnailResult {
  ok: boolean;
  dataUrl?: string;
  error?: string;
}

export interface OdbDesktopAgentDockConfig {
  enabled: boolean;
  side: "left" | "right";
  trigger: "click" | "hover";
  autoHideOnBlur: boolean;
  shortcut: string;
  /** Vertical center offset percentage (`14..86`, default `50`). */
  offsetYPercent?: number;
}

export interface OdbDesktopBrowserBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface OdbDesktopBrowserAiActivity {
  active: boolean;
  actionKind: string;
  label: string;
  updatedAt: number;
  cursor?: {
    x: number;
    y: number;
    targetBox?: { x: number; y: number; width: number; height: number };
    gesture?: "move" | "click" | "type" | "scroll" | "scan";
    seq: number;
  };
}

export interface OdbDesktopBrowserState {
  sessionId: string;
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  viewportMode?: "mobile" | "tablet" | "desktop";
  viewportWidth?: number;
  viewportHeight?: number;
  loadError: string | null;
  controlMode?: "idle" | "ai" | "user";
  aiActivity?: OdbDesktopBrowserAiActivity | null;
  inspectorEnabled?: boolean;
}

export interface OdbDesktopBrowserExtractResult {
  url: string;
  title: string;
  description: string;
  text: string;
  images: Array<{ src: string; alt: string; width: number; height: number }>;
  designSpecs?: {
    colors: Array<{
      hex: string;
      count: number;
      role: "background" | "surface" | "text" | "accent";
    }>;
    fonts: Array<{
      family: string;
      role: "display" | "body" | "mono";
      sizePx: number;
      weight: string;
    }>;
    layoutSummary: string;
    viewportWidth: number;
    viewportHeight: number;
  };
}

export interface OdbDesktopBrowserFetchedImage {
  base64: string;
  mime: string;
  ext: string;
}

export interface OdbDesktopBrowserCollectEvent {
  sessionId: string;
  kind: "image" | "selection" | "section" | "design-token";
  target: "canvas" | "library";
  pageUrl: string;
  pageTitle: string;
  title?: string;
  text?: string;
  imageUrl?: string;
  image?: OdbDesktopBrowserFetchedImage;
}

export interface OdbDesktopBrowserFrameEvent {
  sessionId: string;
  dataUrl: string;
  width: number;
  height: number;
  seq: number;
}

export type OdbDesktopBrowserInputEvent =
  | {
      type: "input_mouse";
      eventType: "mouseMoved" | "mousePressed" | "mouseReleased" | "mouseWheel";
      x: number;
      y: number;
      button?: "left" | "right" | "middle" | "none";
      clickCount?: number;
      deltaX?: number;
      deltaY?: number;
      modifiers?: number;
    }
  | {
      type: "input_keyboard";
      eventType: "keyDown" | "keyUp" | "char" | "rawKeyDown";
      key?: string;
      code?: string;
      text?: string;
      unmodifiedText?: string;
      windowsVirtualKeyCode?: number;
      modifiers?: number;
    };

export interface OdbDesktop {
  /** Optional for older desktop releases. Returns false when the native write is refused. */
  clipboard?: {
    writeText: (text: string) => Promise<boolean>;
  };
  /** Absent on older desktop releases. */
  agentDock?: {
    get: () => Promise<OdbDesktopAgentDockConfig>;
    set: (patch: Partial<OdbDesktopAgentDockConfig>) => Promise<OdbDesktopAgentDockConfig>;
    setExpanded: (expanded: boolean) => Promise<boolean>;
    openInMain: (botId?: string) => Promise<boolean>;
  };
  /** Absent on older desktop releases. */
  browser?: {
    getState?: (sessionId: string) => Promise<OdbDesktopBrowserState | null>;
    setControlMode?: (
      sessionId: string,
      mode: "idle" | "user",
    ) => Promise<OdbDesktopBrowserState | null>;
    sync: (input: {
      sessionId: string;
      visible: boolean;
      bounds?: OdbDesktopBrowserBounds;
    }) => Promise<OdbDesktopBrowserState | null>;
    navigate: (input: {
      sessionId: string;
      action: "load" | "back" | "forward" | "reload" | "home" | "set-mode";
      url?: string;
      mode?: "mobile" | "tablet" | "desktop";
    }) => Promise<OdbDesktopBrowserState | null>;
    setGrid: (
      sessionId: string,
      mode: boolean | "off" | "columns" | "baseline8",
    ) => Promise<boolean>;
    setInspector?: (sessionId: string, enabled: boolean) => Promise<boolean>;
    extract: (sessionId: string) => Promise<OdbDesktopBrowserExtractResult | null>;
    capture: (
      sessionId: string,
      fullPage?: boolean,
    ) => Promise<{ base64: string; title: string; url: string } | null>;
    fetchImage: (
      sessionId: string,
      imageUrl: string,
    ) => Promise<OdbDesktopBrowserFetchedImage | null>;
    sendInput?: (sessionId: string, event: OdbDesktopBrowserInputEvent) => Promise<boolean>;
    close: (sessionId: string) => Promise<boolean>;
    onState: (listener: (state: OdbDesktopBrowserState) => void) => () => void;
    onFrame?: (listener: (frame: OdbDesktopBrowserFrameEvent) => void) => () => void;
    onCollect: (listener: (event: OdbDesktopBrowserCollectEvent) => void) => () => void;
  };
  /** Absent on older desktop releases. */
  appBehavior?: {
    get: () => Promise<OdbDesktopAppBehavior>;
    set: (patch: Partial<OdbDesktopAppBehavior>) => Promise<OdbDesktopAppBehavior>;
  };
  /** Absent on older desktop releases. */
  screenshot?: {
    get: () => Promise<OdbDesktopScreenshotConfig>;
    set: (patch: Partial<OdbDesktopScreenshotConfig>) => Promise<OdbDesktopScreenshotConfig>;
    capture: (options?: { hideWindow?: boolean }) => Promise<OdbDesktopScreenshotCaptureResult>;
    copyImage: (dataUrl: string) => Promise<boolean>;
    permissionStatus: () => Promise<OdbDesktopScreenshotPermissionStatus>;
    openPermissionSettings: () => Promise<boolean>;
    accessibilityStatus?: () => Promise<OdbDesktopScreenshotPermissionStatus>;
    openAccessibilitySettings?: () => Promise<boolean>;
    onCaptured: (listener: (result: OdbDesktopScreenshotCaptureResult) => void) => () => void;
    onAction?: (listener: (payload: OdbDesktopScreenshotActionPayload) => void) => () => void;
  };
  /** Absent on older desktop releases. */
  thumbnail?: {
    captureHtml: (input: OdbDesktopHtmlThumbnailInput) => Promise<OdbDesktopHtmlThumbnailResult>;
  };
  /** Absent on older desktop releases. */
  appIcon?: {
    get: () => Promise<AppIcon>;
    /** False when the icon could not be applied or saved. */
    set: (icon: AppIcon) => Promise<boolean>;
  };
  /** Optional for compatibility with older desktop releases. */
  badge?: {
    set: (count: number) => Promise<boolean>;
  };
  computer?: {
    /** Native main persists host choice through its local capability, never a user session. */
    managesHostChoice?: boolean;
    requestAccess: () => Promise<boolean>;
    revokeAccess: () => Promise<void>;
    onConfigure: (listener: () => void) => () => void;
  };
  /** Optional for compatibility with older desktop releases. */
  device?: {
    /** Null when the app shows its own local server. */
    state: () => Promise<OdbDesktopDevice | null>;
    /** Turning it on asks with a native prompt the page cannot answer. */
    setAllowed: (allowed: boolean) => Promise<OdbDesktopDevice | null>;
  };
  /** Absent on older desktop releases, whose menus carry no app commands. */
  menu?: {
    onCommand: (listener: (command: DesktopMenuCommand) => void) => () => void;
  };
  /** False for local builds, whose errors must not reach production reporting. Absent on older releases. */
  monitoring?: {
    enabled: () => Promise<boolean>;
  };
  /** Optional for compatibility with older desktop releases. */
  locale?: {
    /** The language the page shows, so the app's own menus, dialogs and setup window follow it. */
    set: (locale: string) => Promise<void>;
  };
  /**
   * Pages installed as their own apps. Absent where the desktop cannot install them: other
   * platforms, unpackaged builds and older releases.
   */
  pageApps?: {
    /** False when the app could not be made; nothing is left behind then. */
    install: (input: OdbDesktopPageAppInstall) => Promise<boolean>;
    installed: () => Promise<OdbDesktopPageApp[]>;
    open: (appId: string) => Promise<boolean>;
    /** Removes the app and revokes its token. */
    uninstall: (appId: string) => Promise<boolean>;
  };
  /** Optional for compatibility with older desktop releases. */
  passkeys?: {
    /** Relying parties this build is associated with for system passkeys (macOS); others fail. */
    rpIds: () => Promise<string[]>;
  };
  /** Absent on older desktop releases. */
  server?: {
    /** Opens the desktop setup window to pick another DesignPod server. */
    change: () => Promise<void>;
    /** Connects the desktop window directly to another DesignPod server's team invite URL. */
    connectInvite?: (inviteUrl: string) => Promise<{ ok: boolean; error?: string }>;
  };
  /** Absent on older desktop releases, which have no Settings… menu item. */
  settings?: {
    /** The app menu's Settings… item; the OS claims Cmd+, before any page keydown can. */
    onOpen: (listener: () => void) => () => void;
  };
  /**
   * The operating system's own speech recognition, so dictation needs no provider key.
   * Absent on platforms without one and on older desktop releases.
   */
  speech?: {
    /** Listens in `language` until stopped. False when refused; no events follow then. */
    start: (language: string, session: number) => Promise<boolean>;
    /** Ends the utterance: its final text and `end` still arrive. */
    stop: (session: number) => Promise<void>;
    abort: (session: number) => Promise<void>;
    onEvent: (listener: (event: OdbDesktopSpeechEvent) => void) => () => void;
  };
  /**
   * The browser each MCP server signs in through. Every server gets its own
   * cookie jar, so one provider account never leaks into another server's
   * sign-in. Absent on older desktop releases, which share the app's session.
   */
  mcpBrowser?: {
    /** Empties that jar, cache included, so the next sign-in looks like a first visit. */
    clear: (serverId: string) => Promise<void>;
    /**
     * Codes captured from that browser's redirect to the app callback, which has
     * no app session of its own. Returns an unsubscribe function.
     */
    onOAuthCallback: (listener: (callback: OdbDesktopMcpOAuthCallback) => void) => () => void;
  };
  platform: string;
  /** Absent on older frameless releases, which still need in-app controls. */
  nativeWindowFrame?: boolean;
  window: {
    close: () => Promise<void>;
    minimize: () => Promise<void>;
    toggleMaximize: () => Promise<void>;
    state: () => Promise<{ minimized: boolean; maximized: boolean; fullScreen: boolean }>;
  };
  update: OdbDesktopUpdate;
  oauth: {
    /**
     * Open system-browser auth. A redirect_uri must be HTTP loopback with state;
     * URLs without a redirect use backend polling. Optional for older desktops.
     */
    open?: (authorizationUrl: string) => Promise<void>;
    cancel?: (authorizationUrl: string) => Promise<void>;
    /**
     * Authorization codes captured from the system browser or a legacy popup.
     * Returns an unsubscribe function.
     */
    onCallback: (listener: (callback: OdbDesktopOAuthCallback) => void) => () => void;
  };
}

/**
 * How the desktop app was pointed at a DesignPod server during first-run setup.
 * `new` is the Docker Compose stack this app installs and runs on the same computer.
 */
export type DesktopInstanceMode = "new" | "existing";

export interface DesktopSetup {
  mode: DesktopInstanceMode;
  serverUrl: string;
  /** Sent with every request to an existing server, such as an access proxy's credentials. */
  headers?: Record<string, string>;
}

export interface DesktopSetupState {
  defaultLocalUrl: string;
  /** Hosted DesignPod origin, saved as an `existing` server when chosen. */
  cloudUrl: string;
  saved: DesktopSetup | null;
  /** Present when a saved or newly selected server could not be reopened. */
  error?: string;
}

export interface DesktopReachability {
  ok: boolean;
  /** HTTP status when the server answered, absent when it could not be reached. */
  status?: number;
  /** Normalized URL that was probed, absent when the input was not a usable URL. */
  url?: string;
  error?: string;
}

export interface DesktopStackProbeResponse {
  ok: true;
  imageTag: string;
}

/**
 * Lifecycle of the Docker Compose stack the desktop app manages for mode `new`.
 * `docker-missing` and `docker-not-running` wait for the person to act; `ready` and
 * `failed` are terminal until the next start.
 */
export type DesktopLocalStackPhase =
  | "idle"
  | "checking-docker"
  | "docker-missing"
  | "docker-not-running"
  | "preparing"
  | "pulling"
  | "starting"
  | "waiting-healthy"
  | "ready"
  | "failed";

export interface DesktopLocalStackState {
  phase: DesktopLocalStackPhase;
  /** One actionable sentence; null while the stack is progressing normally. */
  message: string | null;
  /** Bounded tail of docker output for the current attempt. */
  output: string[];
  /** Bytes pulled per image layer in the current attempt; the sum is the only progress Docker reports. */
  layerBytes: Record<string, number>;
  /** Full size of each download whose size is known in advance; Docker layers never have one. */
  layerTotals: Record<string, number>;
  /** Image tag this app launches (`v<app version>` for installed builds, `edge` otherwise). */
  imageTag: string;
}

/** The official Docker download for this platform (an installer, or Linux install docs). */
export type DesktopSetupLink = "docker-download";

/**
 * Bridge exposed only to the first-run setup window. The app window keeps the
 * narrower `odbDesktop` bridge so a connected server can never re-point the app.
 */
export interface OdbSetup {
  /** Used only to reserve space for native window controls in the local setup UI. */
  platform: string;
  /** The page's language and its translations, keyed by the English text; empty for English. */
  locale: { lang: string; dir: "ltr" | "rtl"; messages: Readonly<Record<string, string>> };
  state: () => Promise<DesktopSetupState>;
  test: (url: string, headers?: Record<string, string>) => Promise<DesktopReachability>;
  save: (setup: DesktopSetup) => Promise<{ ok: boolean; error?: string }>;
  quit: () => Promise<void>;
  /** Opens the Docker download in the system browser; the person runs the installer. */
  openLink: (link: DesktopSetupLink) => Promise<void>;
  /** The Docker Compose stack this app installs and runs for mode `new`. */
  stack: {
    state: () => Promise<DesktopLocalStackState>;
    /** Starts (or retries) the stack; a no-op while a start is already in flight. */
    start: () => Promise<DesktopLocalStackState>;
    /** Fires on every state change so progress never depends on a renderer timer. */
    onChange: (listener: (state: DesktopLocalStackState) => void) => void;
  };
}
