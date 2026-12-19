import { describe, expect, it } from "vitest";
import {
  VIDEO_GENERATION_ASPECTS,
  VIDEO_GENERATION_RESOLUTIONS,
  videoGenerationAspects,
  videoGenerationLengths,
  videoGenerationResolutions,
  videoModelSupportsAudio,
} from "./artifact-generation";

describe("artifact-generation video capabilities", () => {
  it("returns model-specific lengths, resolutions, aspects, and audio flags when declared", () => {
    const model = {
      caps: ["t2v", "i2v", "audio"],
      videoCapabilities: {
        lengths: [4, 6, 8],
        resolutions: ["720p", "1080p", "4k"],
        aspects: ["16:9", "9:16"],
        audio: true,
      },
    };
    expect(videoGenerationLengths(model)).toEqual([4, 6, 8]);
    expect(videoGenerationResolutions(model)).toEqual(["720p", "1080p", "4k"]);
    expect(videoGenerationAspects(model)).toEqual(["16:9", "9:16"]);
    expect(videoModelSupportsAudio(model)).toBe(true);
  });

  it("falls back to safe defaults when model omits videoCapabilities", () => {
    expect(videoGenerationLengths("legacy-id", [3, 5, 10])).toEqual([5, 10]);
    expect(videoGenerationResolutions(undefined)).toEqual(VIDEO_GENERATION_RESOLUTIONS);
    expect(videoGenerationAspects(undefined)).toEqual(VIDEO_GENERATION_ASPECTS);
    expect(videoModelSupportsAudio({ caps: ["t2v"] })).toBe(false);
    expect(videoModelSupportsAudio({ caps: ["t2v"], videoCapabilities: { audio: false } })).toBe(
      false,
    );
  });
});
