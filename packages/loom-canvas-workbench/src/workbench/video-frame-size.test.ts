import { describe, expect, it } from "vitest";
import { imageAspectFromDimensions } from "./video-frame-size";

describe("video-frame-size aspect snapping", () => {
  it("snaps non-standard pixel dimensions to standard video ratios", () => {
    // 1364x1024 has raw GCD 341:256, which must snap to 4:3
    expect(imageAspectFromDimensions(1364, 1024)).toBe("4:3");
    expect(imageAspectFromDimensions(1920, 1080)).toBe("16:9");
    expect(imageAspectFromDimensions(1080, 1920)).toBe("9:16");
    expect(imageAspectFromDimensions(1024, 1024)).toBe("1:1");
    expect(imageAspectFromDimensions(900, 1200)).toBe("3:4");
    expect(imageAspectFromDimensions(2560, 1080)).toBe("21:9");
    expect(imageAspectFromDimensions(0, 100)).toBeUndefined();
  });
});
