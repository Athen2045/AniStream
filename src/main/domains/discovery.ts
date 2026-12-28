import type { AniListClient } from "../anilist";
import type { AppDatabase } from "../database";
import { registerTrustedIpcHandler } from "../ipc";
import { DiscoveryService } from "../recommendations/discovery-service";
import { buildTasteMap, tasteMapFingerprint } from "../recommendations/engine";
import type { TasteMap } from "../../shared/taste-map";
import { isWatched, MoreDiscoveryService } from "../recommendations/more-discovery-service";
import type { TitleFeedbackRef } from "../../shared/contracts";
import type { TmdbClient } from "../tmdb";
import { mergeMoreHistory } from "../more-library";
import type { SimklService } from "../simkl/service";
import type { MalClient } from "../mal";
import { aniListTryNewPool, moreTryNewPool } from "../recommendations/try-new-pools";
import type { FieldSnapshots } from "../field-snapshots";
import {
  isUsableDiscoveryFeed,
  isUsableMoreFeed,
  withoutDiscoveryTitle,
  withoutMoreTitle,
} from "../home-fields";

export function registerDiscoveryDomain(
  origin: string,
  database: AppDatabase,
  aniList: AniListClient,
  tmdb?: TmdbClient,
  simkl?: SimklService,
  snapshots?: FieldSnapshots,
  /** MyAnimeList (when configured) feeds the Anime and Manga "Try something new" rows. */
  mal?: MalClient,
): () => void {
  const owner = (): number => {
    const state = aniList.getState();
    return state.status === "signed-in" ? state.profile.id : 0;
  };
  const links = database.animeTmdbLinks;
  // Waits only for the first-ever download (bounded); later refreshes run in the background.
  const prepareLinks = (): Promise<void> => links.prepare(5_000);
  // Local playback evidence plus the imported Simkl library, merged per title.
  // Without playback, titles watched here stay listed but carry only lists, marks and ratings.
  const moreHistory = (playback = true) =>
    mergeMoreHistory(
      database
        .listMoreHistory()
        .map((entry) =>
          playback ? entry : { ...entry, maxRatio: 0, maxPositionSeconds: 0, finishedEpisodes: 0 },
        ),
      simkl?.history() ?? [],
    );
  // More titles watched past a player check; their anime counterparts leave Anime For You.
  const watchedMore = (): Set<string> =>
    new Set(
      moreHistory()
        .filter(isWatched)
        .map((entry) => `${entry.type}:${entry.tmdbId}`),
    );
  const personalization = database.personalization;
  const learning = (): boolean => personalization.activitySignals();
  const forgetShown = (): void => {
    database.discovery.forgetShown();
    database.moreDiscovery.forgetShown();
  };
  // Versions before 2026-12-28 kept these records after the switch was turned off.
  if (!learning()) forgetShown();
  // Feeds built with and without local activity are saved apart, so neither answers for the other.
  const feedKey = (type: "ANIME" | "MANGA" | "MORE", learn = learning()): string =>
    (type === "MORE" ? `more-for-you:${owner()}` : `for-you:v2:${owner()}:${type}`) +
    (learn ? "" : ":lists");
  const forgetFeeds = (learn: boolean): void => {
    for (const type of ["ANIME", "MANGA", "MORE"] as const) snapshots?.forget(feedKey(type, learn));
  };
  const service = new DiscoveryService({
    feedback: () => personalization.feedback(),
    activitySignals: learning,
    links: () => links.index(),
    watchedMore,
    store: database.discovery,
    owner,
    activity: () => database.listActivity(owner()),
    dashboard: () => database.getCachedAniListDashboard(),
    seeds: (ids, signal) => aniList.getRecommendationSeeds(ids, signal),
    trending: (type, signal) => aniList.getRecommendationTrending(type, signal),
    hiddenTags: () => personalization.hiddenTags(),
    tryNew: mal?.configured
      ? (type, options) =>
          aniListTryNewPool(
            {
              ranking: (kind, ranking, offset) => mal.getExploreRanking(kind, ranking, offset),
              byMalIds: (kind, ids, abort) => aniList.getRecommendationByMalIds(kind, ids, abort),
            },
            type,
            Date.now(),
            options,
          )
      : undefined,
  });
  // A saved feed is shown until the viewer acts (watching, a choice, Refresh asks for `fresh`).
  registerTrustedIpcHandler(origin, "discovery:for-you", async (_event, type, fresh) => {
    const load = async () => {
      await prepareLinks();
      return service.getForYou(type);
    };
    const viewer = owner();
    if (!snapshots || !viewer) return load();
    return snapshots.get(
      {
        key: feedKey(type),
        load,
        usable: isUsableDiscoveryFeed,
        adopt: (feed) => service.adopt(type, feed),
      },
      fresh === true,
    );
  });
  /** Takes a title the viewer rejected out of this viewer's saved feeds. */
  const dropFromFeeds = (type: TitleFeedbackRef["type"], id: number): void => {
    const more = type === "MOVIE" || type === "TV";
    for (const learn of [true, false])
      snapshots?.update(feedKey(more ? "MORE" : type, learn), (value) =>
        more ? withoutMoreTitle(value, type, id) : withoutDiscoveryTitle(value, id),
      );
  };
  registerTrustedIpcHandler(origin, "discovery:feedback", (_event, input) => {
    service.feedback(input);
    if (input.action !== "dismiss") return;
    for (const type of ["ANIME", "MANGA"] as const) dropFromFeeds(type, input.anilistId);
  });
  registerTrustedIpcHandler(origin, "discovery:impressions", (_event, input) =>
    service.impressions(input),
  );
  const more = new MoreDiscoveryService({
    feedback: () => personalization.feedback(),
    activitySignals: learning,
    collaborative: (ref) => simkl?.collaborative(ref),
    warmCollaborative: (refs) => simkl?.warmCollaborative(refs) ?? Promise.resolve(),
    links: () => links.index(),
    watchedAniList: () => service.watchedAniList(),
    store: database.moreDiscovery,
    history: moreHistory,
    aniListTaste: () => service.tasteHistory(),
    seed: (id, type) => {
      if (!tmdb) throw new Error("TMDB is not configured.");
      return tmdb.getRecommendationSeed(id, type);
    },
    trending: (type) => {
      if (!tmdb) throw new Error("TMDB is not configured.");
      return tmdb.getRecommendationTrending(type);
    },
    byLanguage: (type, language) => {
      if (!tmdb) throw new Error("TMDB is not configured.");
      return tmdb.getRecommendationsByLanguage(type, language);
    },
    byKeyword: (type, keyword) => {
      if (!tmdb) throw new Error("TMDB is not configured.");
      return tmdb.getRecommendationsByKeyword(type, keyword);
    },
    collection: (id) => {
      if (!tmdb) throw new Error("TMDB is not configured.");
      return tmdb.getCollection(id);
    },
    hiddenTags: () => personalization.hiddenTags(),
    tryNew: tmdb
      ? () =>
          moreTryNewPool(
            {
              pool: (type, pool, language) => tmdb.getTryNewPool(type, pool, language),
              candidate: (id, type) => tmdb.getCandidate(id, type),
              simklDocumentaries: simkl ? () => simkl.topDocumentaries() : undefined,
            },
            Date.now(),
          )
      : undefined,
  });
  registerTrustedIpcHandler(origin, "more:for-you", async (_event, fresh) => {
    // A due Simkl check runs in the background; its finish tells the renderer to reload.
    void simkl?.syncIfStale();
    const load = async () => {
      await prepareLinks();
      return more.getForYou();
    };
    if (!snapshots) return load();
    return snapshots.get(
      {
        key: feedKey("MORE"),
        load,
        usable: isUsableMoreFeed,
        adopt: (feed) => more.adopt(feed),
      },
      fresh === true,
    );
  });
  registerTrustedIpcHandler(origin, "more:for-you-feedback", (_event, input) => {
    more.feedback(input);
    if (input.action === "dismiss") dropFromFeeds(input.type, input.tmdbId);
  });
  registerTrustedIpcHandler(origin, "more:for-you-impression", (_event, input) =>
    more.impression(input),
  );
  const settings = () => ({
    activitySignals: personalization.activitySignals(),
    timeToPlay: personalization.timeToPlay(),
    hiddenTags: personalization.hiddenTags(),
  });
  // Built on demand from local history only (no provider requests); about 20 ms for 300 titles.
  // Reopening the map reuses the last one until its history (or the hour) changes.
  let lastTasteMap: { fingerprint: string; map: TasteMap } | undefined;
  registerTrustedIpcHandler(origin, "discovery:taste-map", () => {
    const history = [...service.tasteHistory(), ...more.tasteHistory()];
    const now = Date.now();
    const fingerprint = tasteMapFingerprint(history, now);
    if (lastTasteMap?.fingerprint !== fingerprint)
      lastTasteMap = { fingerprint, map: buildTasteMap(history, now) };
    return lastTasteMap.map;
  });
  registerTrustedIpcHandler(origin, "personalization:set-hidden-tags", (_event, names) => {
    personalization.setHiddenTags(names);
    // Saved feeds may hold newly hidden titles; the next view rebuilds them.
    forgetFeeds(true);
    forgetFeeds(false);
    return settings();
  });
  registerTrustedIpcHandler(origin, "personalization:settings", settings);
  registerTrustedIpcHandler(origin, "personalization:set-activity", (_event, on) => {
    personalization.setActivitySignals(on);
    if (!on) {
      forgetShown();
      forgetFeeds(true);
    }
    return settings();
  });
  registerTrustedIpcHandler(origin, "personalization:time-to-play", (_event, section, seconds) => {
    // Measured only while the viewer lets AniStream learn from activity.
    if (personalization.activitySignals())
      personalization.recordTimeToPlay(section, Math.round(seconds * 10) / 10, Date.now());
  });
  registerTrustedIpcHandler(origin, "personalization:feedback", (_event, ref) =>
    personalization.getFeedback(ref),
  );
  registerTrustedIpcHandler(origin, "personalization:set-feedback", (_event, ref, value) => {
    personalization.setFeedback(ref, value, Date.now());
    if (value === "not-interested") dropFromFeeds(ref.type, ref.id);
  });
  return () => service.dispose();
}
