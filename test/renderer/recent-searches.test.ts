import { beforeEach, describe, expect, it, vi } from "vitest";

const KEY = "anistream.recent-searches";
const stored = new Map<string, string>();
vi.stubGlobal("window", {
  localStorage: {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  },
});

describe("recent searches and the remember switch", () => {
  beforeEach(() => {
    stored.clear();
    vi.resetModules();
  });
  const load = async (rememberSearches: boolean) => {
    stored.set("anistream.preferences", JSON.stringify({ rememberSearches }));
    return import("../../src/renderer/src/recent-searches");
  };

  it("never writes a search to the device while remembering is off", async () => {
    const recent = await load(false);
    recent.addRecentSearch("ANIME", "first");
    recent.addRecentSearch("ANIME", "second");
    recent.addRecentSearch("MANGA", "third");
    recent.removeRecentSearch("ANIME", "first");
    expect(stored.has(KEY)).toBe(false);
    recent.clearRecentSearches("ANIME");
    expect(stored.has(KEY)).toBe(false);
  });

  it("deletes searches an older version left on the device with remembering off", async () => {
    stored.set(KEY, JSON.stringify({ ANIME: ["left behind"], MANGA: [], MORE: [] }));
    const recent = await load(false);
    recent.addRecentSearch("MANGA", "new");
    expect(stored.has(KEY)).toBe(false);
  });

  it("keeps the rest on the device when one is removed with remembering on", async () => {
    const recent = await load(true);
    recent.addRecentSearch("ANIME", "first");
    recent.addRecentSearch("ANIME", "second");
    recent.removeRecentSearch("ANIME", "first");
    expect(JSON.parse(stored.get(KEY)!).ANIME).toEqual(["second"]);
  });
});
