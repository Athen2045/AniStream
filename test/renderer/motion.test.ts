import { describe, expect, it } from "vitest";
import * as motionModule from "../../src/renderer/src/motion";

describe("renderer motion policy", () => {
  it("keeps Windows motion enabled when the operating system prefers reduced motion", () => {
    const resolveReducedMotion = (
      motionModule as unknown as {
        resolveReducedMotion?: (platform: string | undefined, preferred: boolean | null) => boolean;
      }
    ).resolveReducedMotion;

    expect(resolveReducedMotion).toBeTypeOf("function");
    if (!resolveReducedMotion) return;
    expect(resolveReducedMotion("win32", true)).toBe(false);
    expect(resolveReducedMotion("darwin", true)).toBe(true);
    expect(resolveReducedMotion("darwin", false)).toBe(false);
  });

  it("eases programmatic scrolling without overshooting its target", () => {
    const smoothScrollProgress = (
      motionModule as unknown as {
        smoothScrollProgress?: (progress: number) => number;
      }
    ).smoothScrollProgress;

    expect(smoothScrollProgress).toBeTypeOf("function");
    if (!smoothScrollProgress) return;
    expect(smoothScrollProgress(-1)).toBe(0);
    expect(smoothScrollProgress(0)).toBe(0);
    expect(smoothScrollProgress(0.25)).toBeLessThan(0.25);
    expect(smoothScrollProgress(0.5)).toBe(0.5);
    expect(smoothScrollProgress(0.75)).toBeGreaterThan(0.75);
    expect(smoothScrollProgress(1)).toBe(1);
    expect(smoothScrollProgress(2)).toBe(1);
  });
});

describe("section transitions", () => {
  it("slides toward the chosen tab and treats unknown views as the far end", () => {
    expect(motionModule.sectionDirection("ANIME", "MANGA")).toBe(1);
    expect(motionModule.sectionDirection("MORE", "ANIME")).toBe(-1);
    expect(motionModule.sectionDirection("SEARCH", "MANGA")).toBe(-1);
    expect(motionModule.sectionDirection("MANGA", "PROFILE")).toBe(1);
    expect(motionModule.sectionDirection("ANIME", "ANIME")).toBe(1);
  });

  it("drops indicator springs under reduced motion", () => {
    expect(motionModule.navIndicatorTransition(true)).toEqual({ duration: 0 });
    expect(motionModule.navIndicatorTransition(false)).toMatchObject({ type: "spring" });
  });
});
