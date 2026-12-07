// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isSafeUserAvatarDataUrl,
  PrepareUserAvatarError,
  prepareUserAvatarFile,
  USER_AVATAR_MAX_FILE_BYTES,
} from "./prepare-user-avatar";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("prepareUserAvatarFile", () => {
  it("rejects non-image files and SVG uploads", async () => {
    const txt = new File(["hello"], "notes.txt", { type: "text/plain" });
    await expect(prepareUserAvatarFile(txt)).rejects.toMatchObject({
      name: "PrepareUserAvatarError",
      code: "invalid-type",
    });

    const svg = new File(["<svg/>"], "xss.svg", { type: "image/svg+xml" });
    await expect(prepareUserAvatarFile(svg)).rejects.toMatchObject({
      name: "PrepareUserAvatarError",
      code: "invalid-type",
    });
  });

  it("rejects files over the 10 MB size cap", async () => {
    const huge = new File(["x"], "huge.png", { type: "image/png" });
    Object.defineProperty(huge, "size", { value: USER_AVATAR_MAX_FILE_BYTES + 1 });
    await expect(prepareUserAvatarFile(huge)).rejects.toBeInstanceOf(PrepareUserAvatarError);
    await expect(prepareUserAvatarFile(huge)).rejects.toMatchObject({ code: "file-too-large" });
  });

  it("center-crops a rectangular image and outputs a compact safe data URL", async () => {
    const drawImage = vi.fn();
    const clearRect = vi.fn();
    const fakeCtx = {
      clearRect,
      fillRect: vi.fn(),
      drawImage,
      fillStyle: "",
      imageSmoothingEnabled: false,
      imageSmoothingQuality: "low",
    } as unknown as CanvasRenderingContext2D;

    const realCreateElement = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation(((tagName: string) => {
      if (tagName === "canvas") {
        return {
          width: 0,
          height: 0,
          getContext: () => fakeCtx,
          toDataURL: () => "data:image/webp;base64,UklGRh4AAABXRUJQVlA4",
        } as unknown as HTMLCanvasElement;
      }
      return realCreateElement(tagName);
    }) as typeof document.createElement);

    class FakeImage {
      naturalWidth = 800;
      naturalHeight = 400;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal("Image", FakeImage);

    const file = new File([new Uint8Array([1, 2, 3])], "photo.png", { type: "image/png" });
    const dataUrl = await prepareUserAvatarFile(file);

    expect(isSafeUserAvatarDataUrl(dataUrl)).toBe(true);
    // 800x400 center square crop => sx = 200, sy = 0, sw = 400, sh = 400 into 256x256
    expect(drawImage).toHaveBeenCalledWith(expect.any(FakeImage), 200, 0, 400, 400, 0, 0, 256, 256);
    vi.unstubAllGlobals();
  });
});
