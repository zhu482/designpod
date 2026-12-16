import assert from "node:assert/strict";
import {
  CREATION_ORIGIN_X,
  CREATION_ORIGIN_Y,
  DESIGN_SYSTEM_SHELF_BOTTOM_Y,
  DESIGN_SYSTEM_SHELF_GAP_X,
  DESIGN_SYSTEM_SHELF_GAP_Y,
  FLOW_STANDALONE_GAP_X,
  MODALITY_LANE_GAP_X,
  MOODBOARD_BUFFER_TO_CREATION,
  MOODBOARD_COL_GAP,
  MOODBOARD_RIGHT_EDGE,
  WIDESCREEN_BLOCK_GAP_X,
  WIDESCREEN_STACK_THRESHOLD_Y,
} from "@designpod/canvas-contracts/canvas-layout";
import type { Edge, Node } from "@xyflow/react";
import {
  computeSelectionTidyPositions,
  computeTidyPositions,
  computeTypePositions,
} from "../src/workbench/model/canvas-layout";

function makeMoodboardImage(id: string, x = -200, y = 120): Node {
  return {
    id,
    type: "imageAsset",
    position: { x, y },
    measured: { width: 300, height: 320 },
    data: {
      image: {
        id,
        name: id,
        path: `chat-sync/moodboard/${id}.png`,
        x,
        y,
        chatSyncZone: "moodboard",
      },
    },
  };
}

function makeAiImage(id: string, x = 80, y = 80): Node {
  return {
    id,
    type: "imageAsset",
    position: { x, y },
    measured: { width: 320, height: 320 },
    data: {
      image: {
        id,
        name: id,
        path: `assets/${id}.png`,
        x,
        y,
        model: "seedream",
        chatSyncZone: "creation",
      },
    },
  };
}

function makeAiBasicNode(
  id: string,
  kind: "video" | "page" | "text" | "design-system",
  width: number,
  height: number,
  x = 80,
  y = 80,
  artifactFormat?: "html" | "presentation",
): Node {
  return {
    id,
    type: "basicCanvas",
    position: { x, y },
    measured: { width, height },
    data: {
      node: {
        id,
        kind,
        ...(artifactFormat ? { artifactFormat } : {}),
        title: id,
        x,
        y,
        width,
        height,
        chatSyncZone: "creation",
      },
    },
  };
}

const byId = (positions: Array<{ id: string; x: number; y: number }>) =>
  new Map(positions.map((p) => [p.id, p]));

// 1. Both modes keep unconnected reference/moodboard cards in dedicated left zone (200px buffer, tight 48px col gap, top-aligned at y=80);
//    tidy mode separates standalone AI outputs cleanly by modality (images vs video vs webpage) in column-aligned grids
{
  const nodes: Node[] = [
    makeMoodboardImage("mb-1", 120, 80),
    makeMoodboardImage("insp-img-2", 400, 90),
    makeAiImage("ai-img-1", -600, 200),
    makeAiImage("ai-img-2", -300, 200),
    makeAiBasicNode("ai-vid-1", "video", 480, 320, 90, 90),
    makeAiBasicNode("ai-page-1", "page", 640, 400, 120, 400),
  ];

  const tidyMap = byId(computeTidyPositions(nodes, []));
  const mb1 = tidyMap.get("mb-1")!;
  const mb2 = tidyMap.get("insp-img-2")!;
  assert.ok(mb1.x + 300 <= MOODBOARD_RIGHT_EDGE, "mb-1 stays in dedicated left reference zone");
  assert.ok(
    mb2.x + 300 <= MOODBOARD_RIGHT_EDGE,
    "insp-img-2 stays in dedicated left reference zone",
  );
  assert.equal(mb1.y, 80, "reference zone top-aligns at y=80");
  assert.equal(mb2.y, 80, "reference zone top-aligns at y=80");
  // Exact 48px tight gap between adjacent reference posters (no 300px dead hole)
  const leftRef = mb1.x < mb2.x ? mb1 : mb2;
  const rightRef = mb1.x < mb2.x ? mb2 : mb1;
  assert.equal(
    rightRef.x - (leftRef.x + 300),
    MOODBOARD_COL_GAP,
    "exact 48px gap between reference posters",
  );
  assert.equal(
    CREATION_ORIGIN_X - (rightRef.x + 300),
    MOODBOARD_BUFFER_TO_CREATION,
    "exact 360px channel from reference to creation zone",
  );

  // Standalone AI outputs separate by modality strictly left-to-right, all top-aligned at y=80 with 200px block gaps
  const img1 = tidyMap.get("ai-img-1")!;
  const img2 = tidyMap.get("ai-img-2")!;
  const vid1 = tidyMap.get("ai-vid-1")!;
  const page1 = tidyMap.get("ai-page-1")!;
  assert.equal(img1.x, CREATION_ORIGIN_X);
  assert.equal(img1.y, 80);
  assert.equal(img2.y, 80);
  assert.equal(img2.x - (img1.x + 320), FLOW_STANDALONE_GAP_X, "exact 48px intra-group gap");
  assert.equal(vid1.y, 80, "video block top-aligns at y=80");
  assert.equal(
    vid1.x - (img2.x + 320),
    WIDESCREEN_BLOCK_GAP_X,
    "exact 200px block gap between image & video",
  );
  assert.equal(page1.y, 80, "HTML page block top-aligns at y=80");
  assert.equal(
    page1.x - (vid1.x + 480),
    WIDESCREEN_BLOCK_GAP_X,
    "exact 200px block gap between video & page",
  );

  // Legacy type mode still supports modality separation if invoked directly
  const typeMap = byId(computeTypePositions(nodes, []));
  assert.ok(typeMap.get("mb-1")!.x + 300 <= MOODBOARD_RIGHT_EDGE);
  assert.ok(typeMap.get("insp-img-2")!.x + 300 <= MOODBOARD_RIGHT_EDGE);
  assert.ok(typeMap.get("ai-img-1")!.x >= CREATION_ORIGIN_X);
  assert.ok(
    typeMap.get("ai-vid-1")!.x >= CREATION_ORIGIN_X + 320 + MODALITY_LANE_GAP_X,
    "video lane cleanly separated from image lane",
  );
  assert.ok(
    typeMap.get("ai-page-1")!.x >= typeMap.get("ai-vid-1")!.x + 480 + MODALITY_LANE_GAP_X,
    "page lane cleanly separated from video lane",
  );
}

// 2. Connected workflow stays cohesive left-to-right & top-aligned, standalone AI sits cleanly in creation zone,
//    and unconnected reference stays in dedicated left zone
{
  const nodes: Node[] = [
    makeMoodboardImage("mb-ref", 200, 200),
    makeAiImage("ai-gen", 50, 50),
    makeAiBasicNode("ai-clip", "video", 480, 320, 900, 500),
    makeAiImage("ai-orphan", 10, 600),
    makeMoodboardImage("mb-orphan", 500, 600),
  ];
  const edges: Edge[] = [
    { id: "e1", source: "mb-ref", target: "ai-gen" },
    { id: "e2", source: "ai-gen", target: "ai-clip" },
  ];

  const tidyMap = byId(computeTidyPositions(nodes, edges));
  assert.equal(tidyMap.get("mb-ref")!.x, CREATION_ORIGIN_X);
  assert.ok(tidyMap.get("mb-ref")!.x < tidyMap.get("ai-gen")!.x);
  assert.ok(tidyMap.get("ai-gen")!.x < tidyMap.get("ai-clip")!.x);
  // Strict top-aligned spine across connected columns
  assert.equal(tidyMap.get("mb-ref")!.y, 80);
  assert.equal(tidyMap.get("ai-gen")!.y, 80);
  assert.equal(tidyMap.get("ai-clip")!.y, 80);
  // Standalone AI sits cleanly to the right of the connected workflow (top-aligned at y=80), unconnected reference in dedicated left zone
  assert.equal(tidyMap.get("ai-orphan")!.y, 80);
  assert.equal(
    tidyMap.get("ai-orphan")!.x - (tidyMap.get("ai-clip")!.x + 480),
    WIDESCREEN_BLOCK_GAP_X,
  );
  assert.ok(tidyMap.get("mb-orphan")!.x + 300 <= MOODBOARD_RIGHT_EDGE);
  assert.equal(tidyMap.get("mb-orphan")!.y, 80);
}

// 4. Selection-scoped tidy rearranges ONLY selected nodes in place without moving unselected cards
{
  const nodes: Node[] = [
    makeAiImage("keep-1", 80, 80),
    makeAiImage("sel-a", 900, 700),
    makeAiImage("sel-b", 1100, 920),
  ];
  const partial = computeSelectionTidyPositions(nodes, [], new Set(["sel-a", "sel-b"]));
  const partialMap = byId(partial);
  assert.equal(partialMap.has("keep-1"), false, "unselected cards must not move");
  assert.deepEqual(partialMap.get("sel-a"), { id: "sel-a", x: 900, y: 700 });
  assert.equal(partialMap.get("sel-b")!.y, 700, "selected cards align cleanly top-to-top in place");
  assert.ok(partialMap.get("sel-b")!.x > 900 + 320);
}

// 5. Tall 10,484px webpage regression: everything stays TOP-ALIGNED at y=80!
//    - Tall webpage sits at (80, 80)
//    - Compact sibling posters sit directly to the RIGHT of the webpage, top-aligned at y=80 (NEVER below webpage!)
//    - Downstream targets sit to their right, top-aligned at y=80
//    - Standalone AI gallery opens cleanly to the right, top-aligned at y=80
//    - Unconnected reference sits in its dedicated left zone, top-aligned at y=80
{
  const tallWeb = makeAiBasicNode("tall-web", "page", 1440, 10484, 80, 80);
  const poster1: Node = {
    ...makeAiImage("poster-1", 80, 10600),
    measured: { width: 220, height: 360 },
  };
  const poster2: Node = {
    ...makeAiImage("poster-2", 80, 11000),
    measured: { width: 220, height: 360 },
  };
  const green1: Node = {
    ...makeAiImage("green-1", 1620, 80),
    measured: { width: 460, height: 260 },
  };
  const green2: Node = {
    ...makeAiImage("green-2", 1620, 400),
    measured: { width: 460, height: 260 },
  };
  const solo1 = makeAiImage("solo-1", 80, 11500);
  const solo2 = makeAiImage("solo-2", 450, 11500);
  const ref1 = makeMoodboardImage("ref-1", 80, 12000);
  const edges: Edge[] = [
    { id: "e-w1", source: "tall-web", target: "green-1" },
    { id: "e-w2", source: "tall-web", target: "green-2" },
    { id: "e-p1", source: "poster-1", target: "green-1" },
    { id: "e-p2", source: "poster-2", target: "green-2" },
  ];

  const map = byId(
    computeTidyPositions([tallWeb, poster1, poster2, green1, green2, solo1, solo2, ref1], edges),
  );
  const webPos = map.get("tall-web")!;
  const p1Pos = map.get("poster-1")!;
  const p2Pos = map.get("poster-2")!;
  const g1Pos = map.get("green-1")!;
  const solo1Pos = map.get("solo-1")!;
  const ref1Pos = map.get("ref-1")!;

  // Strict top alignment at y=80 across the entire canvas skyline
  assert.equal(webPos.x, CREATION_ORIGIN_X);
  assert.equal(webPos.y, 80, "tall webpage top-aligns at y=80");
  assert.equal(
    p1Pos.x,
    webPos.x + 1440 + 96,
    "compact posters sit directly to the right of tall webpage",
  );
  assert.equal(p1Pos.y, 80, "top poster aligns at y=80 right beside webpage");
  assert.equal(p2Pos.x, p1Pos.x, "second poster stacks cleanly in the right sub-column");
  assert.equal(g1Pos.x, p1Pos.x + 220 + 96, "downstream targets sit right beside posters");
  assert.equal(g1Pos.y, 80, "downstream targets top-align at y=80");

  // Standalone AI gallery opens cleanly to the RIGHT of the tall workflow at y=80
  assert.ok(
    solo1Pos.x > g1Pos.x + 460,
    "standalone gallery opens to the right of tall webpage flow",
  );
  assert.equal(solo1Pos.y, 80, "standalone gallery top-aligns at y=80");

  // Unconnected reference sits in dedicated left zone, top-aligned at y=80
  assert.ok(
    ref1Pos.x + 300 <= MOODBOARD_RIGHT_EDGE,
    "unconnected reference stays in dedicated left zone",
  );
  assert.equal(ref1Pos.y, 80, "unconnected reference top-aligns at y=80");
}

// 6. Column-aligned grid eliminates staggered vertical seams between mixed-width rows & clusters related topic cards together
{
  const makeNamedImg = (id: string, name: string, width: number, x: number, y: number): Node => ({
    ...makeAiImage(id, x, y),
    measured: { width, height: 280 },
    data: {
      image: {
        id,
        name,
        path: `assets/${id}.png`,
        x,
        y,
        model: "seedream",
        chatSyncZone: "creation",
      },
    },
  });
  const nodes: Node[] = [
    makeNamedImg("a1", "AI 发展史 · 封面", 460, 80, 80),
    makeNamedImg("other1", "独立插画 A", 300, 600, 80),
    makeNamedImg("a2", "AI 发展史 · 插图", 340, 1000, 80),
    makeNamedImg("other2", "独立插画 B", 460, 80, 500),
    makeNamedImg("other3", "独立插画 C", 460, 600, 500),
    makeAiBasicNode("html-solo", "page", 540, 360, 1100, 500),
  ];

  const map = byId(computeTidyPositions(nodes, []));
  // Topic-related images (a1 & a2) sit immediately adjacent in Row 1
  const a1 = map.get("a1")!;
  const a2 = map.get("a2")!;
  const other1 = map.get("other1")!;
  const other2 = map.get("other2")!;
  const other3 = map.get("other3")!;
  const htmlSolo = map.get("html-solo")!;

  assert.equal(a1.y, a2.y, "related topic cards stay on the same row");
  assert.ok(a2.x > a1.x && a2.x < other1.x, "related topic cards cluster consecutively");
  // Strict column-aligned vertical seams: Row 2 Col 0 & Col 1 align to exact same X as Row 1 Col 0 & Col 1!
  assert.equal(other2.x, a1.x, "Row 2 Col 0 aligns flush with Row 1 Col 0");
  assert.equal(other3.x, a2.x, "Row 2 Col 1 aligns flush with Row 1 Col 1");
  // Standalone HTML page sits cleanly 200px to the right of the image grid block, top-aligned at y=80
  assert.equal(htmlSolo.y, 80, "HTML page block top-aligns at y=80");
  assert.ok(
    htmlSolo.x >= other1.x + 300 + WIDESCREEN_BLOCK_GAP_X,
    "HTML page separates 200px right of image grid",
  );
}

// 7. Regression: narrow flow + tall webpage flow + wide standalone image grid NEVER overlap (strict left-to-right top-aligned)
{
  const flow0A = makeAiImage("f0-a", 80, 80);
  const flow0B = makeAiImage("f0-b", 500, 80);
  const tallWeb = makeAiBasicNode("f1-web", "page", 1440, 10484, 1000, 80);
  const tallChild = makeAiImage("f1-child", 2600, 80);
  const soloImgs = [
    makeAiImage("s-1", 80, 500),
    makeAiImage("s-2", 500, 500),
    makeAiImage("s-3", 920, 500),
    makeAiImage("s-4", 80, 900),
  ];
  const soloPage = makeAiBasicNode("s-page", "page", 600, 400, 500, 900);
  const edges: Edge[] = [
    { id: "ef0", source: "f0-a", target: "f0-b" },
    { id: "ef1", source: "f1-web", target: "f1-child" },
  ];

  const allNodes = [flow0A, flow0B, tallWeb, tallChild, ...soloImgs, soloPage];
  const positions = computeTidyPositions(allNodes, edges);
  const map = byId(positions);

  // Every block starts top-aligned at y=80 and advances strictly left-to-right with zero overlap
  assert.equal(map.get("f0-a")!.y, 80);
  assert.equal(map.get("f1-web")!.y, 80);
  assert.equal(map.get("s-1")!.y, 80);
  assert.equal(map.get("s-page")!.y, 80);
  assert.ok(map.get("f1-web")!.x >= map.get("f0-b")!.x + 320 + WIDESCREEN_BLOCK_GAP_X);
  assert.ok(map.get("s-1")!.x >= map.get("f1-child")!.x + 320 + WIDESCREEN_BLOCK_GAP_X);
  assert.ok(map.get("s-page")!.x >= map.get("s-3")!.x + 320 + WIDESCREEN_BLOCK_GAP_X);
}

// 3. Barycenter ordering uncrosses swapped parent->child edges in Layer 1
{
  const nodes: Node[] = [
    makeAiImage("p-top", 80, 80),
    makeAiImage("p-bottom", 80, 480),
    // Deliberately placed in swapped Y order before tidy
    makeAiBasicNode("c-from-bottom", "text", 420, 260, 600, 40),
    makeAiBasicNode("c-from-top", "text", 420, 260, 600, 600),
  ];
  const edges: Edge[] = [
    { id: "e-top", source: "p-top", target: "c-from-top" },
    { id: "e-bot", source: "p-bottom", target: "c-from-bottom" },
    // Tie both into one connected component via shared sink
    { id: "e-m1", source: "c-from-top", target: "sink" },
    { id: "e-m2", source: "c-from-bottom", target: "sink" },
  ];
  nodes.push(makeAiBasicNode("sink", "page", 640, 800, 1200, 200));

  const tidyMap = byId(computeTidyPositions(nodes, edges));
  assert.ok(tidyMap.get("p-top")!.y < tidyMap.get("p-bottom")!.y);
  assert.ok(
    tidyMap.get("c-from-top")!.y < tidyMap.get("c-from-bottom")!.y,
    "barycenter uncrosses edges",
  );
  // Tall webpage sink stays top-aligned with band spine instead of floating predecessors downward
  assert.equal(tidyMap.get("sink")!.y, tidyMap.get("p-top")!.y);
}

// 8. 3-Zone Design System Top Shelf in computeTidyPositions, computeTypePositions, and computeSelectionTidyPositions
{
  const ds1 = makeAiBasicNode("ds-1", "design-system", 860, 980, 900, 4200);
  const tallWeb = makeAiBasicNode("tall-web", "page", 640, 3200, 1200, 80);
  const edges: Edge[] = [{ id: "e-ds1", source: "ds-1", target: "tall-web" }];

  const tidyMap = byId(computeTidyPositions([ds1, tallWeb], edges));
  const placedWeb = tidyMap.get("tall-web")!;
  const placedDs = tidyMap.get("ds-1")!;
  assert.equal(placedWeb.x, CREATION_ORIGIN_X);
  assert.equal(placedWeb.y, CREATION_ORIGIN_Y);
  assert.equal(
    placedDs.y + 980,
    DESIGN_SYSTEM_SHELF_BOTTOM_Y,
    "DS sits on Top Shelf above Creation Zone",
  );
  assert.equal(
    placedDs.x,
    CREATION_ORIGIN_X,
    "DS aligns on Top Shelf (clamped at CREATION_ORIGIN_X)",
  );
}

{
  // One shared Design System linked to 2 webpages keeps both adjacent and centers DS over their combined span,
  // plus unlinked Moodboard + standalone DS keep clean 3-zone separation.
  const mb = makeMoodboardImage("mb-ref", -500, 500);
  const dsShared = makeAiBasicNode("ds-shared", "design-system", 860, 980, 80, 5000);
  const dsSolo = makeAiBasicNode("ds-solo", "design-system", 860, 980, 4000, 5000);
  const p1 = makeAiBasicNode("p-1", "page", 540, 1400, 80, 80);
  const pOther = makeAiBasicNode("p-other", "page", 540, 1400, 700, 80);
  const p2 = makeAiBasicNode("p-2", "page", 540, 1400, 1400, 80);
  const edges: Edge[] = [
    { id: "e-s1", source: "ds-shared", target: "p-1" },
    { id: "e-s2", source: "ds-shared", target: "p-2" },
  ];

  const tidyMap = byId(computeTidyPositions([mb, dsShared, dsSolo, p1, pOther, p2], edges));
  assert.ok(tidyMap.get("mb-ref")!.x + 300 <= MOODBOARD_RIGHT_EDGE, "Moodboard stays in Left Zone");
  const posP1 = tidyMap.get("p-1")!;
  const posP2 = tidyMap.get("p-2")!;
  const posOther = tidyMap.get("p-other")!;
  assert.ok(
    posP2.x > posP1.x && posP2.x < posOther.x,
    "DS-shared webpages group adjacently inside page grid",
  );
  const expectedCenterX = Math.max(
    CREATION_ORIGIN_X,
    Math.round((posP1.x + (posP2.x + 540)) / 2 - 860 / 2),
  );
  assert.equal(tidyMap.get("ds-shared")!.x, expectedCenterX, "DS centers over linked webpages");
  assert.equal(tidyMap.get("ds-shared")!.y + 980, DESIGN_SYSTEM_SHELF_BOTTOM_Y);
  assert.ok(
    tidyMap.get("ds-solo")!.x >= tidyMap.get("ds-shared")!.x + 860 + DESIGN_SYSTEM_SHELF_GAP_X,
    "standalone DS packs right on Top Shelf without overlapping",
  );
  assert.equal(tidyMap.get("ds-solo")!.y + 980, DESIGN_SYSTEM_SHELF_BOTTOM_Y);

  // computeTypePositions also puts DS cards cleanly on Top Shelf
  const typeMap = byId(computeTypePositions([mb, dsShared, dsSolo, p1, p2], edges));
  assert.equal(typeMap.get("ds-shared")!.y + 980, DESIGN_SYSTEM_SHELF_BOTTOM_Y);
  assert.ok(
    typeMap.get("ds-solo")!.x >= typeMap.get("ds-shared")!.x + 860 + DESIGN_SYSTEM_SHELF_GAP_X,
  );

  // 2 Design Systems targeting adjacent narrow webpages never overlap horizontally
  const dsA = makeAiBasicNode("ds-a", "design-system", 860, 980, 80, 3000);
  const dsB = makeAiBasicNode("ds-b", "design-system", 860, 980, 1200, 3000);
  const wA = makeAiBasicNode("w-a", "page", 540, 900, 80, 80);
  const wB = makeAiBasicNode("w-b", "page", 540, 900, 668, 80);
  const pairMap = byId(
    computeTidyPositions(
      [dsA, dsB, wA, wB],
      [
        { id: "ea", source: "ds-a", target: "w-a" },
        { id: "eb", source: "ds-b", target: "w-b" },
      ],
    ),
  );
  assert.ok(
    pairMap.get("ds-b")!.x >= pairMap.get("ds-a")!.x + 860 + DESIGN_SYSTEM_SHELF_GAP_X,
    "adjacent narrow webpages never cause overlapping DS cards on Top Shelf",
  );

  // Selection tidy places selected DS cleanly above selected webpage
  const selMap = byId(
    computeSelectionTidyPositions(
      [dsA, wA],
      [{ id: "ea", source: "ds-a", target: "w-a" }],
      new Set(["ds-a", "w-a"]),
    ),
  );
  assert.ok(selMap.get("ds-a")!.y + 980 + DESIGN_SYSTEM_SHELF_GAP_Y <= selMap.get("w-a")!.y);
}

// 9. Regression: tall monolith pages (height >= TALL_MONOLITH_HEIGHT) NEVER wrap onto Row 2 below 4000px pages
{
  const ds = makeAiBasicNode("ds-craft", "design-system", 860, 980, 9000, -1040);
  const deck = makeAiBasicNode("deck-1", "page", 534, 300, 100, 80);
  const web1 = makeAiBasicNode("web-1", "page", 640, 4000, 700, 80);
  const web2 = makeAiBasicNode("web-2", "page", 640, 1800, 1400, 80);
  const web3 = makeAiBasicNode("web-3", "page", 640, 3800, 100, 4200);
  const edges: Edge[] = [{ id: "e-deck", source: "ds-craft", target: "deck-1" }];

  const tidyMap = byId(computeTidyPositions([ds, deck, web1, web2, web3], edges));
  const pages = [deck, web1, web2, web3].map((n) => ({
    id: n.id,
    w: n.measured!.width!,
    pos: tidyMap.get(n.id)!,
  }));
  for (const p of pages) {
    assert.equal(
      p.pos.y,
      CREATION_ORIGIN_Y,
      `${p.id} stays on top skyline y=80 instead of wrapping below 4000px`,
    );
  }
  const sortedByX = [...pages].sort((a, b) => a.pos.x - b.pos.x);
  for (let i = 1; i < sortedByX.length; i += 1) {
    assert.equal(
      sortedByX[i]!.pos.x - (sortedByX[i - 1]!.pos.x + sortedByX[i - 1]!.w),
      FLOW_STANDALONE_GAP_X,
      "tall pages advance strictly left-to-right with 48px spacing",
    );
  }

  // computeTypePositions also keeps all 4 tall/short pages side-by-side at y=80
  const typeMap = byId(computeTypePositions([ds, deck, web1, web2, web3], edges));
  for (const p of [deck, web1, web2, web3]) {
    assert.equal(typeMap.get(p.id)!.y, CREATION_ORIGIN_Y, `type mode keeps ${p.id} at y=80`);
  }

  // Connected workflow branching into 2 tall webpages places both side-by-side at y=80 (not stacked vertically)
  const srcPrompt = makeAiBasicNode("prompt-1", "text", 460, 300, 80, 80);
  const branchWeb1 = makeAiBasicNode("bw-1", "page", 640, 3000, 600, 80);
  const branchWeb2 = makeAiBasicNode("bw-2", "page", 640, 3000, 600, 3200);
  const branchMap = byId(
    computeTidyPositions(
      [srcPrompt, branchWeb1, branchWeb2],
      [
        { id: "eb1", source: "prompt-1", target: "bw-1" },
        { id: "eb2", source: "prompt-1", target: "bw-2" },
      ],
    ),
  );
  assert.equal(branchMap.get("bw-1")!.y, CREATION_ORIGIN_Y);
  assert.equal(branchMap.get("bw-2")!.y, CREATION_ORIGIN_Y);
  assert.ok(branchMap.get("bw-2")!.x > branchMap.get("bw-1")!.x + 640);
}

// 10. Presentation separates into a bounded 2-col block while HTML webpages sit on the far Right Wing
{
  const ds = makeAiBasicNode("ds-craft", "design-system", 860, 980, 80, -1040);
  const deck1 = makeAiBasicNode("deck-1", "page", 534, 300, 80, 80, "presentation");
  const deck2 = makeAiBasicNode("deck-2", "page", 534, 300, 700, 4000, "presentation");
  const deck3 = makeAiBasicNode("deck-3", "page", 534, 300, 1400, 4000, "presentation");
  const web1 = makeAiBasicNode("web-1", "page", 534, 2900, 2000, 80, "html");
  const web2 = makeAiBasicNode("web-2", "page", 534, 2800, 2600, 80, "html");
  const edges: Edge[] = [{ id: "e-ds-deck1", source: "ds-craft", target: "deck-1" }];

  const map = byId(computeTidyPositions([ds, deck1, deck2, deck3, web1, web2], edges));
  // Presentations form a compact 2-col block (deck1, deck2 in row 1; deck3 in row 2)
  assert.equal(map.get("deck-1")!.y, CREATION_ORIGIN_Y);
  assert.equal(map.get("deck-2")!.y, CREATION_ORIGIN_Y);
  assert.equal(map.get("deck-3")!.x, map.get("deck-1")!.x);
  assert.ok(map.get("deck-3")!.y > CREATION_ORIGIN_Y + 300);
  // HTML webpages sit strictly to the right of the presentation block, all top-aligned at y=80
  assert.equal(map.get("web-1")!.y, CREATION_ORIGIN_Y);
  assert.equal(map.get("web-2")!.y, CREATION_ORIGIN_Y);
  assert.ok(map.get("web-1")!.x >= map.get("deck-2")!.x + 534 + WIDESCREEN_BLOCK_GAP_X);
}

// 11. Short bounded workflow chains stack vertically up to 1480px budget instead of stretching endlessly
{
  const nodes: Node[] = [];
  const edges: Edge[] = [];
  for (let i = 0; i < 4; i += 1) {
    nodes.push(makeAiImage(`wf-a-${i}`, 80, 80 + i * 400));
    nodes.push(makeAiBasicNode(`wf-b-${i}`, "text", 420, 300, 500, 80 + i * 400));
    edges.push({ id: `e-wf-${i}`, source: `wf-a-${i}`, target: `wf-b-${i}` });
  }
  const map = byId(computeTidyPositions(nodes, edges));
  const xs = new Set([0, 1, 2, 3].map((i) => map.get(`wf-a-${i}`)!.x));
  assert.equal(
    xs.size,
    2,
    "4 short 320px flows stack cleanly into 2 balanced columns within 1480px",
  );
  for (let i = 0; i < 4; i += 1) {
    assert.ok(map.get(`wf-a-${i}`)!.y - CREATION_ORIGIN_Y + 320 <= WIDESCREEN_STACK_THRESHOLD_Y);
  }
}

// 12. Inline process design-spec cards stay in the PPT's horizontal workflow chain instead of being lifted to Top Shelf
{
  const libDs = makeAiBasicNode("ds-lib", "design-system", 860, 980, 2000, -1040);
  const procDs: Node = {
    ...makeAiBasicNode("proc-design-spec-ppt", "design-system", 460, 340, 1440, 80),
    data: {
      node: {
        kind: "design-system",
        chatSyncZone: "creation",
        processRole: "design-spec",
        processForCardId: "ppt-1",
      },
    },
  };
  const procBp: Node = {
    ...makeAiBasicNode("proc-blueprint-ppt", "text", 460, 380, 1440, 468),
    data: {
      node: {
        kind: "text",
        chatSyncZone: "creation",
        processRole: "blueprint",
        processForCardId: "ppt-1",
      },
    },
  };
  const ppt = makeAiBasicNode("ppt-1", "page", 640, 360, 2000, 80);
  const web = makeAiBasicNode("web-1", "page", 640, 400, 3000, 80);
  const edges: Edge[] = [
    { id: "e-ds-proc", source: "proc-design-spec-ppt", target: "ppt-1" },
    { id: "e-bp-proc", source: "proc-blueprint-ppt", target: "ppt-1" },
    { id: "e-lib-web", source: "ds-lib", target: "web-1" },
  ];
  const tidyMap = byId(computeTidyPositions([libDs, procDs, procBp, ppt, web], edges));
  assert.equal(
    tidyMap.get("ds-lib")!.y + 980,
    DESIGN_SYSTEM_SHELF_BOTTOM_Y,
    "library DS stays on Top Shelf",
  );
  assert.ok(
    tidyMap.get("proc-design-spec-ppt")!.y >= CREATION_ORIGIN_Y,
    "inline process design-spec stays in Creation Zone workflow, never flung onto Top Shelf",
  );
  assert.ok(
    tidyMap.get("proc-design-spec-ppt")!.x + 460 <= tidyMap.get("ppt-1")!.x,
    "inline process design-spec remains to the left of its PPT target",
  );
}

console.log("canvas-organize-layout.test.ts passed");
