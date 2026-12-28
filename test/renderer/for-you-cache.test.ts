import { beforeEach, describe, expect, it, vi } from "vitest";
import { dropForYouTitle, resetForYou } from "../../src/renderer/src/for-you-cache";
import { forYouKey } from "../../src/renderer/src/for-you-queries";
import { readHeroCache, saveHeroCache } from "../../src/renderer/src/hero-picks";
import { moreForYouKey } from "../../src/renderer/src/more-queries";
import { createAppQueryClient } from "../../src/renderer/src/query-client";

const slide = (type: string, id: number) => ({ item: { type, id }, reason: "For You" });
const animeKey = [...forYouKey, "feed", "ANIME", "7"];
const moreKey = [...moreForYouKey, "7"];

describe("loaded For You feeds after a title-page choice", () => {
  beforeEach(() => {
    const values = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => void values.set(key, value),
        removeItem: (key: string) => void values.delete(key),
      },
    });
  });

  function loaded() {
    const client = createAppQueryClient();
    const anime = (anilistId: number) => ({ anilistId, mediaType: "ANIME" });
    client.setQueryData(
      animeKey,
      { status: "ready", items: [anime(1), anime(2)], rows: [{ items: [anime(1), anime(3)] }] },
      { updatedAt: 1_000 },
    );
    const entry = (type: string, id: number) => ({ item: { type, id }, reasonCodes: [] });
    client.setQueryData(moreKey, {
      status: "ready",
      items: [entry("MOVIE", 1), entry("TV", 1)],
      rows: [],
    });
    const slides = [slide("ANIME", 1), slide("ANIME", 2), slide("ANIME", 3)];
    saveHeroCache("ANIME", { owner: "7", savedAt: 1, slides });
    return client;
  }

  it("removes the title from the feed, its rows and the hero, and keeps the feed's age", () => {
    const client = loaded();
    dropForYouTitle(client, { type: "ANIME", id: 1 });
    expect(client.getQueryData(animeKey)).toMatchObject({
      items: [{ anilistId: 2 }],
      rows: [{ items: [{ anilistId: 3 }] }],
    });
    expect(client.getQueryState(animeKey)?.dataUpdatedAt).toBe(1_000);
    expect(readHeroCache("ANIME", "7")?.slides).toEqual([slide("ANIME", 2), slide("ANIME", 3)]);
    // The movie and show that share the number stay.
    expect(client.getQueryData<{ items: unknown[] }>(moreKey)?.items).toHaveLength(2);
    dropForYouTitle(client, { type: "MOVIE", id: 1 });
    expect(client.getQueryData(moreKey)).toMatchObject({ items: [{ item: { type: "TV" } }] });
  });

  it("forgets every feed and hero when the activity switch changes", async () => {
    const client = loaded();
    await resetForYou(client);
    expect(client.getQueryData(animeKey)).toBeUndefined();
    expect(client.getQueryData(moreKey)).toBeUndefined();
    expect(readHeroCache("ANIME", "7")).toBeUndefined();
  });
});
