import { describe, expect, it } from "vitest";
import { storyboardStackStatus } from "./storyboard-stack-state";

describe("storyboardStackStatus", () => {
  it("honors explicit structured status codes regardless of locale wording", () => {
    expect(storyboardStackStatus([], "Starting job", "submitting")).toEqual({
      generating: true,
      generationError: "Starting job",
    });
    expect(storyboardStackStatus([], "Upstream timeout", "failed")).toEqual({
      generating: false,
      generationError: "Upstream timeout",
    });
    expect(storyboardStackStatus([], "All shots complete", "ready")).toEqual({
      generating: false,
      generationError: "All shots complete",
    });
  });

  it("supports both English and Chinese fallback feedback when statusCode is omitted", () => {
    expect(storyboardStackStatus([], "Request failed: 429").generating).toBe(false);
    expect(storyboardStackStatus([], "Request failed: 429").generationError).toBe(
      "Request failed: 429",
    );
    expect(storyboardStackStatus([], "Queued for rendering").generating).toBe(true);
    expect(storyboardStackStatus([], "正在生成分镜").generating).toBe(true);
  });
});
