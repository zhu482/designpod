import { describe, expect, it } from "vitest";
import { isPostGenQaEnabled } from "./post-gen-qa-gates.js";

describe("isPostGenQaEnabled", () => {
  it("defaults all post-gen QA pipelines to false when env var is unset or blank", () => {
    for (const env of [{}, { LOOM_ENABLE_POST_GEN_QA: "" }, { LOOM_ENABLE_POST_GEN_QA: "   " }]) {
      expect(isPostGenQaEnabled("artifactVisual", env)).toBe(false);
      expect(isPostGenQaEnabled("posterQuality", env)).toBe(false);
      expect(isPostGenQaEnabled("textLightQa", env)).toBe(false);
    }
  });

  it("enables all pipelines for all, true, or 1", () => {
    for (const value of ["all", "ALL", "true", "1"]) {
      const env = { LOOM_ENABLE_POST_GEN_QA: value };
      expect(isPostGenQaEnabled("artifactVisual", env)).toBe(true);
      expect(isPostGenQaEnabled("posterQuality", env)).toBe(true);
      expect(isPostGenQaEnabled("textLightQa", env)).toBe(true);
    }
  });

  it("disables all pipelines for none, false, 0, or off", () => {
    for (const value of ["none", "false", "0", "off", "all,off"]) {
      const env = { LOOM_ENABLE_POST_GEN_QA: value };
      expect(isPostGenQaEnabled("artifactVisual", env)).toBe(false);
      expect(isPostGenQaEnabled("posterQuality", env)).toBe(false);
      expect(isPostGenQaEnabled("textLightQa", env)).toBe(false);
    }
  });

  it("enables only the listed pipelines case-insensitively", () => {
    const env = { LOOM_ENABLE_POST_GEN_QA: "artifactvisual, POSTERQUALITY" };
    expect(isPostGenQaEnabled("artifactVisual", env)).toBe(true);
    expect(isPostGenQaEnabled("posterQuality", env)).toBe(true);
    expect(isPostGenQaEnabled("textLightQa", env)).toBe(false);
  });
});
