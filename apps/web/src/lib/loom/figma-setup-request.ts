import { emitLoomCanvasEvent, onLoomCanvasEvent } from "@designpod/canvas-workbench/events";
import { useEffect, useRef } from "react";

export type FigmaSetupReason = "missing" | "rejected";

let pendingSetup: { reason: FigmaSetupReason } | null = null;

/**
 * Any page that needs a Figma token asks for setup through the canvas event bus (the canvas
 * packages emit the same event). The shell routes it to Settings > Figma, and the Figma panel
 * opens the token dialog.
 */
export function requestFigmaSetup(reason: FigmaSetupReason = "missing"): void {
  emitLoomCanvasEvent("loom:figma-setup-requested", { reason });
}

/** Returns and clears the pending request, so the dialog opens once per request. */
export function takeFigmaSetupRequest(): { reason: FigmaSetupReason } | null {
  const request = pendingSetup;
  pendingSetup = null;
  return request;
}

/** Shell side: remembers the request and opens Settings > Figma. */
export function useFigmaSetupRouting(openFigmaSettings: () => void): void {
  const openRef = useRef(openFigmaSettings);
  openRef.current = openFigmaSettings;
  useEffect(
    () =>
      onLoomCanvasEvent("loom:figma-setup-requested", (detail) => {
        pendingSetup = { reason: detail?.reason ?? "missing" };
        openRef.current();
      }),
    [],
  );
}

/** Panel side: opens the dialog for a request made before or while the panel is mounted. */
export function useFigmaSetupRequests(onRequest: (reason: FigmaSetupReason) => void): void {
  const handlerRef = useRef(onRequest);
  handlerRef.current = onRequest;
  useEffect(() => {
    const pending = takeFigmaSetupRequest();
    if (pending) handlerRef.current(pending.reason);
    return onLoomCanvasEvent("loom:figma-setup-requested", (detail) => {
      takeFigmaSetupRequest();
      handlerRef.current(detail?.reason ?? "missing");
    });
  }, []);
}
