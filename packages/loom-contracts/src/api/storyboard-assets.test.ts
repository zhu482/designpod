import { describe, expect, it } from "vitest";
import {
  normalizeStoryboardAspectRatio,
  normalizeStoryboardCameraMovement,
  normalizeStoryboardShotSize,
  resolveStoryboardAssetDefaultVariantId,
  storyboardAssetId,
} from "./storyboard-assets.js";

describe("storyboard canonical contract helpers", () => {
  it("normalizes both Chinese and English shot size and camera movement aliases", () => {
    expect(normalizeStoryboardShotSize("Medium Shot")).toBe("中景");
    expect(normalizeStoryboardShotSize("close-up")).toBe("特写");
    expect(normalizeStoryboardShotSize("全景")).toBe("全景");
    expect(normalizeStoryboardShotSize("unknown")).toBe("中景");

    expect(normalizeStoryboardCameraMovement("Static")).toBe("固定");
    expect(normalizeStoryboardCameraMovement("push_in")).toBe("推进");
    expect(normalizeStoryboardCameraMovement("Orbit")).toBe("环绕");
    expect(normalizeStoryboardCameraMovement("unknown")).toBe("固定");
  });

  it("preserves all 5 supported storyboard aspect ratios including 3:4", () => {
    expect(normalizeStoryboardAspectRatio("3:4")).toBe("3:4");
    expect(normalizeStoryboardAspectRatio("9:16")).toBe("9:16");
    expect(normalizeStoryboardAspectRatio("invalid", "16:9")).toBe("16:9");
  });

  it("prefers activeVariantId when resolving default asset variant", () => {
    expect(
      resolveStoryboardAssetDefaultVariantId({
        activeVariantId: "v-night",
        variants: [
          { id: "default", name: "Default", description: "" },
          { id: "v-night", name: "Night", description: "" },
        ],
      }),
    ).toBe("v-night");
    expect(storyboardAssetId("character", "  主角A ")).toBe("character:%E4%B8%BB%E8%A7%92a");
  });
});
