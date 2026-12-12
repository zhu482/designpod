import {
  CANVAS_GAP_Y,
  computeCreationZonePlacement,
  extractCanvasObstacleBoxes,
  MOODBOARD_COL_GAP,
  WIDESCREEN_BLOCK_GAP_X,
} from "@designpod/canvas-contracts/canvas-layout";
import type { ThreadMessage } from "@designpod/contracts";
import { describe, expect, it } from "vitest";
import type { ExistingCanvasImageLike } from "./chat-canvas-sync-layout";
import {
  chatFileCardId,
  chatImageCardId,
  classifyChatFileSyncKind,
  collectSyncableChatItems,
  computeCreationZonePosition,
  computeMoodboardPosition,
  estimateImageDisplaySize,
  MOODBOARD_BUFFER_TO_CREATION,
  MOODBOARD_ORIGIN_Y,
  MOODBOARD_RIGHT_EDGE,
} from "./chat-canvas-sync-layout";
import { extractMarkdownFromBytes, parseDelimitedTableData } from "./chat-file-parser";

function makeMessage(
  partial: Partial<ThreadMessage> & Pick<ThreadMessage, "id" | "role" | "blocks">,
): ThreadMessage {
  return {
    threadId: "t-1",
    seq: 1,
    createdAt: "2026-12-02T00:00:00Z",
    ...partial,
  };
}

describe("chat-canvas-sync-layout", () => {
  it("packs moodboard images right-to-left in 3 columns with >=420px separation from creation zone", () => {
    const images: ExistingCanvasImageLike[] = [];

    const s1 = estimateImageDisplaySize(1600, 900);
    const first = computeMoodboardPosition(images, [], s1);
    images.push({
      id: "m1",
      x: first.x,
      y: first.y,
      width: s1.width,
      height: s1.height,
      chatSyncZone: "moodboard",
    });

    const s2 = estimateImageDisplaySize(900, 1600);
    const second = computeMoodboardPosition(images, [], s2);
    images.push({
      id: "m2",
      x: second.x,
      y: second.y,
      width: s2.width,
      height: s2.height,
      chatSyncZone: "moodboard",
    });

    const s3 = estimateImageDisplaySize(1024, 1024);
    const third = computeMoodboardPosition(images, [], s3);
    images.push({
      id: "m3",
      x: third.x,
      y: third.y,
      width: s3.width,
      height: s3.height,
      chatSyncZone: "moodboard",
    });

    // All three start at MOODBOARD_ORIGIN_Y filling right-to-left with tight 48px col gaps
    expect(first.y).toBe(MOODBOARD_ORIGIN_Y);
    expect(second.y).toBe(MOODBOARD_ORIGIN_Y);
    expect(third.y).toBe(MOODBOARD_ORIGIN_Y);
    expect(first.x + s1.width).toBe(MOODBOARD_RIGHT_EDGE);
    expect(80 - (first.x + s1.width)).toBe(MOODBOARD_BUFFER_TO_CREATION);
    expect(first.x - (second.x + s2.width)).toBe(MOODBOARD_COL_GAP);
    expect(second.x - (third.x + s3.width)).toBe(MOODBOARD_COL_GAP);

    // 4th image picks col 0 (16:9 image has smallest height: 260 vs 360 & 340) and right-aligns cleanly
    const s4 = estimateImageDisplaySize(800, 800);
    const fourth = computeMoodboardPosition(images, [], s4);
    expect(fourth.x + s4.width).toBe(MOODBOARD_RIGHT_EDGE);
    expect(fourth.y).toBeGreaterThan(first.y + 200);
  });

  it("ignores moodboard cards dragged into the creation area by the user", () => {
    const draggedAway: ExistingCanvasImageLike[] = [
      {
        id: "m1",
        x: 320,
        y: 200,
        naturalWidth: 800,
        naturalHeight: 600,
        chatSyncZone: "moodboard",
      },
    ];
    const pos = computeMoodboardPosition(draggedAway, [], { width: 320, height: 240 });
    expect(pos.y).toBe(MOODBOARD_ORIGIN_Y);
    expect(pos.x).toBeLessThan(MOODBOARD_RIGHT_EDGE);
  });

  it("places creation zone outputs without overlapping existing cards", () => {
    const existingNodes = [{ id: "doc-1", x: 80, y: 80, width: 420, height: 320 }];
    const pos = computeCreationZonePosition([], existingNodes, { width: 420, height: 320 });
    // Should skip column 0 (80, 80) and land at column 1
    expect(pos.x).toBeGreaterThan(80 + 420);
    expect(pos.y).toBe(80);
  });

  it("routes all user uploads (images & files) to moodboard and AI outputs to creation", () => {
    const messages: ThreadMessage[] = [
      makeMessage({
        id: "progress:live-1",
        role: "bot",
        blocks: [
          { kind: "image", artifactId: "ignored-live", name: "live.png", mimeType: "image/png" },
        ],
      }),
      makeMessage({
        id: "msg-user-1",
        role: "user",
        blocks: [
          { kind: "text", text: "帮我参考这两份素材" },
          { kind: "image", artifactId: "u-img-1", name: "ref.png", mimeType: "image/png" },
          {
            kind: "file",
            artifactId: "u-doc-1",
            name: "spec.md",
            mimeType: "text/markdown",
            size: 128,
          },
          {
            kind: "file",
            artifactId: "u-vid-1",
            name: "ref.mp4",
            mimeType: "video/mp4",
            size: 2048,
          },
        ],
      }),
      makeMessage({
        id: "msg-bot-1",
        role: "bot",
        blocks: [
          { kind: "image", artifactId: "b-img-1", name: "out.png", mimeType: "image/png" },
          {
            kind: "file",
            artifactId: "b-vid-1",
            name: "clip.mp4",
            mimeType: "video/mp4",
            size: 1024,
          },
          {
            kind: "file",
            artifactId: "b-doc-1",
            name: "brief.md",
            mimeType: "text/markdown",
            size: 256,
          },
          {
            kind: "file",
            artifactId: "b-html-1",
            name: "page.html",
            mimeType: "text/html",
            size: 512,
          },
          {
            kind: "file",
            artifactId: "b-zip-1",
            name: "bundle.zip",
            mimeType: "application/zip",
            size: 9999,
          },
        ],
      }),
    ];

    const synced = collectSyncableChatItems(messages);
    expect(synced).toEqual([
      {
        cardId: chatImageCardId("u-img-1"),
        artifactId: "u-img-1",
        kind: "image",
        name: "ref.png",
        mimeType: "image/png",
        zone: "moodboard",
        messageId: "msg-user-1",
      },
      {
        cardId: chatFileCardId("u-doc-1", "text"),
        artifactId: "u-doc-1",
        kind: "text",
        name: "spec.md",
        mimeType: "text/markdown",
        zone: "moodboard",
        messageId: "msg-user-1",
      },
      {
        cardId: chatFileCardId("u-vid-1", "video"),
        artifactId: "u-vid-1",
        kind: "video",
        name: "ref.mp4",
        mimeType: "video/mp4",
        zone: "moodboard",
        messageId: "msg-user-1",
      },
      {
        cardId: chatImageCardId("b-img-1"),
        artifactId: "b-img-1",
        kind: "image",
        name: "out.png",
        mimeType: "image/png",
        zone: "creation",
        messageId: "msg-bot-1",
      },
      {
        cardId: chatFileCardId("b-vid-1", "video"),
        artifactId: "b-vid-1",
        kind: "video",
        name: "clip.mp4",
        mimeType: "video/mp4",
        zone: "creation",
        messageId: "msg-bot-1",
      },
      {
        cardId: chatFileCardId("b-doc-1", "text"),
        artifactId: "b-doc-1",
        kind: "text",
        name: "brief.md",
        mimeType: "text/markdown",
        zone: "creation",
        messageId: "msg-bot-1",
      },
      {
        cardId: chatFileCardId("b-html-1", "page"),
        artifactId: "b-html-1",
        kind: "page",
        name: "page.html",
        mimeType: "text/html",
        zone: "creation",
        messageId: "msg-bot-1",
      },
    ]);
  });

  it("classifies full-modality file types accurately", () => {
    expect(classifyChatFileSyncKind("", "brief.docx")).toBe("text");
    expect(classifyChatFileSyncKind("application/pdf", "spec.pdf")).toBe("text");
    expect(classifyChatFileSyncKind("text/csv", "metrics.csv")).toBe("table");
    expect(classifyChatFileSyncKind("", "metrics.tsv")).toBe("table");
    expect(classifyChatFileSyncKind("image/svg+xml", "icon.svg")).toBe("image");
    expect(classifyChatFileSyncKind("audio/mpeg", "voice.mp3")).toBe("audio");
    expect(classifyChatFileSyncKind("application/json", "data.json")).toBe("text");
    expect(classifyChatFileSyncKind("", "notes.md")).toBe("text");
    expect(classifyChatFileSyncKind("video/quicktime", "demo.mov")).toBe("video");
    expect(classifyChatFileSyncKind("text/html", "preview.html")).toBe("page");
    expect(classifyChatFileSyncKind("application/zip", "bundle.zip")).toBeNull();

    const parsedTable = parseDelimitedTableData('Name,Note\nAlice,"Hello, world"\nBob,Plain\n');
    expect(parsedTable).toEqual({
      columns: ["Name", "Note"],
      rows: [
        ["Alice", "Hello, world"],
        ["Bob", "Plain"],
      ],
    });
  });

  it("collects svg, pdf, audio, and csv file blocks into matching syncable items", () => {
    const items = collectSyncableChatItems([
      makeMessage({
        id: "m-multi",
        role: "bot",
        blocks: [
          {
            kind: "file",
            artifactId: "a-svg",
            name: "logo.svg",
            mimeType: "image/svg+xml",
            size: 100,
          },
          {
            kind: "file",
            artifactId: "a-pdf",
            name: "deck.pdf",
            mimeType: "application/pdf",
            size: 100,
          },
          {
            kind: "file",
            artifactId: "a-mp3",
            name: "voice.mp3",
            mimeType: "audio/mpeg",
            size: 100,
          },
          { kind: "file", artifactId: "a-csv", name: "data.csv", mimeType: "text/csv", size: 100 },
        ],
      }),
    ]);
    expect(items.map((i) => ({ cardId: i.cardId, kind: i.kind }))).toEqual([
      { cardId: "chat-img-a-svg", kind: "image" },
      { cardId: "chat-text-a-pdf", kind: "text" },
      { cardId: "chat-audio-a-mp3", kind: "audio" },
      { cardId: "chat-table-a-csv", kind: "table" },
    ]);
  });

  it("extracts Markdown cleanly from csv, json, and stored docx zip containers", async () => {
    const csvMd = await extractMarkdownFromBytes(
      new TextEncoder().encode("Name,Score\nAlice,95\nBob,88\n"),
      "scores.csv",
      "text/csv",
    );
    expect(csvMd).toContain("| Name | Score |");
    expect(csvMd).toContain("| Alice | 95 |");

    const jsonMd = await extractMarkdownFromBytes(
      new TextEncoder().encode('{"hello":"world"}'),
      "config.json",
      "application/json",
    );
    expect(jsonMd).toContain("```json");
    expect(jsonMd).toContain('"hello": "world"');

    // Minimal valid stored-entry ZIP containing word/document.xml
    const xml =
      '<w:document><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Hello Docx</w:t></w:r></w:p><w:p><w:r><w:t>Body text</w:t></w:r></w:p></w:body></w:document>';
    const nameBytes = new TextEncoder().encode("word/document.xml");
    const dataBytes = new TextEncoder().encode(xml);
    const zipBytes = new Uint8Array(30 + nameBytes.length + dataBytes.length);
    const view = new DataView(zipBytes.buffer);
    view.setUint32(0, 0x04034b50, true);
    view.setUint16(8, 0, true); // stored
    view.setUint32(18, dataBytes.length, true);
    view.setUint32(22, dataBytes.length, true);
    view.setUint16(26, nameBytes.length, true);
    view.setUint16(28, 0, true);
    zipBytes.set(nameBytes, 30);
    zipBytes.set(dataBytes, 30 + nameBytes.length);

    const docxMd = await extractMarkdownFromBytes(zipBytes, "brief.docx");
    expect(docxMd).toBe("# Hello Docx\n\nBody text");
  });

  it("packs narrow 9:16 images cleanly with 48px Organize spacing instead of 32px or 516px jumps", () => {
    const images: ExistingCanvasImageLike[] = [];
    const first = computeCreationZonePosition(images, [], { width: 203, height: 360 });
    expect(first).toEqual({ x: 80, y: 80 });
    images.push({ id: "img-1", x: first.x, y: first.y, naturalWidth: 270, naturalHeight: 480 });

    const second = computeCreationZonePosition(images, [], { width: 203, height: 360 });
    // Estimated width for 270x480 is 203; 80 + 203 + 48 = 331
    expect(second).toEqual({ x: 331, y: 80 });
  });

  it("packs same-modality clusters with 48px spacing and wraps wide cards cleanly within row width", () => {
    const pairWidth = 203 + 24 + 340; // 567
    const nodes = [
      { id: "insp-img-box", x: 80, y: 80, width: 203, height: 360 },
      { id: "insp-prompt-box", x: 331, y: 80, width: 340, height: 360 },
    ];
    const nextPair = computeCreationZonePosition([], nodes, { width: pairWidth, height: 360 });
    // Right edge of first prompt card is 331 + 340 = 671 -> next lands at 671 + 48 = 719
    expect(nextPair).toEqual({ x: 719, y: 80 });

    // Adding wide 640px card after 2 occupied 640px cards wraps cleanly to row 2 with 48px gap
    const wideNodes = [
      { id: "w1", x: 80, y: 80, width: 640, height: 400 },
      { id: "w2", x: 768, y: 80, width: 640, height: 400 },
    ];
    const w3 = computeCreationZonePosition([], wideNodes, { width: 640, height: 400 });
    // Row 1 ends at 1408; 1408 + 48 + 640 = 2096 > 80 + 1680 -> wraps to row 2: y = 80 + 400 + 48
    expect(w3).toEqual({ x: 80, y: 80 + 400 + CANVAS_GAP_Y });
  });

  it("keeps moodboard pinned right-to-left with 48px cols and ignores far-left outliers", () => {
    const strayLeftCard: ExistingCanvasImageLike[] = [
      { id: "unmarked-left", x: -4784, y: 80, naturalWidth: 270, naturalHeight: 480 },
    ];
    const pos1 = computeMoodboardPosition(strayLeftCard, [], { width: 203, height: 360 });
    expect(pos1).toEqual({ x: MOODBOARD_RIGHT_EDGE - 203, y: 80 });

    const pos2 = computeMoodboardPosition(
      [
        ...strayLeftCard,
        {
          id: "mb-1",
          x: pos1.x,
          y: pos1.y,
          naturalWidth: 270,
          naturalHeight: 480,
          chatSyncZone: "moodboard",
        },
      ],
      [],
      { width: 203, height: 360 },
    );
    expect(pos2).toEqual({ x: pos1.x - MOODBOARD_COL_GAP - 203, y: 80 });
  });

  it("separates distinct modalities by 200px blocks, stacks upstream children vertically, and never backfills historical holes", () => {
    const images: ExistingCanvasImageLike[] = [
      { id: "ai-img-1", x: 80, y: 80, width: 320, height: 320, chatSyncZone: "creation" },
    ];
    const basicNodes = [
      {
        id: "ai-vid-1",
        kind: "video",
        x: 600,
        y: 80,
        width: 480,
        height: 320,
        chatSyncZone: "creation" as const,
      },
    ];

    // Webpage opens a clean +200px block beside existing video block at y=80
    const firstPage = computeCreationZonePosition(
      images,
      basicNodes,
      { width: 640, height: 400 },
      { artifactGroup: "page" },
    );
    expect(firstPage).toEqual({ x: 600 + 480 + WIDESCREEN_BLOCK_GAP_X, y: 80 });

    // Downstream video generated from ai-img-1 sits directly right of ai-img-1 (drops below ai-vid-1 cleanly at y = 80 + 320 + 48)
    const downstreamVid1 = computeCreationZonePlacement(
      { images, basicNodes },
      { width: 480, height: 320 },
      { artifactGroup: "video", upstreamNodeId: "ai-img-1" },
    );
    expect(downstreamVid1.x).toBe(80 + 320 + 96);
    expect(downstreamVid1.y).toBe(80 + 320 + CANVAS_GAP_Y);

    // Second sibling child of ai-img-1 stacks cleanly below downstreamVid1 with 48px vertical gap
    const edges = [{ source: "ai-img-1", target: "downstream-vid-1" }];
    const withChild = [
      ...basicNodes,
      {
        id: "downstream-vid-1",
        kind: "video",
        x: downstreamVid1.x,
        y: downstreamVid1.y,
        width: 480,
        height: 320,
        chatSyncZone: "creation" as const,
      },
    ];
    const downstreamVid2 = computeCreationZonePlacement(
      { images, basicNodes: withChild, edges },
      { width: 480, height: 320 },
      { artifactGroup: "video", upstreamNodeId: "ai-img-1" },
    );
    expect(downstreamVid2).toEqual({
      x: downstreamVid1.x,
      y: downstreamVid1.y + 320 + CANVAS_GAP_Y,
    });

    // Historical hole in Row 1 (card at x=80 deleted while Row 2 exists at y=500) must NEVER be backfilled;
    // next card aligns laser-straight with Row 1 Col 1 (x=560) at y=500.
    const holeSceneNodes = [
      {
        id: "row1-right",
        kind: "text",
        x: 560,
        y: 80,
        width: 420,
        height: 320,
        chatSyncZone: "creation" as const,
      },
      {
        id: "row2-first",
        kind: "text",
        x: 80,
        y: 500,
        width: 420,
        height: 320,
        chatSyncZone: "creation" as const,
      },
    ];
    const nextAfterHole = computeCreationZonePlacement(
      { basicNodes: holeSceneNodes },
      { width: 420, height: 320 },
      { artifactGroup: "text" },
    );
    expect(nextAfterHole).toEqual({ x: 560, y: 500 });
  });

  it("prefers natural aspect dimensions over stale 320x240 image boxes so tall images never overlap", () => {
    const boxes = extractCanvasObstacleBoxes({
      images: [
        {
          id: "tall-1",
          x: 80,
          y: 80,
          width: 320,
          height: 240,
          naturalWidth: 800,
          naturalHeight: 1400,
          chatSyncZone: "creation",
        },
      ],
    });
    expect(boxes).toHaveLength(1);
    expect(boxes[0]).toMatchObject({ width: 206, height: 360 });

    const wideBlocker = {
      id: "page-1",
      kind: "html",
      x: 320,
      y: 80,
      width: 1440,
      height: 360,
      chatSyncZone: "creation" as const,
    };
    const nextPos = computeCreationZonePlacement(
      {
        images: [
          {
            id: "tall-1",
            x: 80,
            y: 80,
            width: 320,
            height: 240,
            naturalWidth: 800,
            naturalHeight: 1400,
            chatSyncZone: "creation",
          },
        ],
        basicNodes: [wideBlocker],
      },
      { width: 206, height: 360 },
      { artifactGroup: "image" },
    );
    // New standalone image must NOT dive backward behind wideBlocker — opens cleanly at the Right Frontier (+200px, y=80)
    expect(nextPos.x).toBeGreaterThanOrEqual(320 + 1440 + WIDESCREEN_BLOCK_GAP_X);
    expect(nextPos.y).toBe(80);
  });

  it("anchors skyline frontier to the primary workspace island instead of being hijacked by remote outlier images at x=10156", () => {
    const pos = computeCreationZonePlacement(
      {
        basicNodes: [
          {
            id: "main-web",
            kind: "page",
            x: 661,
            y: 80,
            width: 454,
            height: 1674,
            chatSyncZone: "creation",
          },
        ],
        images: [
          {
            id: "far-outlier",
            x: 10156,
            y: 5201,
            width: 320,
            height: 240,
            chatSyncZone: "creation",
          },
        ],
      },
      { width: 640, height: 360 },
      { artifactGroup: "presentation" },
    );
    expect(pos.x).toBeGreaterThanOrEqual(661 + 454);
    expect(pos.x).toBeLessThan(2000);
    expect(pos.y).toBe(80);
  });
});
