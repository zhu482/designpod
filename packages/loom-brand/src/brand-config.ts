/**
 * Single authoritative brand metadata for Open DesignBot.
 * Changing display name, tagline, desktop identity, or protocol happens here.
 */
export const BRAND = {
  name: "Open DesignBot",
  shortName: "Open DesignBot",
  slug: "opendesignbot",
  desktopAppId: "dev.opendesignbot.desktop",
  protocol: "opendesignbot",
  taglineZh: "开源本地优先的 AI 设计搭档",
  taglineEn: "Open-source AI design partner on your machine.",
  placeholderEmail: "name@opendesignbot.local",
} as const;

export type BrandConfig = typeof BRAND;
