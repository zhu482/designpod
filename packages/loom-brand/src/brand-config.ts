/**
 * Single authoritative brand metadata for DesignPod.
 * Changing display name, tagline, desktop identity, or protocol happens here.
 *
 * Wave 1 keeps `desktopAppId` and `protocol` on the legacy technical IDs until
 * Wave 2 performs an atomic cutover alongside API trusted-origins and deep-link parsers.
 */
export const BRAND = {
  name: "DesignPod",
  shortName: "DesignPod",
  slug: "designpod",
  desktopAppId: "dev.opendesignbot.desktop",
  protocol: "opendesignbot",
  taglineZh: "开源团队 AI 设计 Bot 与无限画布工作台",
  taglineEn: "Open-source AI design bot & infinite canvas for teams.",
  placeholderEmail: "name@designpod.cc",
} as const;

export type BrandConfig = typeof BRAND;
