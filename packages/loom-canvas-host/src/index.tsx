import { setCanvasTransport } from "@designpod/canvas-workbench";
import React from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { LoomCanvasHost } from "./LoomCanvasHost";
import type { LoomCanvasHostProps, LoomCanvasMountHandle } from "./types";

export { PROJECT_FILE_ADD_TO_CANVAS_EVENT } from "@designpod/canvas-contracts";
export * from "./document";
export { LoomCanvasHost } from "./LoomCanvasHost";
export {
  buildLoomFileUrl,
  isLoomAgentFileUrl,
  isLoomFileUrl,
  scopeLoomHttpUrl,
} from "./loom-file-url";
export * from "./panels";
export * from "./presentation";
export * from "./types";
export * from "./video";
export * from "./webpage";
export * from "./whiteboard";
export * from "./workspace";

export function mountLoomCanvas(
  container: HTMLElement,
  initialProps: LoomCanvasHostProps,
): LoomCanvasMountHandle {
  const root: Root = createRoot(container);
  let disposed = false;

  const renderProps = (props: LoomCanvasHostProps) => {
    if (disposed) return;
    root.render(
      <React.StrictMode>
        <LoomCanvasHost {...props} />
      </React.StrictMode>,
    );
  };

  renderProps(initialProps);

  return {
    update: (nextProps) => {
      renderProps(nextProps);
    },
    unmount: () => {
      if (disposed) return;
      disposed = true;
      setCanvasTransport(null);
      root.unmount();
    },
  };
}
