import { describe, expect, it } from "vitest";
import {
  barFill,
  fieldNumber,
  scoreText,
  typedCount,
  typedScore,
} from "../../src/renderer/src/entry-fields";

/** Types key by key into a box; a refused key leaves the text as it was. */
function type(keys: string, accept: (text: string) => string | undefined, start = ""): string {
  return [...keys].reduce((text, key) => accept(text + key) ?? text, start);
}

describe("title editor numbers", () => {
  it("takes a score from 0 to 10 with one decimal", () => {
    for (const score of ["6", "5.5", "8.2", "10", "0.5"])
      expect(type(score, typedScore)).toBe(score);
    expect(fieldNumber(type("8,2", typedScore))).toBe(8.2);
    expect(type("11", typedScore)).toBe("1");
    expect(type("7.25", typedScore)).toBe("7.2");
    expect(type("10.5", typedScore)).toBe("10.");
    expect(type("-4a", typedScore)).toBe("4");
  });

  it("reads an empty or unfinished box as a number", () => {
    expect(fieldNumber("")).toBe(0);
    expect(fieldNumber("7.")).toBe(7);
  });

  it("shows no score as an empty box", () => {
    expect(scoreText(0)).toBe("");
    expect(scoreText(8.7 - 0.5)).toBe("8.2");
    expect(scoreText(10)).toBe("10");
  });

  it("keeps progress whole, without a leading 0 and within the total", () => {
    expect(type("6", (text) => typedCount(text, 47), "0")).toBe("6");
    expect(type("99", (text) => typedCount(text, 47))).toBe("9");
    expect(type("1.5", (text) => typedCount(text))).toBe("15");
    expect(typedCount("", 47)).toBe("");
  });

  it("fills the bars up to the score", () => {
    expect([5, 6, 7].map((bar) => barFill(5.5, bar))).toEqual([1, 0.5, 0]);
  });
});
