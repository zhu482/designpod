/**
 * Single authoritative brand metadata for DesignPod.
 * Changing display name, tagline, desktop identity, or protocol happens here.
 */
export const BRAND = {
  name: "DesignPod",
  shortName: "DesignPod",
  slug: "designpod",
  desktopAppId: "cc.designpod.desktop",
  protocol: "designpod",
  taglineZh: "开源团队 AI 设计 Bot 与无限画布工作台",
  taglineEn: "Open-source AI design bot & infinite canvas for teams.",
  placeholderEmail: "name@designpod.cc",
} as const;

export type BrandConfig = typeof BRAND;
