// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { inferCanvasToastTone, notifyCanvasToast } from "./canvas-toast";

describe("unified canvas toast helper", () => {
  it("infers error vs success tone consistently across Chinese and English messages", () => {
    expect(inferCanvasToastTone("已复制页面链接")).toBe("success");
    expect(inferCanvasToastTone("截屏失败")).toBe("error");
    expect(inferCanvasToastTone("生图任务暂未同步，请稍候")).toBe("error");
    expect(inferCanvasToastTone("Model unavailable")).toBe("error");
    expect(inferCanvasToastTone("The image job is not synced yet.")).toBe("error");
    expect(inferCanvasToastTone("Saved card")).toBe("success");
  });

  it("dispatches global loom toast event and ignores blank messages", () => {
    const spy = vi.fn();
    window.addEventListener("loom:toast", spy);
    try {
      notifyCanvasToast("   ");
      expect(spy).not.toHaveBeenCalled();

      notifyCanvasToast("已接管浏览器");
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("loom:toast", spy);
    }
  });
});
