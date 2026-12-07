---
name: loom-web-review
description: Unified webpage quality gate combining rendered headless-browser DOM QA, multimodal desktop/mobile screenshot aesthetic critique, and P0/P1 Anti-AI-Slop detection with 1-pass surgical repair.（网页联合质检/看图审美挑刺/去AI味返修）
---

# Loom Web Review — Unified Rendered QA, Visual Critique & Anti-AI-Slop Gate

Run all three post-generation checks (**Rendered DOM QA + Multimodal Screenshot Critique + Anti-AI-Slop Redlines**) over a **single browser capture session** so defects are merged into **one** focused surgical repair pass instead of three fragmented loops.

Use this skill in two modes:
- **Pipeline Gate Mode** (called from Stage 3 of `loom-web-design`): run Steps 1–4, then execute **at most 1 surgical repair pass** if any P0 defect or Top-3 visual flaw is confirmed.
- **Standalone Review Mode** (user asks "帮我评审/走查/挑刺/去 AI 味" on an existing webpage): run Steps 1–3 and output the severity-ranked report **without overwriting files** unless the user asked to fix them.

---

## Step 0 · Read-First & Fresh-Eyes Discipline

1. **Inspect before judging**: Read the target HTML file (or canvas card via `loom_read_canvas` + `loom_read_file`) and any attached Design Brief / `DESIGN.md`. Never critique from memory.
2. **Prevent self-congratulation**:
   - When invoked from a webpage build flow and your runtime supports subagents, run Steps 1–3 inside a **clean subagent context** that receives only the HTML path, Design Brief, and rendered PNG screenshots.
   - In single-context runs, never declare "looks clean" without citing concrete rendered DOM values and explicit visual evidence from both desktop and mobile screenshots.

---

## Step 1 · Deterministic Rendered DOM QA (Multi-Viewport)

Read [references/rendered-dom-qa.md](references/rendered-dom-qa.md) for full check thresholds.

1. Run Loom's headless Chromium auditor on the target file:
   ```text
   loom_web_design_kit(
     action: "audit_webpage",
     file_path: "<target.html>",
     capture_screenshots: true,
     check_tablet: true,
     check_mobile: true
   )
   ```
   *(If running outside Loom's toolset in a standalone CLI/Playwright environment, render the HTML at `1440×900`, `768×1024`, and `390×844`, capture full/above-the-fold PNGs, and run the DOM assertions in `references/rendered-dom-qa.md`.)*
2. Separate **deterministic P0 blockers** from warnings:
   - **P0 Blockers (must fix)**: `horizontal-overflow`, `broken-image`, `unhydrated-icon`, `placeholder-text`, `low-contrast-text`, uncaught `console-error`, invisible hero (`opacity: 0` trap), overlapping interactive text/buttons.
   - **P1/P2 Technical Warnings**: `wrapped-short-control`, `empty-svg`, touch targets `< 44×44px` on mobile, missing `:focus-visible` or `prefers-reduced-motion`.

---

## Step 2 · Multimodal Screenshot Aesthetic Critique (Eyes on Real Pixels)

Read [references/visual-critique-rubric.md](references/visual-critique-rubric.md) before inspecting images.

1. **Inspect the actual rendered PNG screenshots** (`desktopScreenshotPath` and `mobileScreenshotPath` returned by Step 1) using your image reading / vision capability — never skip opening the screenshots when files exist.
2. Walk the 8-point pixel scan (above-the-fold focal hierarchy, text-over-image contrast, cognitive load ≤ 4 choices, vertical rhythm & dead voids, CJK weight & orphan wraps, alignment & concentric radii, 390px mobile stacking, product authenticity).
3. **Hard Cap = Top 3 Actionable Visual Defects**:
   - Do not dump 15 nitpicks. Select **at most 3** highest-impact P0/P1 visual flaws that visibly hurt first impression or readability.
   - Every item must cite: **Viewport** (`desktop` / `mobile`) + **Exact Element/Region** + **Observed Defect** + **Concrete CSS/HTML Fix**.

---

## Step 3 · Anti-AI-Slop Redline Audit

Read [references/anti-ai-slop.md](references/anti-ai-slop.md) and cross-check both the static detector signals from Step 1 (`slop-*` issue codes) and the rendered HTML/CSS.

1. **Upgrade P0 Cardinal Sins to Mandatory Fix (`P0`)**:
   - Purple/violet-to-blue/cyan hue gradients (`slop-purple-blue-gradient`)
   - Gradient headline text (`slop-gradient-text` / `background-clip: text`)
   - Colored zero-offset neon glow shadows (`slop-colored-neon-glow`)
   - Emoji icons inside headings, nav links, or buttons (`slop-emoji-chrome`)
   - Rounded cards with colored left-border accent stripes
   - Invented vanity metrics (`slop-invented-metrics`: `99.9%`, `10x`, `10,000+`) or placeholder copy
   - Sci-fi tracked ALL-CAPS eyebrows (`slop-uppercase-eyebrow-spam`) & decorative `animate-pulse` status dots (`slop-fake-pulse-dot`)
   - Heavy `700 / 800` blocky Chinese sans-serif hero titles (CJK PPT look)
2. **Flag P1 Structural Slop** (fix during the same pass if present):
   - Unvaried `Hero → 3-Col Feature Cards → Pricing → FAQ → CTA` skeleton or `slop-rounded-card-wall` (≥ 12 bordered rounded boxes)
   - External placeholder image CDNs (`unsplash.com`, `placehold.co`, `picsum.photos`)
   - Accent color (`var(--accent)`) spammed 6+ times on one screen

---

## Step 4 · Severity-Ranked Verdict & Single-Pass Surgical Repair

Output a concise report ranked strictly into three buckets:

- **P0 阻断必修** (DOM blockers + P0 Anti-AI-Slop redlines + critical visual breakage)
- **P1 明显体验伤** (Top-3 visual critique flaws + P1 structural slop + mobile ergonomics)
- **P2 可选打磨** (minor polish; do not trigger a repair pass for P2 alone)

### Repair Gate Rule
- **If 0 P0 and 0 P1 visual/slop issues**: Verdict = **PASS**. Stop immediately; do not invent edits.
- **If P0 or P1 issues exist (and editing is permitted)**:
  1. Merge **all confirmed P0 items + Top-3 P1 visual fixes** into **ONE surgical patch** (`loom_edit_canvas(action: "patch_webpage")` or targeted local file edit).
  2. Re-run `audit_webpage` once to confirm all P0 errors and P0 slop signals dropped to zero and no new overflow/clipping was introduced.
  3. Report the before → after changes concisely and link the canvas card `[卡片标题](canvas:<projectId>/<cardId>)` when applicable.
