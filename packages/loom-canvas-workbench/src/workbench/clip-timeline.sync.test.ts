import { describe, expect, it } from "vitest";
import { linkedAttachmentsByTarget } from "./canvas-linked-attachments";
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

  it("upgrades a still frame in place when a derived video card is wired, preserving story and suppressing duplicates", () => {
    const withStill = {
      ...createEmptyClipTimeline(),
      clips: [
        {
          id: "shot-1",
          kind: "image" as const,
          name: "01 静帧",
          path: "outputs/images/shot-01.png",
          mimeType: "image/png",
          sourceNodeId: "img-1",
          story: "柔和棚拍侧光扫过机身",
          subtitle: "安静由此开始",
          nextFlow: "鼓点硬切",
          start: 0,
          sourceIn: 0,
          duration: 3,
          track: 0,
        },
      ],
    };

    // Even when both still image and its derived video card are connected, video takes over in place.
    const upgraded = syncTimelineWithLinkedAttachments(withStill, [
      {
        kind: "image",
        name: "01 静帧",
        path: "outputs/images/shot-01.png",
        mimeType: "image/png",
        sourceNodeId: "img-1",
      },
      {
        kind: "video",
        name: "01 成片视频",
        path: "outputs/videos/shot-01.mp4",
        mimeType: "video/mp4",
        sourceNodeId: "vid-1",
        derivedFromNodeIds: ["img-1"],
      },
    ]);

    expect(upgraded.changed).toBe(true);
    expect(upgraded.timeline.clips).toHaveLength(1);
    expect(upgraded.timeline.clips[0]).toMatchObject({
      id: "shot-1",
      kind: "video",
      path: "outputs/videos/shot-01.mp4",
      sourceNodeId: "vid-1",
      derivedFromNodeIds: ["img-1"],
      story: "柔和棚拍侧光扫过机身",
      subtitle: "安静由此开始",
      nextFlow: "鼓点硬切",
      start: 0,
      duration: 3,
    });
  });

  it("syncs structured per-shot stories from a linked script text card into visual clips", () => {
    let seq = 0;
    const scriptMd = `# 发布片脚本
## 镜头 01 · 开场（3.0s）
黑曜石机身特写。
旁白：安静从此刻开始。
过渡：低频硬切

## 镜头 02 · 结尾（2.5s）
极简品牌定版。
旁白：Aura Pro。
`;
    const result = syncTimelineWithLinkedAttachments(
      createEmptyClipTimeline(),
      [
        {
          kind: "image",
          name: "Shot 1",
          path: "outputs/images/s1.png",
          mimeType: "image/png",
          sourceNodeId: "img-1",
        },
        {
          kind: "video",
          name: "Shot 2",
          path: "outputs/videos/s2.mp4",
          mimeType: "video/mp4",
          sourceNodeId: "vid-2",
        },
      ],
      {
        createId: () => `c-${++seq}`,
        scriptInput: {
          sourceNodeId: "script-1",
          content: scriptMd,
          signature: `script-1::${scriptMd.trim()}`,
        },
      },
    );

    expect(result.changed).toBe(true);
    expect(result.timeline.scriptNodeId).toBe("script-1");
    expect(result.timeline.clips[0]).toMatchObject({
      story: "黑曜石机身特写。",
      subtitle: "安静从此刻开始。",
      nextFlow: "低频硬切",
    });
    expect(result.timeline.clips[1]).toMatchObject({
      story: "极简品牌定版。",
      subtitle: "Aura Pro。",
    });
  });

  it("reorders timeline clips in lockstep when an Ordered Table Group swaps rows and syncs per-row story", () => {
    let seq = 0;
    const initial = syncTimelineWithLinkedAttachments(
      createEmptyClipTimeline(),
      [
        {
          kind: "image",
          name: "01 硬件静帧",
          path: "outputs/images/s1.png",
          mimeType: "image/png",
          sourceNodeId: "grp-1",
          sourceMemberId: "img-1",
          sourceRowIndex: 0,
          sourceRowId: "row-1",
          story: "第一镜开场",
        },
        {
          kind: "video",
          name: "02 粒子视频",
          path: "outputs/videos/s2.mp4",
          mimeType: "video/mp4",
          sourceNodeId: "grp-1",
          sourceMemberId: "vid-2",
          sourceRowIndex: 1,
          sourceRowId: "row-2",
          story: "第二镜粒子",
        },
      ],
      { createId: () => `c-${++seq}` },
    );
    expect(initial.timeline.clips.map((c) => c.sourceMemberId)).toEqual(["img-1", "vid-2"]);
    expect(initial.timeline.clips[0]?.start).toBe(0);
    expect(initial.timeline.clips[1]?.start).toBe(3);

    // Swap rows in the Ordered Table Group: vid-2 moves to row 0, img-1 moves to row 1
    const swapped = syncTimelineWithLinkedAttachments(initial.timeline, [
      {
        kind: "video",
        name: "02 粒子视频",
        path: "outputs/videos/s2.mp4",
        mimeType: "video/mp4",
        sourceNodeId: "grp-1",
        sourceMemberId: "vid-2",
        sourceRowIndex: 0,
        sourceRowId: "row-2",
        story: "第二镜提到最前面",
      },
      {
        kind: "image",
        name: "01 硬件静帧",
        path: "outputs/images/s1.png",
        mimeType: "image/png",
        sourceNodeId: "grp-1",
        sourceMemberId: "img-1",
        sourceRowIndex: 1,
        sourceRowId: "row-1",
        story: "第一镜移到后面",
      },
    ]);

    expect(swapped.changed).toBe(true);
    expect(swapped.timeline.clips.map((c) => c.sourceMemberId)).toEqual(["vid-2", "img-1"]);
    expect(swapped.timeline.clips[0]).toMatchObject({
      sourceMemberId: "vid-2",
      start: 0,
      story: "第二镜提到最前面",
    });
    expect(swapped.timeline.clips[1]).toMatchObject({
      sourceMemberId: "img-1",
      start: 5,
      story: "第一镜移到后面",
    });
  });

  it("propagates intra-group still->video lineage through linkedAttachmentsByTarget so table group upgrades without duplicates", () => {
    const byTarget = linkedAttachmentsByTarget({
      edges: [
        { id: "e-lineage", source: "img-3", target: "vid-3" },
        { id: "e-group-tl", source: "grp-1", target: "tl-1" },
      ],
      basicNodes: [
        {
          id: "vid-3",
          kind: "video",
          title: "03 粒子成片",
          projectFilePath: "outputs/videos/s3.mp4",
        },
        {
          id: "tl-1",
          kind: "clip",
          title: "主时间轴",
        },
      ],
      images: [
        {
          id: "img-3",
          name: "03 粒子静帧",
          path: "outputs/images/s3.png",
          status: "ready",
        },
      ],
      groups: [
        {
          id: "grp-1",
          layoutMode: "table",
          memberIds: ["img-3", "vid-3"],
          rows: [{ id: "row-3", memberIds: ["img-3", "vid-3"] }],
        },
      ],
    });

    const attachments = byTarget.get("tl-1") ?? [];
    const videoAtt = attachments.find((a) => a.sourceMemberId === "vid-3");
    expect(videoAtt?.derivedFromNodeIds).toEqual(["img-3"]);

    const synced = syncTimelineWithLinkedAttachments(
      createEmptyClipTimeline(),
      attachments.map((a) => ({
        kind: a.mimeType.startsWith("video/") ? "video" : "image",
        name: a.name,
        path: a.path,
        mimeType: a.mimeType,
        sourceNodeId: a.sourceNodeId,
        sourceMemberId: a.sourceMemberId,
        sourceRowIndex: a.sourceRowIndex,
        sourceRowId: a.sourceRowId,
        derivedFromNodeIds: a.derivedFromNodeIds,
      })),
    );
    expect(synced.timeline.clips).toHaveLength(1);
    expect(synced.timeline.clips[0]?.sourceMemberId).toBe("vid-3");
  });

  it("previews a firstlast start+end still row as one timeline shot and merges both frames in place once derived video arrives", () => {
    let seq = 0;
    // Before video generation: Row 01 has BOTH Start Frame and End Frame stills
    const preview = syncTimelineWithLinkedAttachments(
      createEmptyClipTimeline(),
      [
        {
          kind: "image",
          name: "01 首帧",
          path: "outputs/images/s1-start.png",
          mimeType: "image/png",
          sourceNodeId: "grp-1",
          sourceMemberId: "img-1-start",
          sourceRowIndex: 0,
          sourceRowId: "row-1",
          story: "镜头由特写丝滑拉远到全景",
          subtitle: "细节决定质感",
          nextFlow: "首尾帧无缝展开",
        },
        {
          kind: "image",
          name: "01 尾帧",
          path: "outputs/images/s1-end.png",
          mimeType: "image/png",
          sourceNodeId: "grp-1",
          sourceMemberId: "img-1-end",
          sourceRowIndex: 0,
          sourceRowId: "row-1",
          story: "镜头由特写丝滑拉远到全景",
        },
      ],
      { createId: () => `c-${++seq}` },
    );
    expect(preview.timeline.clips).toHaveLength(1);
    expect(preview.timeline.clips[0]).toMatchObject({
      id: "c-1",
      kind: "image",
      sourceMemberId: "img-1-start",
      story: "镜头由特写丝滑拉远到全景",
      subtitle: "细节决定质感",
    });

    // After firstlast video generation: derived video links from BOTH StartFrame and EndFrame
    const upgraded = syncTimelineWithLinkedAttachments(preview.timeline, [
      {
        kind: "image",
        name: "01 首帧",
        path: "outputs/images/s1-start.png",
        mimeType: "image/png",
        sourceNodeId: "grp-1",
        sourceMemberId: "img-1-start",
        sourceRowIndex: 0,
        sourceRowId: "row-1",
      },
      {
        kind: "image",
        name: "01 尾帧",
        path: "outputs/images/s1-end.png",
        mimeType: "image/png",
        sourceNodeId: "grp-1",
        sourceMemberId: "img-1-end",
        sourceRowIndex: 0,
        sourceRowId: "row-1",
      },
      {
        kind: "video",
        name: "01 首尾帧成片",
        path: "outputs/videos/s1-firstlast.mp4",
        mimeType: "video/mp4",
        sourceNodeId: "grp-1",
        sourceMemberId: "vid-1-fl",
        sourceRowIndex: 0,
        sourceRowId: "row-1",
        derivedFromNodeIds: ["img-1-start", "img-1-end"],
      },
    ]);

    expect(upgraded.changed).toBe(true);
    expect(upgraded.timeline.clips).toHaveLength(1);
    expect(upgraded.timeline.clips[0]).toMatchObject({
      id: "c-1",
      kind: "video",
      path: "outputs/videos/s1-firstlast.mp4",
      sourceMemberId: "vid-1-fl",
      derivedFromNodeIds: ["img-1-start", "img-1-end"],
      story: "镜头由特写丝滑拉远到全景",
      subtitle: "细节决定质感",
      nextFlow: "首尾帧无缝展开",
    });
  });
});
