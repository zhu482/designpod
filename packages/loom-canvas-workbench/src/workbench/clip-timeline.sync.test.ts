import { describe, expect, it } from "vitest";
import { createEmptyClipTimeline, syncTimelineWithLinkedAttachments } from "./clip-timeline";

describe("syncTimelineWithLinkedAttachments", () => {
  it("hot-swaps media in place when an upstream card updates its version without losing trims or split slices", () => {
    const initial = {
      ...createEmptyClipTimeline(),
      clips: [
        {
          id: "clip-a-left",
          kind: "video" as const,
          name: "Hero v1",
          path: "outputs/videos/hero-v1.mp4",
          mimeType: "video/mp4",
          sourceNodeId: "vid-1",
          start: 0,
          sourceIn: 0,
          duration: 2.0,
          sourceDuration: 6.0,
          volume: 0.7,
          playbackRate: 1.25,
          track: 0,
        },
        {
          id: "clip-a-right",
          kind: "video" as const,
          name: "Hero v1",
          path: "outputs/videos/hero-v1.mp4",
          mimeType: "video/mp4",
          sourceNodeId: "vid-1",
          start: 3.5,
          sourceIn: 2.5,
          duration: 2.0,
          sourceDuration: 6.0,
          volume: 0.7,
          playbackRate: 1.25,
          track: 0,
        },
      ],
    };

    const { timeline, changed } = syncTimelineWithLinkedAttachments(initial, [
      {
        kind: "video",
        name: "Hero v2",
        path: "outputs/videos/hero-v2.mp4",
        mimeType: "video/mp4",
        sourceNodeId: "vid-1",
      },
    ]);

    expect(changed).toBe(true);
    expect(timeline.clips).toHaveLength(2);
    expect(timeline.clips[0]).toMatchObject({
      id: "clip-a-left",
      path: "outputs/videos/hero-v2.mp4",
      name: "Hero v2",
      start: 0,
      duration: 2.0,
      volume: 0.7,
      playbackRate: 1.25,
      sourceDuration: undefined,
    });
    expect(timeline.clips[1]).toMatchObject({
      id: "clip-a-right",
      path: "outputs/videos/hero-v2.mp4",
      start: 3.5,
      sourceIn: 2.5,
      duration: 2.0,
    });
  });

  it("isolates individual images inside a wired image group via sourceMemberId", () => {
    let seq = 0;
    const createId = () => `c-${++seq}`;
    const first = syncTimelineWithLinkedAttachments(
      createEmptyClipTimeline(),
      [
        {
          kind: "image",
          name: "Shot 1",
          path: "outputs/images/g1-v1.png",
          mimeType: "image/png",
          sourceNodeId: "group-1",
          sourceMemberId: "img-1",
        },
        {
          kind: "image",
          name: "Shot 2",
          path: "outputs/images/g2-v1.png",
          mimeType: "image/png",
          sourceNodeId: "group-1",
          sourceMemberId: "img-2",
        },
      ],
      { createId },
    );

    expect(first.changed).toBe(true);
    expect(first.timeline.clips).toHaveLength(2);

    // Update img-2 to v2; img-1 stays untouched and clip order is preserved
    const updated = syncTimelineWithLinkedAttachments(
      first.timeline,
      [
        {
          kind: "image",
          name: "Shot 1",
          path: "outputs/images/g1-v1.png",
          mimeType: "image/png",
          sourceNodeId: "group-1",
          sourceMemberId: "img-1",
        },
        {
          kind: "image",
          name: "Shot 2 v2",
          path: "outputs/images/g2-v2.png",
          mimeType: "image/png",
          sourceNodeId: "group-1",
          sourceMemberId: "img-2",
        },
      ],
      { createId },
    );

    expect(updated.changed).toBe(true);
    expect(updated.timeline.clips.map((c) => c.id)).toEqual(["c-1", "c-2"]);
    expect(updated.timeline.clips[0]?.path).toBe("outputs/images/g1-v1.png");
    expect(updated.timeline.clips[1]?.path).toBe("outputs/images/g2-v2.png");
    expect(updated.timeline.clips[1]?.start).toBe(first.timeline.clips[1]?.start);
  });

  it("retains baked HTML clips while their webpage card stays wired and removes them on disconnect", () => {
    const withBakedHtml = {
      ...createEmptyClipTimeline(),
      clips: [
        {
          id: "baked-1",
          kind: "video" as const,
          name: "Hero Motion",
          path: ".loom/video-baked/html-abc123.mp4",
          mimeType: "video/mp4",
          sourceNodeId: "page-1",
          sourceHtmlPath: "outputs/pages/hero.motion.html",
          bakedSourceSignature: "outputs/pages/hero.motion.html::100",
          start: 0,
          sourceIn: 0,
          duration: 4,
          track: 0,
        },
      ],
    };

    const kept = syncTimelineWithLinkedAttachments(withBakedHtml, [], {
      connectedHtmlSourceIds: new Set(["page-1"]),
    });
    expect(kept.changed).toBe(false);
    expect(kept.timeline.clips).toHaveLength(1);

    const disconnected = syncTimelineWithLinkedAttachments(withBakedHtml, [], {
      connectedHtmlSourceIds: new Set(),
    });
    expect(disconnected.changed).toBe(true);
    expect(disconnected.timeline.clips).toHaveLength(0);
  });
});
