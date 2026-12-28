import { InfiniteQueryObserver } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import type {
  AniListCatalogMedia,
  AniListCatalogPage,
  AniStreamBridge,
  MoreCatalogItem,
} from "../../src/shared/contracts";
import { catalogTrendingQuery } from "../../src/renderer/src/catalog-queries";
import { emptyFilters } from "../../src/renderer/src/catalog-filters";
import { emptyMoreFilters } from "../../src/renderer/src/more-filter-state";
import { createAppQueryClient } from "../../src/renderer/src/query-client";
import {
  didYouMeanQuery,
  mergeSearchPages,
  searchResultsQuery,
  searchTrendingQuery,
  type SearchResults,
} from "../../src/renderer/src/search-queries";

function media(id: number, title = `Title ${id}`): AniListCatalogMedia {
  return { id, type: "ANIME", title, coverUrl: "", genres: [], siteUrl: "" };
}
function catalogPage(page: number, ids: number[], hasNext: boolean): AniListCatalogPage {
  return {
    pageInfo: {
      currentPage: page,
      perPage: 30,
      lastPage: hasNext ? page + 1 : page,
      hasNextPage: hasNext,
    },
    items: ids.map((id) => media(id)),
  };
}
const more = (id: number): MoreCatalogItem =>
  ({ id, type: "MOVIE", title: `Movie ${id}`, genres: [] }) as unknown as MoreCatalogItem;

type Api = Parameters<typeof searchResultsQuery>[1] & Parameters<typeof catalogTrendingQuery>[1];
function api(overrides: Partial<AniStreamBridge> = {}): Api {
  return {
    browseAniList: vi.fn(async (input) =>
      catalogPage(input.page, [input.page * 10], input.page < 2),
    ),
    browseMore: vi.fn(),
    getTitleSuggestions: vi.fn(async () => []),
    searchMore: vi.fn(),
    getMoreTrending: vi.fn(),
    getLatestAnimeUpdates: vi.fn(),
    getLatestMangaUpdates: vi.fn(),
    getMalTrendingFallback: vi.fn(),
    getAniListFilterOptions: vi.fn(),
    getAniListPersonTitles: vi.fn(),
    cancelRequest: vi.fn(async () => undefined),
    ...overrides,
  } as unknown as Api;
}

const request = (query: string) => ({
  scope: "ANIME" as const,
  query,
  filters: emptyFilters(),
  moreFilters: emptyMoreFilters(),
  moreFiltered: false,
});

describe("search queries", () => {
  it("loads AniList result pages on request and shows them as one list", async () => {
    const bridge = api();
    const client = createAppQueryClient();
    const options = searchResultsQuery(request("Frieren"), bridge);

    // The first page, then one "Show more".
    const data = await client.fetchInfiniteQuery({ ...options, pages: 2 });
    const merged = mergeSearchPages(data);

    expect(merged).toMatchObject({ kind: "anilist", page: 2, hasNext: false });
    expect(merged.items.map((item) => item.id)).toEqual([10, 20]);
    expect(vi.mocked(bridge.browseAniList).mock.calls.map(([input]) => input.page)).toEqual([1, 2]);
  });

  it("labels results with their search and keeps them on screen while the next one loads", async () => {
    const bridge = api();
    const client = createAppQueryClient();
    const first = searchResultsQuery(request("One Pi"), bridge);
    const data = await client.fetchInfiniteQuery(first);
    expect(mergeSearchPages(data).query).toBe("One Pi");

    const keep = (next: ReturnType<typeof searchResultsQuery>) => {
      const placeholder = next.placeholderData as unknown as (
        previous: unknown,
        previousQuery: { queryKey: readonly unknown[] },
      ) => unknown;
      return placeholder(data, { queryKey: first.queryKey });
    };
    // Same section and filters: the previous search stays (dimmed) until "One Piece" answers.
    expect(keep(searchResultsQuery(request("One Piece"), bridge))).toBe(data);
    // A fresh search (other first letters) never shows the old titles.
    expect(keep(searchResultsQuery(request("Bl"), bridge))).toBe(undefined);
    // Another section or other filters never show the old results.
    expect(keep(searchResultsQuery({ ...request("One Piece"), scope: "MANGA" }, bridge))).toBe(
      undefined,
    );
    expect(
      keep(
        searchResultsQuery(
          { ...request("One Piece"), filters: { ...emptyFilters(), genre: "Action" } },
          bridge,
        ),
      ),
    ).toBe(undefined);
  });

  it("never repeats a movie or show across Show more batches", () => {
    const pages: SearchResults[] = [
      { kind: "more", items: [more(1), more(2)], next: { MOVIE: 2 } },
      { kind: "more", items: [more(2), more(3)], next: {} },
    ];
    const merged = mergeSearchPages({ pages, pageParams: [] });
    expect(merged.items.map((item) => item.id)).toEqual([1, 2, 3]);
  });

  it("never repeats an anime or manga when AniList's list shifts between pages", () => {
    const page = (number: number, ids: number[]): SearchResults => ({
      kind: "anilist",
      items: ids.map((id) => media(id)),
      page: number,
      hasNext: number < 2,
    });
    const merged = mergeSearchPages({ pages: [page(1, [1, 2]), page(2, [2, 3])], pageParams: [] });
    expect(merged.items.map((item) => item.id)).toEqual([1, 2, 3]);
    expect(merged).toMatchObject({ page: 2, hasNext: false });
  });

  const moreBatch = (type: string, page: number, pages: number) => ({
    items: [{ ...more(page), type }],
    pageInfo: {
      currentPage: page,
      totalPages: pages,
      totalResults: pages,
      hasNextPage: page < pages,
    },
  });

  it("loads further pages of a plain Movies & TV search", async () => {
    const searchMore = vi.fn(async (_query: string, type: string, page: number) =>
      moreBatch(type, page, type === "MOVIE" ? 3 : 2),
    );
    const options = searchResultsQuery(
      { ...request("star"), scope: "MORE" },
      api({ searchMore } as unknown as Partial<AniStreamBridge>),
    );
    const data = await createAppQueryClient().fetchInfiniteQuery({ ...options, pages: 5 });
    expect(searchMore.mock.calls.map(([, type, page]) => `${type} ${page}`)).toEqual([
      "MOVIE 1",
      "TV 1",
      "MOVIE 2",
      "TV 2",
      "MOVIE 3",
    ]);
    expect(mergeSearchPages(data)).toMatchObject({ next: {}, query: "star" });
    expect(mergeSearchPages(data).items).toHaveLength(5);
  });

  it("asks again for a type whose Show more failed", async () => {
    let failed = false;
    const browseMore = vi.fn(async ({ type, page }: { type: string; page: number }) => {
      if (type === "TV" && page === 2 && !failed) {
        failed = true;
        throw new Error("timeout");
      }
      return moreBatch(type, page, 3);
    });
    const options = searchResultsQuery(
      {
        ...request(""),
        scope: "MORE",
        moreFilters: { sort: "popular", year: 2020 },
        moreFiltered: true,
      },
      api({ browseMore } as unknown as Partial<AniStreamBridge>),
    );
    const data = await createAppQueryClient().fetchInfiniteQuery({ ...options, pages: 4 });
    expect(browseMore.mock.calls.map(([{ type, page }]) => `${type} ${page}`)).toEqual([
      "MOVIE 1",
      "TV 1",
      "MOVIE 2",
      "TV 2",
      "MOVIE 3",
      "TV 2",
      "TV 3",
    ]);
    expect(mergeSearchPages(data).items).toHaveLength(6);
  });

  it("shows the section's own Trending under an empty field without asking AniList again", async () => {
    const bridge = api({
      browseAniList: vi.fn(async () =>
        catalogPage(
          1,
          Array.from({ length: 20 }, (_, i) => i),
          false,
        ),
      ),
    });
    const client = createAppQueryClient();

    await client.fetchQuery(catalogTrendingQuery("ANIME", bridge));
    const trending = await client.fetchQuery(searchTrendingQuery("ANIME", bridge));

    expect(trending.items).toHaveLength(16);
    expect(bridge.browseAniList).toHaveBeenCalledTimes(1);
  });

  it("offers the closest popular title for a typo, or nothing", async () => {
    const bridge = api({
      browseAniList: vi.fn(async () => ({
        ...catalogPage(1, [], false),
        items: [media(1, "Frieren"), media(2, "Fire Force")],
      })),
    });
    const client = createAppQueryClient();

    await expect(client.fetchQuery(didYouMeanQuery("ANIME", "Freiren", bridge))).resolves.toBe(
      "Frieren",
    );
    await expect(
      client.fetchQuery(didYouMeanQuery("ANIME", "Completely different", bridge)),
    ).resolves.toBeNull();
    expect(vi.mocked(bridge.browseAniList).mock.calls[0]?.[0]).toMatchObject({
      query: "Freiren",
      sort: "POPULARITY_DESC",
    });
  });

  it("asks the typo-tolerant search only when AniList has no close title", async () => {
    // AniList matches whole words: a misspelled first word finds nothing, a real title does.
    const found = new Set(["Frieren: Beyond Journey's End", "Naruto"]);
    const bridge = api({
      browseAniList: vi.fn(async (input) => ({
        ...catalogPage(1, [], false),
        items: found.has(input.query ?? "") ? [media(1, input.query ?? "")] : [],
      })),
      getTitleSuggestions: vi.fn(async (_type, query) =>
        query === "Narto"
          ? ["Naruto: Shippuuden", "Naruto: Shippuden", "Naruto", "Boruto"]
          : ["Sousou no Frieren", "Frieren: Beyond Journey's End", "Haru"],
      ),
    });
    const client = createAppQueryClient();

    await expect(client.fetchQuery(didYouMeanQuery("ANIME", "Frierne", bridge))).resolves.toBe(
      "Frieren: Beyond Journey's End",
    );
    expect(bridge.getTitleSuggestions).toHaveBeenCalledWith("ANIME", "Frierne");
    // Equally close names prefer the nearest whole title, and only names AniList finds count.
    await expect(client.fetchQuery(didYouMeanQuery("ANIME", "Narto", bridge))).resolves.toBe(
      "Naruto",
    );
    // A far-off name from that search is still not offered.
    await expect(client.fetchQuery(didYouMeanQuery("ANIME", "Zzqx", bridge))).resolves.toBeNull();
  });

  it("offers nothing AniList cannot find", async () => {
    const bridge = api({
      browseAniList: vi.fn(async () => catalogPage(1, [], false)),
      getTitleSuggestions: vi.fn(async () => ["Naruto: Shippuuden"]),
    });
    await expect(
      createAppQueryClient().fetchQuery(didYouMeanQuery("ANIME", "Narto", bridge)),
    ).resolves.toBeNull();
  });

  it("keeps quiet when the typo-tolerant search fails", async () => {
    const bridge = api({
      browseAniList: vi.fn(async () => catalogPage(1, [], false)),
      getTitleSuggestions: vi.fn(async () => {
        throw new Error("offline");
      }),
    });
    await expect(
      createAppQueryClient().fetchQuery(didYouMeanQuery("ANIME", "Frierne", bridge)),
    ).resolves.toBeNull();
  });

  /** A bridge whose searches never answer, and the ID each one was sent with. */
  const waiting = () => {
    const ids: Array<[string, string]> = [];
    const never = (label: string, id?: string) => {
      ids.push([label, id!]);
      return new Promise<never>(() => undefined);
    };
    const bridge = api({
      browseAniList: vi.fn((input, id) => never(input.query ?? "", id)),
      searchMore: vi.fn((query, type, _page, id) => never(`${query} ${type}`, id)),
    });
    return { bridge, ids, cancelled: () => vi.mocked(bridge.cancelRequest).mock.calls.flat() };
  };

  it("cancels the search that newer typing replaced, and only that one", async () => {
    const { bridge, ids, cancelled } = waiting();
    const options = (query: string) => searchResultsQuery(request(query), bridge);
    const observer = new InfiniteQueryObserver(createAppQueryClient(), options("One Pi"));
    const stop = observer.subscribe(() => undefined);
    await vi.waitFor(() => expect(ids).toHaveLength(1));
    expect(cancelled()).toEqual([]);

    observer.setOptions(options("One Piece"));
    await vi.waitFor(() => expect(ids).toHaveLength(2));
    expect(ids.map(([query]) => query)).toEqual(["One Pi", "One Piece"]);
    expect(cancelled()).toEqual([ids[0][1]]);

    // Leaving Search drops the last one too.
    stop();
    expect(cancelled()).toEqual([ids[0][1], ids[1][1]]);
  });

  it("cancels both halves of a Movies & TV search", async () => {
    const { bridge, ids, cancelled } = waiting();
    const options = searchResultsQuery({ ...request("dune"), scope: "MORE" }, bridge);
    const stop = new InfiniteQueryObserver(createAppQueryClient(), options).subscribe(
      () => undefined,
    );
    await vi.waitFor(() => expect(ids).toHaveLength(2));
    stop();
    expect(cancelled()).toEqual(ids.map(([, id]) => id));
    expect(new Set(cancelled()).size).toBe(2);
  });

  it("cancels nothing once a search has answered", async () => {
    const bridge = api();
    const observer = new InfiniteQueryObserver(
      createAppQueryClient(),
      searchResultsQuery(request("Frieren"), bridge),
    );
    const stop = observer.subscribe(() => undefined);
    await vi.waitFor(() => expect(observer.getCurrentResult().isSuccess).toBe(true));
    stop();
    expect(bridge.cancelRequest).not.toHaveBeenCalled();
  });
});
