import { describe, expect, it } from "vitest";
import { inferNeedsHuman } from "./visual-reference-lanes.js";

describe("visual-reference-lanes", () => {
  it("distinguishes explicit human-model briefs from product, promo, and exhibition briefs", () => {
    expect(inferNeedsHuman("青柠冷萃乌龙夏日限定新品海报")).toBe(false);
    expect(inferNeedsHuman("618 脆皮坚果零食狂欢节促销海报")).toBe(false);
    expect(inferNeedsHuman("雪松与苔藓无火藤条香薰礼盒海报")).toBe(false);
    expect(inferNeedsHuman("春季女装模特穿搭时尚大片海报")).toBe(true);
    expect(inferNeedsHuman("品牌代言人出镜人像海报")).toBe(true);
  });
});
