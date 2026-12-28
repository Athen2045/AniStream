import { describe, expect, it } from "vitest";
import { plainBio } from "../../src/renderer/src/profile-bio";

/** Stands in for the browser's parser: drops tags, keeps text. */
const text = (html: string): string => html.replace(/<[^>]+>/g, "");
const bio = (markup: string): string => plainBio(markup, text);

describe("AniList bio as plain text", () => {
  it("keeps words apart around links and line breaks", () => {
    expect(bio("Creator of[ AniStream](https://example.test)")).toBe("Creator of AniStream");
    expect(bio("Creator of<br>AniStream")).toBe("Creator of AniStream");
    expect(bio("<p>Creator of</p><p>AniStream</p>")).toBe("Creator of AniStream");
    expect(bio("Creator of\n<a href='https://example.test'>AniStream</a>")).toBe(
      "Creator of AniStream",
    );
  });

  it("drops emphasis and spoiler marks", () => {
    expect(bio("**Bold** and __more__ ~!secret!~")).toBe("Bold and more secret");
  });
});
