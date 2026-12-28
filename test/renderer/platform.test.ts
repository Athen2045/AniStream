import { expect, it } from "vitest";
import { folderTail, shortcutLabel } from "../../src/renderer/src/platform";

it("writes shortcuts the way each system does", () => {
  expect(shortcutLabel("K", "+", true)).toBe("⌘K");
  expect(shortcutLabel("K", "+", false)).toBe("Ctrl+K");
  expect(shortcutLabel("K", " ", false)).toBe("Ctrl K");
});

it("shortens folders with the separator the path uses", () => {
  expect(folderTail("/Users/ani/Movies/AniStream/Downloads", 3)).toEqual({
    tail: "Movies/AniStream/Downloads",
    shortened: true,
  });
  expect(folderTail("C:\\Users\\ani\\Videos\\AniStream\\Downloads", 3)).toEqual({
    tail: "Videos\\AniStream\\Downloads",
    shortened: true,
  });
  expect(folderTail("D:\\Anime", 3).shortened).toBe(false);
});
