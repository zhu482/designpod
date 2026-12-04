---
name: "Ethereal Mist & Sculpted Obsidian Studio"
description: "Generalizable, museum-grade light-mode studio design system pairing matte #F5F5F5 alabaster mist canvases, floating #FFFFFF silk surfaces, sculpted #0C1218 glossy obsidian lacquer CTAs, frosted #B0B8BF cool-slate anchor cards, soft solid-duotone nav icons, and luminous pearlescent peach-lavender studio accents."
source: "media_1796269782294_683d0849.jpg"
modality: "image"
captureMode: "quick"
density: "airy"
confidence: 0.97
---

## Overview

A poised, studio-grade light design system engineered to scale cleanly across creative studios, AI workspaces, SaaS pricing/billing consoles, and executive product views. It pairs whisper-matte alabaster mist (`#F5F5F5`) and quiet navigation rails (`#F8F8F9`) with floating pure-white silk cards (`#FFFFFF`), recessed tonal input/filter wells (`#EFEFF1`) that elevate crisp white inner pills, and sculpted glossy obsidian lacquer primary CTAs (`#0C1218`). Rich iridescent lavender (`#C7BEDB`) and warm apricot (`#EFB490`) accents stay tightly disciplined for focal studio emblems, 3D frosted micro-icons, and borderless editorial media.

## Colors

All top-level tokens remain strictly flat (`key: value`) for 100% Design System Visualizer compatibility, paired with 1:1 symmetric `light` and `dark` maps audited to WCAG AA (13/13). Structural neutral mist (`#F5F5F5`, `#F8F8F9`, `#FFFFFF`) carries 90%+ of every screen; `#0C1218` obsidian anchors primary actions and active states; `#C7BEDB` lavender and `#EFB490` apricot remain strictly decorative.

```yaml
colors:
  accent-lavender: "#C7BEDB"
  accent-apricot: "#EFB490"
  accent-tint: "#F4F2F7"
  slate-glass: "#B0B8BF"
  rail-mist: "#F8F8F9"
  tonal-well: "#EFEFF1"
  gradient-emblem: "radial-gradient(circle at 48% 48%, #FFFFFF 0%, #EFB490 38%, #C7BEDB 74%, #9A8DB5 100%)"
  gradient-obsidian: "linear-gradient(180deg, #2D333E 0%, #161B23 42%, #0C1218 100%)"
  gradient-slate-glass: "linear-gradient(155deg, #C2C9D0 0%, #A6B0B9 100%)"
  gradient-editorial-mist: "linear-gradient(135deg, #EFB490 0%, #E5C2CE 52%, #C7BEDB 100%)"
  light:
    primary: "#0C1218"
    on-primary: "#FFFFFF"
    primary-container: "#272D36"
    on-primary-container: "#FFFFFF"
    secondary: "#6C727B"
    on-secondary: "#FFFFFF"
    secondary-container: "#ECEEEF"
    on-secondary-container: "#0C1218"
    success: "#15803D"
    on-success: "#FFFFFF"
    success-container: "#DCFCE7"
    on-success-container: "#14532D"
    warning: "#B45309"
    on-warning: "#FFFFFF"
    warning-container: "#FEF3C7"
    on-warning-container: "#78350F"
    error: "#BA1A1A"
    on-error: "#FFFFFF"
    error-container: "#FFDAD6"
    on-error-container: "#93000A"
    background: "#F5F5F5"
    on-background: "#0C1218"
    surface: "#FFFFFF"
    surface-container-lowest: "#FFFFFF"
    surface-container-low: "#F8F8F9"
    surface-container: "#EFEFF1"
    surface-container-high: "#E5E7EA"
    on-surface: "#0C1218"
    on-surface-variant: "#6C727B"
    outline: "#9AA0A8"
    outline-variant: "#E7E8EC"
  dark:
    primary: "#F5F5F5"
    on-primary: "#0C1218"
    primary-container: "#44474D"
    on-primary-container: "#F5F5F5"
    secondary: "#A1A5AE"
    on-secondary: "#111318"
    secondary-container: "#26282E"
    on-secondary-container: "#F5F5F5"
    success: "#4ADE80"
    on-success: "#052E16"
    success-container: "#14532D"
    on-success-container: "#DCFCE7"
    warning: "#FBBF24"
    on-warning: "#451A03"
    warning-container: "#78350F"
    on-warning-container: "#FEF3C7"
    error: "#FFB4AB"
    on-error: "#690005"
    error-container: "#93000A"
    on-error-container: "#FFDAD6"
    background: "#101318"
    on-background: "#F5F5F5"
    surface: "#181C23"
    surface-container-lowest: "#101318"
    surface-container-low: "#14171D"
    surface-container: "#1A1E26"
    surface-container-high: "#2F3339"
    on-surface: "#F5F5F5"
    on-surface-variant: "#9EA4B0"
    outline: "#6C727B"
    outline-variant: "#282D37"
```

## Typography

Refined humanist-geometric hierarchy (**Plus Jakarta Sans** display/headers + **Inter** body/UI + **JetBrains Mono** technical figures): disciplined `34px/600` (`-0.7px` tracking) for the single primary hero/page focal headline, `22px/600` for key figures/section leads, `18px/600` for panel titles, `14px/600` for card headings, `13px/400` body, and `12px` tabular numerals.

```yaml
typography:
  display-md:
    fontFamily: "Plus Jakarta Sans"
    substitute: "Inter"
    fallback: "PingFang SC, Microsoft YaHei, sans-serif"
    fontSize: 34px
    fontWeight: 600
    lineHeight: 40px
    letterSpacing: -0.7px
  display-md-mobile:
    fontFamily: "Plus Jakarta Sans"
    substitute: "Inter"
    fallback: "PingFang SC, Microsoft YaHei, sans-serif"
    fontSize: 28px
    fontWeight: 600
    lineHeight: 34px
    letterSpacing: -0.56px
  headline-lg:
    fontFamily: "Plus Jakarta Sans"
    substitute: "Inter"
    fallback: "PingFang SC, Microsoft YaHei, sans-serif"
    fontSize: 22px
    fontWeight: 600
    lineHeight: 28px
    letterSpacing: -0.4px
  headline-md:
    fontFamily: "Plus Jakarta Sans"
    substitute: "Inter"
    fallback: "PingFang SC, Microsoft YaHei, sans-serif"
    fontSize: 18px
    fontWeight: 600
    lineHeight: 24px
    letterSpacing: -0.25px
  title-md:
    fontFamily: "Plus Jakarta Sans"
    substitute: "Inter"
    fallback: "PingFang SC, Microsoft YaHei, sans-serif"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 20px
    letterSpacing: -0.15px
  body-md:
    fontFamily: "Inter"
    substitute: "Inter"
    fallback: "PingFang SC, Microsoft YaHei, sans-serif"
    fontSize: 13px
    fontWeight: 400
    lineHeight: 19px
    letterSpacing: 0px
  body-sm:
    fontFamily: "Inter"
    substitute: "Inter"
    fallback: "PingFang SC, Microsoft YaHei, sans-serif"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 17px
    letterSpacing: 0px
  label-lg:
    fontFamily: "Inter"
    substitute: "Inter"
    fallback: "PingFang SC, Microsoft YaHei, sans-serif"
    fontSize: 13px
    fontWeight: 500
    lineHeight: 18px
    letterSpacing: 0px
  label-sm:
    fontFamily: "Inter"
    substitute: "Inter"
    fallback: "PingFang SC, Microsoft YaHei, sans-serif"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0.05px
  mono-sm:
    fontFamily: "JetBrains Mono"
    substitute: "JetBrains Mono"
    fallback: "ui-monospace, SFMono-Regular, Menlo, monospace"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 18px
    letterSpacing: 0px
```

## Layout & Spacing

4px base spatial rhythm designed for calm, focused studio work across any page archetype (workspace, pricing/billing, settings, detail view). Core `spacing` tokens stay strictly flat for visualizer compatibility; concrete proximity and clustering numbers live in `## Composition, Iconography & Craft Rules`.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 12px
  gutter-lg: 16px
  gutter-xl: 24px
  section: 32px
  page-margin: 20px
```

## Elevation & Depth

Four clear physical planes: matte `#F5F5F5` alabaster mist ground, recessed `#EFEFF1` tonal wells for composers/filter bars that pop crisp `#FFFFFF` inner pills, floating `#FFFFFF` silk cards with cool-charcoal dual-layer ambient shadows, and sculpted `#0C1218` glossy obsidian CTAs with top specular bevels.

| Level | Name | Value | Purpose |
| :--- | :--- | :--- | :--- |
| 0 | Alabaster Mist Ground | `#F5F5F5` | Main matte studio background canvas |
| 1 | Quiet Rail & Tonal Well | `#F8F8F9 / #EFEFF1` | Left navigation rail and recessed input/filter containers |
| 2 | Silk Floating Card | `#FFFFFF` | Starter/tier cards, active nav pills, inner action pills, floating panels |
| 3 | Frosted Slate Glass | `#B0B8BF` | Account, plan upgrade, or status highlight anchor card |
| 4 | Sculpted Obsidian Lacquer | `#0C1218` | Primary CTA pills, active count badges, circular send buttons |

```yaml
elevation:
  flat-border: "0 0 0 1px rgba(12, 18, 24, 0.06)"
  raised: "0 1px 2px rgba(12, 18, 24, 0.03), 0 8px 24px rgba(12, 18, 24, 0.045)"
  floating: "0 2px 6px rgba(12, 18, 24, 0.035), 0 18px 44px rgba(12, 18, 24, 0.075)"
  obsidian-lacquer: "0 2px 4px rgba(12, 18, 24, 0.20), 0 10px 24px rgba(12, 18, 24, 0.24), inset 0 1px 0 rgba(255, 255, 255, 0.30), inset 0 -1px 0 rgba(0, 0, 0, 0.35)"
  focus-ring: "0 0 0 2px #FFFFFF, 0 0 0 4px #0C1218"
```

## Materials & Surface Craft

Physical studio contrast between silky matte alabaster and jewel-like sculptural accents: subtle `1%` paper grain on `#F5F5F5`, recessed `#EFEFF1` tonal wells lifting pure-white `#FFFFFF` pills, sculpted `#0C1218` obsidian lacquer buttons with crisp top specular rim, frosted `#B0B8BF` cool-slate glass anchor cards, and real studio-rendered 3D frosted micro-icons & editorial photography.

```yaml
materials:
  archetype: "ethereal-mist-and-obsidian"
  ground-texture: "matte alabaster #F5F5F5 with gentle top-center radial breath (rgba(255,255,255,0.72)) and 1.0% ultra-fine paper micro-grain"
  glass-optics:
    slate-anchor-surface: "frosted #B0B8BF slate-glass gradient with blur(16px) and crisp inset 0 1px 0 rgba(255,255,255,0.48) top rim"
    inner-frosted-pill: "rgba(255,255,255,0.34) translucent white pill over slate-glass with white text and glossy obsidian circular icon badge"
    tonal-well-inversion: "recessed #EFEFF1 container (1px rgba(12,18,24,0.06) edge) that makes pure #FFFFFF inner pills pop cleanly with 0 1px 2px rgba(12,18,24,0.05) lift"
  edge-specular:
    outer-hairline: "1px solid rgba(12, 18, 24, 0.055)"
    silk-top-rim: "inset 0 1px 0 rgba(255, 255, 255, 0.96)"
    obsidian-bevel: "linear-gradient(180deg, #2D333E 0%, #161B23 42%, #0C1218 100%) + inset 0 1px 0 rgba(255, 255, 255, 0.30)"
  shadow-craft:
    contact-layer: "0 1px 2px rgba(12, 18, 24, 0.03)"
    ambient-layer: "0 14px 36px rgba(12, 18, 24, 0.06)"
    obsidian-glow: "0 10px 24px rgba(12, 18, 24, 0.24)"
    tint-rule: "always tint shadows with cool charcoal-navy rgba(12,18,24); zero muddy black borders around media cards"
  asset-icon-finish:
    nav-icons: "16px soft solid-duotone filled micro-glyphs (active #0C1218 solid, inactive #6C727B soft solid/duotone) — richer visual weight than thin wireframes"
    focal-icons-and-emblem: "studio-rendered 32px–36px tilted 3D frosted pearlescent micro-icons (blended seamlessly on #FFFFFF silk cards) and 92px–104px high-contrast violet-to-apricot starlight crystal emblem when a welcome hero appears"
    editorial-and-avatars: "real natural studio portrait photography for avatars + high-contrast borderless 14px editorial artwork (never stick-figure placeholder avatars or flat vector clip-art)"
```

## Shapes

Continuous studio radii kept strictly flat in `rounded:` for visualizer compatibility (`6px` to `24px` + `9999px` full pills); exact element assignments live in `craft.element-radii`.

```yaml
rounded:
  sm: 6px
  DEFAULT: 10px
  md: 12px
  lg: 16px
  xl: 24px
  full: 9999px
```

## Composition, Iconography & Craft Rules

Designer-level numerical craft rules that preserve hand-tuned poise across ANY PRD page type: strict single focal headline, cohesive tight clustering (`36px–52px` between paired interaction groups rather than awkward `200px` voids), solid-weight nav iconography, real product micro-affordances (black count badges, fold chevrons, subtle checkboxes, aligned metadata footers), and real studio imagery for focal art.

```yaml
craft:
  focal-hierarchy:
    max-display-anchors-per-viewport: 1
    primary-hero-size: "34px (600 weight, -0.7px tracking)"
    secondary-metric-size: "20px–26px (600 weight, tabular-nums)"
    restraint-rule: "only ONE primary anchor per viewport uses display-md; never shout with 3+ giant numerals simultaneously"
  proximity-rhythm:
    intra-group-gap: "8px–12px"
    card-grid-gap: "12px–16px"
    paired-cluster-gap: "36px–56px (keep greeting + cards + composer tightly composed as one cohesive center cluster, leaving generous calm mist around the perimeter)"
    whitespace-ratio: ">= 42%"
    single-line-controls: true
  element-radii:
    shell: "24px"
    cards: "18px"
    inputs: "16px"
    buttons: "9999px"
    images: "14px"
    pills: "9999px"
  icon-craft:
    nav-icon-style: "16px soft solid-duotone filled micro-glyphs (active #0C1218, inactive #6C727B)"
    focal-3d-icon-size: "32px–36px on cards (92px–104px for centerpiece studio emblem)"
    required-micro-affordances: "solid #0C1218 circular count badge (18px, #FFFFFF 11px numeral), subtle section expand chevrons, crisp 14px subtle checkboxes in list streams, bottom-row avatar + right-aligned relative timestamp"
    anti-cookie-cutter: "adjacent cards or list items must carry purposeful visual variation (real editorial feature media, tabular progress, distinct 3D icons) rather than repeating identical placeholders"
  asset-generation-boundary:
    use-studio-images-for: "hero iridescent starlight emblem, 3D frosted pearlescent card micro-icons, real human portrait avatars, high-contrast editorial preview photography"
    never-fake-with-stick-svg: true
```

## Conditional Pattern Recipes & Interaction States

### Sculpted Obsidian Lacquer Pill CTA (When a PRD needs primary conversion / submit / create)
**Role:** Universal primary action anchor across chat, pricing checkout, modal confirm, or drawer footer

`gradient-obsidian` (`#2D333E → #161B23 → #0C1218`), `9999px` radius, `42px` height (`34px` for circular icon submit), `inset 0 1px 0 rgba(255,255,255,0.30)` glossy top bevel, `obsidian-lacquer` dual-layer shadow, single-line `13px/500` `#FFFFFF` label (`white-space: nowrap`).

### Tonal Well + Elevated White Inner Pills (When a PRD needs a composer, search/filter bar, or segmented switch)
**Role:** Figure-ground inverted container that makes interactive chips feel crisp and tactile

Recessed `#EFEFF1` container (`16px`–`18px` radius, `1px solid rgba(12,18,24,0.06)`, generous `14px–16px` padding) housing pure `#FFFFFF` raised micro-pills (`9999px` radius, `30px` height, `0 1px 2px rgba(12,18,24,0.05)`, `12px/500` `#0C1218` text, `nowrap`).

### Silk Card Grid — Starter / Plan / Feature Trio (When a PRD presents 3 parallel choices, tiers, or prompt starters)
**Role:** Cohesive 3-column `#FFFFFF` silk card row (`12px–16px` gap) scaling cleanly from AI starter actions to SaaS pricing tiers

Pure `#FFFFFF` card (`18px` radius, `16px–20px` padding, `raised` cool-charcoal shadow, `inset 0 1px 0 rgba(255,255,255,0.96)`) topped by a borderless `32px–36px` studio 3D frosted micro-icon (or crisp `#0C1218` active highlight badge on recommended tier), `14px/600` `#0C1218` title, and concise `#6C727B` `12px–13px` supporting copy.

### Frosted Slate-Glass Anchor Card (When a PRD includes an account, plan upgrade, or quota card in a sidebar)
**Role:** Tactile bottom-left visual counterweight inside `#F8F8F9` navigation rails

`gradient-slate-glass` (`#C2C9D0 → #A6B0B9`) card (`18px` radius, `14px` padding, `inset 0 1px 0 rgba(255,255,255,0.48)`) pairing a real portrait avatar + `#FFFFFF` name/handle above a full-width single-line `rgba(255,255,255,0.34)` frosted pill (`36px` height, `nowrap`) with a `26px` glossy `#0C1218` circular icon medallion on left.

### Floating Hairline Stream / Data Sheet (When a PRD needs a history stream, billing ledger, or activity drawer)
**Role:** Elevated `#FFFFFF` `24px`-rounded sheet (`floating` shadow) organizing structured entries without heavy card borders

Pure `#FFFFFF` container (`24px` radius, `20px` padding) with `18px/600` title, whisper `1px rgba(12,18,24,0.055)` row hairlines, optional `14px` left checkboxes or aligned mono column headers, borderless `14px`-rounded editorial imagery when media is featured, and bottom-row metadata (avatars left + `12px` `#6C727B` timestamp/amount right).

## Motion & Micro-interaction

Unruffled studio motion: `140ms ease-out` for pills and rows, `240ms cubic-bezier(0.2, 0, 0, 1)` for panels; animate only `transform`, `opacity`, and `box-shadow`.

```yaml
motion:
  state-change:
    duration: 140ms
    delay: 0ms
    timingFunction: "ease-out"
  surface-enter:
    duration: 240ms
    delay: 0ms
    timingFunction: "cubic-bezier(0.2, 0, 0, 1)"
  surface-exit:
    duration: 150ms
    delay: 0ms
    timingFunction: "cubic-bezier(0.3, 0, 1, 1)"
```

## Imagery & Iconography

Borderless `14px`-rounded high-contrast editorial art photography (`#EFB490` apricot to `#C7BEDB` lavender mist), natural studio human portraits for avatars, and seamless studio-rendered `32px–36px` 3D frosted micro-icons on `#FFFFFF` cards.

## Voice & Content Strategy

Composed, clear studio English (`Welcome, Maya!`, `Pro Studio`, `Create new session`) with concise 1–3 word pill labels, tabular currency/usage numerals (`$48 / seat`, `72.4%`), and zero filler text.

## Do's & Don'ts

### Do
- Keep `colors` (top-level), `spacing`, and `rounded` strictly flat so any Design System Visualizer renders every swatch, font card, and live component without errors.
- Use recessed `#EFEFF1` tonal wells whenever housing pure `#FFFFFF` inner action pills (composers, filter bars, billing period toggles) for crisp figure-ground contrast.
- Maintain tight internal clustering (`36px–56px` between paired focal groups) and real micro-affordances (solid `#0C1218` count badges, fold chevrons, subtle checkboxes, aligned timestamps).
- Use real studio-generated imagery for focal 3D icons, hero emblems, portraits, and editorial previews rather than stick-figure SVG placeholders.

### Don't
- Do not leave giant `200px` dead voids between tightly related center elements (such as starter cards and composer) or add unrequested top status pill clutter.
- Do not put dark borders around featured editorial thumbnails or flatten sculpted `#0C1218` obsidian CTAs into matte rectangles without top specular rims.
- Do not wrap pill button labels onto two lines or blow up 3+ competing metrics to `34px` display scale on the same screen.

## Components

- `components/button.html` — `button-primary`, `button-secondary`, `button-primary-disabled`, `button-icon`, `button-with-icon`
- `components/card.html` — `card-outlined`, `card-filled`, `card-interactive`
- `components/searchbar.html` — `searchbar-standard`
- `components/typography.html` — `typography-display`, `typography-body`, `typography-label`

## Audit & Provenance

- **Contrast Audit:** Light 13/13 passed (pre-tune 13/13, auto-tuned 0); Dark 13/13 passed (pre-tune 13/13, auto-tuned 0).
- **Provenance:** v2.4 Final Visualizer-Compatible + Material/Craft/Generalizable spec; 12/12 hard gates including flat-core Visualizer check and 13/13 Light & Dark contrast.
- **Elapsed Preprocessing:** 105ms
