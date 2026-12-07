// Canonical CSS foundation layer — MUST be imported before `App` and all UI components.
// Keep side-effect-only order explicit so component `.module.css` and host overrides always layer above.

// 1. Tailwind v4 + ui-web + app base styles
import "./styles.css";

// 2. Loom brand tokens + shared component primitives
import "@loom/brand/tokens.css";
import "@loom/components/styles.css";

// 3. Canvas base layers (xyflow -> workbench-ui -> canvas-workbench -> loom-canvas host)
import "@loom/canvas-host/styles";
