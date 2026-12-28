import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DiscoveryFeed, MoreDiscoveryFeed } from "../../src/shared/discovery";
import type { AniListMedia, MoreTitleSnapshot } from "../../src/shared/contracts";
import type { RecommendationItemFeatures } from "../../src/shared/recommendations";

const handlers = new Map<string, (...args: unknown[]) => unknown>();
vi.mock("../../src/main/ipc", () => ({
  registerTrustedIpcHandler: (_origin: string, channel: string, handler: never) =>
    handlers.set(channel, handler),
}));

const { openAppDatabase } = await import("../../src/main/database");
const { createSnapshotStore, FieldSnapshots } = await import("../../src/main/field-snapshots");
const { registerDiscoveryDomain } = await import("../../src/main/domains/discovery");
const { default: Database } = await import("better-sqlite3");

async function call<T>(channel: string, ...args: unknown[]): Promise<T> {
  return (await handlers.get(channel)!({}, ...args)) as T;
}

const features = (
  id: number,
  mediaType: RecommendationItemFeatures["mediaType"],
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
  updatedAt: Date.now(),
});

function setup() {
  const db = openAppDatabase(":memory:");
  for (let id = 1; id <= 3; id++) {
    const media: AniListMedia = {
      id,
      type: "ANIME",
      title: `Anime ${id}`,
      coverUrl: "",
      siteUrl: "",
      totalProgress: 1,
    };
    db.recordActivity({ media, unit: 1, state: "completed" });
    const film: MoreTitleSnapshot = { id, type: "MOVIE", title: `Film ${id}` };
    db.rememberMoreTitle(film);
    db.saveMorePlaybackResume({
      type: "MOVIE",
      tmdbId: id,
      positionSeconds: 5_900,
      durationSeconds: 6_000,
    });
  }
  const snapshotStore = createSnapshotStore(new Database(":memory:"));
  const register = () =>
    registerDiscoveryDomain(
      "app://x",
      {
        ...db,
        // The exact-ID link table is a download; these titles have no links.
        animeTmdbLinks: {
          prepare: async () => undefined,
          index: () => ({ tmdbKeysFor: () => [], aniListIdsFor: () => [] }),
        },
      } as never,
      {
        getState: () => ({ status: "signed-in", profile: { id: 7 } }),
        getRecommendationSeeds: async (ids: number[]) => ({
          seeds: ids.map((id) => ({
            ...features(id, "ANIME"),
            recommendations: [],
            relations: [],
          })),
          neighbors: [],
        }),
        getRecommendationTrending: async (type: "ANIME" | "MANGA") =>
          [50, 51, 52].map((id) => features(id, type)),
      } as never,
      {
        getRecommendationSeed: async (id: number, type: "MOVIE" | "TV") => ({
          seed: { ...features(id, type), collectionId: 0, origin: "en", recommendations: [] },
          neighbors: [],
        }),
        getRecommendationTrending: async (type: "MOVIE" | "TV") =>
          [60, 61, 62].map((id) => features(id, type)),
        getTryNewPool: async () => [],
      } as never,
      undefined,
      new FieldSnapshots({ store: () => snapshotStore, setTimer: () => undefined }),
    );
  return { db, register, snapshotStore };
}

describe("personalization over IPC", () => {
  beforeEach(() => handlers.clear());

  it("turning activity learning off deletes shown titles and rebuilds every feed without it", async () => {
    const { db, register, snapshotStore } = setup();
    try {
      register();
      const anime = await call<DiscoveryFeed>("discovery:for-you", "ANIME");
      const more = await call<MoreDiscoveryFeed>("more:for-you");
      expect(anime.status).toBe("ready");
      expect(more).toMatchObject({ status: "ready", basis: "more" });
      await call("discovery:impressions", {
        requestId: anime.requestId,
        anilistIds: [anime.items[0].anilistId],
      });
      const seen = more.items[0].item;
      await call("more:for-you-impression", {
        requestId: more.requestId,
        type: seen.type,
        tmdbId: seen.id,
      });
      expect(db.discovery.ignoredDays(7, 0).size).toBe(1);
      expect(db.moreDiscovery.ignoredDays(0).size).toBe(1);

      await call("personalization:set-activity", false);
      expect(db.discovery.ignoredDays(7, 0).size).toBe(0);
      expect(db.moreDiscovery.ignoredDays(0).size).toBe(0);
      expect(snapshotStore.read("for-you:v2:7:ANIME")?.value).toBeNull();
      expect(await call("discovery:for-you", "ANIME")).toMatchObject({ status: "learning" });
      expect(await call("more:for-you")).toMatchObject({ status: "learning" });
      // Watching here still fills Continue Watching and the lists.
      expect(db.listActivity(7)).toHaveLength(3);
      expect(db.listMoreHistory()).toHaveLength(3);

      // Lists and ratings keep working while it is off.
      for (const id of [1, 2]) db.setMoreRating({ id, type: "MOVIE", title: `Film ${id}` }, 9);
      expect(await call("more:for-you", true)).toMatchObject({ status: "ready", basis: "more" });

      await call("personalization:set-activity", true);
      expect(await call("discovery:for-you", "ANIME")).toMatchObject({ status: "ready" });
    } finally {
      db.close();
    }
  });

  it("clears records left behind by a version that kept them while off", () => {
    const { db, register } = setup();
    try {
      db.personalization.setActivitySignals(false);
      db.moreDiscovery.recordShown(["MOVIE:1"], Date.now());
      register();
      expect(db.moreDiscovery.ignoredDays(0).size).toBe(0);
    } finally {
      db.close();
    }
  });

  it("takes a title marked Not interested on its page out of the saved feeds", async () => {
    const { db, register, snapshotStore } = setup();
    try {
      register();
      const anime = await call<DiscoveryFeed>("discovery:for-you", "ANIME");
      const more = await call<MoreDiscoveryFeed>("more:for-you");
      const show = anime.items[0].anilistId;
      const film = more.items[0].item;
      await call("personalization:set-feedback", { type: "ANIME", id: show }, "not-interested");
      await call(
        "personalization:set-feedback",
        { type: film.type, id: film.id },
        "not-interested",
      );
      const nextAnime = await call<DiscoveryFeed>("discovery:for-you", "ANIME");
      const nextMore = await call<MoreDiscoveryFeed>("more:for-you");
      expect(nextAnime.items.map((row) => row.anilistId)).not.toContain(show);
      expect(nextAnime.items).toHaveLength(anime.items.length - 1);
      expect(nextMore.items.map((row) => `${row.item.type}:${row.item.id}`)).not.toContain(
        `${film.type}:${film.id}`,
      );
      const saved = snapshotStore.read("for-you:v2:7:ANIME")?.value as DiscoveryFeed;
      expect(saved.items.map((row) => row.anilistId)).not.toContain(show);
    } finally {
      db.close();
    }
  });
});
