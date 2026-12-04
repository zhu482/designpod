import { describe, expect, it } from "vitest";
import {
  CROODLES_TOP_COLORS,
  croodlesSpecFromIdentity,
  decodeCroodlesSpecCode,
  encodeCroodlesAvatarValue,
  encodeCroodlesSpecCode,
  parseCroodlesAvatarValue,
  randomCroodlesAvatarValue,
  renderCroodlesSvgBody,
} from "./croodles-avatar.js";

describe("croodles-avatar", () => {
  it("round-trips encoded Croodles specs and validates bounds", () => {
    const code = encodeCroodlesSpecCode({
      face: 5,
      top: 18,
      eyes: 2,
      mouth: 12,
      nose: 4,
      beard: 1,
      mustache: 0,
    });
    expect(code).toBe("f05_t18_e02_m12_n04_b01_u00");
    expect(decodeCroodlesSpecCode(code)).toEqual({
      face: 5,
      top: 18,
      eyes: 2,
      mouth: 12,
      nose: 4,
      beard: 1,
      mustache: 0,
    });
  });

  it("generates valid random Croodles avatar values and renders non-empty SVG paths", () => {
    const val = randomCroodlesAvatarValue();
    const parsed = parseCroodlesAvatarValue(val);
    expect(parsed).not.toBeNull();
    const svgBody = renderCroodlesSvgBody(parsed!.spec, parsed!.color);
    expect(svgBody).toContain("<path");
    expect(svgBody).toContain('fill="#ffffff"');
    expect(svgBody).not.toContain("__SLOT_");
    expect(svgBody).not.toContain("__COLOR_");
  });

  it("derives deterministic specs per bot identity", () => {
    const a = croodlesSpecFromIdentity("bot-alpha");
    const b = croodlesSpecFromIdentity("bot-alpha");
    const c = croodlesSpecFromIdentity("bot-beta");
    expect(a).toEqual(b);
    expect(encodeCroodlesAvatarValue(CROODLES_TOP_COLORS[0], a)).not.toEqual(
      encodeCroodlesAvatarValue(CROODLES_TOP_COLORS[0], c),
    );
  });
});
