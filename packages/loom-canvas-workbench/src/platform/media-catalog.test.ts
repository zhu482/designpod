import { describe, expect, it } from "vitest";
import { configuredCanvasModels } from "./media-catalog";

describe("configuredCanvasModels multi-instance custom media APIs", () => {
  it("maps multiple dynamic custom image, video, and music APIs with distinct labels and zero duplicates", () => {
    const result = configuredCanvasModels(
      {
        providers: [
          { id: "custom-image", label: "Custom Image", integrated: true, capabilities: ["image"] },
          {
            id: "custom-image:gw-a",
            label: "Studio Gateway",
            integrated: true,
            capabilities: ["image"],
          },
          {
            id: "custom-image:gw-b",
            label: "Local ComfyUI",
            integrated: true,
            capabilities: ["image"],
          },
          {
            id: "custom-video:vid-a",
            label: "Video Relay",
            integrated: true,
            capabilities: ["video"],
          },
          {
            id: "custom-music:mus-a",
            label: "Music Relay",
            integrated: true,
            capabilities: ["music"],
          },
        ],
        image: [
          {
            id: "custom-image",
            label: "Custom Image",
            provider: "custom-image",
            transport: "api",
            caps: ["t2i", "i2i"],
          },
          {
            id: "custom-image:gw-a",
            label: "flux-pro",
            provider: "custom-image:gw-a",
            transport: "api",
            caps: ["t2i", "i2i"],
          },
          {
            id: "custom-image:gw-b",
            label: "flux-pro",
            provider: "custom-image:gw-b",
            transport: "api",
            caps: ["t2i", "i2i"],
          },
        ],
        video: [
          {
            id: "custom-video:vid-a",
            label: "sora-2",
            provider: "custom-video:vid-a",
            transport: "api",
            caps: ["t2v", "i2v"],
          },
        ],
        music: [
          {
            id: "custom-music:mus-a",
            label: "music-2.0",
            provider: "custom-music:mus-a",
            transport: "api",
            caps: ["t2m"],
          },
        ],
      },
      {
        defaultImageModel: "custom-image:gw-b",
        providers: {
          "custom-image": { configured: false },
          "custom-image:gw-a": {
            configured: true,
            label: "Studio Gateway",
            model: "flux-pro",
          },
          "custom-image:gw-b": {
            configured: true,
            label: "Local ComfyUI",
            model: "flux-pro",
          },
          "custom-video:vid-a": {
            configured: true,
            label: "Video Relay",
            model: "sora-2",
          },
          "custom-music:mus-a": {
            configured: true,
            label: "Music Relay",
            model: "music-2.0",
          },
        },
      },
      false,
    );

    expect(result.image).toHaveLength(2);
    expect(result.image.map((m) => ({ id: m.id, label: m.label, default: m.default }))).toEqual([
      { id: "custom-image:gw-a", label: "Studio Gateway · flux-pro", default: false },
      { id: "custom-image:gw-b", label: "Local ComfyUI · flux-pro", default: true },
    ]);
    expect(result.video).toHaveLength(1);
    expect(result.video[0]).toMatchObject({
      id: "custom-video:vid-a",
      label: "Video Relay · sora-2",
    });
    expect(result.music).toHaveLength(1);
    expect(result.music?.[0]).toMatchObject({
      id: "custom-music:mus-a",
      label: "Music Relay · music-2.0",
    });
  });
});
