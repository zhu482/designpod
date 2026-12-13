import type {
  DesignSystemDomainId,
  DesignSystemFilterState,
  DesignSystemFontStyle,
  DesignSystemLayoutId,
  DesignSystemStyleId,
  DesignSystemTone,
  DesignSystemWebsiteCategoryId,
} from "@designpod/canvas-contracts/design-system-filters";
import {
  DESIGN_SYSTEM_DOMAIN_SPECS,
  DESIGN_SYSTEM_HUE_SPECS,
  DESIGN_SYSTEM_LAYOUT_SPECS,
  DESIGN_SYSTEM_STYLE_SPECS,
  DESIGN_SYSTEM_WEBSITE_CATEGORY_IDS,
} from "@designpod/canvas-contracts/design-system-filters";
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";

export * from "@designpod/canvas-contracts/design-system-filters";

export const DESIGN_SYSTEM_TONE_OPTIONS: readonly {
  readonly id: DesignSystemTone;
  readonly label: MessageDescriptor;
}[] = [
  { id: "all", label: msg`All` },
  { id: "light", label: msg`Light` },
  { id: "dark", label: msg`Dark` },
];

const HUE_LABELS = {
  neutral: msg`Monochrome`,
  blue: msg`Blue · Indigo`,
  purple: msg`Purple · Pink`,
  green: msg`Green · Teal`,
  red: msg`Red · Coral`,
  orange: msg`Orange · Warm`,
  yellow: msg`Yellow · Gold`,
} as const;

const DOMAIN_LABELS: Record<DesignSystemDomainId, MessageDescriptor> = {
  ai: msg`AI Product`,
  "dev-tech": msg`Dev & Tech`,
  saas: msg`Enterprise SaaS`,
  fintech: msg`Fintech`,
  creative: msg`Creative & Design`,
  consumer: msg`Consumer & Life`,
  health: msg`Health & Bio`,
  media: msg`Media & Content`,
};

const WEBSITE_CATEGORY_META: Record<
  DesignSystemWebsiteCategoryId,
  { readonly label: MessageDescriptor; readonly zhFallback: string }
> = {
  landing: { label: msg`Product Landing`, zhFallback: "\u4ea7\u54c1\u843d\u5730\u9875" },
  saas: { label: msg`SaaS Official`, zhFallback: "SaaS \u5b98\u7f51" },
  ecommerce: { label: msg`E-Commerce`, zhFallback: "\u7535\u5546\u5546\u57ce" },
  portfolio: { label: msg`Portfolios`, zhFallback: "\u4e2a\u4eba\u4f5c\u54c1\u96c6" },
  agency: { label: msg`Creative Agencies`, zhFallback: "\u521b\u610f\u673a\u6784" },
  editorial: { label: msg`Editorial & Blog`, zhFallback: "\u7f16\u8f91\u4e0e\u535a\u5ba2" },
  corporate: { label: msg`Corporate Brand`, zhFallback: "\u4f01\u4e1a\u54c1\u724c" },
  pricing: { label: msg`Pricing & Events`, zhFallback: "\u5b9a\u4ef7\u4e0e\u6d3b\u52a8" },
};

const STYLE_LABELS: Record<DesignSystemStyleId, MessageDescriptor> = {
  minimal: msg`Minimalist`,
  editorial: msg`Editorial`,
  precision: msg`Precision Eng.`,
  organic: msg`Warm Organic`,
  "dark-glow": msg`Dark Glow`,
  "swiss-grid": msg`Swiss Grid`,
  "glass-3d": msg`Glass · 3D`,
  vibrant: msg`Vibrant Color`,
};

const LAYOUT_LABELS: Record<DesignSystemLayoutId, MessageDescriptor> = {
  centered: msg`Centered Hero`,
  bento: msg`Bento Grid`,
  split: msg`Split Layout`,
  fullbleed: msg`Full-Bleed`,
  "single-col": msg`Editorial Col`,
  workspace: msg`App & Console`,
};

export const DESIGN_SYSTEM_HUE_OPTIONS = DESIGN_SYSTEM_HUE_SPECS.map((spec) => ({
  ...spec,
  label: HUE_LABELS[spec.id],
}));

export const DESIGN_SYSTEM_DOMAIN_OPTIONS = DESIGN_SYSTEM_DOMAIN_SPECS.map((spec) => ({
  ...spec,
  label: DOMAIN_LABELS[spec.id],
}));

export const DESIGN_SYSTEM_WEBSITE_CATEGORY_OPTIONS = DESIGN_SYSTEM_WEBSITE_CATEGORY_IDS.map(
  (id) => ({
    id,
    label: WEBSITE_CATEGORY_META[id].label,
    zhFallback: WEBSITE_CATEGORY_META[id].zhFallback,
  }),
);

export const DESIGN_SYSTEM_STYLE_OPTIONS = DESIGN_SYSTEM_STYLE_SPECS.map((spec) => ({
  ...spec,
  label: STYLE_LABELS[spec.id],
}));

export const DESIGN_SYSTEM_LAYOUT_OPTIONS = DESIGN_SYSTEM_LAYOUT_SPECS.map((spec) => ({
  ...spec,
  label: LAYOUT_LABELS[spec.id],
}));

export const DESIGN_SYSTEM_FONT_OPTIONS: readonly {
  readonly id: Exclude<DesignSystemFontStyle, "">;
  readonly label: MessageDescriptor;
}[] = [
  { id: "sans", label: msg`Sans` },
  { id: "geometric", label: msg`Display` },
  { id: "serif", label: msg`Serif` },
];

export interface ActiveFilterChipDescriptor {
  readonly key: keyof DesignSystemFilterState;
  readonly label: MessageDescriptor;
}

const DOMAIN_OPTION_MAP = new Map<string, MessageDescriptor>(
  DESIGN_SYSTEM_DOMAIN_OPTIONS.map((o) => [o.id, o.label] as const),
);
const STYLE_OPTION_MAP = new Map<string, MessageDescriptor>(
  DESIGN_SYSTEM_STYLE_OPTIONS.map((o) => [o.id, o.label] as const),
);
const LAYOUT_OPTION_MAP = new Map<string, MessageDescriptor>(
  DESIGN_SYSTEM_LAYOUT_OPTIONS.map((o) => [o.id, o.label] as const),
);

export function listActiveDesignSystemFilterChips(
  filters: DesignSystemFilterState,
): readonly ActiveFilterChipDescriptor[] {
  const chips: ActiveFilterChipDescriptor[] = [];
  if (filters.tone === "light") chips.push({ key: "tone", label: msg`Light` });
  if (filters.tone === "dark") chips.push({ key: "tone", label: msg`Dark` });
  if (filters.colorHue) {
    chips.push({ key: "colorHue", label: HUE_LABELS[filters.colorHue] });
  }
  if (filters.domain) {
    const label = DOMAIN_OPTION_MAP.get(filters.domain);
    if (label) chips.push({ key: "domain", label });
  }
  if (filters.websiteCategory) {
    const meta = WEBSITE_CATEGORY_META[filters.websiteCategory];
    if (meta) chips.push({ key: "websiteCategory", label: meta.label });
  }
  if (filters.style) {
    const label = STYLE_OPTION_MAP.get(filters.style);
    if (label) chips.push({ key: "style", label });
  }
  if (filters.layout) {
    const label = LAYOUT_OPTION_MAP.get(filters.layout);
    if (label) chips.push({ key: "layout", label });
  }
  if (filters.fontStyle) {
    const f = DESIGN_SYSTEM_FONT_OPTIONS.find((x) => x.id === filters.fontStyle);
    if (f) chips.push({ key: "fontStyle", label: f.label });
  }
  return chips;
}
