# Rendered DOM & Technical QA Checklist

> Synthesizes Impeccable (`audit.md`), Vercel (`web-interface-guidelines`), and Loom's deterministic Chromium auditor (`packages/loom-engine/src/web-design/visual-audit.ts`).

This checklist covers **measurable, machine-verifiable technical quality only** — keep subjective aesthetic judgment in [visual-critique-rubric.md](visual-critique-rubric.md).

---

## 1. Multi-Viewport Capture Matrix

Always inspect at least Desktop and Mobile (plus Tablet for complex grids/dashboards):

| Viewport | Size | Primary Failure Modes to Catch |
| :--- | :--- | :--- |
| **Desktop** | `1440×900` | Over-wide line measures (`> 80ch`), dead horizontal gutters, unhydrated icons, broken hero images, low contrast on dark/light surfaces |
| **Tablet** | `768×1024` | Cramped 3–4 column grids, nav links wrapping to 2 lines, squeezed sidebar/main splits |
| **Mobile** | `390×844` | Horizontal overflow (`scrollWidth > clientWidth + 3`), unstacked flex rows, `< 44px` tap targets, clipped headlines/modals, fixed-width tables |

---

## 2. Five Deterministic Audit Axes

### Axis A · Geometry & Responsive Integrity
- [ ] **Zero horizontal overflow (`P0`)**: `document.documentElement.scrollWidth <= clientWidth + 3` at `1440px`, `768px`, and `390px`. (`code: horizontal-overflow`)
- [ ] **No clipped or overlapping interactive controls (`P0`)**: Nav items, CTA buttons, and modal actions do not collide or clip outside parent containers.
- [ ] **No wrapped short controls (`P1`)**: Short buttons, badges, nav links, and keyboard chips (`<= 8` chars) enforce `white-space: nowrap` and stay on 1 line. (`code: wrapped-short-control`)
- [ ] **Zero invisible-content trap (`P0`)**: Hero headlines, primary visuals, and CTAs render immediately visible (`opacity > 0`) on initial paint without requiring scroll triggers to unhide.
- [ ] **Mobile touch targets (`P1`)**: Primary interactive controls meet `>= 44×44px` (or WCAG AA `24×24px` minimum with clean spacing).

### Axis B · Media, Icons & Assets
- [ ] **Zero broken images (`P0`)**: Every `<img>` has `naturalWidth > 0` (`code: broken-image`).
- [ ] **Zero unhydrated icon placeholders (`P0`)**: No unresolved `[data-loom-icon]` or `[data-icon]` without rendered `<svg>` (`code: unhydrated-icon`).
- [ ] **Zero collapsed SVGs (`P1`)**: No visible `<svg>` with `width === 0` or `height === 0` (`code: empty-svg`).
- [ ] **Consistent image aspect & framing (`P1`)**: Photographic containers use `object-fit: cover` (never stretched/squashed aspect ratios) and never reference fragile external placeholder CDNs (`unsplash.com`, `placehold.co`, `picsum.photos`).

### Axis C · Computed Contrast & Readability
- [ ] **Real rendered contrast (`P0`)**: Computed foreground text over effective composited background (including semi-transparent surfaces) passes `>= 4.5:1` for body text and `>= 3:1` for large headings (`>= 22px`). Catches white-on-light or dark-on-dark invisible text. (`code: low-contrast-text`)
- [ ] **Text-over-photo protection (`P0`)**: Any text laid directly over photography or bright backdrops sits inside a clean negative-space safe zone or subtle tonal scrim so legibility never depends on luck.
- [ ] **Webfonts actually loaded (`P1`)**: `document.fonts.status === "loaded"` and headings/body resolve to the intended display/body font stack with clean CJK fallback.

### Axis D · Accessibility, Semantics & Motion Hygiene
- [ ] **Semantic landmarks & headings (`P1`)**: Single `<h1>`, logical heading levels (`h1 → h2 → h3`), native `<button>` / `<a>` instead of clickable `<div>`.
- [ ] **Keyboard & focus visibility (`P1`)**: Interactive elements preserve a crisp `:focus-visible` outline and logical tab order; dialogs/drawers remain dismissible via `Escape`.
- [ ] **Reduced motion respected (`P1`)**: `@media (prefers-reduced-motion: reduce)` disables non-essential parallax, Lenis inertia, and scrubbed transforms while keeping state transitions clear.
- [ ] **GPU-safe animations (`P2`)**: Animations stick to `transform`, `opacity`, and `clip-path` — avoid animating `width`, `height`, `top`, or `left`.

### Axis E · Runtime & Content Integrity
- [ ] **Zero console / uncaught runtime errors (`P0`)**: No broken script references, missing CDN hard crashes, or null-reference JS errors (`code: console-error`).
- [ ] **Zero placeholder copy (`P0`)**: No `Lorem ipsum`, `TODO:`, `TBD`, `Feature One`, `Sample Content`, or unresolved `{{template}}` tokens (`code: placeholder-text`).
- [ ] **Token hygiene (`P1`)**: Core palette and type values live in `:root` CSS custom properties; avoid scattering `> 12` ad-hoc raw hex codes across rules.
