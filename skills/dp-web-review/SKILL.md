---
name: dp-web-review
description: Unified webpage quality gate combining rendered headless-browser DOM QA, multimodal desktop/mobile screenshot aesthetic critique, and P0/P1 Anti-AI-Slop detection with 1-pass surgical repair.（网页联合质检/看图审美挑刺/去AI味返修）
---

# DesignPod Web Review — Unified Rendered QA, Visual Critique & Anti-AI-Slop Gate

Run all three post-generation checks (**Rendered DOM QA + Multimodal Screenshot Critique + Anti-AI-Slop Redlines**) over a **single browser capture session** so defects are merged into **one** focused surgical repair pass instead of three fragmented loops.

Use this skill in two modes:
- **Review & Fix Mode** (user asks to inspect and fix an existing webpage, or when debugging a concrete rendering issue): run Steps 1–4, then execute **at most 1 surgical repair pass** if any P0 defect or Top-3 visual flaw is confirmed.
- **Standalone Review Mode** (user asks "帮我评审/走查/挑刺/去 AI 味" on an existing webpage): run Steps 1–3 and output the severity-ranked report **without overwriting files** unless the user asked to fix them.

---

## Step 0 · Read-First & Fresh-Eyes Discipline

1. **Inspect before judging**: Read the target HTML file (or canvas card via `loom_canvas_query(action: "overview" | "get_card" | "read_file")`) and any attached Design Brief / `DESIGN.md`. Never critique from memory.
2. **Prevent self-congratulation**:
   - When invoked from a webpage build flow and your runtime supports subagents, run Steps 1–3 inside a **clean subagent context** that receives only the HTML path, Design Brief, and rendered PNG screenshots.
   - In single-context runs, never declare "looks clean" without citing concrete rendered DOM values and explicit visual evidence from both desktop and mobile screenshots.

---

## Step 1 · Deterministic Rendered DOM QA (Multi-Viewport)

Read [references/rendered-dom-qa.md](references/rendered-dom-qa.md) for full check thresholds.

1. Run DesignPod's headless Chromium auditor on the target file:
   ```text
   loom_webpage(
     action: "audit",
     file_path: "<target.html>",
     capture_screenshots: true,
     check_tablet: true,
     check_mobile: true
   )
   ```
   *(If running outside DesignPod's toolset in a standalone CLI/Playwright environment, render the HTML at `1440×900`, `768×1024`, and `390×844`, capture full/above-the-fold PNGs, and run the DOM assertions in `references/rendered-dom-qa.md`.)*
2. Separate **deterministic P0 blockers** from runtime anti-AI-slop & mobile warnings:
   - **P0 Blockers (must fix)**: `horizontal-overflow`, `broken-image`, `unhydrated-icon`, `placeholder-text`, `low-contrast-text`, `hero-stuck-invisible`, `runtime-js-error`, `ref-polarity-mismatch`, `ref-font-family-mismatch`, `ref-craft-violation`.
   - **Runtime DOM Anti-AI-Slop, 60fps & Mobile Guards**: `slop-deco-icon-circles`, `slop-filled-card-wall`, `slop-boxed-groups`, `slop-heavy-weight-overuse`, `slop-heavy-display-num`, `slop-ai-status-slop`, `slop-chunky-sliders`, `slop-bilingual-leakage`, `mobile-input-zoom`, `motion-transition-all`, `motion-reduced-missing`, plus **60fps runtime probes**: `perf-background-fixed`, `perf-heavy-filter-or-blur`, `perf-layout-thrash-anim`, `perf-unpaused-raf-loop`, `perf-bloated-dom`.

---

## Step 2 · Blind Screenshot Aesthetic Critique (5 Hard Vetoes + Route A Guard + `keep` Strengths)

Read [references/visual-critique-rubric.md](references/visual-critique-rubric.md) before inspecting images.

1. **Inspect the actual rendered PNG screenshots** (`desktopScreenshotPath` and `mobileScreenshotPath` returned by Step 1) — never judge from code alone, never feed source code or self-justification into a blind reviewer, and never open with flattery. On **Route A (`depth: "full"` v6)** pages, do NOT feed unrelated source screenshots and preserve native multi-act structure & `<script>` motion engines.
2. **Check 5 Hard Veto Redlines first** (any hit = cannot pass; fix #1):
   - Unreadable text at 100% scale (low contrast, overlap, clipped CJK);
   - Hero visual looks like an unfinished placeholder or crude hand-drawn SVG illustration;
   - **Brand-swap failure** (persuasive pages): swapping the brand name leaves the hero completely unchanged;
   - **3-second test failure**: cannot identify the single hero protagonist or primary action at 480px thumbnail glance;
   - **Image-Text & Ground Seam failure (Dual-Attribution)**: a pasted square photo clashes harshly with the page ground color showing an ugly rectangular seam, or the subject collides directly behind headline text. First attribute root cause: if the layout/overlay can fix it cleanly, patch CSS (`object-position`, radial/linear `mask-image` edge feathering, repositioned text block); if the generated image itself has the wrong lighting polarity, busy background, or off-brand tone, **re-shoot that single image slot** rather than slapping a muddy dark scrim over a bad photo.
3. **Top-3 Actionable Fixes + Mandatory `keep` List**:
   - Select **at most 3** highest-impact P0/P1 visual flaws (including any meaningless poetic filler copy to delete), citing **Viewport + Region + Observed Defect + Concrete Fix**.
   - **Always output 1–2 `保留项 (keep)`** naming the most distinctive craft strengths that repair MUST preserve and NEVER flatten.
   - *(Note: Interactive task walk / "卡住・走错・犹豫" testing is kept separate in `DesignPod Web QA` so visual scoring and flow usability never blur together.)*

---

## Step 3 · Anti-AI-Slop Redline Audit

Read [references/anti-ai-slop.md](references/anti-ai-slop.md) and cross-check both the static detector signals from Step 1 (`slop-*` issue codes) and the rendered HTML/CSS.

1. **Calibrate Against Bound `DESIGN.md` First**: Check faithfulness to the active `DESIGN.md` before flagging stylistic choices — intentional heavy display weights, structured grids, or brand gradients authored by the bound `DESIGN.md` are valid design language and must NOT be flattened as AI slop.
2. **Upgrade True P0 Cardinal Sins to Mandatory Fix (`P0`)**:
   - Unmotivated purple/violet-to-blue/cyan aurora gradients (`slop-purple-blue-gradient`)
   - Unmotivated rainbow gradient headline text (`slop-gradient-text` when not authored by `DESIGN.md`)
   - Colored zero-offset neon glow shadows (`slop-colored-neon-glow`)
   - Emoji icons inside headings, nav links, or buttons (`slop-emoji-chrome`)
   - Rounded cards with colored left-border accent stripes
   - Invented vanity metrics (`slop-invented-metrics`: `99.9%`, `10x`, `10,000+`) or placeholder copy
   - Sci-fi tracked ALL-CAPS eyebrows (`slop-uppercase-eyebrow-spam`) & decorative `animate-pulse` status dots (`slop-fake-pulse-dot`)
3. **Flag P1 Structural Slop** (fix during the same pass if present and not dictated by `DESIGN.md`):
   - Unvaried `Hero → 3-Col Feature Cards → Pricing → FAQ → CTA` skeleton or unmotivated `slop-rounded-card-wall` (≥ 12 bordered rounded boxes)
   - External placeholder image CDNs (`unsplash.com`, `placehold.co`, `picsum.photos`)
   - Accent color (`var(--accent)`) spammed 6+ times on one screen

---

## Step 4 · Severity-Ranked Verdict & Single-Pass Surgical Repair

Output a concise report ranked strictly into three buckets:

- **P0 阻断必修** (DOM blockers + P0 Anti-AI-Slop redlines + critical visual breakage)
- **P1 明显体验伤** (Top-3 visual critique flaws + P1 structural slop + mobile ergonomics)
- **P2 可选打磨** (minor polish; do not trigger a repair pass for P2 alone)

### Repair Gate Rule (In-Place Surgical Patch ONLY — Never Full-Page Rewrite)
- **If 0 P0 and 0 P1 visual/slop issues**: Verdict = **PASS**. Stop immediately; do not invent edits.
- **If P0 or P1 issues exist (and editing is permitted)**:
  1. Merge **all confirmed P0 items + Top-3 P1 visual fixes** into **ONE minimal in-place surgical patch** (`loom_webpage(action: "patch")` or targeted local block edit) touching **ONLY the broken block(s)** — **NEVER regenerate or rewrite the entire webpage**, and strictly preserve `keep` highlights, native `<script>` blocks, and existing image URLs.
  2. Re-run `loom_webpage(action: "audit")` once to confirm all P0 errors and P0 slop signals dropped to zero and no regression was introduced (if any regression occurs, keep v1 untouched).
  3. Report the before → after changes concisely and link the canvas card `[卡片标题](canvas:<projectId>/<cardId>)` when applicable.
