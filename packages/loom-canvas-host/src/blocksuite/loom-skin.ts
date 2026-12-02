// Unified Loom frosted floating toolbar & popover skin for BlockSuite Lit Web Components.
// Appends a shared CSSStyleSheet into Lit's static `elementStyles` so every ShadowRoot
// (format bar, paragraph dropdown, highlighter menu, more menu, tooltips, edgeless bottom dock
// and all secondary tool menus) matches Loom's frosted sheet surface, concentric radii, and hairline dividers.

const SKIN_VERSION = 10;
const SKIN_VERSION_KEY = "__loomBlocksuiteSkinVersion";
const SKIN_SHEETS_KEY = "__loomBlocksuiteSkinSheets";

type LitElementCtor = {
  elementStyles?: Array<CSSStyleSheet | { styleSheet?: CSSStyleSheet }>;
  finalize?: () => void;
};

function getSheetMap(): Map<string, CSSStyleSheet> {
  const g = globalThis as Record<string, unknown>;
  if (!(g[SKIN_SHEETS_KEY] instanceof Map)) {
    g[SKIN_SHEETS_KEY] = new Map<string, CSSStyleSheet>();
  }
  return g[SKIN_SHEETS_KEY] as Map<string, CSSStyleSheet>;
}

function appendShadowStyle(tagName: string, cssText: string): void {
  if (typeof customElements === "undefined" || typeof CSSStyleSheet === "undefined") return;
  const ctor = customElements.get(tagName) as LitElementCtor | undefined;
  if (!ctor) return;
  try {
    ctor.finalize?.();
    const sheets = getSheetMap();
    const existing = sheets.get(tagName);
    if (existing) {
      existing.replaceSync(cssText);
      return;
    }
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(cssText);
    sheets.set(tagName, sheet);
    if (Array.isArray(ctor.elementStyles)) {
      ctor.elementStyles = [...ctor.elementStyles, sheet];
    } else {
      ctor.elementStyles = [sheet];
    }
  } catch {
    // Best-effort stylesheet adoption.
  }
}

export function applyLoomBlocksuiteSkin(): void {
  const g = globalThis as Record<string, unknown>;
  if (g[SKIN_VERSION_KEY] === SKIN_VERSION) return;
  g[SKIN_VERSION_KEY] = SKIN_VERSION;

  // 1. Floating editor-toolbar (Ethereal Mist full-pill selection bubble toolbar)
  appendShadowStyle(
    "editor-toolbar",
    `
    :host {
      height: 38px !important;
      box-sizing: border-box !important;
      padding: 4px 8px !important;
      gap: 2px !important;
      border-radius: 9999px !important;
      background: color-mix(in srgb, var(--openbot-bg-sheet, var(--affine-background-overlay-panel-color, #ffffff)) 95%, transparent) !important;
      backdrop-filter: blur(16px) saturate(140%) !important;
      -webkit-backdrop-filter: blur(16px) saturate(140%) !important;
      border: 1px solid var(--openbot-border, rgba(20, 21, 24, 0.08)) !important;
      box-shadow: 0 10px 28px rgba(20, 21, 24, 0.10), 0 1px 2px rgba(20, 21, 24, 0.04) !important;
    }

    :host([data-without-bg]) {
      border-color: transparent !important;
      background: transparent !important;
      backdrop-filter: none !important;
      box-shadow: none !important;
    }

    ::slotted(*) {
      gap: 2px !important;
      color: var(--openbot-text-primary, var(--affine-text-primary-color)) !important;
    }
    `,
  );

  // 2. Refined short centered divider (16px tall hairline instead of full-height box dividers)
  appendShadowStyle(
    "editor-toolbar-separator",
    `
    :host {
      width: 9px !important;
      align-self: center !important;
      height: 16px !important;
    }

    :host::after {
      width: 1px !important;
      height: 16px !important;
      border-radius: 1px !important;
      background-color: var(--openbot-border, rgba(0, 0, 0, 0.1)) !important;
    }

    :host([data-orientation='horizontal']) {
      width: 100% !important;
      height: 9px !important;
      align-self: stretch !important;
    }

    :host([data-orientation='horizontal'])::after {
      width: 100% !important;
      height: 1px !important;
      background-color: var(--openbot-border, rgba(0, 0, 0, 0.08)) !important;
    }
    `,
  );

  // 3. Concentric inner buttons (Ethereal Mist circular pill buttons inside floating toolbar)
  appendShadowStyle(
    "editor-icon-button",
    `
    .icon-container {
      height: 28px !important;
      min-width: 28px !important;
      padding: 0 7px !important;
      border-radius: 9999px !important;
      gap: 2px !important;
      color: var(--openbot-text-primary, var(--affine-text-primary-color, #141518)) !important;
      transition: background-color 120ms ease-out, color 120ms ease-out !important;
    }

    .icon-container:hover,
    :host([hover]) .icon-container {
      background: var(--loom-bg-surface-low, var(--openbot-bg-control-hover, rgba(20, 21, 24, 0.06))) !important;
      color: var(--openbot-text-primary, var(--affine-text-primary-color, #141518)) !important;
    }

    :host([active]) .icon-container.active-mode-color,
    :host([active]) .icon-container.active-mode-background {
      background: var(--openbot-bg-control-active, rgba(20, 21, 24, 0.1)) !important;
      color: var(--openbot-text-primary, var(--affine-text-primary-color, #141518)) !important;
    }

    ::slotted(svg) {
      width: 16px !important;
      height: 16px !important;
    }

    ::slotted(.label) {
      font-size: 12.5px !important;
      font-weight: 500 !important;
    }
    `,
  );

  // 4. Dropdown menu popover surface (paragraph turn-into, highlighter palette, more actions)
  appendShadowStyle(
    "editor-menu-content",
    `
    :host([data-show]) {
      border-radius: 18px !important;
      padding: 6px !important;
      background: color-mix(in srgb, var(--openbot-bg-sheet, var(--affine-background-overlay-panel-color, #ffffff)) 96%, transparent) !important;
      backdrop-filter: blur(18px) saturate(140%) !important;
      -webkit-backdrop-filter: blur(18px) saturate(140%) !important;
      border: 1px solid var(--openbot-border, rgba(20, 21, 24, 0.08)) !important;
      box-shadow: 0 14px 36px rgba(20, 21, 24, 0.10), 0 2px 6px rgba(20, 21, 24, 0.04) !important;
    }

    ::slotted([data-orientation='vertical']) {
      padding: 2px !important;
      gap: 2px !important;
    }
    `,
  );

  // 5. Dropdown menu action rows (12px inner radius, clean 13px typography)
  appendShadowStyle(
    "editor-menu-action",
    `
    :host {
      border-radius: 12px !important;
      padding: 6px 10px !important;
      min-height: 32px !important;
      font-size: 13px !important;
      line-height: 1.35 !important;
      gap: 8px !important;
      color: var(--openbot-text-primary, var(--affine-text-primary-color)) !important;
      transition: background-color 110ms ease !important;
    }

    :host(:hover),
    :host([data-selected]) {
      background-color: var(--loom-bg-surface-low, var(--openbot-bg-control-hover, rgba(20, 21, 24, 0.055))) !important;
    }

    ::slotted(svg) {
      width: 16px !important;
      height: 16px !important;
      color: var(--openbot-text-secondary, var(--affine-icon-color)) !important;
    }
    `,
  );

  // 5b. Slash Menu popover (Ethereal Mist 24px frosted menu + 32px framed icon badges + 16px row pills)
  const slashMenuShadowCss = `
    .slash-menu {
      width: 288px !important;
      padding: 8px 4px 8px 8px !important;
      border-radius: 24px !important;
      background: color-mix(in srgb, var(--openbot-bg-sheet, var(--affine-background-overlay-panel-color, #ffffff)) 95%, transparent) !important;
      backdrop-filter: blur(18px) saturate(140%) !important;
      -webkit-backdrop-filter: blur(18px) saturate(140%) !important;
      border: 1px solid var(--openbot-border, rgba(20, 21, 24, 0.08)) !important;
      box-shadow: 0 14px 36px rgba(20, 21, 24, 0.10), 0 2px 6px rgba(20, 21, 24, 0.04) !important;
      display: flex;
      flex-direction: column;
      gap: 2px;
      scrollbar-gutter: auto !important;
    }

    .slash-menu::-webkit-scrollbar {
      -webkit-appearance: none !important;
      width: 10px !important;
      height: 10px !important;
    }

    .slash-menu::-webkit-scrollbar-track {
      margin: 20px 0 !important;
      background: transparent !important;
    }

    .slash-menu::-webkit-scrollbar-thumb {
      border-radius: 9999px !important;
      border: 3px solid transparent !important;
      background-clip: content-box !important;
      background-color: rgba(20, 21, 24, 0.18) !important;
    }

    .slash-menu::-webkit-scrollbar-thumb:hover {
      background-color: rgba(20, 21, 24, 0.34) !important;
    }

    .slash-menu-group-name {
      padding: 6px 10px 4px !important;
      font-size: 12px !important;
      font-weight: 500 !important;
      line-height: 16px !important;
      color: var(--openbot-text-secondary, #5b5e66) !important;
    }

    .slash-menu-group-name:not(:first-child) {
      margin-top: 6px !important;
      padding-top: 10px !important;
      border-top: 1px solid var(--openbot-border, rgba(20, 21, 24, 0.06)) !important;
    }

    .slash-menu-item {
      padding: 6px 8px !important;
      gap: 12px !important;
      border-radius: 16px !important;
    }

    .slash-menu-item-icon {
      width: 32px !important;
      height: 32px !important;
      padding: 6px !important;
      border-radius: 12px !important;
      border: 1px solid var(--openbot-border, rgba(20, 21, 24, 0.08)) !important;
      background: var(--openbot-bg-surface, #ffffff) !important;
      color: var(--openbot-text-primary, #141518) !important;
      flex-shrink: 0 !important;
    }

    .slash-menu-item-icon svg {
      width: 16px !important;
      height: 16px !important;
    }
  `;
  appendShadowStyle("affine-slash-menu", slashMenuShadowCss);
  appendShadowStyle("inner-slash-menu", slashMenuShadowCss);

  // 5c. Slash menu item rows (IconButton ShadowRoot scoped to .slash-menu-item)
  appendShadowStyle(
    "icon-button",
    `
    :host(.slash-menu-item) {
      height: auto !important;
      min-height: 46px !important;
      border-radius: 16px !important;
      padding: 6px 10px !important;
      gap: 12px !important;
      justify-content: flex-start !important;
      transition: background-color 120ms ease-out !important;
    }

    :host(.slash-menu-item:hover),
    :host(.slash-menu-item[hover='true']) {
      background: var(--loom-bg-surface-low, var(--openbot-bg-control-hover, #f5f5f7)) !important;
    }

    :host(.slash-menu-item) .text {
      font-size: 13.5px !important;
      font-weight: 600 !important;
      line-height: 19px !important;
      letter-spacing: -0.01em !important;
      color: var(--openbot-text-primary, #141518) !important;
    }

    :host(.slash-menu-item) .sub-text {
      font-size: 12px !important;
      font-weight: 400 !important;
      line-height: 17px !important;
      color: var(--openbot-text-secondary, #5b5e66) !important;
      margin-top: 1px !important;
    }
    `,
  );

  // 6. Floating tooltips (compact Loom capsule style)
  appendShadowStyle(
    "affine-tooltip",
    `
    .affine-tooltip {
      min-height: 24px !important;
      padding: 4px 8px !important;
      border-radius: 7px !important;
      font-size: 11.5px !important;
      font-weight: 500 !important;
      line-height: 1.3 !important;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.14) !important;
    }
    `,
  );

  // 7. Format bar inner dropdown headings & compact layout
  appendShadowStyle(
    "affine-format-bar-widget",
    `
    .highligh-panel-heading {
      font-size: 11px !important;
      font-weight: 600 !important;
      letter-spacing: 0.02em !important;
      color: var(--openbot-text-muted, var(--affine-text-secondary-color)) !important;
      padding: 6px 8px 4px !important;
    }

    editor-menu-content > div[data-orientation='vertical'] {
      padding: 4px !important;
      gap: 1px !important;
    }

    .paragraph-button-icon > svg:nth-child(2),
    .highlight-icon > svg:nth-child(2) {
      width: 13px !important;
      height: 13px !important;
      opacity: 0.65;
    }
    `,
  );

  // 8. Edgeless bottom floating dock (推演 whiteboard toolbar)
  // Re-binds AFFiNE's scoped light/dark toolbar vars to Loom tokens, softens the full-height divider
  // into a refined centered hairline, and styles the outer pill with Loom's frosted glass surface.
  appendShadowStyle(
    "edgeless-toolbar-widget",
    `
    .edgeless-toolbar-wrapper[data-app-theme='light'],
    .edgeless-toolbar-wrapper[data-app-theme='dark'] {
      --affine-background-overlay-panel-color: color-mix(in srgb, var(--openbot-bg-sheet, #ffffff) 94%, transparent);
      --affine-v2-layer-background-overlayPanel: color-mix(in srgb, var(--openbot-bg-sheet, #ffffff) 94%, transparent);
      --affine-border-color: var(--openbot-border, rgba(0, 0, 0, 0.09));
      --affine-divider-color: var(--openbot-border, rgba(0, 0, 0, 0.09));
      --affine-icon-color: var(--openbot-text-secondary, #52525b);
      --affine-text-primary-color: var(--openbot-text-primary, #18181b);
      --affine-hover-color: var(--openbot-bg-control-hover, rgba(0, 0, 0, 0.055));
      --affine-hover-color-filled: var(--openbot-bg-control-hover, rgba(0, 0, 0, 0.075));
      --affine-primary-color: var(--openbot-accent, #2563eb);
    }

    .edgeless-toolbar-toggle-control {
      padding-bottom: 14px !important;
    }

    .edgeless-toolbar-smooth-corner {
      border-radius: 14px !important;
      background: color-mix(in srgb, var(--openbot-bg-sheet, #ffffff) 97%, transparent) !important;
      border: 1px solid var(--openbot-border, rgba(0, 0, 0, 0.08)) !important;
      box-shadow: 0 10px 28px rgba(0, 0, 0, 0.09), 0 1px 3px rgba(0, 0, 0, 0.04) !important;
      filter: none !important;
      contain: style !important;
    }

    .edgeless-toolbar-container {
      height: 64px !important;
      padding: 0 12px !important;
    }

    .quick-tools {
      gap: 4px !important;
    }

    .quick-tool-item {
      width: 34px !important;
      height: 34px !important;
    }

    .full-divider {
      width: 9px !important;
      height: 24px !important;
      margin: 0 6px !important;
      align-self: center !important;
    }

    .full-divider::after {
      width: 1px !important;
      height: 24px !important;
      border-radius: 1px !important;
      background-color: var(--openbot-border, rgba(0, 0, 0, 0.1)) !important;
    }

    .senior-tool-item {
      width: 86px !important;
    }
    `,
  );

  // 9. Suppress SmoothCorner's raw opaque SVG mask so Loom's frosted glass pill renders cleanly
  appendShadowStyle(
    "smooth-corner",
    `
    .smooth-corner-bg,
    .smooth-corner-border {
      display: none !important;
    }
    `,
  );

  // 10. Secondary floating sub-toolbar (connector / brush / shape / note / frame / mindmap menus)
  // Turns the previously docked half-rounded drawer into a clean floating frosted pill separated
  // from the main dock, and moves scroll chevrons outside the icon area so they never overlap icons.
  appendShadowStyle(
    "edgeless-slide-menu",
    `
    .slide-menu-wrapper {
      margin-bottom: 10px !important;
    }

    .menu-container {
      background: color-mix(in srgb, var(--openbot-bg-sheet, #ffffff) 97%, transparent) !important;
      border-radius: 11px !important;
      border: 1px solid var(--openbot-border, rgba(0, 0, 0, 0.08)) !important;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.08), 0 1px 2px rgba(0, 0, 0, 0.04) !important;
      padding: 0 12px !important;
      min-height: 40px !important;
      contain: style !important;
    }

    .next-slide-button,
    .previous-slide-button {
      width: 24px !important;
      height: 24px !important;
      display: flex !important;
      border: 1px solid var(--openbot-border, rgba(0, 0, 0, 0.09)) !important;
      background: color-mix(in srgb, var(--openbot-bg-sheet, #ffffff) 98%, transparent) !important;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.09) !important;
      color: var(--openbot-text-secondary, #52525b) !important;
      transition: opacity 150ms ease, transform 150ms ease, background-color 120ms ease !important;
    }

    .previous-slide-button {
      left: -14px !important;
      transform: translateY(-50%) scale(0.92) !important;
    }

    .previous-slide-button:hover {
      background: var(--openbot-bg-control-hover, #f4f4f5) !important;
      color: var(--openbot-text-primary, #18181b) !important;
      transform: translateY(-50%) scale(1) !important;
    }

    .next-slide-button {
      right: -14px !important;
      transform: translateY(-50%) scale(0.92) !important;
    }

    .next-slide-button:hover {
      background: var(--openbot-bg-control-hover, #f4f4f5) !important;
      color: var(--openbot-text-primary, #18181b) !important;
      transform: translateY(-50%) scale(1) !important;
    }

    .previous-slide-button[style*="opacity:0"],
    .previous-slide-button[style*="opacity: 0"],
    .next-slide-button[style*="opacity:0"],
    .next-slide-button[style*="opacity: 0"] {
      pointer-events: none !important;
    }
    `,
  );

  // 11. Edgeless icon buttons (concentric 8px radii & calm hover/active surfaces).
  // Finalize `edgeless-toolbar-button` (subclass for large illustrated senior tools) BEFORE
  // appending active-pill styles to `edgeless-tool-icon-button`, so illustrated senior tools
  // keep transparent backgrounds while compact quick/submenu icon buttons get crisp pills.
  appendShadowStyle(
    "edgeless-toolbar-button",
    `
    .icon-container {
      border-radius: 10px !important;
      background: transparent !important;
    }
    .icon-container:hover,
    .icon-container.hovered,
    .icon-container.active-mode-color[active],
    .icon-container.active-mode-background[active] {
      background: transparent !important;
    }
    `,
  );

  appendShadowStyle(
    "edgeless-tool-icon-button",
    `
    .icon-container {
      border-radius: 8px !important;
      color: var(--openbot-text-secondary, var(--affine-icon-color, #52525b)) !important;
      transition: background-color 120ms ease, color 120ms ease !important;
    }

    .icon-container:hover,
    .icon-container.hovered {
      background: var(--openbot-bg-control-hover, rgba(0, 0, 0, 0.055)) !important;
      color: var(--openbot-text-primary, var(--affine-text-primary-color, #18181b)) !important;
    }

    .icon-container.active-mode-background[active] {
      background: var(--openbot-bg-control-active, rgba(0, 0, 0, 0.085)) !important;
      color: var(--openbot-text-primary, var(--affine-text-primary-color, #18181b)) !important;
    }

    .icon-container.active-mode-color[active] {
      background: color-mix(in srgb, var(--openbot-accent, #2563eb) 10%, transparent) !important;
      color: var(--openbot-accent, #2563eb) !important;
    }
    `,
  );

  // 12. Secondary sub-menu compact spacing & short centered dividers (prevents horizontal overflow)
  appendShadowStyle(
    "edgeless-connector-menu",
    `
    .connector-mode-button-group {
      gap: 6px !important;
    }
    .submenu-divider {
      height: 16px !important;
      margin: 0 10px !important;
      background-color: var(--openbot-border, rgba(0, 0, 0, 0.1)) !important;
    }
    `,
  );

  appendShadowStyle(
    "edgeless-shape-menu",
    `
    .shape-type-container,
    .shape-style-container {
      gap: 6px !important;
    }
    menu-divider {
      height: 16px !important;
      margin: 0 8px !important;
    }
    `,
  );

  appendShadowStyle(
    "edgeless-brush-menu",
    `
    menu-divider {
      height: 16px !important;
      margin: 0 8px !important;
    }
    `,
  );

  appendShadowStyle(
    "edgeless-note-menu",
    `
    .button-group-container {
      gap: 8px !important;
    }
    .divider {
      height: 16px !important;
      margin: 0 10px !important;
      background-color: var(--openbot-border, rgba(0, 0, 0, 0.1)) !important;
    }
    `,
  );

  appendShadowStyle(
    "edgeless-frame-menu",
    `
    .menu-content {
      gap: 8px !important;
    }
    .frame-add-button {
      border-radius: 7px !important;
      border: 1px solid var(--openbot-border, rgba(0, 0, 0, 0.1)) !important;
      background: var(--openbot-bg-surface, transparent) !important;
      color: var(--openbot-text-primary, #18181b) !important;
      font-weight: 500 !important;
    }
    .frame-add-button:hover {
      background: var(--openbot-bg-control-hover, rgba(0, 0, 0, 0.055)) !important;
    }
    `,
  );

  appendShadowStyle(
    "edgeless-mindmap-menu",
    `
    .text-item,
    .mindmap-item {
      border-radius: 8px !important;
    }
    .thin-divider {
      height: 36px !important;
      background: var(--openbot-border, rgba(0, 0, 0, 0.1)) !important;
    }
    `,
  );

  appendShadowStyle(
    "menu-divider",
    `
    .divider {
      background-color: var(--openbot-border, rgba(0, 0, 0, 0.1)) !important;
    }
    `,
  );

  // 13. Edgeless templates panel & zoom toolbar frosted surfaces
  appendShadowStyle(
    "edgeless-templates-panel",
    `
    .edgeless-templates-panel[data-app-theme='light'],
    .edgeless-templates-panel[data-app-theme='dark'] {
      --affine-background-overlay-panel-color: color-mix(in srgb, var(--openbot-bg-sheet, #ffffff) 96%, transparent);
      --affine-border-color: var(--openbot-border, rgba(0, 0, 0, 0.09));
      --affine-divider-color: var(--openbot-border, rgba(0, 0, 0, 0.09));
      --affine-text-primary-color: var(--openbot-text-primary, #18181b);
      --affine-hover-color: var(--openbot-bg-control-hover, rgba(0, 0, 0, 0.055));
    }

    .edgeless-templates-panel {
      border-radius: 14px !important;
      background: color-mix(in srgb, var(--openbot-bg-sheet, #ffffff) 98%, transparent) !important;
      border: 1px solid var(--openbot-border, rgba(0, 0, 0, 0.08)) !important;
      box-shadow: 0 16px 48px rgba(0, 0, 0, 0.14), 0 2px 6px rgba(0, 0, 0, 0.04) !important;
    }

    .search-bar {
      padding: 14px 18px !important;
      font-size: 14px !important;
    }

    .search-input {
      font-size: 14px !important;
    }
    `,
  );

  appendShadowStyle(
    "edgeless-zoom-toolbar",
    `
    .edgeless-zoom-toolbar-container.vertical,
    .edgeless-zoom-toolbar-container.horizantal {
      border-radius: 10px !important;
      background: color-mix(in srgb, var(--openbot-bg-sheet, #ffffff) 97%, transparent) !important;
      border: 1px solid var(--openbot-border, rgba(0, 0, 0, 0.08)) !important;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.08), 0 1px 2px rgba(0, 0, 0, 0.04) !important;
      padding: 3px !important;
    }
    `,
  );
}
