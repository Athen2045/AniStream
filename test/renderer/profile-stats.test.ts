import { describe, expect, it } from "vitest";
import type { AniListEntry } from "../../src/shared/contracts";
import {
  counted,
  libraryScores,
  newEpisodes,
  summarizeScores,
  summarizeSync,
  watchTime,
} from "../../src/renderer/src/profile-stats";

const NOW = Date.parse("2026-12-28T12:00:00Z");
const minutesAgo = (minutes: number): string => new Date(NOW - minutes * 60_000).toISOString();

function entry(extra: Partial<AniListEntry> = {}, next?: { episode: number; airingAt: number }) {
  return {
    id: 1,
    status: "CURRENT",
    score: 0,
    progress: 5,
    repeat: 0,
    updatedAt: 1,
    media: {
      id: 1,
      type: "ANIME",
      title: "Show",
      coverUrl: "",
      siteUrl: "",
      nextAiringEpisode: next,
    },
    ...extra,
  } as AniListEntry;
}

describe("profile figures", () => {
  it("counts in days from one day on, and in hours below", () => {
    expect(watchTime(169_977)).toEqual({ value: "118", unit: "days" });
    expect(watchTime(1_440)).toEqual({ value: "1", unit: "day" });
    expect(watchTime(60)).toEqual({ value: "1", unit: "hour" });
    expect(watchTime(0)).toEqual({ value: "0", unit: "hours" });
    expect(counted(1, "title")).toBe("1 title");
    expect(counted(0, "title")).toBe("0 titles");
  });

  it("summarizes scores, counting an entry in a custom list once", () => {
    const rated = entry({ score: 8.4 });
    const scores = libraryScores([
      { name: "Watching", isCustomList: false, entries: [rated, entry({ id: 2 })] },
      { name: "Favourites", isCustomList: true, entries: [rated] },
    ]);
    expect(scores).toEqual([8.4]);
    const summary = summarizeScores([...scores, 8, 10, 0.4]);
    expect(summary).toMatchObject({ rated: 4, favourite: 8 });
    expect(summary?.spread).toEqual([1, 0, 0, 0, 0, 0, 0, 2, 0, 1]);
    expect(summarizeScores([])).toBeUndefined();
  });
});

describe("new episodes", () => {
  const later = NOW / 1_000 + 3_600;

  it("counts what aired past the viewer's progress", () => {
    expect(newEpisodes(entry({}, { episode: 9, airingAt: later }), NOW)).toBe(3);
    expect(newEpisodes(entry({}, { episode: 6, airingAt: later }), NOW)).toBe(0);
  });

  it("counts the next episode too once a saved copy is past its air date", () => {
    expect(newEpisodes(entry({}, { episode: 6, airingAt: later - 7_200 }), NOW)).toBe(1);
  });

  it("stays quiet for finished shows and shows not being watched", () => {
    expect(newEpisodes(entry(), NOW)).toBe(0);
    expect(newEpisodes(entry({ status: "PAUSED" }, { episode: 9, airingAt: later }), NOW)).toBe(0);
  });
});

describe("sync line", () => {
  const anilist = { syncing: false, pending: 0, fetchedAt: minutesAgo(2) };
  const simkl = {
    movies: 1,
    shows: 1,
    unmatched: 0,
    syncing: false,
    syncedAt: minutesAgo(5),
  };

  it("gives both accounts one line with the older update", () => {
    expect(summarizeSync({ anilist, simkl }, NOW)).toEqual({
      tone: "ok",
      text: "AniList and Simkl up to date, 5 min ago",
      retrySimkl: false,
    });
    expect(summarizeSync({ anilist: { ...anilist, fetchedAt: minutesAgo(0) } }, NOW).text).toBe(
      "AniList up to date",
    );
  });

  it("names the account that needs a word", () => {
    expect(summarizeSync({ anilist: { ...anilist, pending: 1 }, simkl }, NOW)).toMatchObject({
      tone: "waiting",
      text: "1 change waiting for AniList · Simkl up to date, 5 min ago",
    });
    expect(summarizeSync({ anilist, simkl: { ...simkl, error: "offline" } }, NOW)).toMatchObject({
      tone: "waiting",
      text: "Simkl shows your saved copy · AniList up to date, 2 min ago",
      retrySimkl: true,
    });
    expect(summarizeSync({ anilist: { ...anilist, syncing: true } }, NOW).tone).toBe("busy");
    expect(summarizeSync({ simkl: null }, NOW).text).toBe("Simkl not synced yet");
  });
});
