import type { DesignSystemSpecIR } from "@designpod/canvas-contracts/design-system";

export interface BuiltInDesignSystemPreset {
  readonly presetId: string;
  readonly tags: readonly string[];
  readonly tagsEn?: readonly string[];
  readonly descriptionEn?: string;
  readonly ir: DesignSystemSpecIR;
}

export const BUILT_IN_DESIGN_SYSTEM_PRESETS: readonly BuiltInDesignSystemPreset[] = [
  {
    presetId: "preset-ethereal-mist-obsidian",
    tags: ["官方精选", "AI Studio", "浅色雾感", "黑曜石"],
    tagsEn: ["Official Pick", "AI Studio", "Light Mist", "Obsidian"],
    ir: {
      name: "Ethereal Mist & Sculpted Obsidian Studio",
      description:
        "Generalizable, museum-grade light-mode studio design system pairing matte #F5F5F5 alabaster mist canvases, floating #FFFFFF silk surfaces, sculpted #0C1218 glossy obsidian lacquer CTAs, frosted #B0B8BF cool-slate anchor cards, and luminous pearlescent peach-lavender accents.",
      source: "DesignPod Curated Studio Preset",
      modality: "preset",
      captureMode: "deep",
      density: "airy",
      confidence: 0.98,
      overview:
        "A poised, studio-grade light design system engineered to scale cleanly across AI studios, SaaS pricing/billing consoles, and creative workspaces. It pairs whisper-matte alabaster mist (`#F5F5F5`) and quiet navigation rails (`#F8F8F9`) with floating pure-white silk cards (`#FFFFFF`), recessed tonal input/filter wells (`#EFEFF1`) that elevate crisp white inner pills, and sculpted glossy obsidian lacquer primary CTAs (`#0C1218`).",
      colorsSummary:
        "Flat-core top-level tokens for 100% visualizer compatibility with 1:1 symmetric WCAG AA `light` and `dark` maps. Neutral mist carries 90%+ of every viewport while `#C7BEDB` lavender and `#EFB490` apricot stay strictly decorative.",
      colors: {
        accents: {
          "accent-lavender": "#C7BEDB",
          "accent-apricot": "#EFB490",
          "accent-tint": "#F4F2F7",
          "slate-glass": "#B0B8BF",
          "rail-mist": "#F8F8F9",
          "tonal-well": "#EFEFF1",
        },
        gradients: {
          emblem:
            "radial-gradient(circle at 48% 48%, #FFFFFF 0%, #EFB490 38%, #C7BEDB 74%, #9A8DB5 100%)",
          obsidian: "linear-gradient(180deg, #2D333E 0%, #161B23 42%, #0C1218 100%)",
          "slate-glass": "linear-gradient(155deg, #C2C9D0 0%, #A6B0B9 100%)",
          "editorial-mist": "linear-gradient(135deg, #EFB490 0%, #E5C2CE 52%, #C7BEDB 100%)",
        },
        light: {
          primary: "#0C1218",
          "on-primary": "#FFFFFF",
          "primary-container": "#272D36",
          "on-primary-container": "#FFFFFF",
          secondary: "#6C727B",
          "on-secondary": "#FFFFFF",
          "secondary-container": "#ECEEEF",
          "on-secondary-container": "#0C1218",
          background: "#F5F5F5",
          "on-background": "#0C1218",
          surface: "#FFFFFF",
          "surface-container-lowest": "#FFFFFF",
          "surface-container-low": "#F8F8F9",
          "surface-container": "#EFEFF1",
          "surface-container-high": "#E5E7EA",
          "on-surface": "#0C1218",
          "on-surface-variant": "#6C727B",
          outline: "#9AA0A8",
          "outline-variant": "#E7E8EC",
        },
        dark: {
          primary: "#F5F5F5",
          "on-primary": "#0C1218",
          "primary-container": "#44474D",
          "on-primary-container": "#F5F5F5",
          secondary: "#A1A5AE",
          "on-secondary": "#111318",
          "secondary-container": "#26282E",
          "on-secondary-container": "#F5F5F5",
          background: "#101318",
          "on-background": "#F5F5F5",
          surface: "#181C23",
          "surface-container-lowest": "#101318",
          "surface-container-low": "#14171D",
          "surface-container": "#1A1E26",
          "surface-container-high": "#2F3339",
          "on-surface": "#F5F5F5",
          "on-surface-variant": "#9EA4B0",
          outline: "#6C727B",
          "outline-variant": "#282D37",
        },
      },
      typographySummary:
        "Humanist-geometric pairing (**Plus Jakarta Sans** display/headers + **Inter** body/UI + **JetBrains Mono** figures) with disciplined single-focal `34px/600` hero scale.",
      typography: {
        "display-md": {
          fontFamily: "Plus Jakarta Sans",
          substitute: "Inter",
          fontSize: "34px",
          fontWeight: 600,
          lineHeight: "40px",
          letterSpacing: "-0.7px",
        },
        "display-md-mobile": {
          fontFamily: "Plus Jakarta Sans",
          substitute: "Inter",
          fontSize: "28px",
          fontWeight: 600,
          lineHeight: "34px",
          letterSpacing: "-0.56px",
        },
        "headline-lg": {
          fontFamily: "Plus Jakarta Sans",
          substitute: "Inter",
          fontSize: "22px",
          fontWeight: 600,
          lineHeight: "28px",
          letterSpacing: "-0.4px",
        },
        "headline-md": {
          fontFamily: "Plus Jakarta Sans",
          substitute: "Inter",
          fontSize: "18px",
          fontWeight: 600,
          lineHeight: "24px",
          letterSpacing: "-0.25px",
        },
        "title-md": {
          fontFamily: "Plus Jakarta Sans",
          substitute: "Inter",
          fontSize: "14px",
          fontWeight: 600,
          lineHeight: "20px",
          letterSpacing: "-0.15px",
        },
        "body-md": {
          fontFamily: "Inter",
          substitute: "Inter",
          fontSize: "13px",
          fontWeight: 400,
          lineHeight: "19px",
          letterSpacing: "0px",
        },
        "body-sm": {
          fontFamily: "Inter",
          substitute: "Inter",
          fontSize: "12px",
          fontWeight: 400,
          lineHeight: "17px",
          letterSpacing: "0px",
        },
        "label-lg": {
          fontFamily: "Inter",
          substitute: "Inter",
          fontSize: "13px",
          fontWeight: 500,
          lineHeight: "18px",
          letterSpacing: "0px",
        },
        "mono-sm": {
          fontFamily: "JetBrains Mono",
          substitute: "JetBrains Mono",
          fontSize: "12px",
          fontWeight: 400,
          lineHeight: "18px",
          letterSpacing: "0px",
        },
      },
      layoutSummary:
        "4px base spatial rhythm designed for calm creative workspaces, SaaS consoles, and presentations. Core spacing stays flat; proximity and clustering numbers live in `craft`.",
      spacing: {
        "gutter-xs": "4px",
        "gutter-sm": "8px",
        "gutter-md": "12px",
        "gutter-lg": "16px",
        "gutter-xl": "24px",
        section: "32px",
        "page-margin": "20px",
      },
      elevationSummary:
        "Four physical planes: matte `#F5F5F5` alabaster ground, recessed `#EFEFF1` tonal wells lifting `#FFFFFF` pills, silk `#FFFFFF` floating cards, and sculpted `#0C1218` obsidian lacquer CTAs.",
      surfaceLevels: [
        {
          level: 0,
          name: "Alabaster Mist Ground",
          value: "#F5F5F5",
          purpose: "Main matte studio background",
        },
        {
          level: 1,
          name: "Quiet Rail & Tonal Well",
          value: "#F8F8F9 / #EFEFF1",
          purpose: "Left rail and recessed input/filter wells",
        },
        {
          level: 2,
          name: "Silk Floating Card",
          value: "#FFFFFF",
          purpose: "Feature/tier cards, active pills, floating sheets",
        },
        {
          level: 3,
          name: "Frosted Slate Glass",
          value: "#B0B8BF",
          purpose: "Account or subscription highlight anchor",
        },
        {
          level: 4,
          name: "Sculpted Obsidian Lacquer",
          value: "#0C1218",
          purpose: "Primary CTAs, count badges, circular submit",
        },
      ],
      elevation: {
        "flat-border": "0 0 0 1px rgba(12, 18, 24, 0.06)",
        raised: "0 1px 2px rgba(12, 18, 24, 0.03), 0 8px 24px rgba(12, 18, 24, 0.045)",
        floating: "0 2px 6px rgba(12, 18, 24, 0.035), 0 18px 44px rgba(12, 18, 24, 0.075)",
        "obsidian-lacquer":
          "0 2px 4px rgba(12, 18, 24, 0.20), 0 10px 24px rgba(12, 18, 24, 0.24), inset 0 1px 0 rgba(255, 255, 255, 0.30)",
        "focus-ring": "0 0 0 2px #FFFFFF, 0 0 0 4px #0C1218",
      },
      materialsSummary:
        "Silky matte alabaster paired with tactile glossy obsidian bevels, recessed tonal wells, frosted cool-slate glass anchors, and 1% fine paper micro-grain.",
      materials: {
        archetype: "ethereal-mist-and-obsidian",
        "ground-texture":
          "matte alabaster #F5F5F5 with gentle top-center radial breath and 1.0% fine paper micro-grain",
        "glass-optics": {
          "slate-anchor-surface":
            "frosted #B0B8BF gradient with blur(16px) and inset white top bevel",
          "tonal-well-inversion":
            "recessed #EFEFF1 container lifting crisp #FFFFFF inner action pills",
        },
        "edge-specular": {
          "outer-hairline": "1px solid rgba(12, 18, 24, 0.055)",
          "silk-top-rim": "inset 0 1px 0 rgba(255, 255, 255, 0.96)",
          "obsidian-bevel":
            "linear-gradient(180deg, #2D333E 0%, #161B23 42%, #0C1218 100%) + inset 0 1px 0 rgba(255, 255, 255, 0.30)",
        },
        "shadow-craft": {
          "contact-layer": "0 1px 2px rgba(12, 18, 24, 0.03)",
          "ambient-layer": "0 14px 36px rgba(12, 18, 24, 0.06)",
          "tint-rule":
            "tint shadows with cool charcoal-navy rgba(12,18,24); zero muddy black borders",
        },
        "asset-icon-finish": {
          "nav-icons": "16px soft solid-duotone filled micro-glyphs",
          "focal-icons":
            "32px–36px tilted 3D frosted pearlescent micro-icons blended seamlessly on #FFFFFF",
          "editorial-media":
            "borderless 14px rounded warm apricot-lavender studio imagery and natural portraits",
        },
      },
      shapesSummary:
        "Soft continuous radii from `6px` up to `24px` floating sheets and `9999px` full pill controls.",
      rounded: { sm: "6px", DEFAULT: "10px", md: "12px", lg: "16px", xl: "24px", full: "9999px" },
      craftSummary:
        "Single display focal headline, tight internal clustering (`36px–56px`), solid-weight nav glyphs, and real micro-affordances.",
      craft: {
        "focal-hierarchy": {
          "max-display-anchors-per-viewport": 1,
          "secondary-metric-size": "20px–26px",
        },
        "proximity-rhythm": {
          "intra-group-gap": "8px–12px",
          "card-grid-gap": "12px–16px",
          "paired-cluster-gap": "36px–56px",
          "whitespace-ratio": ">= 42%",
          "single-line-controls": true,
        },
        "element-radii": {
          shell: "24px",
          cards: "18px",
          inputs: "16px",
          buttons: "9999px",
          images: "14px",
          pills: "9999px",
        },
        "icon-craft": {
          "nav-icon-style": "16px soft solid-duotone",
          "focal-3d-icon-size": "32px–36px",
          "required-micro-affordances":
            "solid #0C1218 count badges, fold chevrons, subtle checkboxes, aligned timestamps",
        },
        "asset-generation-boundary": {
          "use-studio-images-for":
            "hero iridescent emblems, 3D frosted icons, portraits, editorial photography",
          "never-fake-with-stick-svg": true,
        },
      },
      signatureComponents: [
        {
          name: "Sculpted Obsidian Lacquer Pill CTA",
          role: "Universal primary conversion or submit button",
          recipe:
            "`gradient-obsidian` (`#2D333E → #161B23 → #0C1218`), `9999px` radius, `42px` height, `inset 0 1px 0 rgba(255,255,255,0.30)` glossy top rim, `obsidian-lacquer` shadow, `#FFFFFF` single-line `13px/500` label.",
        },
        {
          name: "Tonal Well + Elevated White Inner Pills",
          role: "Composer, segmented toggle, or filter bar container",
          recipe:
            "Recessed `#EFEFF1` container (`16px`–`18px` radius, `1px rgba(12,18,24,0.06)`) lifting pure `#FFFFFF` raised micro-pills (`9999px` radius, `30px` height, `nowrap`).",
        },
        {
          name: "Silk Card Grid Trio",
          role: "Parallel choices, pricing tiers, or starter action cards",
          recipe:
            "Pure `#FFFFFF` card (`18px` radius, `16px–20px` padding, `raised` shadow, top specular highlight) paired with seamless `32px–36px` 3D frosted micro-icon, `14px/600` title, and concise `#6C727B` copy.",
        },
      ],
      motionSummary:
        "Unruffled `140ms` pill hovers and `240ms` panel glides; animate only `transform`, `opacity`, and `box-shadow`.",
      motion: {
        "state-change": { duration: "140ms", delay: "0ms", timingFunction: "ease-out" },
        "surface-enter": {
          duration: "240ms",
          delay: "0ms",
          timingFunction: "cubic-bezier(0.2, 0, 0, 1)",
        },
        "surface-exit": {
          duration: "150ms",
          delay: "0ms",
          timingFunction: "cubic-bezier(0.3, 0, 1, 1)",
        },
      },
      imagerySummary:
        "Borderless `14px`-rounded warm apricot-to-lavender editorial photography, natural portraits, and 3D frosted pastel icons.",
      voiceSummary: "Composed, concise copy with crisp 1–3 word pill labels and tabular figures.",
      dos: [
        "Use `#EFEFF1` recessed tonal wells whenever housing `#FFFFFF` raised inner pills for crisp figure-ground contrast.",
        "Keep a single `34px/600` primary focal headline per viewport and step secondary KPIs to `20px–26px`.",
        "Preserve `#0C1218` obsidian lacquer top specular highlights and `nowrap` single-line pill controls.",
      ],
      donts: [
        "Do not wrap pill button labels onto two lines or add heavy dark borders around editorial thumbnails.",
        "Do not leave giant awkward voids between paired focal elements or invent unrequested top status pill clutter.",
        "Do not substitute system color emojis for monochrome/solid UI icons.",
      ],
      provenanceNote:
        "DesignPod official curated v2.4 preset verified through double-blind R3 craft and cross-PRD generalization benchmarks.",
      preprocessMs: 0,
      colorFidelityScore: 25,
    },
  },
  {
    presetId: "preset-celoxis-frosted-glass",
    tags: ["官方精选", "磨砂玻璃", "高管工作台", "景深"],
    tagsEn: ["Official Pick", "Frosted Glass", "Executive Console", "Depth"],
    ir: {
      name: "Celoxis Architectural Frosted Glass",
      description:
        "Ultra-delicate frosted-glass executive console pairing a physically elevated milky-white glass plane over a cool silver-lilac #DCDCE2 studio backdrop, directional luminous white glass rims, whisper-thin 300-weight figures, and warm gold-to-coral micro data tracks.",
      source: "DesignPod Curated Glass Preset",
      modality: "preset",
      captureMode: "deep",
      density: "airy",
      confidence: 0.96,
      overview:
        "An architectural frosted-glass interface anchored in optical refraction: translucent milky-white cards (`#F5F5F8` / `#FFFFFF`) hover over a directional studio-lit silver-lilac mist (`#DCDCE2`), edged with crisp white specular bevels, tinted cool-slate multi-layer shadows, `300`-weight lightweight metrics, and `3px` warm `#ED8A6B → #F2CF66` data-viz accents.",
      colorsSummary:
        "Cool silver-lilac `#DCDCE2` backdrop with translucent `#F5F5F8` tiles, soft charcoal `#2C2E35` ink, and warm `#F2CF66` gold / `#ED8A6B` coral reserved strictly for `3px` progress tracks, donut rings, and `5px` status dots.",
      colors: {
        accents: {
          "viz-gold": "#F2CF66",
          "viz-coral": "#ED8A6B",
          "viz-peach": "#F5B88E",
        },
        gradients: {
          "alert-spectrum": "linear-gradient(90deg, #ED8A6B 0%, #F5B88E 52%, #F2CF66 100%)",
          "studio-wash":
            "radial-gradient(circle at 18% 12%, #FFFFFF 0%, #DCDCE2 52%, #C4C2CE 100%)",
        },
        light: {
          primary: "#2C2E35",
          "on-primary": "#FFFFFF",
          "primary-container": "#FFFFFF",
          "on-primary-container": "#2C2E35",
          secondary: "#6C6F78",
          "on-secondary": "#FFFFFF",
          "secondary-container": "#ECECF1",
          "on-secondary-container": "#2C2E35",
          background: "#DCDCE2",
          "on-background": "#2C2E35",
          surface: "#F5F5F8",
          "surface-container-lowest": "#FFFFFF",
          "surface-container-low": "#EFEFF4",
          "surface-container": "#E6E6EC",
          "surface-container-high": "#DADAE2",
          "on-surface": "#2C2E35",
          "on-surface-variant": "#6C6F78",
          outline: "#A4A6B0",
          "outline-variant": "#FFFFFF",
        },
        dark: {
          primary: "#F3F3F7",
          "on-primary": "#1A1B20",
          "primary-container": "#4C4D55",
          "on-primary-container": "#F3F3F7",
          secondary: "#A1A5AE",
          "on-secondary": "#111318",
          "secondary-container": "#26282E",
          "on-secondary-container": "#F3F3F7",
          background: "#16171C",
          "on-background": "#F3F3F7",
          surface: "#22242C",
          "surface-container-lowest": "#16171C",
          "surface-container-low": "#1B1D23",
          "surface-container": "#1E1F26",
          "surface-container-high": "#383A41",
          "on-surface": "#F3F3F7",
          "on-surface-variant": "#A5A8B4",
          outline: "#6B6E7A",
          "outline-variant": "#343742",
        },
      },
      typographySummary:
        "Whisper-light geometric sans (**Inter**) reserving `300`-weight `40px` numerals strictly for a single primary radial/KPI anchor while keeping secondary executive metrics refined at `16px–20px`.",
      typography: {
        "display-md": {
          fontFamily: "Inter",
          substitute: "Inter",
          fontSize: "40px",
          fontWeight: 300,
          lineHeight: "44px",
          letterSpacing: "-1.2px",
        },
        "headline-lg": {
          fontFamily: "Inter",
          substitute: "Inter",
          fontSize: "20px",
          fontWeight: 400,
          lineHeight: "26px",
          letterSpacing: "-0.3px",
        },
        "headline-md": {
          fontFamily: "Inter",
          substitute: "Inter",
          fontSize: "16px",
          fontWeight: 500,
          lineHeight: "22px",
          letterSpacing: "-0.2px",
        },
        "title-md": {
          fontFamily: "Inter",
          substitute: "Inter",
          fontSize: "14px",
          fontWeight: 500,
          lineHeight: "20px",
          letterSpacing: "-0.1px",
        },
        "body-md": {
          fontFamily: "Inter",
          substitute: "Inter",
          fontSize: "13px",
          fontWeight: 400,
          lineHeight: "19px",
          letterSpacing: "0px",
        },
        "label-lg": {
          fontFamily: "Inter",
          substitute: "Inter",
          fontSize: "12px",
          fontWeight: 500,
          lineHeight: "16px",
          letterSpacing: "0px",
        },
        "mono-sm": {
          fontFamily: "JetBrains Mono",
          substitute: "JetBrains Mono",
          fontSize: "11px",
          fontWeight: 400,
          lineHeight: "16px",
          letterSpacing: "0px",
        },
      },
      layoutSummary:
        "Layered frosted planes with `>= 44%` interior breathing room and quiet tabular order.",
      spacing: {
        "gutter-xs": "4px",
        "gutter-sm": "8px",
        "gutter-md": "12px",
        "gutter-lg": "16px",
        "gutter-xl": "24px",
        section: "24px",
        "page-margin": "20px",
      },
      elevationSummary:
        "Multi-plane optical glass elevation with bright `1.5px` top white specular bevels and cool lavender-slate ambient shadows.",
      surfaceLevels: [
        {
          level: 0,
          name: "Studio Mist Backdrop",
          value: "#DCDCE2",
          purpose: "Lit cool silver-lilac frosted backdrop",
        },
        {
          level: 1,
          name: "Recessed Glass Tile",
          value: "rgba(255,255,255,0.48) + blur(20px)",
          purpose: "Secondary cards & inactive rows",
        },
        {
          level: 2,
          name: "Active Glass Highlight",
          value: "rgba(255,255,255,0.82) + blur(24px)",
          purpose: "Selected row & elevated preview cards",
        },
        {
          level: 3,
          name: "Foreground Glass Drawer",
          value: "rgba(255,255,255,0.86) + blur(30px)",
          purpose: "Primary floating panel casting soft shadow",
        },
      ],
      elevation: {
        "flat-border": "inset 0 1px 0 rgba(255,255,255,0.88), 0 0 0 0.5px rgba(96,102,122,0.10)",
        raised:
          "0 1px 2px rgba(72,76,96,0.05), 0 10px 28px rgba(72,76,96,0.07), inset 0 1.5px 0 rgba(255,255,255,0.92)",
        floating:
          "0 4px 12px rgba(64,68,88,0.06), 0 28px 64px rgba(64,68,88,0.14), inset 0 1.5px 0 rgba(255,255,255,0.96)",
        "focus-ring": "0 0 0 2px #FFFFFF, 0 0 0 4px #2C2E35",
      },
      materialsSummary:
        "Optical frosted architectural glass with studio directional light wash, `1.6%` frost grain, luminous white inner rims, and depth-of-field plane contrast.",
      materials: {
        archetype: "frosted-architectural-glass",
        "ground-texture":
          "cool silver-lilac directional studio light wash + 1.6% SVG frost noise grain",
        "glass-optics": {
          "drawer-alpha": "0.86",
          "tile-alpha": "0.48–0.58",
          "backdrop-blur": "24px–30px",
          "backdrop-saturate": "1.35",
        },
        "edge-specular": {
          "outer-hairline": "0.5px solid rgba(96,102,122,0.12)",
          "glass-top-specular": "inset 0 1.5px 0 rgba(255,255,255,0.94)",
        },
        "shadow-craft": {
          "contact-layer": "0 1px 2px rgba(72,76,96,0.05)",
          "ambient-layer": "0 16px 40px rgba(72,76,96,0.08)",
          "tint-rule": "cool lavender-slate tint; zero pure black",
        },
        "asset-icon-finish": {
          "ui-icons": "1.25px monochrome charcoal #2C2E35 line icons",
          "data-viz-finish": "3px rounded-cap warm #ED8A6B -> #F2CF66 gradient tracks",
        },
      },
      shapesSummary:
        "Pillow-soft curves: `24px` foreground drawer, `20px` glass cards, `14px` pipeline rows, `9999px` active pills.",
      rounded: { sm: "8px", DEFAULT: "12px", md: "16px", lg: "20px", xl: "24px", full: "9999px" },
      craftSummary:
        "Reserve `40px/300` display scale for ONE primary gauge/figure; keep top executive metrics delicate (`16px–20px`) with crisp column headers and varied preview tiles.",
      craft: {
        "focal-hierarchy": {
          "max-display-anchors-per-viewport": 1,
          "secondary-metric-size": "16px–20px",
        },
        "proximity-rhythm": {
          "intra-group-gap": "8px–12px",
          "card-grid-gap": "14px–16px",
          "whitespace-ratio": ">= 44%",
          "single-line-controls": true,
        },
        "element-radii": {
          shell: "24px",
          cards: "20px",
          inputs: "9999px",
          buttons: "9999px",
          images: "14px",
          pills: "9999px",
        },
        "icon-craft": {
          "nav-icon-style": "1.25px architectural hairline",
          "required-micro-affordances":
            "aligned table headers, subtle + expanders, 5px status dots, timeline tick marks",
        },
        "asset-generation-boundary": {
          "use-studio-images-for":
            "subtle desaturated document thumbnails when rich previews are needed",
          "never-fake-with-stick-svg": true,
        },
      },
      signatureComponents: [
        {
          name: "Elevated Frosted Glass Sheet",
          role: "Foreground floating drawer or focal modal",
          recipe:
            "`rgba(255,255,255,0.86)` with `blur(30px)`, `24px` radius, `inset 0 1.5px 0 rgba(255,255,255,0.96)` top rim, and wide `floating` cool-slate shadow.",
        },
        {
          name: "Optical Pipeline Row",
          role: "Tabular item row where active focus steps forward optically",
          recipe:
            "`rgba(255,255,255,0.44)` `14px`-rounded row elevating to `rgba(255,255,255,0.84)` + `raised` shadow when selected, paired with `5px` `#F2CF66` / `#ED8A6B` dot pills.",
        },
        {
          name: "Hairline Warm-Gradient Donut Gauge",
          role: "Single focal executive completion meter",
          recipe:
            "`3px` rounded stroke with `#ED8A6B → #F5B88E → #F2CF66` gradient framing a centered `40px/300` `#2C2E35` figure.",
        },
      ],
      motionSummary: "Weightless `260ms` glass-plane glide with subtle opacity transitions.",
      motion: {
        "state-change": { duration: "160ms", delay: "0ms", timingFunction: "ease-out" },
        "surface-enter": {
          duration: "260ms",
          delay: "0ms",
          timingFunction: "cubic-bezier(0.2, 0, 0, 1)",
        },
        "surface-exit": {
          duration: "160ms",
          delay: "0ms",
          timingFunction: "cubic-bezier(0.3, 0, 1, 1)",
        },
      },
      imagerySummary:
        "Softly desaturated translucent previews, `1.25px` charcoal icons, and `3px` warm-gradient micro-tracks.",
      voiceSummary: "Calm executive figures (`$1.4M`, `57%/100%`) with ultra-low noise metadata.",
      dos: [
        "Always render directional white top specular rims (`inset 0 1.5px 0 rgba(255,255,255,0.94)`) over a studio-lit `#DCDCE2` backdrop.",
        "Keep top KPI figures refined (`16px–20px`) so only one primary `40px/300` gauge commands visual gravity.",
        "Confine `#F2CF66` and `#ED8A6B` strictly to `3px` tracks, rings, and `5px` dots.",
      ],
      donts: [
        "Do not use opaque solid gray borders, muddy pure-black shadows, or heavy `700` bold display figures.",
        "Do not repeat identical placeholder thumbnails across 4 stacked preview cards.",
        "Do not cram 5+ competing numbers into one glass card.",
      ],
      provenanceNote: "DesignPod official curated v2.4 frosted glass preset.",
      preprocessMs: 0,
      colorFidelityScore: 25,
    },
  },
  {
    presetId: "preset-raycast-crimson-dark",
    tags: ["官方精选", "暗黑模式", "开发者工具", "高对比光束"],
    tagsEn: ["Official Pick", "Dark Mode", "Developer Tools", "High-Contrast Beams"],
    ir: {
      name: "Obsidian Crimson Beam & Matte Dark",
      description:
        "High-drama matte-dark developer product system built on #07080A near-black metal, 128-degree crimson glass light beams (#C4223B), hairline 1px translucent top bevels, subtle film grain, and crisp #FFFFFF primary pills.",
      source: "DesignPod Curated Dark Preset",
      modality: "preset",
      captureMode: "deep",
      density: "comfortable",
      confidence: 0.96,
      overview:
        "A precision dark-first interface engineered for developer tools, AI launchpages, and high-craft dark consoles: deep matte `#07080A` obsidian canvas sliced by crisp diagonal crimson light ribbons (`#C4223B`), dark translucent glass cards (`#131419`) topped with razor-sharp `1px` bright hairlines, and high-contrast `#FFFFFF` / `#C4223B` primary controls.",
      colorsSummary:
        "Dark-first palette anchored on `#07080A` obsidian and `#131419` dark glass panels with WCAG-audited `#C4223B` crimson accent and clean symmetric light counterpart.",
      colors: {
        accents: {
          "beam-crimson": "#C4223B",
          "beam-rose": "#FF6363",
          "dark-glass": "#131419",
        },
        gradients: {
          "crimson-ribbons":
            "linear-gradient(128deg, rgba(196,34,59,0) 20%, rgba(196,34,59,0.28) 46%, rgba(255,99,99,0.16) 54%, rgba(196,34,59,0) 78%)",
          "dark-card-sheen": "linear-gradient(180deg, #1A1C23 0%, #111217 100%)",
        },
        light: {
          primary: "#C4223B",
          "on-primary": "#FFFFFF",
          "primary-container": "#FFE4E8",
          "on-primary-container": "#5C0A18",
          secondary: "#525560",
          "on-secondary": "#FFFFFF",
          "secondary-container": "#ECEDF0",
          "on-secondary-container": "#14151A",
          background: "#F7F7F9",
          "on-background": "#14151A",
          surface: "#FFFFFF",
          "surface-container-lowest": "#FFFFFF",
          "surface-container-low": "#F2F3F6",
          "surface-container": "#E9EBEF",
          "surface-container-high": "#DFE1E7",
          "on-surface": "#14151A",
          "on-surface-variant": "#525560",
          outline: "#8C909C",
          "outline-variant": "#E2E4EA",
        },
        dark: {
          primary: "#C4223B",
          "on-primary": "#FFFFFF",
          "primary-container": "#3A121A",
          "on-primary-container": "#FFD6DC",
          secondary: "#9EA3B0",
          "on-secondary": "#0A0B0E",
          "secondary-container": "#1D1F27",
          "on-secondary-container": "#F3F4F6",
          background: "#07080A",
          "on-background": "#F3F4F6",
          surface: "#131419",
          "surface-container-lowest": "#07080A",
          "surface-container-low": "#0E1015",
          "surface-container": "#181A22",
          "surface-container-high": "#242731",
          "on-surface": "#F3F4F6",
          "on-surface-variant": "#9EA3B0",
          outline: "#5C606D",
          "outline-variant": "#262832",
        },
      },
      typographySummary:
        "Tightly tracked geometric sans (**Inter**) paired with **JetBrains Mono** for keyboard shortcuts (`⌘K`), command syntax, and latency telemetry.",
      typography: {
        "display-md": {
          fontFamily: "Inter",
          substitute: "Inter",
          fontSize: "48px",
          fontWeight: 600,
          lineHeight: "52px",
          letterSpacing: "-1.4px",
        },
        "headline-lg": {
          fontFamily: "Inter",
          substitute: "Inter",
          fontSize: "24px",
          fontWeight: 600,
          lineHeight: "30px",
          letterSpacing: "-0.5px",
        },
        "headline-md": {
          fontFamily: "Inter",
          substitute: "Inter",
          fontSize: "18px",
          fontWeight: 600,
          lineHeight: "24px",
          letterSpacing: "-0.3px",
        },
        "title-md": {
          fontFamily: "Inter",
          substitute: "Inter",
          fontSize: "14px",
          fontWeight: 600,
          lineHeight: "20px",
          letterSpacing: "-0.1px",
        },
        "body-md": {
          fontFamily: "Inter",
          substitute: "Inter",
          fontSize: "14px",
          fontWeight: 400,
          lineHeight: "21px",
          letterSpacing: "0px",
        },
        "label-lg": {
          fontFamily: "Inter",
          substitute: "Inter",
          fontSize: "13px",
          fontWeight: 500,
          lineHeight: "18px",
          letterSpacing: "0px",
        },
        "mono-sm": {
          fontFamily: "JetBrains Mono",
          substitute: "JetBrains Mono",
          fontSize: "12px",
          fontWeight: 400,
          lineHeight: "18px",
          letterSpacing: "0px",
        },
      },
      layoutSummary:
        "Centered `1200px` max-width developer showcase with crisp 12-column bento modules and generous dark negative space.",
      spacing: {
        "gutter-xs": "4px",
        "gutter-sm": "8px",
        "gutter-md": "12px",
        "gutter-lg": "16px",
        "gutter-xl": "24px",
        section: "48px",
        "page-margin": "24px",
      },
      elevationSummary:
        "Dark glass layering distinguished by top-edge `1px` bright hairlines (`rgba(255,255,255,0.12)`) rather than heavy drop shadows.",
      surfaceLevels: [
        {
          level: 0,
          name: "Matte Obsidian Void",
          value: "#07080A",
          purpose: "Main dark background with subtle grain & 128° beams",
        },
        {
          level: 1,
          name: "Dark Glass Card",
          value: "#131419",
          purpose: "Bento cards and command palettes",
        },
        {
          level: 2,
          name: "Elevated Command Surface",
          value: "#181A22",
          purpose: "Active list item, keycap badges, and hover tiles",
        },
        {
          level: 3,
          name: "Crimson Signal",
          value: "#C4223B",
          purpose: "Accent highlight and active beam signature",
        },
      ],
      elevation: {
        "flat-border":
          "0 0 0 1px rgba(255, 255, 255, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.12)",
        raised: "0 12px 32px rgba(0, 0, 0, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.14)",
        floating:
          "0 24px 64px rgba(0, 0, 0, 0.65), 0 0 0 1px rgba(255, 255, 255, 0.10), inset 0 1px 0 rgba(255, 255, 255, 0.18)",
        "focus-ring": "0 0 0 2px #07080A, 0 0 0 4px #C4223B",
      },
      materialsSummary:
        "Matte anodized dark metal with `2%` dark film grain, razor-edged `128°` crimson light ribbons (never blurry red fog), and `1px` top glass specular seams.",
      materials: {
        archetype: "matte-dark-metal-beams",
        "ground-texture":
          "matte #07080A dark metal + 2.0% dark film grain + sharp 128deg diagonal crimson light ribbons",
        "glass-optics": {
          "card-alpha": "0.82",
          "backdrop-blur": "20px",
          "top-edge-highlight": "inset 0 1px 0 rgba(255,255,255,0.14)",
        },
        "edge-specular": {
          "outer-hairline": "1px solid rgba(255,255,255,0.08)",
          "top-specular": "inset 0 1px 0 rgba(255,255,255,0.16)",
        },
        "shadow-craft": {
          "contact-layer": "0 2px 6px rgba(0,0,0,0.5)",
          "ambient-layer": "0 24px 64px rgba(0,0,0,0.65)",
          "tint-rule": "deep obsidian shadows + crisp bright top rims",
        },
        "asset-icon-finish": {
          "ui-icons": "1.5px crisp monochrome light-gray/white line icons + monospace keycaps",
          "beam-geometry": "sharp diagonal 128deg light ribbons; never blurry red radial fog",
        },
      },
      shapesSummary:
        "Precision dark hardware geometry: `16px` bento cards, `10px` command rows, `8px` buttons and keycaps, `9999px` status badges.",
      rounded: { sm: "6px", DEFAULT: "8px", md: "12px", lg: "16px", xl: "20px", full: "9999px" },
      craftSummary:
        "Crisp keyboard-first density with `⌘K` keycaps, single centered hero display headline, zero overlapping badges in card footers, and sharp diagonal beam geometry.",
      craft: {
        "focal-hierarchy": {
          "max-display-anchors-per-viewport": 1,
          "secondary-metric-size": "20px–24px",
        },
        "proximity-rhythm": {
          "intra-group-gap": "8px–12px",
          "card-grid-gap": "16px",
          "whitespace-ratio": ">= 40%",
          "single-line-controls": true,
        },
        "element-radii": {
          shell: "20px",
          cards: "16px",
          inputs: "10px",
          buttons: "8px",
          images: "12px",
          pills: "9999px",
        },
        "icon-craft": {
          "nav-icon-style": "1.5px crisp monochrome",
          "required-micro-affordances":
            "monospace keycap chips (⌘K), subtle status dots, 1px top specular rims",
        },
        "asset-generation-boundary": {
          "use-studio-images-for":
            "3D dark hardware product mockups when marketing hero needs depth",
          "never-fake-with-stick-svg": true,
        },
      },
      signatureComponents: [
        {
          name: "Top-Beveled Dark Glass Bento Card",
          role: "Feature module or command preview container",
          recipe:
            "`#131419` translucent glass (`16px` radius, `20px` padding, `1px rgba(255,255,255,0.08)` border, `inset 0 1px 0 rgba(255,255,255,0.14)` top hairline) with non-overlapping flex header/footer layout.",
        },
        {
          name: "Crisp High-Contrast Primary Button",
          role: "Hero download or primary dark-mode action",
          recipe:
            "`#FFFFFF` pill/button (`8px` radius, `40px` height, `#07080A` `13px/600` text) paired with subtle `#181A22` secondary glass button.",
        },
        {
          name: "Monospace Keycap Shortcut Badge",
          role: "Command-palette affordance (`⌘K`, `↵`)",
          recipe:
            "`#181A22` keycap (`6px` radius, `1px rgba(255,255,255,0.10)`, `mono-sm` `#9EA3B0`, `nowrap`).",
        },
      ],
      motionSummary: "Snappy `120ms` developer-tool response with zero sluggish easing.",
      motion: {
        "state-change": { duration: "120ms", delay: "0ms", timingFunction: "ease-out" },
        "surface-enter": {
          duration: "200ms",
          delay: "0ms",
          timingFunction: "cubic-bezier(0.2, 0, 0, 1)",
        },
        "surface-exit": {
          duration: "120ms",
          delay: "0ms",
          timingFunction: "cubic-bezier(0.3, 0, 1, 1)",
        },
      },
      imagerySummary:
        "Dark command interfaces, subtle `128°` crimson optical ribbons, crisp `1.5px` icons, zero decorative emojis.",
      voiceSummary:
        "Direct, razor-sharp technical copy with concise action verbs and shortcut callouts.",
      dos: [
        "Render diagonal `128°` crisp crimson light ribbons with `2%` dark film grain instead of blurry red fog.",
        "Always add a `1px` bright top specular hairline (`inset 0 1px 0 rgba(255,255,255,0.14)`) on dark `#131419` cards.",
        "Use `flex` spacing inside card headers and footers so badges and text never overlap.",
      ],
      donts: [
        "Do not flood dark pages with saturated neon gradients or blurry red radial blobs.",
        "Do not drop contrast on secondary `#9EA3B0` labels below 4.5:1.",
        "Do not use system color emojis as hero typography or UI icons.",
      ],
      provenanceNote:
        "DesignPod official curated v2.4 dark developer preset verified through R2 blind test (97/100).",
      preprocessMs: 0,
      colorFidelityScore: 25,
    },
  },
  {
    presetId: "preset-swiss-editorial-hairline",
    tags: ["官方精选", "极简建筑网格", "黑白印刷", "PPT/官网"],
    tagsEn: ["Official Pick", "Swiss Hairline Grid", "Monochrome Print", "Deck & Web"],
    ir: {
      name: "Swiss Architectural Hairline & Mono",
      description:
        "Ultra-clean architectural minimalism built on pure #FFFFFF surfaces, #FAFAFA recessed canvas, razor-thin 1px #EAEAEA grid hairlines, high-contrast #0A0A0A ink, and subtle spectral blue-violet accent micro-highlights.",
      source: "DesignPod Curated Editorial Preset",
      modality: "preset",
      captureMode: "deep",
      density: "comfortable",
      confidence: 0.97,
      overview:
        "An editorial, zero-shadow architectural system inspired by Swiss grids and precision developer platforms: structural hierarchy comes purely from `1px` `#EAEAEA` hairline borders, `#FFFFFF` vs `#FAFAFA` surface contrast, razor-tight negative-tracked headings in `#0A0A0A`, and generous grid alignment.",
      colorsSummary:
        "Strict monochrome architectural foundation (`#FFFFFF`, `#FAFAFA`, `#0A0A0A`, `#666666`, `#EAEAEA`) with `#0070F3` signal blue reserved strictly for interactive links and status indicators.",
      colors: {
        accents: {
          "signal-blue": "#0070F3",
          "grid-hairline": "#EAEAEA",
          "ink-black": "#0A0A0A",
        },
        gradients: {
          "prism-subtle": "linear-gradient(90deg, #0070F3 0%, #7928CA 50%, #FF0080 100%)",
        },
        light: {
          primary: "#0A0A0A",
          "on-primary": "#FFFFFF",
          "primary-container": "#F3F3F3",
          "on-primary-container": "#0A0A0A",
          secondary: "#525252",
          "on-secondary": "#FFFFFF",
          "secondary-container": "#F4F4F5",
          "on-secondary-container": "#0A0A0A",
          background: "#FAFAFA",
          "on-background": "#0A0A0A",
          surface: "#FFFFFF",
          "surface-container-lowest": "#FFFFFF",
          "surface-container-low": "#FAFAFA",
          "surface-container": "#F3F3F3",
          "surface-container-high": "#EAEAEA",
          "on-surface": "#0A0A0A",
          "on-surface-variant": "#525252",
          outline: "#888888",
          "outline-variant": "#EAEAEA",
        },
        dark: {
          primary: "#FAFAFA",
          "on-primary": "#0A0A0A",
          "primary-container": "#262626",
          "on-primary-container": "#FAFAFA",
          secondary: "#A1A1AA",
          "on-secondary": "#0A0A0A",
          "secondary-container": "#1C1C1F",
          "on-secondary-container": "#FAFAFA",
          background: "#0A0A0A",
          "on-background": "#FAFAFA",
          surface: "#111111",
          "surface-container-lowest": "#0A0A0A",
          "surface-container-low": "#141414",
          "surface-container": "#1B1B1B",
          "surface-container-high": "#262626",
          "on-surface": "#FAFAFA",
          "on-surface-variant": "#A1A1AA",
          outline: "#666666",
          "outline-variant": "#262626",
        },
      },
      typographySummary:
        "Razor-sharp **Inter** with tight `-1.5px` display tracking paired with **JetBrains Mono** for architectural index labels (`01`, `API`, `99.99%`).",
      typography: {
        "display-md": {
          fontFamily: "Inter",
          substitute: "Inter",
          fontSize: "44px",
          fontWeight: 600,
          lineHeight: "48px",
          letterSpacing: "-1.5px",
        },
        "headline-lg": {
          fontFamily: "Inter",
          substitute: "Inter",
          fontSize: "24px",
          fontWeight: 600,
          lineHeight: "30px",
          letterSpacing: "-0.6px",
        },
        "headline-md": {
          fontFamily: "Inter",
          substitute: "Inter",
          fontSize: "18px",
          fontWeight: 600,
          lineHeight: "24px",
          letterSpacing: "-0.3px",
        },
        "title-md": {
          fontFamily: "Inter",
          substitute: "Inter",
          fontSize: "14px",
          fontWeight: 600,
          lineHeight: "20px",
          letterSpacing: "-0.15px",
        },
        "body-md": {
          fontFamily: "Inter",
          substitute: "Inter",
          fontSize: "14px",
          fontWeight: 400,
          lineHeight: "22px",
          letterSpacing: "0px",
        },
        "label-lg": {
          fontFamily: "Inter",
          substitute: "Inter",
          fontSize: "13px",
          fontWeight: 500,
          lineHeight: "18px",
          letterSpacing: "0px",
        },
        "mono-sm": {
          fontFamily: "JetBrains Mono",
          substitute: "JetBrains Mono",
          fontSize: "12px",
          fontWeight: 400,
          lineHeight: "18px",
          letterSpacing: "0px",
        },
      },
      layoutSummary:
        "Exposed architectural hairline grid (`1px #EAEAEA` cell dividers) with crisp 12-column rhythm ideal for landing pages, docs, and executive decks.",
      spacing: {
        "gutter-xs": "4px",
        "gutter-sm": "8px",
        "gutter-md": "12px",
        "gutter-lg": "16px",
        "gutter-xl": "24px",
        section: "48px",
        "page-margin": "24px",
      },
      elevationSummary:
        "Zero-shadow hairline order: surfaces separate via `1px #EAEAEA` structural rules and subtle `#FAFAFA` vs `#FFFFFF` contrast.",
      surfaceLevels: [
        {
          level: 0,
          name: "Gallery Ground",
          value: "#FAFAFA",
          purpose: "Subtle recessed page canvas",
        },
        {
          level: 1,
          name: "Pure Paper Surface",
          value: "#FFFFFF",
          purpose: "Hairline-framed modules and tables",
        },
        {
          level: 2,
          name: "Muted Band",
          value: "#F3F3F3",
          purpose: "Code blocks, active tabs, and callouts",
        },
        {
          level: 3,
          name: "Ink Anchor",
          value: "#0A0A0A",
          purpose: "Primary buttons and strong typography",
        },
      ],
      elevation: {
        "flat-border": "0 0 0 1px #EAEAEA",
        raised: "0 2px 8px rgba(10, 10, 10, 0.04), 0 0 0 1px #EAEAEA",
        floating: "0 12px 32px rgba(10, 10, 10, 0.08), 0 0 0 1px #EAEAEA",
        "focus-ring": "0 0 0 2px #FFFFFF, 0 0 0 4px #0A0A0A",
      },
      materialsSummary:
        "Matte gallery paper with exposed `1px` architectural hairline grid seams and zero blurry drop shadows.",
      materials: {
        archetype: "editorial-flat-hairline",
        "ground-texture":
          "crisp matte #FAFAFA paper with exposed 1px #EAEAEA structural grid seams",
        "glass-optics": { "header-alpha": "0.88 frosted #FFFFFF", "backdrop-blur": "12px" },
        "edge-specular": {
          "outer-hairline": "1px solid #EAEAEA",
          "accent-hairline": "1px solid #0A0A0A on active control",
        },
        "shadow-craft": {
          "contact-layer": "none on resting cards",
          "ambient-layer":
            "0 12px 32px rgba(10,10,10,0.08) reserved strictly for floating popovers",
          "tint-rule": "pure architectural restraint",
        },
        "asset-icon-finish": {
          "ui-icons": "1.5px razor-crisp monochrome #0A0A0A icons",
          diagrams: "minimal hairline geometric diagrams with monospace annotations",
        },
      },
      shapesSummary:
        "Crisp architectural geometry: `0px`–`8px` hairline grid cells, `6px` buttons/inputs, `9999px` micro-badges.",
      rounded: { sm: "4px", DEFAULT: "6px", md: "8px", lg: "12px", xl: "16px", full: "9999px" },
      craftSummary:
        "Strict Swiss grid alignment, exposed hairline intersections, monospace section index labels, and zero decorative clutter.",
      craft: {
        "focal-hierarchy": {
          "max-display-anchors-per-viewport": 1,
          "secondary-metric-size": "20px–24px",
        },
        "proximity-rhythm": {
          "intra-group-gap": "8px–12px",
          "card-grid-gap": "0px (shared 1px hairline) or 16px",
          "whitespace-ratio": ">= 46%",
          "single-line-controls": true,
        },
        "element-radii": {
          shell: "12px",
          cards: "8px",
          inputs: "6px",
          buttons: "6px",
          images: "8px",
          pills: "9999px",
        },
        "icon-craft": {
          "nav-icon-style": "1.5px minimalist geometric line",
          "required-micro-affordances":
            "monospace indices (01/02), subtle arrow-up-right links, hairline dividers",
        },
        "asset-generation-boundary": {
          "use-studio-images-for":
            "high-contrast monochrome or subtle editorial photography when needed",
          "never-fake-with-stick-svg": true,
        },
      },
      signatureComponents: [
        {
          name: "Hairline Architectural Grid Cell",
          role: "Feature block, KPI panel, or presentation slide frame",
          recipe:
            "`#FFFFFF` surface framed by `1px solid #EAEAEA` with zero drop shadow, `24px` padding, `mono-sm` top-left index label, and `#0A0A0A` heading.",
        },
        {
          name: "High-Contrast Ink Primary Button",
          role: "Primary CTA button",
          recipe:
            "`#0A0A0A` solid button (`6px` radius, `38px` height, `16px` horizontal padding, `#FFFFFF` `13px/500` label, `nowrap`).",
        },
        {
          name: "Hairline Secondary Action Button",
          role: "Secondary documentation or cancel action",
          recipe:
            "`#FFFFFF` surface (`6px` radius, `1px solid #EAEAEA`, `#0A0A0A` text, hover shifts surface to `#FAFAFA`).",
        },
      ],
      motionSummary: "Crisp `120ms` border and background color transitions with zero bounce.",
      motion: {
        "state-change": { duration: "120ms", delay: "0ms", timingFunction: "ease-out" },
        "surface-enter": {
          duration: "180ms",
          delay: "0ms",
          timingFunction: "cubic-bezier(0.2, 0, 0, 1)",
        },
        "surface-exit": {
          duration: "120ms",
          delay: "0ms",
          timingFunction: "cubic-bezier(0.3, 0, 1, 1)",
        },
      },
      imagerySummary:
        "Minimal hairline technical schematics and crisp high-contrast editorial visuals framed in `1px #EAEAEA`.",
      voiceSummary:
        "Authoritative, concise Swiss editorial prose with monospace technical markers.",
      dos: [
        "Build hierarchy through `1px #EAEAEA` hairlines, generous whitespace, and tight negative-tracked `#0A0A0A` headings.",
        "Keep resting cards completely flat (zero drop shadows) and reserve subtle shadows strictly for popovers.",
        "Pair prose with `JetBrains Mono` labels for technical specs, metrics, and slide numbers.",
      ],
      donts: [
        "Do not add heavy drop shadows, blurry neon glows, or rounded 24px bubbly cards.",
        "Do not use low-contrast light gray text on `#FAFAFA` backgrounds.",
        "Do not use system emojis in headings or feature grids.",
      ],
      provenanceNote: "DesignPod official curated v2.4 Swiss architectural hairline preset.",
      preprocessMs: 0,
      colorFidelityScore: 25,
    },
  },
  ...buildExpandedCuratedPresets(),
];

interface CompactPresetSpec {
  readonly presetId: string;
  readonly tags: readonly string[];
  readonly tagsEn: readonly string[];
  readonly descriptionEn?: string;
  readonly name: string;
  readonly description: string;
  readonly density: "airy" | "comfortable" | "compact";
  readonly overview: string;
  readonly polarity: "light" | "dark";
  readonly bg: string;
  readonly surface: string;
  readonly surfaceAlt: string;
  readonly ink: string;
  readonly inkMuted: string;
  readonly border: string;
  readonly accent: string;
  readonly onAccent: string;
  readonly displayFont: string;
  readonly bodyFont: string;
  readonly displaySize: string;
  readonly displayWeight: number;
  readonly radiusShell: string;
  readonly radiusCard: string;
  readonly radiusButton: string;
  readonly shadow: string;
  readonly craftNote: string;
  readonly motionNote: string;
  readonly curve: string;
  readonly dos: readonly string[];
  readonly donts: readonly string[];
}

function makePreset(spec: CompactPresetSpec): BuiltInDesignSystemPreset {
  const isDark = spec.polarity === "dark";
  const lightMap = isDark
    ? {
        primary: spec.accent,
        "on-primary": spec.onAccent,
        "primary-container": spec.surfaceAlt,
        "on-primary-container": "#111318",
        secondary: "#525866",
        "on-secondary": "#FFFFFF",
        "secondary-container": "#ECEEEF",
        "on-secondary-container": "#111318",
        background: "#F8F8F7",
        "on-background": "#111318",
        surface: "#FFFFFF",
        "surface-container-lowest": "#FFFFFF",
        "surface-container-low": "#F4F5F6",
        "surface-container": "#ECEEEF",
        "surface-container-high": "#E2E5E9",
        "on-surface": "#111318",
        "on-surface-variant": "#5A6070",
        outline: "#8C93A3",
        "outline-variant": "#E2E5E9",
      }
    : {
        primary: spec.accent,
        "on-primary": spec.onAccent,
        "primary-container": spec.surfaceAlt,
        "on-primary-container": spec.ink,
        secondary: spec.inkMuted,
        "on-secondary": "#FFFFFF",
        "secondary-container": spec.surfaceAlt,
        "on-secondary-container": spec.ink,
        background: spec.bg,
        "on-background": spec.ink,
        surface: spec.surface,
        "surface-container-lowest": spec.surface,
        "surface-container-low": spec.bg,
        "surface-container": spec.surfaceAlt,
        "surface-container-high": spec.border,
        "on-surface": spec.ink,
        "on-surface-variant": spec.inkMuted,
        outline: spec.inkMuted,
        "outline-variant": spec.border,
      };
  const darkMap = isDark
    ? {
        primary: spec.accent,
        "on-primary": spec.onAccent,
        "primary-container": spec.surfaceAlt,
        "on-primary-container": spec.ink,
        secondary: spec.inkMuted,
        "on-secondary": spec.bg,
        "secondary-container": spec.surfaceAlt,
        "on-secondary-container": spec.ink,
        background: spec.bg,
        "on-background": spec.ink,
        surface: spec.surface,
        "surface-container-lowest": spec.bg,
        "surface-container-low": spec.surface,
        "surface-container": spec.surfaceAlt,
        "surface-container-high": spec.border,
        "on-surface": spec.ink,
        "on-surface-variant": spec.inkMuted,
        outline: spec.inkMuted,
        "outline-variant": spec.border,
      }
    : {
        primary: spec.accent,
        "on-primary": spec.onAccent,
        "primary-container": "#1F242D",
        "on-primary-container": "#F3F4F6",
        secondary: "#9CA3AF",
        "on-secondary": "#0E1014",
        "secondary-container": "#1D2129",
        "on-secondary-container": "#F3F4F6",
        background: "#0E1014",
        "on-background": "#F3F4F6",
        surface: "#151820",
        "surface-container-lowest": "#0E1014",
        "surface-container-low": "#12151C",
        "surface-container": "#1A1E27",
        "surface-container-high": "#252A36",
        "on-surface": "#F3F4F6",
        "on-surface-variant": "#9CA3AF",
        outline: "#6B7280",
        "outline-variant": "#272C38",
      };

  return {
    presetId: spec.presetId,
    tags: spec.tags,
    tagsEn: spec.tagsEn,
    ...(spec.descriptionEn ? { descriptionEn: spec.descriptionEn } : {}),
    ir: {
      name: spec.name,
      description: spec.description,
      source: "DesignPod Curated v5 Shared Preset",
      modality: "preset",
      captureMode: "deep",
      density: spec.density,
      confidence: 0.96,
      overview: spec.overview,
      colorsSummary: `${isDark ? "Measured dark polarity" : "Measured light polarity"}: ground \`${spec.bg}\`, surface \`${spec.surface}\`, primary ink \`${spec.ink}\`, single restrained accent \`${spec.accent}\`.`,
      colors: {
        accents: {
          "brand-accent": spec.accent,
          "surface-alt": spec.surfaceAlt,
          "hairline-border": spec.border,
        },
        light: lightMap,
        dark: darkMap,
      },
      typographySummary: `Display **${spec.displayFont}** (${spec.displaySize}/${spec.displayWeight}) paired with **${spec.bodyFont}** body and **JetBrains Mono** tabular metrics.`,
      typography: {
        "display-lg": {
          fontFamily: spec.displayFont,
          substitute: spec.bodyFont,
          fontSize: spec.displaySize,
          fontWeight: spec.displayWeight,
          lineHeight: "1.06",
          letterSpacing: "-0.03em",
        },
        "display-md": {
          fontFamily: spec.displayFont,
          substitute: spec.bodyFont,
          fontSize: "36px",
          fontWeight: Math.min(600, spec.displayWeight),
          lineHeight: "1.15",
          letterSpacing: "-0.025em",
        },
        "headline-lg": {
          fontFamily: spec.displayFont,
          substitute: spec.bodyFont,
          fontSize: "26px",
          fontWeight: Math.min(600, spec.displayWeight),
          lineHeight: "1.2",
          letterSpacing: "-0.02em",
        },
        "headline-md": {
          fontFamily: spec.displayFont,
          substitute: spec.bodyFont,
          fontSize: "20px",
          fontWeight: 500,
          lineHeight: "1.3",
          letterSpacing: "-0.015em",
        },
        "title-md": {
          fontFamily: spec.bodyFont,
          substitute: spec.bodyFont,
          fontSize: "15px",
          fontWeight: 500,
          lineHeight: "1.4",
          letterSpacing: "-0.01em",
        },
        "body-md": {
          fontFamily: spec.bodyFont,
          substitute: spec.bodyFont,
          fontSize: "14px",
          fontWeight: 400,
          lineHeight: "1.6",
          letterSpacing: "0px",
        },
        "body-sm": {
          fontFamily: spec.bodyFont,
          substitute: spec.bodyFont,
          fontSize: "12px",
          fontWeight: 400,
          lineHeight: "1.5",
          letterSpacing: "0px",
        },
        "label-lg": {
          fontFamily: spec.bodyFont,
          substitute: spec.bodyFont,
          fontSize: "13px",
          fontWeight: 500,
          lineHeight: "1.4",
          letterSpacing: "0px",
        },
        "mono-sm": {
          fontFamily: "JetBrains Mono",
          substitute: "JetBrains Mono",
          fontSize: "12px",
          fontWeight: 400,
          lineHeight: "1.5",
          letterSpacing: "0px",
        },
      },
      layoutSummary: spec.craftNote,
      spacing: {
        "gutter-xs": "4px",
        "gutter-sm": "8px",
        "gutter-md": "16px",
        "gutter-lg": "24px",
        "gutter-xl": "40px",
        section: spec.density === "compact" ? "20px" : "72px",
      },
      elevationSummary: `Single-source elevation \`${spec.shadow}\` with \`${spec.border}\` borders.`,
      surfaceLevels: [
        { level: 0, name: "Ground", value: spec.bg, purpose: "Primary canvas ground" },
        { level: 1, name: "Surface", value: spec.surface, purpose: "Primary content surface" },
        {
          level: 2,
          name: "Recessed / Alt",
          value: spec.surfaceAlt,
          purpose: "Filters, table headers, secondary wells",
        },
        {
          level: 3,
          name: "Primary Accent",
          value: spec.accent,
          purpose: "Single focal CTA or active signal",
        },
      ],
      elevation: {
        "flat-border": `0 0 0 1px ${spec.border}`,
        raised: spec.shadow,
      },
      materialsSummary: `${isDark ? "Precision darkroom" : "Editorial architectural"} surfaces on \`${spec.bg}\` with \`1px ${spec.border}\` hairlines.`,
      materials: {
        archetype: isDark ? "precision-darkroom" : "editorial-architectural-light",
        "ground-texture": `Solid ${spec.bg} matte ground with ${spec.surface} work surfaces`,
        "glass-optics": {
          surface: spec.surface,
          backdrop: "none (crisp solid architectural surface)",
        },
        "edge-specular": {
          hairline: `1px solid ${spec.border}`,
          radius: spec.radiusCard,
        },
        "shadow-craft": {
          resting: spec.shadow,
          discipline:
            spec.shadow === "none"
              ? "Flat hairline elevation with zero drop shadow"
              : "Calibrated single-source elevation",
        },
        "asset-icon-finish": {
          family: "Single-family 1.5px open-source vector icons",
          alignment: "optical center",
        },
      },
      shapesSummary: `Shell \`${spec.radiusShell}\`, cards \`${spec.radiusCard}\`, controls \`${spec.radiusButton}\`.`,
      rounded: {
        sm: spec.radiusButton,
        DEFAULT: spec.radiusCard,
        md: spec.radiusCard,
        lg: spec.radiusShell,
        xl: spec.radiusShell,
        full: "9999px",
      },
      craftSummary: spec.craftNote,
      craft: {
        "focal-hierarchy": { "max-display-anchors-per-viewport": 1, "single-primary-cta": true },
        "proximity-rhythm": {
          "intra-group-gap": "8px–12px",
          "whitespace-ratio": spec.density === "compact" ? ">= 30%" : ">= 45%",
          "single-line-controls": true,
        },
        "element-radii": {
          shell: spec.radiusShell,
          cards: spec.radiusCard,
          buttons: spec.radiusButton,
          inputs: spec.radiusButton,
          images: spec.radiusCard,
          pills: "9999px",
        },
        "icon-craft": {
          "nav-icon-style": "1.5px single-family open-source vector icons",
          "house-curve": spec.curve,
        },
        "asset-generation-boundary": {
          "use-studio-images-for": "editorial photography or product renders when configured",
          "never-fake-with-stick-svg": true,
        },
      },
      signatureComponents: [
        {
          name: "Primary Action",
          role: "Single focal CTA",
          recipe: `Solid \`${spec.accent}\` background with \`${spec.onAccent}\` label, \`${spec.radiusButton}\` radius, nowrap.`,
        },
        {
          name: "Primary Surface",
          role: "Content panel",
          recipe: `\`${spec.surface}\` surface bounded by \`1px solid ${spec.border}\` with \`${spec.radiusCard}\` radius.`,
        },
        {
          name: "Secondary Control",
          role: "Quiet secondary action or filter",
          recipe: `\`${spec.surface}\` surface with \`1px solid ${spec.border}\` border, \`${spec.ink}\` label, \`${spec.radiusButton}\` radius, nowrap.`,
        },
      ],
      motionSummary: spec.motionNote,
      motion: {
        "state-change": { duration: "160ms", delay: "0ms", timingFunction: spec.curve },
        "surface-enter": { duration: "320ms", delay: "0ms", timingFunction: spec.curve },
        "surface-exit": { duration: "180ms", delay: "0ms", timingFunction: spec.curve },
      },
      imagerySummary:
        "Use real photography/product renders or crisp interactive UI/typography — never naive hand-drawn SVG clip-art.",
      voiceSummary: "Direct, domain-authentic copy with zero invented vanity numbers.",
      dos: [
        ...spec.dos,
        "Maintain crisp WCAG AA contrast (>= 4.5:1) and single-line nowrap controls across desktop and mobile.",
        "Keep typography disciplined to 2 weights and one unified easing curve.",
      ].slice(0, Math.max(3, spec.dos.length)),
      donts: [
        ...spec.donts,
        "Never use purple-to-blue AI gradients, gradient text, or system emojis as UI icons.",
        "Never wrap every section in identical rounded-2xl bordered cards or invent fake 99.9%/10,000+ vanity metrics.",
      ].slice(0, Math.max(3, spec.donts.length)),
      provenanceNote: `ODB shared L2 preset (${spec.presetId}).`,
      preprocessMs: 0,
      colorFidelityScore: 25,
    },
  };
}

function buildExpandedCuratedPresets(): BuiltInDesignSystemPreset[] {
  const specs: CompactPresetSpec[] = [
    {
      presetId: "preset-swiss-grid-vermilion",
      tags: ["官方精选", "C端展示", "瑞士网格", "国际主义", "极简留白"],
      tagsEn: [
        "Official Pick",
        "Consumer Showcase",
        "Swiss Grid",
        "International Style",
        "Minimal Whitespace",
      ],
      name: "Swiss International Grid & Vermilion",
      description:
        "Stark #FFFFFF ground, exposed 1px architectural column grid, sharp 0px corners, oversized tight sans typography, and disciplined #D92B2B Swiss red focal accents.",
      density: "airy",
      overview:
        "International Typographic Style translated to modern web: visible hairline grids, asymmetrical 12-column editorial rhythm, 7-10x display-to-body contrast, and zero soft rounded cards.",
      polarity: "light",
      bg: "#FFFFFF",
      surface: "#FFFFFF",
      surfaceAlt: "#F4F4F2",
      ink: "#0B0B0C",
      inkMuted: "#55575C",
      border: "#DCDCD8",
      accent: "#D92B2B",
      onAccent: "#FFFFFF",
      displayFont: "Inter",
      bodyFont: "Noto Sans SC",
      displaySize: "76px",
      displayWeight: 500,
      radiusShell: "0px",
      radiusCard: "0px",
      radiusButton: "0px",
      shadow: "none",
      craftNote:
        "Exposed 1px grid lines divide sections directly; zero rounded-2xl card cages; asymmetrical left-aligned headlines paired with tight tabular metadata.",
      motionNote: "Instant crisp 140ms hairline & ink state shifts; zero bouncy springs.",
      curve: "cubic-bezier(0.2, 0, 0, 1)",
      dos: [
        "Use 0px sharp corners and visible 1px grid partitions.",
        "Drive hero impact via 7-9x display headline contrast against 14px body copy.",
        "Spend Swiss red #D92B2B on at most one focal element per viewport.",
      ],
      donts: [
        "Do not wrap sections in rounded-2xl floating cards.",
        "Do not add soft drop shadows or blurred gradients.",
      ],
    },
    {
      presetId: "preset-editorial-archival-serif",
      tags: ["官方精选", "C端展示", "杂志画报", "编辑杂志", "品牌官网"],
      tagsEn: ["Official Pick", "Consumer Showcase", "Magazine", "Editorial", "Brand Site"],
      name: "Archival Editorial & Full-Bleed Magazine",
      description:
        "Warm archival paper #F6F3EC, deep ink #151412, slender high-contrast serif headlines, generous editorial margins, and full-bleed asymmetrical spreads.",
      density: "airy",
      overview:
        "Cereal / Kinfolk caliber editorial publication rhythm: large breathing margins, asymmetrical image-and-column spreads, hairline chapter rules, and understated ink buttons.",
      polarity: "light",
      bg: "#F6F3EC",
      surface: "#FBF9F4",
      surfaceAlt: "#ECE7DC",
      ink: "#151412",
      inkMuted: "#625E56",
      border: "#DDD6C8",
      accent: "#151412",
      onAccent: "#FBF9F4",
      displayFont: "Instrument Serif",
      bodyFont: "Noto Serif SC",
      displaySize: "72px",
      displayWeight: 400,
      radiusShell: "2px",
      radiusCard: "2px",
      radiusButton: "9999px",
      shadow: "none",
      craftNote:
        "Break centered SaaS layouts: lead with full-bleed imagery or an asymmetrical 65/35 editorial split separated by hairline rules instead of boxed cards.",
      motionNote: "Unhurried 380ms editorial reveals with one unified smooth curve.",
      curve: "cubic-bezier(0.22, 1, 0.36, 1)",
      dos: [
        "Use generous negative space (>=48%) and hairline horizontal rules.",
        "Keep headlines light (400) with crisp pure-ink contrast.",
      ],
      donts: [
        "Do not use thick dark rounded cards or startup feature icon grids.",
        "Never draw naive SVG clip-art in place of editorial photography.",
      ],
    },
    {
      presetId: "preset-brutalist-print-poster",
      tags: ["官方精选", "C端展示", "粗野主义", "创意动效", "复古排版"],
      tagsEn: [
        "Official Pick",
        "Consumer Showcase",
        "Brutalist",
        "Creative Motion",
        "Retro Type",
      ],
      name: "Neo-Brutalist Print & Hard Offset",
      description:
        "Raw newsprint #F7F5EE, crisp 2px #111111 borders, physical hard offset shadows (4px 4px 0 #111), International Orange #E8491D highlights, and poster-scale type.",
      density: "comfortable",
      overview:
        "Unapologetic print-zine & creative agency aesthetic: stacked poster typography, raw tabular indices, physical depressible buttons, and zero soft gradients.",
      polarity: "light",
      bg: "#F7F5EE",
      surface: "#FFFFFF",
      surfaceAlt: "#EFECE1",
      ink: "#111111",
      inkMuted: "#4A4945",
      border: "#111111",
      accent: "#E8491D",
      onAccent: "#FFFFFF",
      displayFont: "Space Grotesk",
      bodyFont: "Noto Sans SC",
      displaySize: "80px",
      displayWeight: 600,
      radiusShell: "0px",
      radiusCard: "0px",
      radiusButton: "0px",
      shadow: "4px 4px 0 #111111",
      craftNote:
        "Physical 2px borders and hard 0-blur offset shadows replace soft glassmorphism; buttons physically depress by 2px on :active.",
      motionNote: "Snappy 110ms mechanical step transitions.",
      curve: "cubic-bezier(0.2, 0, 0, 1)",
      dos: [
        "Use crisp 2px borders and 0-blur hard offset shadows.",
        "Embrace oversized display typography and asymmetric poster splits.",
      ],
      donts: ["Do not use backdrop-blur glass or soft pastel shadows."],
    },
    {
      presetId: "preset-dark-hardware-atelier",
      tags: ["官方精选", "C端展示", "暗黑科技", "工业硬件", "产品发布"],
      tagsEn: [
        "Official Pick",
        "Consumer Showcase",
        "Dark Tech",
        "Industrial Hardware",
        "Product Launch",
      ],
      name: "Darkroom Precision Hardware Atelier",
      description:
        "Matte obsidian #090A0C, machined warm titanium #E6E2D8 text, subtle 1px top specular bevels, and precision monochrome telemetry accents for physical hardware launches.",
      density: "airy",
      overview:
        "Inspired by Leica / Teenage Engineering / Analogue hardware launches: dark studio lighting, razor-sharp typography, restrained single indicator color, and zero neon rainbow clutter.",
      polarity: "dark",
      bg: "#090A0C",
      surface: "#121418",
      surfaceAlt: "#1A1D23",
      ink: "#F2EFE9",
      inkMuted: "#969A9F",
      border: "#252932",
      accent: "#E05A2B",
      onAccent: "#FFFFFF",
      displayFont: "Space Grotesk",
      bodyFont: "Noto Sans SC",
      displaySize: "72px",
      displayWeight: 400,
      radiusShell: "12px",
      radiusCard: "10px",
      radiusButton: "9999px",
      shadow: "0 18px 48px rgba(0, 0, 0, 0.55)",
      craftNote:
        "Keep dark surfaces strictly neutral charcoal; pair anodized specular rim highlights with clean specification tables and interactive colorway/mode controls.",
      motionNote: "Calibrated 260ms damped mechanical ease.",
      curve: "cubic-bezier(0.22, 1, 0.36, 1)",
      dos: [
        "Guarantee >= 7:1 contrast on light finishes when switching hardware colorways.",
        "Use JetBrains Mono for millimeter specs, weights, and acoustic curves.",
      ],
      donts: [
        "Never leave white text over light titanium colorway slides.",
        "No cyan-purple aurora fog.",
      ],
    },
    {
      presetId: "preset-architectural-daylight",
      tags: ["官方精选", "C端展示", "建筑与空间", "极简留白", "自然光影"],
      tagsEn: [
        "Official Pick",
        "Consumer Showcase",
        "Architecture & Space",
        "Minimal Whitespace",
        "Natural Light",
      ],
      name: "Architectural Concrete & Daylight Quiet",
      description:
        "Mineral plaster ground #F2EFE9, raw concrete gray #7D7A72, burnt clay #9B5A3A accent, razor-thin 1px dividers, and monumental architectural spatial proportion.",
      density: "airy",
      overview:
        "Designed for architecture studios, hospitality, galleries, and spatial design: calm mineral palette, elevation/section typography, zero heavy shadows, and museum-grade restraint.",
      polarity: "light",
      bg: "#F2EFE9",
      surface: "#FAF8F4",
      surfaceAlt: "#E7E2D8",
      ink: "#181715",
      inkMuted: "#68645C",
      border: "#D8D2C6",
      accent: "#9B5A3A",
      onAccent: "#FAF8F4",
      displayFont: "Instrument Serif",
      bodyFont: "Noto Serif SC",
      displaySize: "68px",
      displayWeight: 400,
      radiusShell: "0px",
      radiusCard: "2px",
      radiusButton: "2px",
      shadow: "none",
      craftNote:
        "Structure pages like architectural monograph plates: clean full-bleed bands, tabular project indices (year / city / sqm), and zero bubbly SaaS cards.",
      motionNote: "Calm 400ms linear-decelerating architectural transitions.",
      curve: "cubic-bezier(0.22, 1, 0.36, 1)",
      dos: [
        "Use architectural index tables and clean monograph spacing.",
        "When real photography is unavailable, lean on typographic plates and calibrated architectural plan/section diagrams — never cartoon houses.",
      ],
      donts: ["Never use dark tech shaders or rounded 24px cards."],
    },
    {
      presetId: "preset-bold-consumer-pop",
      tags: ["官方精选", "C端展示", "色彩鲜明", "电商与消费", "品牌官网"],
      tagsEn: [
        "Official Pick",
        "Consumer Showcase",
        "Vibrant Color",
        "E-Commerce",
        "Brand Site",
      ],
      name: "Bold Modern Consumer & Botanical Contrast",
      description:
        "Crisp oat-white #F9F8F3 paired with deep botanical green #0E3B2C blocks, electric lime #D4F248 focal highlight, bold compressed display headlines, and decisive rhythm.",
      density: "comfortable",
      overview:
        "High-conviction DTC consumer brand architecture (beverage, lifestyle, wellness, retail): alternating full-bleed color bands, crisp editorial photography framing, and unmistakable brand memory.",
      polarity: "light",
      bg: "#F9F8F3",
      surface: "#FFFFFF",
      surfaceAlt: "#EEF0E6",
      ink: "#0E241C",
      inkMuted: "#4C6158",
      border: "#D7DDD0",
      accent: "#0E3B2C",
      onAccent: "#F9F8F3",
      displayFont: "Plus Jakarta Sans",
      bodyFont: "Noto Sans SC",
      displaySize: "74px",
      displayWeight: 600,
      radiusShell: "16px",
      radiusCard: "14px",
      radiusButton: "9999px",
      shadow: "0 10px 28px rgba(14, 36, 28, 0.08)",
      craftNote:
        "Alternate full-bleed deep green and warm oat bands so the page has unmistakable rhythm instead of monotonous white cards.",
      motionNote: "Energetic 240ms tactile ease.",
      curve: "cubic-bezier(0.22, 1, 0.36, 1)",
      dos: [
        "Alternate bold full-bleed brand color sections with crisp light sections.",
        "Maintain strict WCAG contrast on both dark-green and oat-white surfaces.",
      ],
      donts: ["Do not dilute brand conviction into timid monochrome gray boxes."],
    },
    {
      presetId: "preset-retro-phosphor-terminal",
      tags: ["官方精选", "C端展示", "复古排版", "开发与科技", "终端风格"],
      tagsEn: ["Official Pick", "Consumer Showcase", "Retro Type", "Dev & Tech", "Terminal"],
      name: "Industrial Monospace & Phosphor Terminal",
      description:
        "Pitch carbon #0A0C0B, crisp monospace hierarchy throughout, hairline ASCII/box dividers, and single amber #F0A830 or phosphor signal highlights.",
      density: "compact",
      overview:
        "Built for CLI tools, open-source developer utilities, infrastructure protocols, and hacker showcases: zero fluff, live interactive command snippets, benchmarks, and stark technical honesty.",
      polarity: "dark",
      bg: "#0A0C0B",
      surface: "#111513",
      surfaceAlt: "#171D1A",
      ink: "#E8EDE9",
      inkMuted: "#849288",
      border: "#253029",
      accent: "#F0A830",
      onAccent: "#0A0C0B",
      displayFont: "JetBrains Mono",
      bodyFont: "Noto Sans SC",
      displaySize: "56px",
      displayWeight: 500,
      radiusShell: "4px",
      radiusCard: "4px",
      radiusButton: "4px",
      shadow: "none",
      craftNote:
        "Lean on real interactive terminal output, copyable install commands, and structured monospace spec tables rather than marketing illustrations.",
      motionNote: "Instant 100ms terminal state snaps.",
      curve: "cubic-bezier(0.2, 0, 0, 1)",
      dos: [
        "Show real copyable CLI commands and structured benchmark tables.",
        "Use 2px-4px crisp technical corners.",
      ],
      donts: ["Do not use soft pastel gradients or floating marketing bubbles."],
    },
    {
      presetId: "preset-tactile-paper-zine",
      tags: ["官方精选", "C端展示", "创意机构", "个人作品集", "手作纸面"],
      tagsEn: [
        "Official Pick",
        "Consumer Showcase",
        "Creative Studio",
        "Portfolio",
        "Tactile Paper",
      ],
      name: "Tactile Paper Zine & Cobalt Stamp",
      description:
        "Warm archival cream #F5EFE2, carbon ink #1A1917, Risograph cobalt #1E4D9C stamp accent, organic editorial collage proportions, and tactile paper grain.",
      density: "airy",
      overview:
        "Independent design studio, portfolio, and creative lab aesthetic: breaks rigid SaaS grids with annotated margins, tactile stickers/index tabs, and strong editorial personality.",
      polarity: "light",
      bg: "#F5EFE2",
      surface: "#FCF9F2",
      surfaceAlt: "#EAE1CE",
      ink: "#1A1917",
      inkMuted: "#635E54",
      border: "#D4C9B4",
      accent: "#1E4D9C",
      onAccent: "#FCF9F2",
      displayFont: "Instrument Serif",
      bodyFont: "LXGW WenKai",
      displaySize: "74px",
      displayWeight: 400,
      radiusShell: "4px",
      radiusCard: "4px",
      radiusButton: "9999px",
      shadow: "0 8px 24px rgba(26, 25, 23, 0.07)",
      craftNote:
        "Use asymmetrical editorial annotations, numbered studio notes, and tactile index tabs instead of uniform SaaS boxes.",
      motionNote: "Playful yet controlled 260ms tactile ease.",
      curve: "cubic-bezier(0.22, 1, 0.36, 1)",
      dos: [
        "Use strong editorial voice and asymmetrical index lists.",
        "Keep cobalt blue strictly for stamps, links, and active states.",
      ],
      donts: ["Do not mix multiple neon colors or generic Tailwind gray cards."],
    },
    {
      presetId: "preset-b2b-precision-light",
      tags: ["官方精选", "B端后台", "管理系统", "企业级", "浅色高可读"],
      tagsEn: [
        "Official Pick",
        "B2B Console",
        "Admin System",
        "Enterprise",
        "High-Legibility Light",
      ],
      name: "B2B Precision Enterprise Console (Light)",
      description:
        "High-legibility #F7F8FA canvas, pure #FFFFFF work surfaces, crisp 0.5px/1px #E4E7EC dividers, restrained enterprise blue #1D4ED8 primary action, and 80%-tint status badges.",
      density: "compact",
      overview:
        "Flagship enterprise admin console standard (WMS / ERP / CRM / Ops): zero decorative bloat, left collapsible rail, 3-state filter toolbar, sticky-header data tables with tabular numerals, and non-blocking right slide-over detail drawers.",
      polarity: "light",
      bg: "#F7F8FA",
      surface: "#FFFFFF",
      surfaceAlt: "#F1F3F6",
      ink: "#101828",
      inkMuted: "#525E70",
      border: "#E4E7EC",
      accent: "#1D4ED8",
      onAccent: "#FFFFFF",
      displayFont: "Inter",
      bodyFont: "Noto Sans SC",
      displaySize: "22px",
      displayWeight: 600,
      radiusShell: "10px",
      radiusCard: "8px",
      radiusButton: "6px",
      shadow: "0 1px 2px rgba(16, 24, 40, 0.05)",
      craftNote:
        "Follow B2B AvoidWhen rules: 1 primary CTA per action area, right slide-over Drawer for record details (not blocking modal), soft tinted Badges (high-contrast dark text on 10% tint), right-aligned tabular-nums for all numbers.",
      motionNote: "Fast 140ms functional UI feedback; zero decorative scroll parallax or WebGL.",
      curve: "cubic-bezier(0.2, 0, 0, 1)",
      dos: [
        "Default to crisp light ground #F7F8FA with #FFFFFF tables and 1px #E4E7EC dividers.",
        "Enforce tabular-nums on every count, price, ID, and percentage.",
        "Use soft-tinted badges with dark legible text instead of harsh saturated pills.",
      ],
      donts: [
        "Never put WebGL shaders, giant marketing hero banners, or serif display headings in an admin table console.",
        "Never place two primary filled buttons side by side in the same toolbar.",
      ],
    },
    {
      presetId: "preset-b2b-ops-dark-console",
      tags: ["官方精选", "B端后台", "仪表盘", "监控观测", "暗色大屏"],
      tagsEn: ["Official Pick", "B2B Console", "Dashboard", "Observability", "Dark Telemetry"],
      name: "Cloud Ops & Real-Time Telemetry Console (Dark)",
      description:
        "Calibrated deep slate-charcoal #0B0D11 ground, stepped #131720 panel elevation, crisp 1px #232A36 hairlines, single amber #F59E0B / semantic emerald-rose signal discipline, and JetBrains Mono metrics.",
      density: "compact",
      overview:
        "Purpose-built for SRE observability, AI inference cluster monitoring, and real-time ops dashboards: unified time-window controls, 3-4 disciplined KPI cards, interactive dual-axis trend charts with hover crosshair, node health bars, and actionable alert streams.",
      polarity: "dark",
      bg: "#0B0D11",
      surface: "#131720",
      surfaceAlt: "#1A202C",
      ink: "#EEF1F6",
      inkMuted: "#8B95A7",
      border: "#232A36",
      accent: "#F59E0B",
      onAccent: "#0B0D11",
      displayFont: "Inter",
      bodyFont: "Noto Sans SC",
      displaySize: "22px",
      displayWeight: 500,
      radiusShell: "10px",
      radiusCard: "8px",
      radiusButton: "6px",
      shadow: "none",
      craftNote:
        "Depth comes from subtle gray luminance steps (#0B0D11 -> #131720 -> #1A202C), never neon glow shadows or WebGL background noise. Every chart supports real hover inspection.",
      motionNote: "Immediate 120ms hover/filter updates with zero flashy distractions.",
      curve: "cubic-bezier(0.2, 0, 0, 1)",
      dos: [
        "Use sans-serif + JetBrains Mono tabular-nums across every KPI, chart axis, and latency value.",
        "Reserve semantic red/amber/emerald strictly for real health and alert severity.",
      ],
      donts: [
        "Never add decorative pulsing dots, WebGL shaders, or serif editorial titles.",
        "Never use rainbow 6-color charts.",
      ],
    },
    {
      presetId: "preset-b2b-linear-workspace",
      tags: ["官方精选", "B端后台", "协作工作台", "Linear风", "极简工具"],
      tagsEn: [
        "Official Pick",
        "B2B Console",
        "Workspace",
        "Linear Style",
        "Minimal Utility",
      ],
      name: "Linear-Grade Keyboard Workspace",
      description:
        "Ultra-clean #FAFAFB ground, #FFFFFF razor surfaces, muted #5E6AD2 / obsidian focus ring, 4px dense vertical rhythm, and keyboard-first list & command interactions.",
      density: "compact",
      overview:
        "High-frequency issue tracker, project workbench, and SaaS operations interface: minimal chrome, inline status/priority editors, compact split panes, and instant keyboard search.",
      polarity: "light",
      bg: "#FAFAFB",
      surface: "#FFFFFF",
      surfaceAlt: "#F2F3F5",
      ink: "#141518",
      inkMuted: "#62666F",
      border: "#E6E7EB",
      accent: "#141518",
      onAccent: "#FFFFFF",
      displayFont: "Inter",
      bodyFont: "Noto Sans SC",
      displaySize: "20px",
      displayWeight: 500,
      radiusShell: "10px",
      radiusCard: "8px",
      radiusButton: "6px",
      shadow: "0 1px 2px rgba(20, 21, 24, 0.04)",
      craftNote:
        "Maximize usable workspace area: slender 220px sidebar, compact 36px-40px list rows, subtle hover quick-actions, zero wasted marketing copy.",
      motionNote: "Crisp 120ms focus & row selection transitions.",
      curve: "cubic-bezier(0.2, 0, 0, 1)",
      dos: [
        "Keep chrome razor-quiet and expose keyboard shortcuts cleanly.",
        "Use crisp 1px dividers and consistent 4px/8px spacing.",
      ],
      donts: ["Do not inflate padding into giant airy hero cards."],
    },
    {
      presetId: "preset-b2b-finance-ledger",
      tags: ["官方精选", "B端后台", "仪表盘", "金融报表", "数据看板"],
      tagsEn: [
        "Official Pick",
        "B2B Console",
        "Dashboard",
        "Financial Ledger",
        "Data Analytics",
      ],
      name: "Institutional Finance & BI Ledger",
      description:
        "High-contrast #FFFFFF ledger surface, authoritative deep navy #0F2A44 header/accent, muted slate #F5F7FA column bands, and strict right-aligned tabular precision.",
      density: "compact",
      overview:
        "Built for financial analytics, treasury dashboards, settlement ledgers, and executive BI portals: unmistakable hierarchy, clean comparison bars, period switchers, and print-ready clarity.",
      polarity: "light",
      bg: "#F5F7FA",
      surface: "#FFFFFF",
      surfaceAlt: "#EDF1F6",
      ink: "#0F1C2E",
      inkMuted: "#536478",
      border: "#DCE3EC",
      accent: "#0F2A44",
      onAccent: "#FFFFFF",
      displayFont: "Inter",
      bodyFont: "Noto Sans SC",
      displaySize: "24px",
      displayWeight: 600,
      radiusShell: "8px",
      radiusCard: "6px",
      radiusButton: "6px",
      shadow: "0 1px 3px rgba(15, 28, 46, 0.05)",
      craftNote:
        "Right-align all currency/quantity/percentage columns with tabular-nums; keep positive/negative variance subtle and accessible.",
      motionNote: "Restrained 140ms transitions.",
      curve: "cubic-bezier(0.2, 0, 0, 1)",
      dos: [
        "Right-align every numerical column and show explicit units/periods.",
        "Use clean hairline tables and subtle row hover striping.",
      ],
      donts: ["Do not use dark neon themes or decorative gradients for financial ledgers."],
    },
  ];

  return specs.map(makePreset);
}
