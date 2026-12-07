import { t } from "@lingui/core/macro";
import type {
  OdbDesktopScreenshotCaptureResult,
  OdbDesktopScreenshotConfig,
} from "@opendesignbot/contracts";
import { desktopBridge } from "../platform/desktop";

export type LoomScreenshotConfig = OdbDesktopScreenshotConfig;

export const DEFAULT_LOOM_SCREENSHOT_CONFIG: LoomScreenshotConfig = {
  enabled: true,
  shortcut: "CommandOrControl+Shift+X",
  hideWindowOnCapture: false,
  autoCopy: false,
  autoAiSummary: true,
};

const STORAGE_KEY = "loom.screenshot.config.v1";
const CHANGE_EVENT = "loom:screenshot-config-changed";

export function readLocalScreenshotConfig(): LoomScreenshotConfig {
  if (typeof window === "undefined") return { ...DEFAULT_LOOM_SCREENSHOT_CONFIG };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_LOOM_SCREENSHOT_CONFIG };
    const parsed = JSON.parse(raw) as Partial<LoomScreenshotConfig>;
    return {
      enabled:
        typeof parsed.enabled === "boolean"
          ? parsed.enabled
          : DEFAULT_LOOM_SCREENSHOT_CONFIG.enabled,
      shortcut:
        typeof parsed.shortcut === "string"
          ? parsed.shortcut.trim()
          : DEFAULT_LOOM_SCREENSHOT_CONFIG.shortcut,
      hideWindowOnCapture:
        typeof parsed.hideWindowOnCapture === "boolean"
          ? parsed.hideWindowOnCapture
          : DEFAULT_LOOM_SCREENSHOT_CONFIG.hideWindowOnCapture,
      autoCopy:
        typeof parsed.autoCopy === "boolean"
          ? parsed.autoCopy
          : DEFAULT_LOOM_SCREENSHOT_CONFIG.autoCopy,
      autoAiSummary:
        typeof parsed.autoAiSummary === "boolean"
          ? parsed.autoAiSummary
          : DEFAULT_LOOM_SCREENSHOT_CONFIG.autoAiSummary,
    };
  } catch {
    return { ...DEFAULT_LOOM_SCREENSHOT_CONFIG };
  }
}

export async function loadScreenshotConfig(): Promise<LoomScreenshotConfig> {
  const local = readLocalScreenshotConfig();
  const bridge = desktopBridge()?.screenshot;
  if (!bridge) return local;
  try {
    const remote = await bridge.get();
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(remote));
    } catch {
      // Ignore storage quota errors.
    }
    return remote;
  } catch {
    return local;
  }
}

export async function saveScreenshotConfig(
  patch: Partial<LoomScreenshotConfig>,
): Promise<LoomScreenshotConfig> {
  const current = readLocalScreenshotConfig();
  let next: LoomScreenshotConfig = {
    ...current,
    ...patch,
    shortcut:
      typeof patch.shortcut === "string" ? patch.shortcut.trim() : current.shortcut,
  };
  const bridge = desktopBridge()?.screenshot;
  if (bridge) {
    try {
      next = await bridge.set(patch);
    } catch {
      // Fallback to local config if IPC rejects.
    }
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors.
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent<LoomScreenshotConfig>(CHANGE_EVENT, { detail: next }));
  }
  return next;
}

export function onScreenshotConfigChanged(
  listener: (config: LoomScreenshotConfig) => void,
): () => void {
  if (typeof window === "undefined") return () => undefined;
  const handler = (event: Event) => {
    const detail = (event as CustomEvent<LoomScreenshotConfig>).detail;
    if (detail) listener(detail);
  };
  window.addEventListener(CHANGE_EVENT, handler);
  return () => window.removeEventListener(CHANGE_EVENT, handler);
}

export function isMacPlatform(): boolean {
  if (typeof window === "undefined") return false;
  const bridge = desktopBridge();
  if (bridge) return bridge.platform === "darwin";
  return /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent);
}

export function formatShortcutDisplay(accelerator: string, mac = isMacPlatform()): string {
  const trimmed = accelerator.trim();
  if (!trimmed) return t`Not set`;
  const parts = trimmed.split("+").filter(Boolean);
  return parts
    .map((part) => {
      const lower = part.toLowerCase();
      if (lower === "commandorcontrol" || lower === "cmdorctrl") return mac ? "⌘" : "Ctrl";
      if (lower === "command" || lower === "cmd" || lower === "meta") return mac ? "⌘" : "Win";
      if (lower === "control" || lower === "ctrl") return mac ? "⌃" : "Ctrl";
      if (lower === "shift") return mac ? "⇧" : "Shift";
      if (lower === "alt" || lower === "option") return mac ? "⌥" : "Alt";
      return part.length === 1 ? part.toUpperCase() : part;
    })
    .join(mac ? " " : " + ");
}

function normalizeMainKeyFromEvent(event: KeyboardEvent): string | null {
  const code = event.code || "";
  if (/^Key[A-Z]$/.test(code)) return code.slice(3).toUpperCase();
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (code === "Space") return "Space";
  if (/^F\d{1,2}$/.test(code)) return code;

  const key = event.key;
  if (
    key === "Control" ||
    key === "Shift" ||
    key === "Alt" ||
    key === "Meta" ||
    key === "Dead" ||
    key === "Process" ||
    key === "Escape" ||
    key === "Backspace" ||
    key === "Delete"
  ) {
    return null;
  }
  if (key === " ") return "Space";
  if (key.length === 1) return key.toUpperCase();
  if (/^F\d{1,2}$/i.test(key)) return key.toUpperCase();
  return null;
}

export function keyboardEventToAccelerator(event: KeyboardEvent): string | null {
  const mainKey = normalizeMainKeyFromEvent(event);
  if (!mainKey) return null;
  const mods: string[] = [];
  if (event.metaKey || event.ctrlKey) mods.push("CommandOrControl");
  if (event.shiftKey) mods.push("Shift");
  if (event.altKey) mods.push("Alt");
  if (mods.length === 0) return null;

  return [...mods, mainKey].join("+");
}

export function matchesAccelerator(event: KeyboardEvent, accelerator: string): boolean {
  const trimmed = accelerator.trim();
  if (!trimmed) return false;
  const parts = trimmed.split("+").map((p) => p.trim().toLowerCase());
  const wantCmdOrCtrl = parts.includes("commandorcontrol") || parts.includes("cmdorctrl");
  const wantShift = parts.includes("shift");
  const wantAlt = parts.includes("alt") || parts.includes("option");
  const mainKey = parts.find(
    (p) =>
      p !== "commandorcontrol" &&
      p !== "cmdorctrl" &&
      p !== "command" &&
      p !== "cmd" &&
      p !== "control" &&
      p !== "ctrl" &&
      p !== "shift" &&
      p !== "alt" &&
      p !== "option",
  );
  if (!mainKey) return false;
  const hasCmdOrCtrl = event.metaKey || event.ctrlKey;
  if (wantCmdOrCtrl !== hasCmdOrCtrl) return false;
  if (wantShift !== event.shiftKey) return false;
  if (wantAlt !== event.altKey) return false;
  const normalized = normalizeMainKeyFromEvent(event);
  if (!normalized) return false;
  return normalized.toLowerCase() === mainKey;
}

export async function captureScreenForOverlay(options?: {
  hideWindow?: boolean;
}): Promise<OdbDesktopScreenshotCaptureResult> {
  const bridge = desktopBridge()?.screenshot;
  if (bridge) {
    return bridge.capture(options);
  }
  // Web fallback via Screen Capture API
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getDisplayMedia) {
    return {
      ok: false,
      error: t`Screen capture is not supported in this browser. Use the desktop app for global screenshots.`,
    };
  }
  let stream: MediaStream | null = null;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 1, max: 5 } },
      audio: false,
    });
    const video = document.createElement("video");
    video.srcObject = stream;
    video.muted = true;
    await video.play();
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
    const width = video.videoWidth || window.innerWidth;
    const height = video.videoHeight || window.innerHeight;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error(t`Could not create canvas context`);
    ctx.drawImage(video, 0, 0, width, height);
    return {
      ok: true,
      dataUrl: canvas.toDataURL("image/png"),
      width,
      height,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/cancel|denied|notallowed/i.test(message)) {
      return { ok: false, error: t`Screenshot cancelled` };
    }
    return { ok: false, error: message || t`Screen capture failed` };
  } finally {
    if (stream) {
      for (const track of stream.getTracks()) track.stop();
    }
  }
}

export async function copyScreenshotDataUrl(dataUrl: string): Promise<boolean> {
  const bridge = desktopBridge()?.screenshot;
  if (bridge) {
    try {
      const ok = await bridge.copyImage(dataUrl);
      if (ok) return true;
    } catch {
      // Fallback to web clipboard API.
    }
  }
  try {
    const res = await fetch(dataUrl);
    const blob = await res.blob();
    if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
      await navigator.clipboard.write([new ClipboardItem({ [blob.type || "image/png"]: blob })]);
      return true;
    }
  } catch {
    // Ignore clipboard write errors.
  }
  return false;
}

export async function dataUrlToPngFile(dataUrl: string, namePrefix = "screenshot"): Promise<File> {
  const stamp = new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0, 14);
  const commaIdx = dataUrl.indexOf(",");
  if (commaIdx !== -1 && dataUrl.slice(0, commaIdx).includes(";base64")) {
    const header = dataUrl.slice(0, commaIdx);
    const mimeMatch = /^data:([^;]+);base64/i.exec(header);
    const mime = mimeMatch?.[1] || "image/png";
    const binary = atob(dataUrl.slice(commaIdx + 1));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new File([bytes], `${namePrefix}-${stamp}.png`, { type: mime });
  }
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  return new File([blob], `${namePrefix}-${stamp}.png`, { type: blob.type || "image/png" });
}
