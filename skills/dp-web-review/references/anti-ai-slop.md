# Anti-AI-Slop Redlines & Surgical Repair Recipes

> Synthesizes `refero_skill` / `anti-ai-slop.md`, Anthropic (`frontend-design`), and Loom's static slop linter (`auditAiSlopSignals` in `packages/loom-engine/src/web-design/visual-audit.ts`).

**Key Policy**: P0 Cardinal Sins are **mandatory repair blockers**, never passive warnings. Whenever any P0 tell is detected in generated HTML/CSS, treat it as a failed gate and fix it in the merged Stage 4 surgical repair pass.

---

## 1. P0 Cardinal Sins (Must-Fix Gate — Zero Tolerance)

| # | AI-Slop Tell (What to Catch) | Static Code / Visual Signal | Surgical Repair Recipe (Replace With) |
| :--- | :--- | :--- | :--- |
| **1** | **Default Tailwind Indigo / Purple-Blue Gradients** | `#6366f1`, `#4f46e5`, `#8b5cf6`, `#7c3aed`, `#a855f7` paired with blue/cyan/pink (`slop-purple-blue-gradient`) | Replace with 1 calibrated neutral ramp (`--bg` / `--surface`) + 1 brand-grounded accent from `DESIGN.md`; keep gradients strictly single-tone subtle luminance shifts. |
| **2** | **Gradient Headline Text** | `background-clip: text` + `color: transparent` (`slop-gradient-text`) | Switch headlines to pure solid primary ink (`var(--ink)`); create emphasis through scale, weight (`400/500`), and negative space instead. |
| **3** | **Colored Zero-Offset Neon Glows** | `box-shadow: 0 0 24px rgba(...)` colored halos (`slop-colored-neon-glow`) | Build dark-surface elevation with surface luminance steps, delicate `1px` `rgba(255,255,255,0.08–0.14)` top specular rims, and soft neutral contact shadows. |
| **4** | **Emoji as UI Chrome Icons** | `🚀 ✨ 🔥 💡 ⚡ 🎯 💎` inside `<h*>`, `<button>`, `<a>`, `<nav>`, `<li>` (`slop-emoji-chrome`) | Replace with uniform-stroke monoline icons from 1 locked family (`<i data-loom-icon="lucide:..." data-size="18" data-stroke="1.5"></i>`) or clean typography. |
| **5** | **Heavy CJK "PPT Bold" Hero Titles** | Chinese display `<h1>/<h2>` slammed at `font-weight: 700 / 800` default sans | Drop CJK display headings to `400 / 500` weight (`Noto Serif SC` for warm/editorial, tight-tracked `Noto Sans SC` `-0.025em` for precision tech) + `text-wrap: balance`. |
| **6** | **Rounded Card with Colored Left-Border Stripe** | `border-radius >= 8px` combined with thick `3–4px` colored `border-left` ("AI dashboard tile") | Drop either the border radius (sharp editorial callout rule) or the colored left border (clean tonal surface elevation). |
| **7** | **Sci-Fi HUD Eyebrows & Fake Pulse Dots** | ≥ 2 tracked ALL-CAPS kickers (`01 / ARCHITECTURE`, `ENGINE · MODE · STAGE`) or decorative `animate-pulse` / `animate-ping` (`slop-uppercase-eyebrow-spam`, `slop-fake-pulse-dot`) | Delete decorative telemetry tags; use concise natural-case section titles. Remove pulsing dots unless tied to genuine live connection state. |
| **8** | **Invented Vanity Metrics & Filler Copy** | `99.9% uptime`, `10x faster`, `10,000+ users`, `Lorem ipsum`, `Feature One / Two / Three` (`slop-invented-metrics`, `placeholder-text`) | Delete fabricated numbers and filler. Replace with real user-provided facts, concrete product behavior copy, or a live interactive UI preview. |
| **9** | **Motion Demo-Box Dumping & Over-Choreography** | Pasting Motion Library `960×600` preview card shells verbatim across consecutive sections, leaking demo chrome (`BEZIER 300ms`, `45° DETENTS`, `AUTO SCAN`, `DRAG TO ORBIT`, `点击重播`), or zero calm static breathing screens | Keep at most 1 signature + 1 choreographed motion moment separated by calm editorial sections (`>= 40%` quiet); strip preview boxes, borders, parameter tags, and replay chrome so the physics kernel lives natively inside the page's own grid and whitespace. |

---

## 2. P1 Structural Slop Tells (Fix When Present)

1. **Monotonous `Hero → 3-Col Feature Cards → Pricing → FAQ → CTA` Skeleton**:
   - *Fix*: Replace at least one repetitive card row with an unconventional section — e.g., an interactive product workbench, a full-bleed editorial quote, an asymmetric 2-column specification ledger, or a side-by-side "before vs. after" comparison.
2. **Rounded Bordered Card Wall (`slop-rounded-card-wall`: ≥ 12 bordered rounded boxes)**:
   - *Fix*: Strip outer borders/radii from at least half the secondary blocks; group items via whitespace, hairline horizontal dividers, or full-bleed tonal bands.
3. **External Placeholder Image CDNs (`unsplash.com`, `placehold.co`, `picsum.photos`)**:
   - *Fix*: Hydrate real generated visuals (`image-only` / `full-media`) or craft bespoke domain-accurate inline SVG (`Loom SVG Craft`).
4. **Accent Spam (`var(--accent)` used ≥ 6 times on one viewport)**:
   - *Fix*: Demote secondary buttons, badges, and borders to neutral ink/surface tones; reserve accent strictly for **1–2 focal moments per screen** (primary CTA + active state).
5. **Decorative Blob / Wave SVG Backgrounds & Nested Rounded Cards**:
   - *Fix*: Remove meaningless organic blobs/waves; eliminate card-inside-card nesting by flattening the inner container into clean spacing or a subtle hairline divider.

---

## 3. Adding Authentic Soul (The 80 / 20 Rule)

Removing AI slop creates a clean floor; hitting studio quality comes from **~80% restrained proven craft + ~20% domain-specific signature**:
- **One bold visual decision**: an editorial serif display moment, an oversized typographic proportion, or a physical interactive product stage.
- **Specific, human microcopy**: a button reading `"开始记录今日饮水"` or `"预约本周烘焙体验"` beats `"立即开始"` / `"Get Started"` every time.
- **One memorable tactile detail**: a crisp `scale(0.98)` press response, a subtle `⌘K` filterable command demo, or a domain-authentic interactive control someone who actually uses the product would love.
