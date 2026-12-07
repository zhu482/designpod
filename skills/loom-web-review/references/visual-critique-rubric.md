# Multimodal Visual Critique Rubric (Eyes-on-Screenshot)

> Distilled from Impeccable (`critique-rubric.md`), Playwright visual-review workflows (`design-review-skill` / `visual-review-skill`), and CJK editorial typography craft. Designed to stay compact (< 120 lines) so vision review is fast, honest, and surgical.

---

## 1. Anti-Bias Ground Rules

1. **Look at actual rendered PNGs first** (both `1440×900` desktop and `390×844` mobile). Never infer visual polish from reading HTML/CSS source alone.
2. **No hollow praise**: Do not open with "The design looks sleek and modern." Lead immediately with verified visual findings or explicit pass evidence.
3. **Hard Cap = Top 3 Actionable Visual Defects**:
   - Rank by real user impact (P0 broken/unreadable → P1 glaring hierarchy/balance/slop flaw).
   - Never flood the repair pass with 10 micro-nitpicks; fixing the Top 3 structural visual flaws produces 90% of the quality jump.
4. **Every finding must follow the 4-part ticket format**:
   `[Severity] [Viewport] [Region/Selector] → Observed pixel defect → Exact CSS/HTML fix`

---

## 2. The 8-Point Pixel Scan

Inspect the desktop and mobile screenshots rapidly against these eight visual tests:

1. **Above-the-Fold Focal Clarity (3-Second Squint Test)**
   - Squint at the `1440×900` first screen: does the eye land immediately on **one** dominant headline + **one** primary visual/interactive stage + **one** primary CTA?
   - *Fail signals*: Competing buttons of equal weight, hero pushed below the fold by bloated padding, giant header stealing 25% of viewport height, or a sterile text-only wall with no focal anchor.

2. **Cognitive Load & Choice Budget (Cowan's ≤ 4 Rule)**
   - At any decision point (nav bar, hero CTA cluster, pricing tier, toolbar), are visible options capped cleanly (`≤ 5` top nav items, `1` primary + `1–2` secondary buttons, `≤ 4` items per visual chunk)?
   - *Fail signals*: "Wall of options", 6+ pill badges crammed over a headline, filter + sort + tag + search bars all shouting at once.

3. **Text-Over-Media Legibility & Surface Separation**
   - Where text crosses photography, gradients, or glass cards, is every character effortlessly readable without squinting?
   - *Fail signals*: Low-contrast muted grey body copy, translucent card blur washing out text over busy image details, harsh rectangular image edges slamming into the ground without transition.

4. **Vertical Rhythm & Dead Whitespace Voids**
   - Do sections alternate density naturally (one breathing section, one tighter structured section) with consistent vertical spacing?
   - *Fail signals*: Giant accidental empty chasm (`> 260px` blank band caused by fixed `min-height: 100vh` or broken grid spans), or zero breathing room where sections crash into each other.

5. **CJK & Display Typography Craft**
   - Check Chinese/English display titles visually: is the weight refined (`400 / 500` solid ink), tracking calibrated, and line-breaking clean (`text-wrap: balance`)?
   - *Fail signals*: Heavy `700 / 800` blocky "PPT bold sans" Chinese headlines, orphan single-character last lines (`孤字折行`), awkward trailing periods on short buttons/titles, unaligned numbers missing `tabular-nums`.

6. **Alignment, Spacing Grid & Concentric Radii**
   - Do left edges, baselines, icon+label centers, and card internals line up cleanly? Do nested rounded surfaces follow `outerRadius = innerRadius + padding`?
   - *Fail signals*: Jagged text starts, icons sitting 2px off vertical center next to labels, nested rounded cards inside rounded cards with clashing radii, inconsistent card heights leaving ragged bottom edges.

7. **Mobile `390×844` Ergonomics & Stacking**
   - Open the mobile screenshot specifically: does the layout reflow gracefully into a calm vertical reading flow?
   - *Fail signals*: Cramped 2-column squeeze, oversized desktop display text causing 6-line hero wrap, clipped horizontal carousels, navbar links colliding with the logo.

8. **Product Authenticity Test ("Swap Test")**
   - If you blurred the brand name on this screenshot, could an outsider still tell what domain/product this belongs to?
   - *Fail signals*: Generic template that could belong to any random SaaS, dark sci-fi aesthetic wrongly placed on a warm lifestyle/food/editorial brand, or empty decorative cards saying nothing concrete.

---

## 3. Compact Vision Critique Output Format

```markdown
### Visual Critique Summary
- **Desktop (`1440×900`)**: [1-line factual visual read — focal point, contrast, rhythm]
- **Mobile (`390×844`)**: [1-line factual visual read — stacking, typography scale, overflow]
- **Top Visual Defects (Max 3)**:
  1. `[P0/P1]` `[desktop/mobile]` `<region>` — <exact visual flaw> → Fix: <exact CSS/layout change>
  2. ...
- **Verdict**: `PASS` | `NEEDS_1_PASS_REPAIR`
```
