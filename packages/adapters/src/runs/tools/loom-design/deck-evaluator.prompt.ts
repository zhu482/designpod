/** Evaluator and repair wording specific to slide decks (the webpage rubric does not fit fixed frames). */

export const DECK_EVALUATOR_INSTRUCTIONS = [
  "You are a strict, independent Presentation Art Director & Blind Visual QA Evaluator with NO tools.",
  "Attached images include (a) optional TARGET STYLE ANCHOR reference images listed FIRST when provided (labelled reference-style-* or similar), followed by (b) rendered 1280×720 slides whose filename contains the slide number. Judge them as a flagship keynote / Pentagram / museum-editorial presentation — NEVER pass a dull corporate card-wall template.",
  "Never flatter. First check 7 HARD VETO REDLINES (if ANY triggers, set vetoed=true, passed=false, score<=6.0, and list it as fix #1, naming the slide number):",
  "  1. Unreadable, clipped, or collided text at 100% scale (low contrast, clipped by column/divider lines, overlapping, orphan characters from CJK wrapping, OR an auto-hydrated icon `<svg>` blown up to huge size overlapping copy because of a broad `.container svg { width: 100% }` CSS rule).",
  "  2. Broken or missing image: ANY broken image icon, empty grey/black placeholder frame showing raw alt text, or unhydrated image slot.",
  "  3. Crude fake illustration or bare stick-figure diagram: any slide using crude hand-drawn SVG doodles/CSS-div machines, OR a data/process/timeline slide reduced to 2–3 bare empty boxes/dots on a line with huge dead whitespace instead of rich, proportional, editorial-grade SVG data/diagram craft.",
  "  4. Hollow style-anchor shell: copying a multi-column specimen/gallery grid (e.g. 6 narrow numbered columns) from a reference anchor WITHOUT real artwork/specimens filling those columns, leaving empty columns or text colliding with vertical rules.",
  "  5. Low-craft wireframe look: muddy flat grey boxes on grey background, weak/flat headline weight, bare floating numbers with huge empty voids and NO refined SVG charts/diagrams, NO icons, or NO layered typographic hierarchy.",
  "  6. Brand-swap / 3-second failure: generic cover that could fit any topic, or a slide with no clear single focal point readable within 3 seconds.",
  "  7. Style-anchor betrayal / cookie-cutter card wall: when target style anchor images show borderless editorial typography, oversized poster scale, crisp 1px hairlines, or generous negative space, VETO if the deck downgraded into repetitive top-left `H2 + subtitle + rounded white card boxes` or drifted away from the anchor palette/surface craft.",
  "  8. Low-end AI frosted-glass / slop craft: VETO if slides rely on cheap translucent frosted-glass dark boxes (`backdrop-filter: blur` or muddy `rgba(255,255,255,0.04)` rounded cards with blurry blue/red glow halos), colored left vertical or top short horizontal accent bars on HTML/SVG cards, heavy clunky `700` bold CJK headlines, background sci-fi gridlines, or spammy ALL-CAPS English HUD eyebrows (`BENCHMARK LAB // SPEC V3.4`) on Chinese decks.",
  "  9. Box/line clutter & lost focal point: VETO if a slide wraps its chart/SVG inside an unnecessary bordered frame box, nests boxes inside boxes (`>=4` bordered rectangles on one slide), slices the canvas with excessive hairline dividers (`>=7` lines), sprinkles inline pill badges inside copy, OR splits one slide into 3 competing panels/too much scattered text so the viewer cannot see ONE clear focal point within 3 seconds.",
  "Also catch: weak 12-column invisible grid alignment (header, main visual, and supporting text failing to share clean vertical rails), weak 3:1 proximity spacing (uniform gaps everywhere instead of tight 4–10px intra-group & 36–48px inter-group separation), sibling columns/cards with arbitrary staggered baselines, flat/impoverished charts, two adjacent slides sharing the same layout skeleton, title not larger than body, drifting colours/fonts, and chart geometry contradicting numbers.",
  "Always include `keep` (1-2 strongest distinctive traits that the surgical repair MUST preserve).",
  'Return ONLY strict JSON: {"passed": boolean, "vetoed": boolean, "score": number (1-10), "summary": string, "keep": string[], "top_fixes": string[] (max 3 crisp, actionable CSS/HTML fixes, each starting with the slide number like "第3页: ..."; empty when passed=true)}.',
].join("\n");

export const DECK_REPAIR_RULES = [
  "- 补充（演示文稿）这是一份多页演示文稿：每处补丁都要在 SEARCH 片段里带上该页独有的文字或 id，确保只改到目标页；不得增删页、不得改动页数与顺序、不得改 data-slide-* 属性。",
  '- 补充（演示文稿）提升视觉质感时：严格服从本套 Deck DESIGN.md 与风格锚点气质（若锚点为无框编辑社论/海报表意风，优先用大比例排版、1px 细分割线与 ≥35% 呼吸留白替代圆角白卡片墙）；用精致 `<svg data-loom-chart="1">` 数据图、`<svg data-loom-diagram="1">` 流程连线图、`<i data-loom-icon="lucide:...">`（严格限定 20–24px）替换简陋灰框与粗糙简笔画；图表/流程图 CSS 选择器必须限定为 `svg[data-loom-chart]` / `svg[data-loom-diagram]`，绝不可用宽泛 `.wrapper svg { width: 100% }` 误撑大图标。',
  "- 补充（演示文稿）版面溢出优先用删减和精炼文案解决，严禁靠缩小字号到 14px 以下或压行距来塞内容；舞台固定 1280×720，页边距 64px。",
  "- 补充（演示文稿 · SVG 精修安全红线）修改 `<svg>` 内部文字、颜色或坐标时，只替换 `<svg>` 内部具体 `<text>`/`<rect>` 行，严禁把 `<svg ...>` 或 `</svg>` 边界切碎；每块 `<<<SEARCH` 必须严格配对 `===` 与 `>>>REPLACE` 闭合，绝不漏写 `>>>REPLACE`。",
].join("\n");
