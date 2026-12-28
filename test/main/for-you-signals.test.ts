import { describe, expect, it, vi } from "vitest";
import { openAppDatabase } from "../../src/main/database";
import type { MoreHistoryEntry } from "../../src/main/more-library";
import { DiscoveryService } from "../../src/main/recommendations/discovery-service";
import {
  adjustScores,
  discoveryEvidence,
  historyAffinities,
  pickHybrid,
  rankHybrid,
} from "../../src/main/recommendations/engine";
import { MoreDiscoveryService } from "../../src/main/recommendations/more-discovery-service";
import type { LocalActivity } from "../../src/shared/activity";
import type { AniListMedia, AniListMediaType } from "../../src/shared/contracts";
import type {
  RecommendationItemFeatures,
  RecommendationItemType,
} from "../../src/shared/recommendations";

const now = Date.UTC(2026, 11, 28);
const HOUR = 3_600_000;

const media = (id: number, type: AniListMediaType = "ANIME", total?: number): AniListMedia => ({
  id,
  type,
  title: `Title ${id}`,
  coverUrl: "",
  siteUrl: `https://anilist.co/anime/${id}`,
  totalProgress: total,
});

const features = (
  id: number,
  mediaType: RecommendationItemType = "ANIME",
  extra: Partial<RecommendationItemFeatures> = {},
): RecommendationItemFeatures => ({
  anilistId: id,
  mediaType,
  normalizedTitle: `${mediaType} ${id}`,
  titleTokens: [],
  synonyms: [],
  genres: ["Drama"],
  tags: [],
  creators: [],
  averageScore: 75,
  popularity: 5_000,
  origin: mediaType === "MOVIE" || mediaType === "TV" ? "en" : "JP",
  updatedAt: now,
  ...extra,
});

const activity = (
  id: number,
  patch: Partial<LocalActivity> = {},
  type: AniListMediaType = "ANIME",
): LocalActivity => ({
  media: media(id, type),
  unit: 1,
  state: "completed",
  completedProgress: 1,
  updatedAt: new Date(now).toISOString(),
  syncStatus: "local",
  ...patch,
});

function animeService(
  local: LocalActivity[],
  extra: Partial<ConstructorParameters<typeof DiscoveryService>[0]> = {},
) {
  const db = openAppDatabase(":memory:");
  const clock = { now };
  const service = new DiscoveryService({
    store: db.discovery,
    owner: () => 0,
    activity: () => local,
    dashboard: () => undefined,
    seeds: async (ids) => ({
      seeds: ids.map((id) => ({
        ...features(id),
        relations: [],
        recommendations: [{ id: 900, mediaType: "ANIME", rating: 9 }],
      })),
      neighbors: [features(900)],
    }),
    trending: async (type) => [features(901, type), features(902, type)],
    now: () => clock.now,
    ...extra,
  });
  return { db, service, clock };
}

const film = (id: number, patch: Partial<MoreHistoryEntry> = {}): MoreHistoryEntry => ({
  type: "MOVIE",
  tmdbId: id,
  title: `Film ${id}`,
  watchlisted: false,
  maxRatio: 0,
  finishedEpisodes: 0,
  updatedAt: new Date(now).toISOString(),
  ...patch,
});
const watchedFilm = (id: number) => film(id, { maxRatio: 1, finishedEpisodes: 1 });

function moreService(
  history: MoreHistoryEntry[],
  extra: Partial<ConstructorParameters<typeof MoreDiscoveryService>[0]> = {},
) {
  const db = openAppDatabase(":memory:");
  const clock = { now };
  const service = new MoreDiscoveryService({
    store: db.moreDiscovery,
    history: () => history,
    aniListTaste: () => [],
    seed: async (id, type) => ({
      seed: { ...features(id, type), collectionId: id * 10, recommendations: [] },
      neighbors: [],
    }),
    trending: async (type) =>
      Array.from({ length: 10 }, (_, at) => features((type === "TV" ? 600 : 500) + at, type)),
    now: () => clock.now,
    ...extra,
  });
  return { db, service, clock };
}

describe("Learn from my activity", () => {
  it("keeps local watching out of taste but still hides those titles", () => {
    const local = [activity(1), activity(2), activity(3)];
    const off = discoveryEvidence(local, undefined, false);
    expect(off.history).toEqual([]);
    expect(off.events).toEqual([]);
    expect([...off.excluded]).toEqual([1, 2, 3]);
    expect([...off.watched]).toEqual([1, 2, 3]);
  });

  it("measures no shown or opened titles while off", async () => {
    let on = true;
    const local = [activity(1), activity(2), activity(3)];
    const { db, service } = animeService(local, { activitySignals: () => on });
    const more = moreService([watchedFilm(1), watchedFilm(2)], { activitySignals: () => on });
    try {
      const feed = await service.getForYou("ANIME");
      const moreFeed = await more.service.getForYou();
      on = false;
      service.impressions({ requestId: feed.requestId!, anilistIds: [900] });
      service.feedback({ requestId: feed.requestId!, anilistId: 900, action: "explore" });
      const { type, id } = moreFeed.items[0].item;
      more.service.impression({ requestId: moreFeed.requestId!, type, tmdbId: id });
      expect(db.discovery.ignoredDays(0, 0).size).toBe(0);
      expect(db.discovery.events(0)).toEqual([]);
      expect(more.db.moreDiscovery.ignoredDays(0).size).toBe(0);
      // "Not interested" is the viewer's own choice, not a measurement.
      service.feedback({ requestId: feed.requestId!, anilistId: 900, action: "dismiss" });
      expect(db.discovery.events(0).map((row) => row.eventType)).toEqual(["dismissed"]);
      expect(await service.getForYou("ANIME")).toMatchObject({
        status: "learning",
        message: expect.stringContaining("Learn from my activity is off"),
      });
    } finally {
      db.close();
      more.db.close();
    }
  });
});

describe("local progress as taste", () => {
  const affinity = (patch: Partial<LocalActivity>) =>
    historyAffinities([activity(1, patch)])[0].affinity;

  it("needs a few finished episodes, or the whole of a short title, to count as liked", () => {
    expect(affinity({ media: media(1, "ANIME", 24) })).toBe(0.35);
    expect(affinity({ media: media(1, "ANIME", 24), unit: 3, completedProgress: 3 })).toBe(0.5);
    // A film, and a two-episode OVA, are liked once finished.
    expect(affinity({ media: media(1, "ANIME", 1) })).toBe(0.5);
    expect(affinity({ media: media(1, "ANIME", 2), unit: 2, completedProgress: 2 })).toBe(0.5);
    // Without a known length one finished episode still proves little.
    expect(affinity({})).toBe(0.35);
  });

  it("does not drop when the next episode starts", () => {
    const show = media(1, "ANIME", 24);
    expect(affinity({ media: show, unit: 12, completedProgress: 12 })).toBe(0.5);
    expect(affinity({ media: show, unit: 13, state: "started", completedProgress: 12 })).toBe(0.5);
  });
});

describe("Not interested on a title page", () => {
  it("counts against taste in the other sections too", () => {
    const { db, service } = animeService([activity(1), activity(2)], {
      feedback: () => [
        { type: "ANIME", id: 1, value: "not-interested", updatedAt: now },
        { type: "MANGA", id: 3, value: "interested", updatedAt: now },
      ],
    });
    try {
      db.discovery.saveFeatures([features(1), features(2), features(3, "MANGA")]);
      const taste = service.tasteHistory().map((row) => [row.features.anilistId, row.affinity]);
      expect(Object.fromEntries(taste)).toEqual({ 1: -1, 2: 0.35, 3: 0.5 });
    } finally {
      db.close();
    }
  });
});

describe("feedback on a feed left open", () => {
  it("still saves Not interested hours later", async () => {
    const { db, service, clock } = animeService([activity(1), activity(2), activity(3)]);
    const more = moreService([watchedFilm(1), watchedFilm(2)]);
    try {
      const feed = await service.getForYou("ANIME");
      const moreFeed = await more.service.getForYou();
      clock.now += 9 * HOUR;
      more.clock.now += 9 * HOUR;
      // Another section reloading many times never pushes out the feed on screen here.
      for (let load = 0; load < 40; load++) await service.getForYou("MANGA");
      service.feedback({ requestId: feed.requestId!, anilistId: 900, action: "dismiss" });
      const { type, id } = moreFeed.items[0].item;
      more.service.feedback({
        requestId: moreFeed.requestId!,
        type,
        tmdbId: id,
        action: "dismiss",
      });
      expect(db.discovery.events(0)).toHaveLength(1);
      expect(more.db.moreDiscovery.dismissed()).toHaveLength(1);
    } finally {
      db.close();
      more.db.close();
    }
  });
});

describe("hero unlock count", () => {
  it("counts every manga read, however many newer anime there are", async () => {
    const at = (offset: number) => new Date(now - offset).toISOString();
    const local = [
      ...Array.from({ length: 30 }, (_, i) => activity(i + 1, { updatedAt: at(i) })),
      ...Array.from({ length: 10 }, (_, i) =>
        activity(5_000 + i, { updatedAt: at(HOUR + i) }, "MANGA"),
      ),
    ];
    const { db, service } = animeService(local);
    try {
      expect((await service.getForYou("MANGA")).sectionTitles).toBe(10);
      expect((await service.getForYou("ANIME")).sectionTitles).toBe(30);
    } finally {
      db.close();
    }
  });
});

describe("next film in a series", () => {
  // Film n starts a series of three: n, n + 50 and n + 80.
  const collection = async (id: number) =>
    [0, 50, 80].map((offset, at) =>
      features(id / 10 + offset, "MOVIE", { releaseDate: `${2001 + at}-01-01` }),
    );
  const next = async (history: MoreHistoryEntry[]) => {
    const { db, service } = moreService(history, { collection });
    try {
      const feed = await service.getForYou();
      const row = feed.rows?.find((entry) => entry.continuation);
      return row?.items.map((entry) => entry.item.id).sort() ?? [];
    } finally {
      db.close();
    }
  };

  it("never follows a film that is only on the watch list", async () => {
    const saved = (id: number) => film(id, { watchlisted: true });
    expect(await next([saved(1), saved(2)])).toEqual([]);
    expect(await next([watchedFilm(1), watchedFilm(2)])).toEqual([51, 52]);
    // Rating a film elsewhere means it was seen.
    expect(await next([film(1, { rating: 9 }), film(2, { rating: 9 })])).toEqual([51, 52]);
  });

  it("does not skip ahead past a saved film", async () => {
    const history = [1, 2, 3].map(watchedFilm);
    expect(await next([...history, film(51, { watchlisted: true })])).toEqual([52, 53]);
  });
});

describe("exploration card", () => {
  it("moves on once its title has been ignored for days", () => {
    const history = [
      { features: features(1, "ANIME", { genres: ["Action"] }), affinity: 1, occurredAt: now },
    ];
    const candidates = [
      ...Array.from({ length: 30 }, (_, i) =>
        features(10 + i, "ANIME", { genres: ["Action"], averageScore: 70 }),
      ),
      ...Array.from({ length: 30 }, (_, i) =>
        features(100 + i, "ANIME", { genres: ["Horror"], averageScore: 80 }),
      ),
      features(777, "ANIME", { genres: ["Music"], averageScore: 90, popularity: 100_000 }),
    ];
    const ranked = rankHybrid({ section: "ANIME", history, candidates, now });
    const explore = (days: number) =>
      pickHybrid(adjustScores(ranked, { now, ignored: new Map([["ANIME:777", days]]) }), history)
        .filter((pick) => pick.reasonCodes[0] === "explore-more")
        .map((pick) => pick.features.anilistId);
    expect(explore(0)).toEqual([777]);
    expect(explore(2)).toEqual([777]);
    expect(explore(10)).toHaveLength(1);
    expect(explore(10)).not.toContain(777);
  });
});

describe("Movies & TV cards counted as shown", () => {
  it("records only the cards the viewer saw", async () => {
    const { db, service } = moreService([watchedFilm(1), watchedFilm(2)]);
    try {
      const feed = await service.getForYou();
      expect(db.moreDiscovery.ignoredDays(0).size).toBe(0);
      const { type, id } = feed.items[0].item;
      service.impression({ requestId: feed.requestId!, type, tmdbId: id });
      expect([...db.moreDiscovery.ignoredDays(0)]).toEqual([[`${type}:${id}`, 1]]);
      expect(() =>
        service.impression({ requestId: feed.requestId!, type: "MOVIE", tmdbId: 99_999 }),
      ).toThrow(/no longer available/);
    } finally {
      db.close();
      vi.restoreAllMocks();
    }
  });
});
