import { describe, expect, it } from "vitest";
import { formatMediaLabel, mediaKindLabel } from "../../src/renderer/src/format-label";

describe("media labels", () => {
  it("names a manga by the country AniList lists", () => {
    const kind = (countryOfOrigin?: string) => mediaKindLabel({ format: "MANGA", countryOfOrigin });
    expect(kind("KR")).toBe("Manhwa");
    expect(kind("CN")).toBe("Manhua");
    expect(kind("TW")).toBe("Manhua");
    expect(kind("HK")).toBe("Manhua");
    expect(kind("JP")).toBe("Manga");
    // Titles saved before the country was requested.
    expect(kind()).toBe("Manga");
  });

  it("keeps every other format, whatever the country", () => {
    expect(mediaKindLabel({ format: "ONE_SHOT", countryOfOrigin: "KR" })).toBe("One Shot");
    expect(mediaKindLabel({ format: "TV", countryOfOrigin: "CN" })).toBe("TV");
    expect(mediaKindLabel({ countryOfOrigin: "KR" }, "Manga")).toBe("Manga");
    expect(formatMediaLabel("ONA")).toBe("ONA");
  });
});
