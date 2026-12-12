import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import {
  DESIGN_SYSTEM_DOMAIN_SPECS,
  type DesignSystemDomainId,
  type DesignSystemFilterState,
  type DesignSystemFontStyle,
  DESIGN_SYSTEM_HUE_SPECS,
  DESIGN_SYSTEM_LAYOUT_SPECS,
  type DesignSystemLayoutId,
  DESIGN_SYSTEM_STYLE_SPECS,
  type DesignSystemStyleId,
  type DesignSystemTone,
} from "@designpod/canvas-contracts/design-system-filters";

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
