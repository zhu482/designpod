import { afterEach, describe, expect, it } from "vitest";
import {
  clearRecentPoolPicks,
  diversifyRankedCandidates,
  scoreDesignCandidate,
  tokenizeAndExpandDesignQuery,
} from "./design-query-engine.js";

afterEach(() => {
  clearRecentPoolPicks();
});

describe("design-query-engine", () => {
  it("expands multi-word Chinese queries into bilingual design concepts and ranks multi-concept matches highest", () => {
    const query = tokenizeAndExpandDesignQuery("帮我做一个极简手冲咖啡官网");
    expect(query.allTerms).toContain("coffee");
    expect(query.allTerms).toContain("minimal");
    expect(query.allTerms).toContain("landing");

    const strongMatch = scoreDesignCandidate(query, [
      { text: "Blue Bottle Minimalist Coffee Roaster", weight: 10 },
      { text: "Clean editorial brand landing page for specialty coffee", weight: 6 },
    ]);
    const partialMatch = scoreDesignCandidate(query, [
      { text: "Minimalist Portfolio Studio", weight: 10 },
      { text: "Clean architectural agency website", weight: 6 },
    ]);
    const unrelated = scoreDesignCandidate(query, [
      { text: "Crypto DeFi Neon Exchange", weight: 10 },
      { text: "High frequency trading dashboard", weight: 6 },
    ]);

    expect(strongMatch.matchedGroups).toBeGreaterThan(partialMatch.matchedGroups);
    expect(strongMatch.score).toBeGreaterThan(partialMatch.score);
    expect(partialMatch.score).toBeGreaterThan(0);
    expect(unrelated.score).toBe(0);
  });

  it("diversifies across brands/styles and rotates fresh items across repeated runs via anti-repeat cooldown", () => {
    const candidates = [
      { id: "a1", brand: "stripe", style: "dark", score: 20 },
      { id: "a2", brand: "stripe", style: "dark", score: 19.5 },
      { id: "b1", brand: "linear", style: "dark", score: 19 },
      { id: "c1", brand: "kinfolk", style: "editorial", score: 18.5 },
      { id: "d1", brand: "aesop", style: "warm", score: 18 },
      { id: "e1", brand: "vitra", style: "swiss", score: 17.8 },
    ];

    const round1 = diversifyRankedCandidates(candidates, {
      limit: 3,
      getId: (c) => c.id,
      getScore: (c) => c.score,
      getGroupKey: (c) => c.brand,
      getStyleKey: (c) => c.style,
      poolKey: "test-pool",
      seed: 42,
    });
    expect(round1).toHaveLength(3);
    // Must not duplicate brand "stripe" in the same top-3 pick
    expect(new Set(round1.map((c) => c.brand)).size).toBe(3);

    const round2 = diversifyRankedCandidates(candidates, {
      limit: 3,
      getId: (c) => c.id,
      getScore: (c) => c.score,
      getGroupKey: (c) => c.brand,
      getStyleKey: (c) => c.style,
      poolKey: "test-pool",
      seed: 43,
    });
    const r1Ids = new Set(round1.map((c) => c.id));
    // Anti-repeat must surface fresh items not picked in round1
    const freshInRound2 = round2.filter((c) => !r1Ids.has(c.id));
    expect(freshInRound2.length).toBeGreaterThanOrEqual(2);
  });
});
