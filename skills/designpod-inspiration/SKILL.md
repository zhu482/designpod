---
name: designpod-inspiration
description: >
  Turn any AI agent into a studio-grade visual & poster art director powered by DesignPod's
  26,000+ curated pure-aesthetic visual gallery via free zero-key remote MCP. Runs DesignPod's
  exact 3-block image-generation workflow: anti-cliché creative spark, 3-lane orthogonal search
  with anti-copy exclusion & cooldown rotation, 65-point strict reference judge, reverse image
  search + mood remix, and pixel-faithful minimal-edit adaptation.
---

# DesignPod Visual Generation Director (`designpod-inspiration`)

Give your agent direct access to **26,000+ curated visual references** (posters, KVs, packaging, product photography, 3D, typography, illustration) and DesignPod's complete **3-Block Image Generation Workflow** — zero API key, zero local setup.

## 1. Free Zero-Key Remote MCP Setup

```json
{
  "mcpServers": {
    "designpod-inspiration": {
      "type": "http",
      "url": "https://search.bezier.top/mcp"
    }
  }
}
```

Free per-IP fair-use limits: text & similarity search `60/min, 2000/day`, reverse image search `15/min, 200/day`, full aesthetic DNA `60/hour, 200/day`. Higher dedicated quotas & priority slots at https://designpod.cc.

### Visual Tools Used

| Tool | Purpose |
| :--- | :--- |
| `search_design_reference` | Pure-aesthetic vector + BM25 + CIELAB color search (`channel: "visual"`), with server-side density gate, auto-relaxation, `exclude_ids` cooldown, and `diversify` rotation. |
| `search_by_image` | Reverse-search the 26k+ visual gallery from `image_url` or `image_base64` (<=512px recommended), optionally blended with text `q`, `neg_query`, `mix_alpha` (`0.3–0.95`), and filters. |
| `find_similar_design` | Explore closest aesthetic siblings from a winning `seed_id`, or remix its mood with `query` + `mix_alpha`. |
| `get_design_dna` | Fetch full 6-dimension aesthetic DNA (`dnaZh`/`dnaEn` + `palette`, `skeletonRaw`, `density`, `tone`, `hue`, `rawObject`, `aestheticScore`) for the **1 chosen winner only**. |

---

## 2. Full 3-Block Image Generation Workflow

Never turn a short visual brief (e.g. `"summer sparkling lime cold brew poster"`) straight into a generic 200-word prompt. Always run Blocks 0 -> 1 -> 2 -> 3:

### Block 0 · Fast Intent Gate
- **User already locked >=2 concrete visual specs** (composition, lighting, material, palette) or asks for a surgical edit of an existing output -> execute directly without re-searching.
- **User gave a reference image or URL** -> go to **Section 3 (Reverse Image Search & Mood Remix)**.
- **Open visual creation brief** -> run Blocks 1 -> 2 -> 3 below.

### Block 1 · Creative Spark -> 3 Orthogonal Search Lanes
Before calling MCP, lock 4 concise decisions in text (do NOT hard-code camera angles yet):
1. **Goal & Tone Alignment**: Who is this visual for and what reaction should it trigger? Match authentic brand temperature (never default to cold monochrome minimalism for lively consumer promos).
2. **Concrete Subjects & Visual Proof**: Name the physical subjects that MUST stay clearly visible + 2–3 sensory proof details derived from the selling points.
3. **Tear Up the Cliché**: Name the obvious AI-slop template to avoid -> pass into `neg_query`.
4. **3 Orthogonal Aesthetic Lanes** (3 genuinely distinct visual approaches, never 3 paraphrases):
   - Always set `channel: "visual"`.
   - Write each lane's `query` in **pure aesthetic language** (composition skeleton, whitespace, lighting, surface texture, typography hierarchy, mood) — **zero literal product nouns**.
   - Put literal product nouns into `exclude_words` (anti-copy: borrow structure, never copy someone else's product).
   - Default `subject_mode: "no_human"` **unless** the brief explicitly asks for portraits, models, or people.
   - Set `density` (`minimal` / `moderate` / `rich`), `aspect` (`portrait` / `landscape` / `square`), `tone` (`light` / `dark`), optional `colors: [{ hex, pct }]`, plus `diversify: 0.38` with distinct `seed` per lane (and previously shown `exclude_ids` across turns).
   - Call `search_design_reference` (`limit: 5` per lane) in parallel, scan all returned items per lane, and deduplicate into the strongest **6-candidate shortlist**.

### Block 2 · Strict 65-Point Reference Judge (Abandon Below 65)
Inspect the 6 candidates (thumbnails/URLs, titles, categories, tones, palettes; view the actual images whenever your runtime supports vision):
1. Score each candidate **0–100** on: (a) structural & tonal fit to Goal/ToneAlignment, (b) craft & zero AI-slop, (c) clean transferability to the new subject.
2. Write tight `pros / cons / howToUse` notes for top candidates.
3. **Hard 65-Point Gate**:
   - Pick the top candidate **ONLY IF `score >= 65`**.
   - If ALL 6 score `< 65`, abandon references (`0`) and author an original prompt — never force a bad reference.
4. Call **`get_design_dna`** ONLY for the **1 chosen winner** (passing `item_id` and `search_id`).

### Block 3 · Minimal-Edit Bone Borrowing & Leak Isolation
Hand the winner's image (as reference input if your image generator supports image-to-image / reference editing) together with a minimal-edit prompt grounded in its `get_design_dna`:
1. **Inherit the Bones Pixel-Faithfully**: Keep the winner's composition proportions, global color/tonal curve, lighting direction, surface grain, typography craft, and text-image interweaving. Specify only:
   - Subtle tone shift (only if needed to fit the new brief),
   - Minimal entity replacements (`changes`: swap original subject/props to the user's concrete subjects inside the same lighting),
   - 1-to-1 `textSlots` mapping (clear all original text/logos completely; place exact new headline/subhead/micro copy into the inherited layout slots).
2. **Forbidden-Object Leak Guard**: Put the winner's original objects, brands, and labels (`rawObject`) into a post-generation QA checklist (`forbiddenFromRef`) to verify zero leakage — **NEVER dump original object nouns into negative prompts where they distort lighting or composition**.

---

## 3. Reverse Image Search & Mood Remix (When User Shares an Image)

1. **Direct Lineage Match**: Call `search_by_image` with `image_url` or `image_base64` (`<=512px` JPEG/WebP) and `limit: 6`.
2. **Keep Structure, Shift Mood**: Blend image + text via `q`, `neg_query`, `tone`, `hue`, `category`, and `mix_alpha`:
   - `mix_alpha: 0.75–0.85`: preserve composition & craft closely, gently nudge color/lighting.
   - `mix_alpha: 0.55–0.70`: keep layout tension while pivoting into a new atmosphere (e.g. bright Swiss poster -> `q: "dark metallic tech keynote"`, `tone: "dark"`).
3. **Branch Deeper**: Call `find_similar_design(seed_id, query, mix_alpha, tone)` on any 80%-right candidate, then call `get_design_dna` on the single winner and execute Block 3.

---

Want the infinite visual canvas, automatic 2×3 contact-sheet director, personal asset library blending, one-click image editing, plus full web/slides/design-system creation? Get **DesignPod** at https://designpod.cc.
