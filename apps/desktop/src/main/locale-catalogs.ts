import { ZH_CN_MESSAGES } from "./locales/zh-CN.js";

// The desktop build replaces these exports with a loader for the packaged JSON files.
export const CATALOGS = {
  "zh-CN": ZH_CN_MESSAGES,
} as const satisfies Record<string, DesktopMessages>;

export type DesktopMessages = Readonly<Record<string, string>>;
export type DesktopCatalogTag = keyof typeof CATALOGS;
export const desktopCatalogTags = Object.keys(CATALOGS) as DesktopCatalogTag[];

export function loadDesktopCatalog(locale: DesktopCatalogTag): DesktopMessages | undefined {
  return CATALOGS[locale];
}
