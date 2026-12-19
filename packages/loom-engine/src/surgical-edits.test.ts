import { describe, expect, it } from "vitest";
import {
  editClipTimeline,
  editCsvTable,
  editPresentationSlide,
  patchWebpageHtml,
} from "./surgical-edits.js";

const SAMPLE_DECK = `<!doctype html><html><body>
<section class="loom-slide" data-loom-slide="1" data-slide-id="slide-1" data-slide-title="封面">
  <h1>Cover</h1>
</section>
<section class="loom-slide" data-loom-slide="2" data-slide-id="slide-2" data-slide-title="目录">
  <h2>Agenda</h2>
</section>
</body></html>`;

describe("editPresentationSlide", () => {
  it("updates slide body, title, and speaker notes with escaped attributes", () => {
    const res = editPresentationSlide(SAMPLE_DECK, {
      action: "update",
      slideIndex: 2,
      title: '核心"亮点" & 节奏',
      bodyHtml: "<h2>New Agenda</h2><p>Updated</p>",
      speakerNotes: 'Say "Hello" & pause <2s>',
    });

    expect(res.slideIndex).toBe(2);
    expect(res.slideCount).toBe(2);
    expect(res.html).toContain('data-slide-title="核心&quot;亮点&quot; &amp; 节奏"');
    expect(res.html).toContain('data-speaker-notes="Say &quot;Hello&quot; &amp; pause &lt;2s&gt;"');
    expect(res.html).toContain("<h2>New Agenda</h2><p>Updated</p>");
    expect(res.html).toContain("<h1>Cover</h1>");
  });

  it("adds a slide after an anchor and prevents deleting the last slide", () => {
    const added = editPresentationSlide(SAMPLE_DECK, {
      action: "add",
      slideIndex: 1,
      title: "过渡页",
      bodyHtml: "<h2>Bridge</h2>",
      speakerNotes: "Keep it brief",
    });
    expect(added.slideIndex).toBe(2);
    expect(added.slideCount).toBe(3);
    expect(added.html.indexOf("Bridge")).toBeGreaterThan(added.html.indexOf("Cover"));
    expect(added.html.indexOf("Bridge")).toBeLessThan(added.html.indexOf("Agenda"));

    const deleted = editPresentationSlide(added.html, { action: "delete", slideIndex: 2 });
    expect(deleted.slideCount).toBe(2);
    expect(deleted.html).not.toContain("Bridge");

    const singleDeck = `<section class="loom-slide" data-loom-slide="1"><h1>Only</h1></section>`;
    expect(() => editPresentationSlide(singleDeck, { action: "delete", slideIndex: 1 })).toThrow(
      /last remaining slide/i,
    );
  });
});

describe("patchWebpageHtml", () => {
  it("replaces an exact snippet or appends before </body> or EOF", () => {
    const html = "<html><body><header>Old</header><main>Body</main></body></html>";
    const replaced = patchWebpageHtml(html, {
      find: "<header>Old</header>",
      replace: "<header>New</header>",
    });
    expect(replaced.mode).toBe("replace");
    expect(replaced.html).toContain("<header>New</header><main>Body</main>");

    const appended = patchWebpageHtml(replaced.html, {
      appendBody: "<footer>Foot</footer>",
    });
    expect(appended.mode).toBe("append_body");
    expect(appended.html).toContain("<footer>Foot</footer>\n</body>");

    const fallback = patchWebpageHtml("<main>NoBodyTag</main>", {
      appendBody: "<footer>End</footer>",
    });
    expect(fallback.html).toBe("<main>NoBodyTag</main>\n<footer>End</footer>");
  });

  it("throws when target snippet is missing", () => {
    expect(() =>
      patchWebpageHtml("<html><body>Hi</body></html>", { find: "Missing", replace: "X" }),
    ).toThrow(/not found/i);
  });
});

describe("editPresentationSlide reorder and aspect ratio", () => {
  it("reorders slides via fromIndex/toIndex and explicit order array, and switches aspect ratio", () => {
    const threeSlides = editPresentationSlide(SAMPLE_DECK, {
      action: "add",
      title: "第三页",
      bodyHtml: "<h2>Closing</h2>",
    }).html;

    const moved = editPresentationSlide(threeSlides, {
      action: "reorder",
      fromIndex: 3,
      toIndex: 1,
    });
    expect(moved.slideCount).toBe(3);
    expect(moved.html.indexOf('data-slide-title="第三页"')).toBeLessThan(
      moved.html.indexOf('data-slide-title="封面"'),
    );

    const reordered = editPresentationSlide(moved.html, {
      action: "reorder",
      order: [2, 3, 1],
    });
    expect(reordered.html.indexOf('data-slide-title="封面"')).toBeLessThan(
      reordered.html.indexOf('data-slide-title="第三页"'),
    );

    const resized = editPresentationSlide(reordered.html, {
      action: "set_aspect_ratio",
      aspectRatio: "4:3",
    });
    expect(resized.aspectRatio).toBe("4:3");
    expect(resized.html).toContain('data-aspect-ratio="4:3"');
    expect(resized.html).toContain("width:1024px;height:768px");
  });
});

describe("editCsvTable", () => {
  it("supports RFC-4180 quoting and all surgical row/column/cell/sort edits", () => {
    const seed = '姓名,预算,备注\n"张三, VIP",120,"包含""双引号"""\n李四,300,正常\n';
    const added = editCsvTable(seed, {
      action: "add_row",
      values: { 姓名: "王五", 预算: "50", 备注: "新增" },
    });
    expect(added.rowCount).toBe(3);

    const updatedCell = editCsvTable(added.csv, {
      action: "update_cell",
      rowIndex: 1,
      column: "预算",
      value: "180",
    });
    expect(updatedCell.csv).toContain('"张三, VIP",180');

    const addedCol = editCsvTable(updatedCell.csv, {
      action: "add_column",
      columnName: "状态",
      defaultValue: "待定",
    });
    expect(addedCol.columns).toEqual(["姓名", "预算", "备注", "状态"]);

    const updatedRow = editCsvTable(addedCol.csv, {
      action: "update_row",
      rowIndex: 3,
      values: ["王五", "220", "已调高", "通过"],
    });
    expect(updatedRow.csv).toContain("王五,220,已调高,通过");

    const sorted = editCsvTable(updatedRow.csv, {
      action: "sort",
      column: "预算",
      direction: "desc",
    });
    expect(sorted.csv.split("\n")[1]).toContain("李四,300");

    const deletedCol = editCsvTable(sorted.csv, {
      action: "delete_column",
      column: "状态",
    });
    expect(deletedCol.columns).toEqual(["姓名", "预算", "备注"]);

    const deletedRow = editCsvTable(deletedCol.csv, {
      action: "delete_row",
      rowIndex: 3,
    });
    expect(deletedRow.rowCount).toBe(2);
  });
});

describe("editClipTimeline", () => {
  it("handles clip additions, updates, reordering, markers, and timeline settings", () => {
    const created = editClipTimeline(null, {
      action: "add_clip",
      kind: "video",
      name: "开场镜头",
      path: "outputs/videos/intro.mp4",
      duration: 4,
    });
    expect(created.clipCount).toBe(1);

    const withSecond = editClipTimeline(created.timeline, {
      action: "add_clip",
      kind: "audio",
      name: "背景音乐",
      path: "outputs/music/bgm.mp3",
      track: 1,
      duration: 8,
    });
    expect(withSecond.clipCount).toBe(2);

    const firstId = withSecond.timeline.clips[0]!.id;
    const secondId = withSecond.timeline.clips[1]!.id;

    const updated = editClipTimeline(withSecond.timeline, {
      action: "update_clip",
      clipId: secondId,
      volume: 0.65,
      fit: "cover",
      fadeIn: 0.5,
      fadeOut: 1,
    });
    expect(updated.timeline.clips[1]?.volume).toBe(0.65);

    const reordered = editClipTimeline(updated.timeline, {
      action: "reorder_clips",
      clipIds: [secondId, firstId],
    });
    expect(reordered.timeline.clips.map((c) => c.id)).toEqual([secondId, firstId]);

    const withMarker = editClipTimeline(reordered.timeline, {
      action: "add_marker",
      time: 2.5,
      label: "转场点",
    });
    expect(withMarker.timeline.markers).toHaveLength(1);
    const markerId = withMarker.timeline.markers![0]!.id;

    const withoutMarker = editClipTimeline(withMarker.timeline, {
      action: "remove_marker",
      markerId,
    });
    expect(withoutMarker.timeline.markers ?? []).toEqual([]);

    const settings = editClipTimeline(withoutMarker.timeline, {
      action: "set_settings",
      width: 1920,
      height: 1080,
      exportFormat: "mov",
      playhead: 1.5,
    });
    expect(settings.timeline.exportFormat).toBe("mov");
    expect(settings.timeline.playhead).toBe(1.5);

    const removed = editClipTimeline(settings.timeline, {
      action: "remove_clip",
      clipId: firstId,
    });
    expect(removed.clipCount).toBe(1);
  });

  it("preserves frontend visual, trackStates, and sourceDuration metadata across editClipTimeline mutations", () => {
    const richDoc = {
      version: 1,
      playhead: 0.5,
      trackStates: { "v-0": { visible: true, muted: false } },
      clips: [
        {
          id: "c-rich",
          kind: "video",
          name: "Shot 1",
          path: "outputs/videos/s1.mp4",
          mimeType: "video/mp4",
          start: 0,
          sourceIn: 0,
          duration: 4,
          sourceDuration: 12,
          sourceNodeId: "node-1",
          visual: { opacity: 0.85, rotation: 15 },
        },
      ],
    };

    const edited = editClipTimeline(richDoc, {
      action: "update_clip",
      clipId: "c-rich",
      volume: 0.7,
    });
    expect(edited.timeline.trackStates).toEqual({ "v-0": { visible: true, muted: false } });
    const clip = edited.timeline.clips[0] as unknown as Record<string, unknown>;
    expect(clip.volume).toBe(0.7);
    expect(clip.sourceDuration).toBe(12);
    expect(clip.sourceNodeId).toBe("node-1");
    expect(clip.visual).toEqual({ opacity: 0.85, rotation: 15 });
  });
});
