import { randomBytes } from "node:crypto";
import { shell } from "electron";
import { AniListUnavailableError, asUnavailable } from "./errors";
import type {
  AiringSchedule,
  AiringScheduleInput,
  AniListAuthState,
  AniListCatalogMedia,
  AniListCatalogPage,
  AniListDashboard,
  AniListMediaType,
  BrowseAniListInput,
  UpdateAniListEntryInput,
} from "../../shared/contracts";
import { createBoundedCache } from "./cache";
import type { RequestWait } from "../provider-transport";
import { loadPersonalAiring } from "./personal-airing";
import { loadAiringSchedule } from "./airing-schedule";
import { normalizeFilterOptions } from "./filter-options";
import {
  FILTER_KEYS,
  parseBrowseFilters,
  releasedOnly,
  type AniListFilterOptions,
} from "../../shared/anilist-filters";
import {
  loadRecommendationSeeds,
  loadRecommendationByMalIds,
  loadRecommendationTrending,
  type RecommendationSeedData,
} from "./recommendation-seeds";
import type { RecommendationItemFeatures } from "../../shared/recommendations";
import type { PersonalAiringUpdate } from "../../shared/personal-library";
import {
  normalizeAiringUpdatesPage,
  normalizeCatalogPage,
  normalizePersonTitles,
  normalizeSearchExtras,
  normalizeGroups,
  normalizeListEntry,
  normalizeMediaDetail,
  normalizeSeriesGraph,
  normalizeProfile,
} from "./normalize";
import {
  ADD_ENTRY_MUTATION,
  AIRING_UPDATES_QUERY,
  BROWSE_MEDIA_QUERY,
  CHARACTER_TITLES_QUERY,
  SEARCH_MEDIA_QUERY,
  STUDIO_TITLES_QUERY,
  FILTER_OPTIONS_QUERY,
  DASHBOARD_QUERY,
  DELETE_ENTRY_MUTATION,
  MEDIA_DETAIL_QUERY,
  ANIME_SERIES_GRAPH_QUERY,
  MANGA_KIND_HINTS_QUERY,
  UPDATE_ENTRY_MUTATION,
  VIEWER_QUERY,
  type AiringUpdatesResponse,
  type BrowseResponse,
  type PersonTitlesResponse,
  type SearchResponse,
  type FilterOptionsResponse,
  type DashboardResponse,
  type GraphQlEnvelope,
  type MangaKindHintsResponse,
  type MediaDetailResponse,
  MEDIA_BY_IDS_QUERY,
  type SaveEntryResponse,
  type ViewerResponse,
} from "./queries";
import { createRequestGate, type RequestGate } from "./request-queue";
import { deleteSession, isMissingFileError, loadSession, saveSession } from "./session-store";
import { parseAniListMangaKindHints, type AniListMangaKindHint } from "../manga-kind";
import { AuthorizationTransaction } from "./authorization-transaction";
import type {
  AniListListEntrySummary,
  AniListMediaDetail,
  AnimeSeriesNode,
  AniListProfile,
  LatestAnimeUpdate,
  LatestUpdatesPage,
} from "../../shared/contracts";

const ANILIST_CLIENT_ID = "48271";
const ANILIST_REDIRECT_URI = "anistream://auth/anilist";
const ANILIST_GRAPHQL_URL = "https://graphql.anilist.co";
const ANILIST_AUTHORIZE_URL = "https://anilist.co/api/v2/oauth/authorize";

// AniList documents 90 req/min normally with a 30 req/min degraded-state warning (API.md).
// The client stays conservative and starts at 25 req/min while that warning remains.
const REQUESTS_PER_MINUTE = 25;
const DEFAULT_REQUEST_MIN_INTERVAL_MS = 350;
const MAX_REQUEST_MIN_INTERVAL_MS = 10_000;
const BROWSE_CACHE_TTL_MS = 2 * 60_000;
const DASHBOARD_CACHE_TTL_MS = 30_000;
const DETAIL_CACHE_TTL_MS = 5 * 60_000;
// New episodes air continuously; refetch the "latest updates" rail at most every 5 minutes.
const AIRING_CACHE_TTL_MS = 5 * 60_000;
// Airing times rarely move within a day; a week's schedule is reused for 30 minutes.
const SCHEDULE_CACHE_TTL_MS = 30 * 60_000;
// Genre and tag vocabularies change a few times a year.
const FILTER_OPTIONS_CACHE_TTL_MS = 24 * 60 * 60_000;
const LATEST_UPDATE_PAGE_SIZE = 21;
const MANGA_KIND_CACHE_TTL_MS = 24 * 60 * 60_000;
// Used only when AniList's 429 response has no Retry-After header to honor.
const DEFAULT_RATE_LIMIT_PAUSE_MS = 60_000;
const MAX_RATE_LIMIT_PAUSE_MS = 10 * 60_000;
/** Below any real FuzzyDateInt (YYYYMMDD); asking for more leaves undated titles out. */
const FIRST_DATE = 10_000_000;
const AUTHORIZATION_TIMEOUT_MS = 5 * 60_000;
const REQUEST_TIMEOUT_MS = 20_000;

// TODO: Move this public client ID into a small build-time config module if AniList changes it.
// Warning: this is the public OAuth client ID. Never put a client secret or access token beside it.

export class AniListClient {
  public getRecommendationSeeds(
    ids: number[],
    signal?: AbortSignal,
  ): Promise<RecommendationSeedData> {
    return loadRecommendationSeeds(
      (query, variables) =>
        this.publicRequest(query, variables, `recommendation-seeds:${ids.join(",")}`, signal),
      ids,
    );
  }
  public getRecommendationTrending(
    type: AniListMediaType,
    signal?: AbortSignal,
  ): Promise<RecommendationItemFeatures[]> {
    return loadRecommendationTrending(
      (query, variables) =>
        this.publicRequest(query, variables, `recommendation-trending:${type}`, signal),
      type,
    );
  }
  /** Features for exact MyAnimeList IDs ("Try something new" candidates), one request ≤ 50. */
  public getRecommendationByMalIds(
    type: AniListMediaType,
    malIds: number[],
    signal?: AbortSignal,
  ): Promise<RecommendationItemFeatures[]> {
    const key = [...new Set(malIds)].sort((a, b) => a - b).join(",");
    return loadRecommendationByMalIds(
      (query, variables) =>
        this.publicRequest(query, variables, `recommendation-by-mal:${type}:${key}`, signal),
      type,
      malIds,
    );
  }
  private readonly personalAiringCache = createBoundedCache<PersonalAiringUpdate[]>({
    maxEntries: 8,
    ttlMs: AIRING_CACHE_TTL_MS,
  });
  public async getPersonalAnimeUpdates(ids: number[]): Promise<PersonalAiringUpdate[]> {
    const normalized = [...new Set(ids)].sort((a, b) => a - b).slice(0, 24);
    const key = normalized.join(",");
    const cached = this.personalAiringCache.get(key);
    if (cached) return cached;
    const result = await loadPersonalAiring(
      (query, variables) => this.publicRequest(query, variables, `personal-airing:${key}`),
      normalized,
    );
    this.personalAiringCache.set(key, result);
    return result;
  }
  private readonly scheduleCache = createBoundedCache<AiringSchedule>({
    maxEntries: 12,
    ttlMs: SCHEDULE_CACHE_TTL_MS,
  });
  public async getAiringSchedule(input: AiringScheduleInput): Promise<AiringSchedule> {
    const ids = input.mediaIds ? [...new Set(input.mediaIds)].sort((a, b) => a - b) : undefined;
    const key = `${input.start}:${input.end}:${ids ? ids.join(",") : "all"}`;
    const cached = this.scheduleCache.get(key);
    if (cached) return cached;
    const result = await loadAiringSchedule(
      (query, variables) =>
        this.publicRequest(query, variables, `schedule:${key}:${String(variables.page)}`),
      { start: input.start, end: input.end, mediaIds: ids },
    );
    this.scheduleCache.set(key, result);
    return result;
  }
  private filterOptions?: { value: AniListFilterOptions; expiresAt: number };
  public async getFilterOptions(): Promise<AniListFilterOptions> {
    if (this.filterOptions && this.filterOptions.expiresAt > Date.now())
      return this.filterOptions.value;
    const response = await this.publicRequest<FilterOptionsResponse>(
      FILTER_OPTIONS_QUERY,
      {},
      "filter-options",
    );
    const value = normalizeFilterOptions(response);
    if (value.genres.length) {
      this.filterOptions = { value, expiresAt: Date.now() + FILTER_OPTIONS_CACHE_TTL_MS };
    }
    return value;
  }
  private token?: string;
  /** Random value sent with the sign-in and required back in its callback (audit finding 12). */
  private pendingState?: string;
  private profile?: AniListProfile;
  private readonly authorization: AuthorizationTransaction;
  private readonly requestGate: RequestGate = createRequestGate({
    requestsPerMinute: REQUESTS_PER_MINUTE,
    // AniList documents a separate burst limiter without publishing its threshold.
    // Space starts conservatively; keep this main-process policy locally configurable.
    minIntervalMs: parseAniListMinIntervalMs(process.env.ANISTREAM_ANILIST_MIN_INTERVAL_MS),
  });
  private readonly browseCache = createBoundedCache<AniListCatalogPage>({
    maxEntries: 40,
    ttlMs: BROWSE_CACHE_TTL_MS,
  });
  private readonly dashboardCache = createBoundedCache<AniListDashboard>({
    maxEntries: 2,
    ttlMs: DASHBOARD_CACHE_TTL_MS,
  });
  private readonly detailCache = createBoundedCache<AniListMediaDetail>({
    maxEntries: 60,
    ttlMs: DETAIL_CACHE_TTL_MS,
  });
  private readonly seriesGraphCache = createBoundedCache<AnimeSeriesNode[]>({
    maxEntries: 120,
    ttlMs: 24 * 60 * 60_000,
  });
  private readonly airingCache = createBoundedCache<LatestUpdatesPage<LatestAnimeUpdate>>({
    maxEntries: 20,
    ttlMs: AIRING_CACHE_TTL_MS,
  });
  private readonly mangaKindCache = createBoundedCache<AniListMangaKindHint>({
    maxEntries: 240,
    ttlMs: MANGA_KIND_CACHE_TTL_MS,
  });

  public constructor(
    private readonly tokenPath: string,
    private readonly emitState: (state: AniListAuthState) => void,
  ) {
    this.authorization = new AuthorizationTransaction({
      timeoutMs: AUTHORIZATION_TIMEOUT_MS,
      onTimeout: () => {
        this.pendingState = undefined;
        this.emitState({
          status: "error",
          message: "AniList sign-in timed out. Start it again when you are ready.",
        });
      },
    });
  }

  public async restore(): Promise<AniListAuthState> {
    try {
      const { session, shouldReEncrypt } = await loadSession(this.tokenPath);
      this.token = session.token;
      this.profile = session.profile;

      if (shouldReEncrypt) {
        await this.persistToken(session.token);
      }

      if (!this.profile) {
        this.profile = await this.fetchProfile();
        await this.persistToken(session.token);
      }
      return { status: "signed-in", profile: this.profile };
    } catch (error) {
      if (isMissingFileError(error)) return { status: "signed-out" };
      this.token = undefined;
      this.profile = undefined;
      return {
        status: "error",
        message: "AniStream could not restore the saved AniList session.",
      };
    }
  }

  public getState(): AniListAuthState {
    if (this.authorization.active) return { status: "authorizing" };
    if (this.profile) return { status: "signed-in", profile: this.profile };
    return { status: "signed-out" };
  }

  public async startLogin(): Promise<void> {
    const authorizeUrl = new URL(ANILIST_AUTHORIZE_URL);
    authorizeUrl.searchParams.set("client_id", ANILIST_CLIENT_ID);
    // AniList's implicit-grant example intentionally sends no redirect_uri. The
    // callback is selected from the redirect URL registered for this client.
    authorizeUrl.searchParams.set("response_type", "token");
    // Only a callback carrying this sign-in's own state is accepted, so a page that opens an
    // `anistream://` link with someone else's token cannot sign the app into their account.
    const state = randomBytes(16).toString("base64url");
    authorizeUrl.searchParams.set("state", state);
    this.pendingState = state;

    this.authorization.begin();
    this.emitState({ status: "authorizing" });

    try {
      await shell.openExternal(authorizeUrl.toString());
    } catch (error) {
      this.authorization.cancel();
      this.emitState({
        status: "error",
        message: error instanceof Error ? error.message : "AniList sign-in could not be started.",
      });
      throw error;
    }
  }

  public async handleCallback(callbackUrl: string): Promise<void> {
    // A callback without this sign-in's state did not come from it: ignore it entirely, so it can
    // neither sign the app in nor end the sign-in the viewer is really doing (audit finding 12).
    if (!this.pendingState || callbackState(callbackUrl) !== this.pendingState) {
      if (this.authorization.active)
        console.warn("AniStream ignored an AniList callback that did not match this sign-in.");
      return;
    }
    this.pendingState = undefined;
    try {
      const result = await this.authorization.handleCallback(async (signal) => {
        const url = new URL(callbackUrl);
        const expectedCallback = new URL(ANILIST_REDIRECT_URI);
        if (
          url.protocol !== expectedCallback.protocol ||
          url.hostname !== expectedCallback.hostname ||
          url.pathname !== expectedCallback.pathname
        ) {
          throw new Error("AniStream received an invalid AniList callback.");
        }

        const params = new URLSearchParams(url.hash.startsWith("#") ? url.hash.slice(1) : url.hash);
        const token = params.get("access_token");
        if (!token) {
          const reason =
            url.searchParams.get("error_description") ??
            url.searchParams.get("error") ??
            params.get("error_description") ??
            params.get("error");
          throw new Error(reason ?? "AniList did not return an access token.");
        }

        this.token = token;
        this.profile = await this.fetchProfile();
        if (signal.aborted) throw new DOMException("AniList sign-in was cancelled.", "AbortError");
        await this.persistToken(token);
      });
      if (!result.handled) return;
      if (!this.profile) throw new Error("AniList profile loading did not complete.");
      this.emitState({ status: "signed-in", profile: this.profile });
    } catch (error) {
      await this.clearSession();
      this.emitState({
        status: "error",
        message: error instanceof Error ? error.message : "AniList sign-in failed.",
      });
    }
  }

  public cancelLogin(): void {
    this.pendingState = undefined;
    if (!this.authorization.cancel()) return;
    this.emitState(
      this.profile ? { status: "signed-in", profile: this.profile } : { status: "signed-out" },
    );
  }

  public async logout(): Promise<void> {
    this.authorization.cancel();
    await this.clearSession();
    this.emitState({ status: "signed-out" });
  }

  public async getDashboard(): Promise<AniListDashboard> {
    const profile = this.profile ?? (await this.fetchProfile());
    this.profile = profile;
    const cacheKey = `dashboard:${profile.id}`;
    const cached = this.dashboardCache.get(cacheKey);
    if (cached) return cached;

    const response = await this.request<DashboardResponse>(
      DASHBOARD_QUERY,
      {
        userId: profile.id,
      },
      cacheKey,
    );

    const dashboard = {
      profile: await this.refreshProfile(profile, response.viewer),
      animeLists: normalizeGroups(response.anime, "ANIME"),
      mangaLists: normalizeGroups(response.manga, "MANGA"),
      fetchedAt: new Date().toISOString(),
    };
    this.dashboardCache.set(cacheKey, dashboard);
    return dashboard;
  }

  public async updateEntry(input: UpdateAniListEntryInput): Promise<AniListListEntrySummary> {
    if (!Number.isInteger(input.id) || input.id <= 0) {
      throw new Error("Invalid AniList entry.");
    }

    const response = await this.request<SaveEntryResponse>(
      UPDATE_ENTRY_MUTATION,
      {
        id: input.id,
        status: input.status,
        score: input.score,
        progress: input.progress,
        progressVolumes: input.progressVolumes,
        repeat: input.repeat,
        notes: input.notes,
      },
      // No dedupe key: identical concurrent mutations must never be silently merged.
    );
    this.invalidateViewerData();
    return normalizeListEntry(response.SaveMediaListEntry);
  }

  public async browseMedia(
    input: BrowseAniListInput,
    wait: RequestWait = {},
  ): Promise<AniListCatalogPage> {
    if (input.type !== "ANIME" && input.type !== "MANGA") {
      throw new Error("Invalid media type.");
    }
    if (!Number.isInteger(input.page) || input.page < 1 || input.page > 10_000) {
      throw new Error("Invalid catalog page.");
    }

    const perPage = input.perPage ?? 20;
    if (!Number.isInteger(perPage) || perPage < 1 || perPage > 30) {
      throw new Error("AniList pages must contain between 1 and 30 titles.");
    }

    const query = input.query?.trim();
    if (query && (query.length < 2 || query.length > 120)) {
      throw new Error("Search with between 2 and 120 characters.");
    }

    const allowedSorts = [
      "TRENDING_DESC",
      "POPULARITY_DESC",
      "SCORE_DESC",
      "START_DATE_DESC",
    ] as const;
    const sort = allowedSorts.includes(input.sort ?? "TRENDING_DESC")
      ? (input.sort ?? "TRENDING_DESC")
      : "TRENDING_DESC";

    const genre = input.genre?.trim();
    if (genre && (genre.length < 2 || genre.length > 80)) {
      throw new Error("Invalid AniList genre filter.");
    }

    const filters = parseBrowseFilters(input.type, { ...input });
    const filterKey = FILTER_KEYS.map((key) => filters[key] ?? "").join(":");
    const cacheKey = `browse:${input.type}:${input.page}:${perPage}:${sort}:${genre ?? ""}:${filterKey}:${query ?? ""}`;
    const cached = this.browseCache.get(cacheKey);
    if (cached) return cached;

    // AniList's seasonYear describes anime seasons; a manga's year is its start date.
    const animeYear = input.type === "ANIME" ? filters.year : undefined;
    const mangaYear = input.type === "MANGA" ? filters.year : undefined;
    // FuzzyDateInt is YYYYMMDD; YYYY0000 marks a year-only date, so bound just outside it.
    const yearFrom = mangaYear === undefined ? undefined : mangaYear * 10_000 - 1;
    const yearTo = mangaYear === undefined ? undefined : (mangaYear + 1) * 10_000;
    // AniList lists undated titles (mostly cancelled ones) first by date, so "Newest" also asks
    // for a real date, up to today.
    const released = sort === "START_DATE_DESC" && releasedOnly(filters);
    // A first page of a text search also asks for the other section's matches and matching
    // characters and studios, in the same request (no extra AniList call).
    const withExtras = Boolean(query) && input.page === 1;
    const response = await this.publicRequest<SearchResponse>(
      withExtras ? SEARCH_MEDIA_QUERY : BROWSE_MEDIA_QUERY,
      {
        page: input.page,
        perPage,
        type: input.type,
        ...(withExtras ? { otherType: input.type === "ANIME" ? "MANGA" : "ANIME" } : {}),
        search: query || undefined,
        genre: genre || undefined,
        sort: [sort],
        format: filters.format,
        status: filters.status,
        statusNot: released ? "NOT_YET_RELEASED" : undefined,
        season: filters.season,
        seasonYear: animeYear,
        startDateGreater: released ? Math.max(yearFrom ?? 0, FIRST_DATE) : yearFrom,
        startDateLesser: released ? Math.min(yearTo ?? Infinity, dayAfter(new Date())) : yearTo,
        countryOfOrigin: filters.country,
        tag: filters.tag,
        // AniList only offers "greater than"; "8+" includes 80 itself.
        averageScoreGreater: filters.minScore === undefined ? undefined : filters.minScore - 1,
      },
      cacheKey,
      wait.signal,
      wait.priority,
    );
    const page = normalizeCatalogPage(response.Page, input.type);
    if (withExtras && query) page.searchExtras = normalizeSearchExtras(response, query, input.type);
    this.browseCache.set(cacheKey, page);
    return page;
  }

  /** The titles a search's character appears in, or its studio made, of one type. */
  public async getPersonTitles(
    kind: "character" | "studio",
    id: number,
    type: AniListMediaType,
    signal?: AbortSignal,
  ): Promise<AniListCatalogMedia[]> {
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error("Invalid AniList id.");
    const cacheKey = `person:${kind}:${id}`;
    const response = await this.publicRequest<PersonTitlesResponse>(
      kind === "character" ? CHARACTER_TITLES_QUERY : STUDIO_TITLES_QUERY,
      { id },
      cacheKey,
      signal,
      true,
    );
    return normalizePersonTitles(kind === "character" ? response.Character : response.Studio, type);
  }

  public async getLatestAnimeUpdates(page: number): Promise<LatestUpdatesPage<LatestAnimeUpdate>> {
    if (!Number.isInteger(page) || page < 1 || page > 5_000) {
      throw new Error("Invalid latest anime page.");
    }
    const cacheKey = `latest:${page}`;
    const cached = this.airingCache.get(cacheKey);
    if (cached) return cached;

    // Request more schedules than needed because consecutive rows can repeat a
    // title after batch uploads; normalization keeps the newest row per title.
    const response = await this.publicRequest<AiringUpdatesResponse>(
      AIRING_UPDATES_QUERY,
      { page, perPage: 50 },
      `airing:${page}`,
    );
    const updates = normalizeAiringUpdatesPage(response.Page, LATEST_UPDATE_PAGE_SIZE);
    this.airingCache.set(cacheKey, updates);
    return updates;
  }

  private readonly mediaByIdsCache = createBoundedCache<AniListCatalogMedia[]>({
    maxEntries: 12,
    ttlMs: 30 * 60_000,
  });
  /** Up to 12 exact titles in the order asked (missing or adult ones are left out). */
  public async getMediaByIds(
    ids: number[],
    type: AniListMediaType,
  ): Promise<AniListCatalogMedia[]> {
    const wanted = [...new Set(ids)].slice(0, 12);
    if (!wanted.length) return [];
    const key = `${type}:${[...wanted].sort((a, b) => a - b).join(",")}`;
    let media = this.mediaByIdsCache.get(key);
    if (!media) {
      const response = await this.publicRequest<BrowseResponse>(
        MEDIA_BY_IDS_QUERY,
        { ids: wanted, type },
        `media-by-ids:${key}`,
      );
      media = normalizeCatalogPage(response.Page, type).items;
      this.mediaByIdsCache.set(key, media);
    }
    const byId = new Map(media.map((item) => [item.id, item]));
    return wanted.flatMap((id) => byId.get(id) ?? []);
  }

  public async getMangaKindHints(ids: number[]): Promise<Map<number, AniListMangaKindHint>> {
    const uniqueIds = [
      ...new Set(ids.filter((id) => Number.isInteger(id) && id > 0 && id <= 2_147_483_647)),
    ].slice(0, 50);
    const hints = new Map<number, AniListMangaKindHint>();
    const missing: number[] = [];
    for (const id of uniqueIds) {
      const cached = this.mangaKindCache.get(String(id));
      if (cached) hints.set(id, cached);
      else missing.push(id);
    }
    if (!missing.length) return hints;

    const response = await this.publicRequest<MangaKindHintsResponse>(
      MANGA_KIND_HINTS_QUERY,
      { ids: missing },
      `manga-kind:${missing.join(",")}`,
    );
    const page = asRecord(response.Page, "AniList returned invalid manga-kind data.");
    for (const hint of parseAniListMangaKindHints(page)) {
      this.mangaKindCache.set(String(hint.aniListId), hint);
      hints.set(hint.aniListId, hint);
    }
    return hints;
  }

  public async getMediaDetail(
    id: number,
    type: AniListMediaType,
    fresh = false,
  ): Promise<AniListMediaDetail> {
    if (!Number.isInteger(id) || id <= 0) throw new Error("Invalid AniList media.");
    if (type !== "ANIME" && type !== "MANGA") throw new Error("Invalid media type.");

    // Include the active profile in the key so the signed-in list-entry context
    // can be cached safely for this single-user app.
    const cacheKey = `detail:${this.profile?.id ?? "public"}:${type}:${id}`;
    const cached = this.detailCache.get(cacheKey);
    if (cached && !fresh) return cached;

    const response = await this.publicRequest<MediaDetailResponse>(
      MEDIA_DETAIL_QUERY,
      { id, type },
      fresh ? undefined : cacheKey,
    );
    const detail = normalizeMediaDetail(response.Media, type);
    this.detailCache.set(cacheKey, detail);
    return detail;
  }

  /** Two hops of an anime's series graph (cached a day); see `ANIME_SERIES_GRAPH_QUERY`. */
  public async getAnimeSeriesGraph(id: number): Promise<AnimeSeriesNode[]> {
    if (!Number.isInteger(id) || id <= 0) throw new Error("Invalid AniList media.");
    const cacheKey = `series-graph:${id}`;
    const cached = this.seriesGraphCache.get(cacheKey);
    if (cached) return cached;
    const response = await this.publicRequest<{ Media: unknown }>(
      ANIME_SERIES_GRAPH_QUERY,
      { id },
      cacheKey,
    );
    const graph = normalizeSeriesGraph(response.Media);
    this.seriesGraphCache.set(cacheKey, graph);
    return graph;
  }

  public async addEntry(mediaId: number): Promise<AniListListEntrySummary> {
    if (!Number.isInteger(mediaId) || mediaId <= 0) throw new Error("Invalid AniList media.");
    const response = await this.request<SaveEntryResponse>(ADD_ENTRY_MUTATION, { mediaId });
    this.invalidateViewerData();
    return normalizeListEntry(response.SaveMediaListEntry);
  }

  public async deleteEntry(id: number): Promise<void> {
    if (!Number.isInteger(id) || id <= 0) throw new Error("Invalid AniList entry.");
    await this.request(DELETE_ENTRY_MUTATION, { id });
    this.invalidateViewerData();
  }

  /**
   * The saved profile is only a startup snapshot. Each dashboard load carries the current Viewer,
   * so a new picture, banner, name or stats from AniList replace it here. A malformed or
   * different-account Viewer keeps the snapshot.
   */
  private async refreshProfile(saved: AniListProfile, viewer: unknown): Promise<AniListProfile> {
    let current: AniListProfile;
    try {
      current = normalizeProfile(viewer);
    } catch {
      return saved;
    }
    if (current.id !== saved.id || this.profile?.id !== saved.id) return saved;
    if (JSON.stringify(current) === JSON.stringify(saved)) return saved;
    this.profile = current;
    if (this.token) await this.persistToken(this.token).catch(() => undefined);
    this.emitState({ status: "signed-in", profile: current });
    return current;
  }

  private async fetchProfile(): Promise<AniListProfile> {
    const response = await this.request<ViewerResponse>(VIEWER_QUERY, {}, "viewer");
    return normalizeProfile(response.Viewer);
  }

  private async request<T = unknown>(
    query: string,
    variables: Record<string, unknown> = {},
    dedupeKey?: string,
  ): Promise<T> {
    if (!this.token) throw new Error("Connect your AniList account first.");
    const token = this.token;
    const deadline = requestDeadline();

    return this.requestGate.run(
      dedupeKey,
      async () => {
        const response = await fetch(ANILIST_GRAPHQL_URL, {
          method: "POST",
          headers: {
            Accept: "application/json",
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ query, variables }),
          signal: deadline,
        }).catch((error: unknown) => {
          throw asUnavailable(error);
        });

        return this.parseGraphQlResponse<T>(response);
      },
      deadline,
    );
  }

  private async publicRequest<T = unknown>(
    query: string,
    variables: Record<string, unknown> = {},
    dedupeKey?: string,
    signal?: AbortSignal,
    priority = false,
  ): Promise<T> {
    const headers: Record<string, string> = {
      Accept: "application/json",
      "Content-Type": "application/json",
    };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    const deadline = requestDeadline(signal);

    return this.requestGate.run(
      dedupeKey,
      async () => {
        const response = await fetch(ANILIST_GRAPHQL_URL, {
          method: "POST",
          headers,
          body: JSON.stringify({ query, variables }),
          signal: deadline,
        }).catch((error: unknown) => {
          // The caller cancelled; AniList is not at fault, and whoever shares the request reruns it.
          if (signal?.aborted) throw error;
          throw asUnavailable(error);
        });

        return this.parseGraphQlResponse<T>(response);
      },
      deadline,
      { priority },
    );
  }

  /**
   * Shared response handling for both authenticated and public GraphQL calls. A 429
   * pauses the shared request gate for the server's Retry-After duration (falling back
   * to a conservative default when the header is absent) instead of just surfacing the
   * error, matching API.md: "On 429, stop the queue until Retry-After/reset."
   */
  private async parseGraphQlResponse<T>(response: Response): Promise<T> {
    if (response.status === 429) {
      const retryAfterMs = Math.min(
        MAX_RATE_LIMIT_PAUSE_MS,
        Math.max(
          parseRetryAfterMs(response.headers.get("retry-after")),
          parseRateLimitResetMs(response.headers.get("x-ratelimit-reset")) ?? 0,
        ),
      );
      this.requestGate.reportRateLimited(retryAfterMs);
      throw new AniListUnavailableError(
        "AniList is rate-limiting requests right now. AniStream will pause new requests briefly — please try again shortly.",
      );
    }

    const remainingHeader = response.headers.get("x-ratelimit-remaining");
    const remaining = remainingHeader === null ? undefined : Number(remainingHeader);
    if (remaining !== undefined && Number.isFinite(remaining) && remaining <= 0) {
      this.requestGate.reportRateLimited(
        parseRateLimitResetMs(response.headers.get("x-ratelimit-reset")) ??
          DEFAULT_RATE_LIMIT_PAUSE_MS,
      );
    }

    if (response.status >= 500) {
      throw new AniListUnavailableError(`AniList is unavailable right now (${response.status}).`);
    }
    const envelope = (await response.json()) as GraphQlEnvelope<T>;
    if (!response.ok || envelope.errors?.length || !envelope.data) {
      const message = envelope.errors?.[0]?.message;
      throw new Error(
        typeof message === "string" ? message : `AniList request failed (${response.status}).`,
      );
    }
    return envelope.data;
  }

  private async persistToken(token: string): Promise<void> {
    await saveSession(this.tokenPath, { token, profile: this.profile });
  }

  private async clearSession(): Promise<void> {
    this.authorization.cancel();
    this.token = undefined;
    this.profile = undefined;
    await deleteSession(this.tokenPath);
    this.invalidateViewerData();
  }

  /** Drops every cached response so titles are re-read in the current title language. */
  public clearCachedResponses(): void {
    for (const cache of [
      this.personalAiringCache,
      this.scheduleCache,
      this.browseCache,
      this.dashboardCache,
      this.detailCache,
      this.seriesGraphCache,
      this.airingCache,
      this.mangaKindCache,
      this.mediaByIdsCache,
    ])
      cache.clear();
  }

  private invalidateViewerData(): void {
    this.dashboardCache.clear();
    this.detailCache.clear();
  }
}

function asRecord(value: unknown, message: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(message);
  return value as Record<string, unknown>;
}

function requestDeadline(signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

/** Retry-After is either delta-seconds ("30") or an HTTP-date; falls back conservatively. */
export function parseRetryAfterMs(header: string | null): number {
  if (!header) return DEFAULT_RATE_LIMIT_PAUSE_MS;

  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;

  const dateMs = Date.parse(header);
  if (Number.isFinite(dateMs)) return Math.max(0, dateMs - Date.now());

  return DEFAULT_RATE_LIMIT_PAUSE_MS;
}

/** AniList's X-RateLimit-Reset is a Unix timestamp in seconds. */
export function parseRateLimitResetMs(
  header: string | null,
  nowMs = Date.now(),
): number | undefined {
  if (!header) return undefined;
  const resetSeconds = Number(header);
  if (!Number.isFinite(resetSeconds) || resetSeconds <= 0) return undefined;
  const delay = resetSeconds * 1000 - nowMs;
  if (delay <= 0) return undefined;
  return Math.min(delay, MAX_RATE_LIMIT_PAUSE_MS);
}

export function parseAniListMinIntervalMs(value: string | undefined): number {
  if (!value) return DEFAULT_REQUEST_MIN_INTERVAL_MS;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 100 || parsed > MAX_REQUEST_MIN_INTERVAL_MS) {
    return DEFAULT_REQUEST_MIN_INTERVAL_MS;
  }
  return Math.floor(parsed);
}

/** The `state` an OAuth callback carries (fragment for the implicit grant, query for errors). */
function callbackState(callbackUrl: string): string | undefined {
  try {
    const url = new URL(callbackUrl);
    const fragment = new URLSearchParams(url.hash.startsWith("#") ? url.hash.slice(1) : url.hash);
    return fragment.get("state") ?? url.searchParams.get("state") ?? undefined;
  } catch {
    return undefined;
  }
}

/** The next day as AniList's FuzzyDateInt, an exclusive bound for "up to today". */
function dayAfter(now: Date): number {
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return day.getFullYear() * 10_000 + (day.getMonth() + 1) * 100 + day.getDate();
}
