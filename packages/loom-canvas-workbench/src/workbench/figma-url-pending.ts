import type { ParsedFigmaShareUrl } from "@designpod/canvas-contracts";
import { onLoomCanvasEvent } from "../platform/canvas-event-bus";

/** How long a link paste waits for the user to finish connecting Figma before it is dropped. */
const PENDING_TTL_MS = 30 * 60_000;

interface PendingFigmaUrlPaste {
  readonly parsed: ParsedFigmaShareUrl;
  readonly flowPosition: { x: number; y: number };
  readonly createdAt: number;
  ready: boolean;
}

let pending: PendingFigmaUrlPaste | null = null;
let listening = false;

function ensureListening(): void {
  if (listening || typeof window === "undefined") return;
  listening = true;
  // Module-level so the paste survives the canvas unmounting while Settings is open.
  onLoomCanvasEvent("loom:figma-token-connected", () => {
    if (pending) pending.ready = true;
  });
}

/** Remembers a Figma link paste that is waiting for the user to connect a token. */
export function rememberPendingFigmaUrlPaste(
  parsed: ParsedFigmaShareUrl,
  flowPosition: { x: number; y: number },
): void {
  ensureListening();
  pending = { parsed, flowPosition, createdAt: Date.now(), ready: false };
}

/** Returns the waiting paste once Figma is connected (and clears it), otherwise null. */
export function takeReadyFigmaUrlPaste(): Omit<PendingFigmaUrlPaste, "ready"> | null {
  if (!pending) return null;
  if (Date.now() - pending.createdAt > PENDING_TTL_MS) {
    pending = null;
    return null;
  }
  if (!pending.ready) return null;
  const { ready: _ready, ...paste } = pending;
  pending = null;
  return paste;
}
