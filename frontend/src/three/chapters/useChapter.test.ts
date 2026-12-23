import { beforeEach, describe, expect, it } from "vitest";
import { activeChapterOf, chapterBlend, chapterWeight, LAST_CHAPTER, useStory } from "./useChapter";

describe("scroll → chapter blend", () => {
  it("holds a chapter at its own scroll position", () => {
    expect(chapterBlend(3)).toEqual({ from: 3, to: 4, t: 0 });
    expect(activeChapterOf(3)).toBe(3);
  });

  it("morphs only inside the morph window and eases to 1", () => {
    expect(chapterBlend(2.1).t).toBe(0);
    const mid = chapterBlend(2.55).t;
    expect(mid).toBeGreaterThan(0.3);
    expect(mid).toBeLessThan(0.7);
    expect(chapterBlend(2.95).t).toBe(1);
  });

  it("flips the visible chapter at the midpoint of the 3D morph", () => {
    expect(activeChapterOf(2.4)).toBe(2);
    expect(activeChapterOf(2.7)).toBe(3);
  });

  it("is a pure function of scroll, so scrolling back reverses exactly", () => {
    const forward = [1.3, 1.5, 1.7].map(chapterBlend);
    const backward = [1.7, 1.5, 1.3].map(chapterBlend).reverse();
    expect(backward).toEqual(forward);
  });

  it("weights cross-fade between neighbouring chapters and sum to one", () => {
    for (const p of [0, 0.4, 0.55, 0.7, 3.5, 6.6]) {
      const { from, to } = chapterBlend(p);
      const sum = from === to ? chapterWeight(p, from) : chapterWeight(p, from) + chapterWeight(p, to);
      expect(sum).toBeCloseTo(1, 6);
    }
    expect(chapterWeight(4, 1)).toBe(0);
  });

  it("clamps at the last chapter", () => {
    expect(chapterBlend(LAST_CHAPTER)).toEqual({ from: LAST_CHAPTER, to: LAST_CHAPTER, t: 0 });
  });
});

describe("story store", () => {
  beforeEach(() => useStory.setState({ progress: 0, growth: 0.12 }));

  it("clamps progress and the simulated growth range", () => {
    useStory.getState().setProgress(99);
    expect(useStory.getState().progress).toBe(LAST_CHAPTER);
    useStory.getState().setProgress(-3);
    expect(useStory.getState().progress).toBe(0);
    useStory.getState().setGrowth(2);
    expect(useStory.getState().growth).toBe(0.3);
    useStory.getState().setGrowth(-1);
    expect(useStory.getState().growth).toBe(-0.1);
  });
});
