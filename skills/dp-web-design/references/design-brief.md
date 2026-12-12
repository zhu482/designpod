# Pre-Generation Design Brief Reference

> Synthesizes Google Stitch (`enhance-prompt` / `design-md`), Anthropic (`frontend-design`), and Impeccable (`shape.md`) into a low-overhead planning step executed **before writing HTML**.

---

## 1. Missing-Intent Audit (5-Point Pre-Flight Check)

Before committing to a layout, inspect the user's request for five load-bearing facts:

1. **Surface Mode** — What job is this page doing?
   - **Persuade** (brand flagship, product launch, event keynote): living atmosphere, interactive product stage, strong editorial rhythm.
   - **Operate** (dashboard, SaaS console, internal tool): quiet chrome, real structured data density, crisp interactive affordances.
   - **Read** (docs, long-form editorial, report): generous measure (`60–72ch`), calm typography, clear reading path.
   - **Experience** (portfolio, gallery, lookbook): artifacts lead full-bleed, navigation recedes.
2. **Audience & Visitor Context** — Who arrives, on what device (desktop-first vs mobile-first H5), and what single action defines success?
3. **Visual Authority & `DESIGN.md` Lock** — Is a `DESIGN.md`, brand system, or reference URL attached?
   - **Rule**: Inherit palette, lighting polarity, typography scale, material restraint, and spatial proportions from `DESIGN.md` — **never copy source brand text or product copy**.
   - **Conflict scrubbing (Stitch rule)**: If the user's rough prompt contains stray ad-hoc styling words that contradict the attached `DESIGN.md`, strip the conflicts and honor `DESIGN.md` as the single visual authority.
4. **Industry Gating (Hard Polarity Check)**:
   - Dark stages, monochrome optical shaders, and precision telemetry grids fit **developer tools, AI/hardware, audio gear, cybersecurity**.
   - **Never** apply dark cyber/glass stages to cafes, bakeries, restaurants, bookstores, clinics, architecture daylight studios, hospitality, or warm consumer editorial brands — default to sunlit paper/stone/warm neutral grounds with real editorial typography.
5. **Real Content & Proof** — What real product facts, screens, quotes, or data exist? If concrete metrics are not provided, solve the section through interactive UI demos, structural explanations, or craft — **never invent fake numbers (`99.9%`, `10x`, `10,000+ users`)**.

### When to Ask vs. When to Proceed

- **Proceed directly (default)**: If at least the topic/product and general goal are clear, do not block the user with a questionnaire. State your concrete assumptions cleanly in the brief and move to Stage 2.
- **Ask once (max 2–3 focused questions)**: Only pause when an unresolved decision would flip the entire deliverable (e.g., completely ambiguous brand tone, missing critical content/audience, or opting into a slow ~2-min video generation tier when a video provider is active). Never ask for raw CSS values.

---

## 2. Vague-Prompt Translation Table (Stitch Vocabulary Upgrade)

Translate generic adjectives into concrete, buildable UI decisions before coding:

| Vague Request | Concrete Brief Translation |
| :--- | :--- |
| "Modern / clean" | Warm off-white or neutral stone canvas (`#F7F5F0`), hairline `1px` rules at 8% opacity, 1 restrained accent, generous `96–140px` section rhythm, zero decorative shadows. |
| "High-end / premium" | High typographic contrast (display serif or tight-tracked grotesque at `400/500` weight), full-bleed editorial photography with calm negative space, concentric radii, restrained micro-motion. |
| "Tech / AI feel" | Crisp dark graphite ground (`#0C0D10`) — **never** purple-blue nebula gradients — layered `1px` top-bevel surfaces, live interactive command/workbench preview, `tabular-nums` data alignment. |
| "Warm / humanistic" | Uncoated paper ground, `Noto Serif SC` (`400/500`) display headlines, asymmetric editorial columns, warm daylight photography with left/right text safe-zones. |
| "Interactive / alive" | One genuine clickable product workbench (live tab switcher, filterable demo, interactive calculator, or scroll-scrubbed stage) instead of 10 meaningless hover bounces. |

---

## 3. Compact Design Brief Format

Keep the brief short enough to read in 15 seconds. Use **4–5 bullets** for simple pages; use the **7-field format** below for flagship or multi-section pages:

```markdown
### Design Brief
1. **Surface Mode & Audience**: [Persuade / Operate / Read / Experience] · [Who arrives & primary CTA]
2. **Visual Authority & Tokens**: [Attached DESIGN.md or chosen world] · Ground / Surface / Ink / 1 Accent (hex) · Display / Body / Mono fonts (CJK weight 400–500)
3. **Hero & Focal Moment**: [Exact above-the-fold composition — what the eye lands on first, zero clutter]
4. **Section Rhythm & Anti-Template Variation**: [4–6 sections with alternating density; explicitly name at least 1 bespoke non-template section breaking Hero→3-Card→Pricing→FAQ→CTA]
5. **Interactive Stage**: [1 real, clickable/live element inside the page so it feels like a product, not a poster]
6. **Media & Icon Plan**: [Tier: code-only | image-only | full-media] · [Exact slots + atmosphere/subject roles] · [1 locked icon family]
7. **Explicit Anti-Goals**: [3–4 concrete traps banned for this page — e.g. no purple gradients, no 3-column icon card wall, no fake metrics, no heavy 700 Chinese headlines]
```

---

## 4. Pre-Code Self-Critique (10-Second Anthropic Gate)

Before writing line 1 of HTML, challenge your own brief with three blunt questions:
1. **Swap test**: If I swapped the brand name to a random competitor, would this layout look identical? If yes, sharpen Section 3 (Hero) or Section 4 (Anti-Template Variation) before coding.
2. **Card-cage test**: Am I planning more than one grid of identical rounded `[icon + title + 2-line text]` cards? If yes, replace at least one section with an editorial split, typographic table, full-bleed quote, or interactive live stage.
3. **Above-the-fold test**: At `1440×900` and `390×844`, will the headline, primary visual/stage, and primary CTA all sit cleanly inside the first screen without clipping or wrapping?
