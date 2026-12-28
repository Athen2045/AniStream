import { infiniteQueryOptions, queryOptions, type InfiniteData } from "@tanstack/react-query";
import type {
  AniListCatalogMedia,
  AniListCatalogPage,
  AniListMediaType,
  AniListSearchExtras,
  AniListSearchPerson,
  AniStreamBridge,
  MoreCatalogItem,
  MoreMediaType,
} from "../../shared/contracts";
import { moreTypesFor, type MoreBrowseFilters, type MoreSort } from "../../shared/more-filters";
import { catalogTrendingQuery } from "./catalog-queries";
import { browseInput, filterKey, type CatalogFilterState } from "./catalog-filters";
import { moreKey } from "./more-format";
import { moreTrendingQuery } from "./more-queries";
import { closeTitles, closestTitle } from "./search-helpers";

export type SearchScope = "ANIME" | "MANGA" | "MORE";

export type SearchResults =
  | {
      kind: "anilist";
      items: AniListCatalogMedia[];
      page: number;
      hasNext: boolean;
      extras?: AniListSearchExtras;
      /** The search these results answer (search results only, not Trending). */
      query?: string;
    }
  | {
      kind: "more";
      items: MoreCatalogItem[];
      /** Next page per type while there is more. */
      next?: Partial<Record<MoreMediaType, number>>;
      /** The search these results answer (search results only, not Trending). */
      query?: string;
    };

type SearchApi = Pick<
  AniStreamBridge,
  | "browseAniList"
  | "getTitleSuggestions"
  | "browseMore"
  | "searchMore"
  | "getMoreTrending"
  | "getLatestAnimeUpdates"
  | "getLatestMangaUpdates"
  | "getMalTrendingFallback"
  | "getAniListFilterOptions"
  | "getAniListPersonTitles"
  | "cancelRequest"
>;

/**
 * Runs one search request the main process can cancel: once React Query drops the search (newer
 * typing or filters replaced it, or Search closed), it stops waiting for a provider slot.
 */
async function cancellable<T>(
  api: SearchApi,
  signal: AbortSignal,
  ask: (requestId: string) => Promise<T>,
): Promise<T> {
  signal.throwIfAborted();
  const requestId = `search:${crypto.randomUUID()}`;
  const cancel = (): void => void api.cancelRequest(requestId).catch(() => undefined);
  signal.addEventListener("abort", cancel, { once: true });
  try {
    return await ask(requestId);
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

const PAGE_SIZE = 30;
const TRENDING_SIZE = 16;
/** Results stay for a few minutes, so returning from a title shows them (with "more") at once. */
const RESULTS_STALE_MS = 5 * 60_000;

/** AniList's filter choices (genres, tags): asked once per app session; a failure is not kept. */
export function filterOptionsQuery(api: SearchApi = window.anistream) {
  return queryOptions({
    queryKey: ["search", "filter-options"] as const,
    queryFn: () => api.getAniListFilterOptions(),
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
  });
}

/**
 * "Trending now" under an empty field: the section's own Trending (the same cache the Anime,
 * Manga and More pages use, so opening Search asks nothing new), movies and shows alternating.
 */
export function searchTrendingQuery(scope: SearchScope, api: SearchApi = window.anistream) {
  return queryOptions({
    queryKey: ["search", "trending", scope] as const,
    queryFn: async ({ client }): Promise<SearchResults> => {
      if (scope !== "MORE") {
        const items = await client.ensureQueryData(catalogTrendingQuery(scope, api));
        return { kind: "anilist", items: items.slice(0, TRENDING_SIZE), page: 1, hasNext: false };
      }
      const [movies, shows] = await Promise.allSettled([
        client.ensureQueryData(moreTrendingQuery("MOVIE", 1, api)),
        client.ensureQueryData(moreTrendingQuery("TV", 1, api)),
      ]);
      const left = movies.status === "fulfilled" ? movies.value.items : [];
      const right = shows.status === "fulfilled" ? shows.value.items : [];
      const mixed: MoreCatalogItem[] = [];
      for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
        if (left[index]) mixed.push(left[index]);
        if (right[index]) mixed.push(right[index]);
      }
      return { kind: "more", items: mixed.slice(0, TRENDING_SIZE) };
    },
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
  });
}

/** Titles asked per genre whose tile Trending leaves (almost) empty. */
const GENRE_FILL_SIZE = 10;

/**
 * Popular titles for the genre tiles Trending cannot fill, so none stays without posters. One
 * small request per genre, once per app session; a genre that fails keeps its plain tile.
 */
export function genreFillQuery(
  scope: SearchScope,
  genres: readonly string[],
  api: SearchApi = window.anistream,
) {
  return queryOptions({
    queryKey: ["search", "genre-fill", scope, genres] as const,
    queryFn: async (): Promise<Array<AniListCatalogMedia | MoreCatalogItem>> => {
      const pages = await Promise.allSettled(
        genres.map((genre): Promise<{ items: Array<AniListCatalogMedia | MoreCatalogItem> }> =>
          scope === "MORE"
            ? api.browseMore({ type: "MOVIE", page: 1, genre, sort: "popular" })
            : api.browseAniList({
                type: scope,
                page: 1,
                perPage: GENRE_FILL_SIZE,
                genre,
                sort: "POPULARITY_DESC",
              }),
        ),
      );
      const loaded = pages.flatMap((page) => (page.status === "fulfilled" ? [page.value] : []));
      if (!loaded.length) throw new Error("Genre posters are unavailable.");
      return loaded.flatMap((page) => page.items.slice(0, GENRE_FILL_SIZE));
    },
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
  });
}

type ResultsPageParam = number | Partial<Record<MoreMediaType, number>>;

export interface SearchRequest {
  scope: SearchScope;
  /** The settled query ("" while only filters are set). */
  query: string;
  filters: CatalogFilterState;
  moreFilters: MoreBrowseFilters;
  /** Movies & TV with filters or a non-default sort: TMDB's filtered browse, both types. */
  moreFiltered: boolean;
}

/**
 * One search's results with "Show more" pages: AniList pages for Anime/Manga; for Movies & TV one
 * TMDB page per type, from its filtered browse with filters or its title search without.
 */
export function searchResultsQuery(request: SearchRequest, api: SearchApi = window.anistream) {
  const { scope, query, filters, moreFilters } = request;
  const filtersKey = scope === "MORE" ? JSON.stringify(moreFilters) : filterKey(filters);
  return infiniteQueryOptions({
    queryKey: ["search", "results", scope, query, filtersKey] as const,
    initialPageParam: (scope === "MORE"
      ? Object.fromEntries(moreTypesFor(moreFilters).map((type) => [type, 1]))
      : 1) as ResultsPageParam,
    queryFn: async ({ pageParam, signal }): Promise<SearchResults> => {
      if (scope === "MORE") {
        const pages = typeof pageParam === "number" ? {} : pageParam;
        return { kind: "more", ...(await loadMoreBatch(api, request, pages, signal)), query };
      }
      const page = typeof pageParam === "number" ? pageParam : 1;
      return {
        ...toAniListResults(
          await cancellable(api, signal, (id) =>
            api.browseAniList(browseInput(scope, page, PAGE_SIZE, query, filters), id),
          ),
        ),
        query,
      };
    },
    // While the next search loads, the one being edited stays on screen (dimmed), so results
    // change in place as you type instead of blinking out. Only the same section and filters, and
    // only while editing that search (same first letters): a fresh search never shows old titles.
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[2] === scope &&
      previousQuery.queryKey[4] === filtersKey &&
      sameSearchEdited(String(previousQuery.queryKey[3]), query)
        ? previous
        : undefined,
    getNextPageParam: (last): ResultsPageParam | undefined =>
      last.kind === "anilist"
        ? last.hasNext
          ? last.page + 1
          : undefined
        : last.next && Object.keys(last.next).length
          ? last.next
          : undefined,
    select: mergeSearchPages,
    staleTime: RESULTS_STALE_MS,
  });
}

/** Whether `next` is an edit of `previous` (both start with the same two letters). */
export function sameSearchEdited(previous: string, next: string): boolean {
  const head = (value: string) => value.trim().toLocaleLowerCase().slice(0, 2);
  return head(previous).length === 2 && head(previous) === head(next);
}

/** Every loaded page as one list; no title repeats when a provider's list shifts between pages. */
export function mergeSearchPages(data: InfiniteData<SearchResults, unknown>): SearchResults {
  const [first, ...rest] = data.pages;
  if (!first) return { kind: "anilist", items: [], page: 1, hasNext: false };
  return rest.reduce<SearchResults>((merged, page) => {
    if (merged.kind === "anilist" && page.kind === "anilist") {
      const seen = new Set(merged.items.map((item) => item.id));
      return {
        ...merged,
        items: [...merged.items, ...page.items.filter((item) => !seen.has(item.id))],
        page: page.page,
        hasNext: page.hasNext,
      };
    }
    if (merged.kind === "more" && page.kind === "more") {
      const seen = new Set(merged.items.map(moreKey));
      return {
        ...merged,
        items: [...merged.items, ...page.items.filter((item) => !seen.has(moreKey(item)))],
        next: page.next,
      };
    }
    return merged;
  }, first);
}

/**
 * "Did you mean": for an Anime/Manga search that found nothing, one AniList lookup on the first
 * word by popularity; a title within two typos, or null. AniList matches whole words, so a typo
 * in the first word ("Frierne") finds nothing there: then Kitsu's typo-tolerant search supplies
 * the candidate names, held to the same two-typo rule.
 */
export function didYouMeanQuery(
  type: AniListMediaType,
  query: string,
  api: SearchApi = window.anistream,
) {
  return queryOptions({
    queryKey: ["search", "did-you-mean", type, query] as const,
    queryFn: async ({ signal }): Promise<string | null> => {
      const first = query.split(/\s+/)[0] ?? "";
      const lookup = (text: string, perPage: number) =>
        cancellable(api, signal, (id) =>
          api.browseAniList({ type, page: 1, perPage, sort: "POPULARITY_DESC", query: text }, id),
        );
      const page = await lookup(first, 15);
      const fromAniList = closestTitle(
        query,
        page.items.map((item) => item.title),
      );
      if (fromAniList) return fromAniList;
      // Kitsu spells some titles differently from AniList ("Shippuuden"), and AniList matches whole
      // words, so a name is offered only once AniList finds something for it (at most two tries).
      signal.throwIfAborted();
      const names = await api.getTitleSuggestions(type, query).catch(() => []);
      for (const name of closeTitles(query, names).slice(0, 2)) {
        const found = await lookup(name, 1).catch(() => undefined);
        if (found?.items.length) return name;
      }
      return null;
    },
    staleTime: RESULTS_STALE_MS,
  });
}

/** A studio's or voice actor's titles in one section, opened from a search. */
export function personTitlesQuery(
  person: AniListSearchPerson,
  type: AniListMediaType,
  api: SearchApi = window.anistream,
) {
  return queryOptions({
    queryKey: ["search", "person", person.kind, person.id, type] as const,
    queryFn: () => api.getAniListPersonTitles(person.kind, person.id, type),
    staleTime: RESULTS_STALE_MS,
  });
}

/**
 * One batch of More pages (one per type): the filtered browse merged in the chosen order, or a
 * plain title search with the most voted first. A type that fails while the other answers keeps
 * its page in `next`, so "Show more" asks for it again.
 */
async function loadMoreBatch(
  api: SearchApi,
  { query, moreFilters: filters, moreFiltered }: SearchRequest,
  pages: Partial<Record<MoreMediaType, number>>,
  signal: AbortSignal,
): Promise<{ items: MoreCatalogItem[]; next: Partial<Record<MoreMediaType, number>> }> {
  const types = (Object.keys(pages) as MoreMediaType[]).filter((type) => pages[type]);
  const responses = await Promise.allSettled(
    types.map((type) =>
      cancellable(api, signal, (id) =>
        moreFiltered
          ? api.browseMore(
              {
                type,
                page: pages[type]!,
                sort: filters.sort,
                ...(query ? { query } : {}),
                ...(filters.genre ? { genre: filters.genre } : {}),
                ...(filters.language ? { language: filters.language } : {}),
                ...(filters.year !== undefined ? { year: filters.year } : {}),
                ...(filters.minScore !== undefined ? { minScore: filters.minScore } : {}),
              },
              id,
            )
          : api.searchMore(query, type, pages[type]!, id),
      ),
    ),
  );
  const failure = responses.find((response) => response.status === "rejected");
  if (failure?.status === "rejected" && responses.every(({ status }) => status === "rejected"))
    throw failure.reason;
  const next: Partial<Record<MoreMediaType, number>> = {};
  const lists: MoreCatalogItem[][] = [];
  responses.forEach((response, index) => {
    const type = types[index];
    if (response.status === "rejected") {
      next[type] = pages[type];
      return;
    }
    const { items, pageInfo } = response.value;
    lists.push(items);
    if (pageInfo.hasNextPage) next[type] = pageInfo.currentPage + 1;
  });
  return {
    items: moreFiltered
      ? mergeMore(lists, filters.sort)
      : lists.flat().sort((a, b) => (b.voteCount ?? 0) - (a.voteCount ?? 0)),
    next,
  };
}

/** Movies and shows together: alternating for popularity, by rating or date otherwise. */
function mergeMore(lists: MoreCatalogItem[][], sort: MoreSort): MoreCatalogItem[] {
  if (sort === "rated") return lists.flat().sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  if (sort === "newest")
    return lists.flat().sort((a, b) => (b.releaseDate ?? "").localeCompare(a.releaseDate ?? ""));
  const mixed: MoreCatalogItem[] = [];
  for (let index = 0; index < Math.max(0, ...lists.map((list) => list.length)); index += 1)
    for (const list of lists) if (list[index]) mixed.push(list[index]);
  return mixed;
}

function toAniListResults(page: AniListCatalogPage): SearchResults {
  return {
    kind: "anilist",
    items: page.items,
    page: page.pageInfo.currentPage,
    hasNext: page.pageInfo.hasNextPage,
    extras: page.searchExtras,
  };
}
