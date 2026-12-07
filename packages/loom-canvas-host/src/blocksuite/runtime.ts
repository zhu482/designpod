import "@toeverything/theme/style.css";
import "./blocksuite.css";

import { AffineSchemas, ColorScheme, OverrideThemeExtension } from "@blocksuite/blocks";
import { effects as registerBlocksuiteBlocksEffects } from "@blocksuite/blocks/effects";
import { effects as registerBlocksuitePresetsEffects } from "@blocksuite/presets/effects";
import { DocCollection, Schema } from "@blocksuite/store";
import { signal } from "@preact/signals-core";
import { pickLocaleText } from "../locale-utils";
import { OPENBOT_COLOR_SCHEME_ATTRIBUTE, readOpenbotColorScheme } from "../openbot-color-scheme";
import { installBlocksuiteI18n } from "./blocksuite-i18n";
import { applyLoomBlocksuiteSkin } from "./loom-skin";

const EFFECTS_KEY = "__loomBlocksuiteEffectsRegistered";

export function ensureBlocksuiteEffects(): void {
  const g = globalThis as Record<string, unknown>;
  if (!g[EFFECTS_KEY]) {
    g[EFFECTS_KEY] = true;
    try {
      if (!customElements.get("editor-host")) {
        registerBlocksuiteBlocksEffects();
      }
    } catch {
      // Ignore already-defined custom elements during HMR.
    }
    try {
      if (!customElements.get("page-editor") || !customElements.get("edgeless-editor")) {
        registerBlocksuitePresetsEffects();
      }
    } catch {
      // Ignore already-defined custom elements during HMR.
    }
  }
  applyLoomBlocksuiteSkin();
  installBlocksuiteI18n();
}

export function detectHostColorScheme(): ColorScheme {
  if (typeof document === "undefined") return ColorScheme.Light;
  return readOpenbotColorScheme() === "light" ? ColorScheme.Light : ColorScheme.Dark;
}

export function createHostThemeBridge(container?: HTMLElement) {
  const theme$ = signal<ColorScheme>(detectHostColorScheme());

  const sync = () => {
    const next = detectHostColorScheme();
    if (theme$.value !== next) {
      theme$.value = next;
    }
    if (container) {
      container.setAttribute("data-theme", next === ColorScheme.Dark ? "dark" : "light");
    }
  };

  sync();

  let observer: MutationObserver | null = null;

  if (typeof document !== "undefined" && typeof MutationObserver !== "undefined") {
    observer = new MutationObserver(() => sync());
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: [OPENBOT_COLOR_SCHEME_ATTRIBUTE],
    });
  }

  const extension = OverrideThemeExtension({
    getAppTheme: () => theme$,
    getEdgelessTheme: () => theme$,
  });

  return {
    theme$,
    extension,
    dispose: () => {
      observer?.disconnect();
      observer = null;
    },
  };
}

export function createBlocksuiteCollection(): DocCollection {
  const schema = new Schema().register(AffineSchemas);
  const collection = new DocCollection({ schema });
  collection.meta.initialize();
  return collection;
}

export function isReasoningFilePath(filePath: string): boolean {
  return /\.(reasoning|sketch)\.json$/i.test(filePath.trim());
}

export function isMarkdownFilePath(filePath: string): boolean {
  return /\.(md|markdown)$/i.test(filePath.trim());
}

export function reasoningDisplayName(filePath: string, locale?: string | null): string {
  const leaf = filePath.replace(/\\/g, "/").split("/").filter(Boolean).at(-1) ?? filePath;
  const stem = leaf.replace(/\.(reasoning|sketch)\.json$/i, "");
  if (!stem || /^canvas-(basic-)?(sketch|reasoning)-[a-z0-9-]+$/i.test(stem)) {
    return pickLocaleText(locale, "白板", "Whiteboard");
  }
  return stem;
}

function cacheKeyForPath(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/").replace(/^\/+/, "");
  const safe = normalized.replace(/[^a-zA-Z0-9._\u4e00-\u9fff-]/g, "_").slice(-100);
  let hash = 2166136261;
  for (let i = 0; i < normalized.length; i += 1) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${safe}-${(hash >>> 0).toString(36)}`;
}

export function reasoningPreviewPngPath(filePath: string): string {
  return `.loom/reasoning-cache/${cacheKeyForPath(filePath)}.png`;
}

export function reasoningAiContextPath(filePath: string): string {
  return `.loom/reasoning-cache/${cacheKeyForPath(filePath)}.md`;
}

export function reasoningSelectionPreviewPngPath(filePath: string, selectionKey: string): string {
  const safeKey = selectionKey.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32) || "sel";
  return `.loom/reasoning-cache/${cacheKeyForPath(filePath)}-sel-${safeKey}.png`;
}

export function reasoningSelectionAiContextPath(filePath: string, selectionKey: string): string {
  const safeKey = selectionKey.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32) || "sel";
  return `.loom/reasoning-cache/${cacheKeyForPath(filePath)}-sel-${safeKey}.md`;
}

export const LOOM_REASONING_SAVED_EVENT = "loom:reasoning-saved";

export interface LoomReasoningSavedDetail {
  agentId: string;
  path: string;
  previewPngPath: string;
  previewUpdated?: boolean;
  aiContextPath: string;
  updatedAt: string;
  stats: {
    notes: number;
    mindmaps: number;
    shapes: number;
    connectors: number;
    frames: number;
    links: number;
    attachments: number;
    drawings: number;
  };
}

export function dispatchReasoningSaved(detail: LoomReasoningSavedDetail): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<LoomReasoningSavedDetail>(LOOM_REASONING_SAVED_EVENT, { detail }));
}
