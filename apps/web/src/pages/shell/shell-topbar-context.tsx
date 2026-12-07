import type { ReactNode } from "react";
import { createContext, useContext, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { WindowChrome } from "../../components/WindowChrome";
import {
  DARWIN_WINDOW_CONTROLS_WIDTH_PX,
  desktopBridge,
  windowChromeKind,
} from "../../lib/platform/desktop";

export type ShellTopBarOwner =
  | "chat"
  | "inspiration"
  | "library"
  | "schedule"
  | "workflows"
  | "marketplace"
  | "settings";

interface ShellTopBarContextValue {
  slotElement: HTMLElement | null;
  activeOwner: ShellTopBarOwner;
  chatLeftSlotElement: HTMLElement | null;
  setChatLeftSlotElement: (el: HTMLElement | null) => void;
}

const ShellTopBarContext = createContext<ShellTopBarContextValue | null>(null);

export function ShellTopBarProvider({
  slotElement,
  activeOwner,
  children,
}: {
  slotElement: HTMLElement | null;
  activeOwner: ShellTopBarOwner;
  children: ReactNode;
}) {
  const [chatLeftSlotElement, setChatLeftSlotElement] = useState<HTMLElement | null>(null);
  const value = useMemo(
    () => ({ slotElement, activeOwner, chatLeftSlotElement, setChatLeftSlotElement }),
    [slotElement, activeOwner, chatLeftSlotElement],
  );
  return <ShellTopBarContext value={value}>{children}</ShellTopBarContext>;
}

export function useShellTopBar() {
  return useContext(ShellTopBarContext);
}

/**
 * Leading window-controls zone inside the unified 48px titlebar.
 * - macOS desktop ("darwin"): reserves exact native traffic-light clearance (no right vertical divider).
 * - Frameless Linux ("controls"): renders in-app window control buttons.
 * - Web / native Windows frame ("none"): clean compact inset so content aligns symmetrically.
 */
export function ShellTrafficZone() {
  const kind = windowChromeKind(desktopBridge());

  if (kind === "darwin") {
    return (
      <div
        id="traffic-zone"
        data-testid="shell-traffic-zone"
        data-chrome-kind="darwin"
        aria-hidden="true"
        className="app-drag flex h-full shrink-0 items-center pl-4 pr-2"
      >
        <div
          className="app-drag h-3 shrink-0"
          style={{ width: DARWIN_WINDOW_CONTROLS_WIDTH_PX - 16 }}
        />
      </div>
    );
  }

  if (kind === "controls") {
    return (
      <div
        id="traffic-zone"
        data-testid="shell-traffic-zone"
        data-chrome-kind="controls"
        className="app-drag flex h-full shrink-0 items-center pl-4 pr-2"
      >
        <WindowChrome />
      </div>
    );
  }

  return (
    <div
      id="traffic-zone"
      data-testid="shell-traffic-zone"
      data-chrome-kind="none"
      aria-hidden="true"
      className="h-full w-2 shrink-0"
    />
  );
}

/**
 * Portals contextual view controls into the Shell's unified 48px titlebar when mounted inside Shell.
 * When rendered standalone (e.g. unit tests outside ShellTopBarProvider), renders an inline 48px
 * frosted header fallback so standalone views remain fully usable.
 */
export function ShellTopBarSlot({
  owner,
  children,
  fallbackClassName,
  fallbackTestId,
}: {
  owner: ShellTopBarOwner;
  children: ReactNode;
  fallbackClassName?: string;
  fallbackTestId?: string;
}) {
  const ctx = useContext(ShellTopBarContext);

  if (ctx) {
    if (ctx.activeOwner !== owner) return null;
    if (!ctx.slotElement) return null;
    return createPortal(children, ctx.slotElement);
  }

  return (
    <header
      data-testid={fallbackTestId}
      className={
        fallbackClassName ??
        "app-drag relative z-30 flex h-12 w-full shrink-0 items-center justify-between gap-3 border-b border-border/50 bg-card/85 px-4 backdrop-blur-md"
      }
    >
      {children}
    </header>
  );
}

/**
 * Portals left-side controls for the Chat/Canvas unified 48px titlebar:
 * - In Chat mode: `AI 助手 ← → ◫ +` (from SidebarHeader) or collapsed sidebar restore trigger.
 * - In Canvas mode: `主画布` + open detail tabs + `+` 新建创作文件 (from LoomCanvasStage).
 */
export function ChatTopBarLeftSlot({
  active = true,
  children,
}: {
  active?: boolean;
  children: ReactNode;
}) {
  const ctx = useContext(ShellTopBarContext);
  if (!active || !ctx || ctx.activeOwner !== "chat" || !ctx.chatLeftSlotElement) {
    return null;
  }
  return createPortal(children, ctx.chatLeftSlotElement);
}
