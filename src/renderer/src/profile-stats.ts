import type { AniListEntry, AniListGroup, SimklStatus } from "../../shared/contracts";

export interface ProfileFigure {
  value: string;
  unit: string;
}

export function counted(count: number, one: string, many = `${one}s`): string {
  return `${count.toLocaleString()} ${count === 1 ? one : many}`;
}

/** Watch time in days, or in hours below one day. */
export function watchTime(minutes: number): ProfileFigure {
  const inDays = minutes >= 1_440;
  const value = Math.round(minutes / (inDays ? 1_440 : 60));
  return {
    value: value.toLocaleString(),
    unit: `${inDays ? "day" : "hour"}${value === 1 ? "" : "s"}`,
  };
}

/** Every score given on AniList, once per entry (custom lists repeat entries). */
export function libraryScores(groups: readonly AniListGroup[]): number[] {
  const scores = new Map<number, number>();
  for (const group of groups)
    for (const entry of group.entries) if (entry.score > 0) scores.set(entry.id, entry.score);
  return [...scores.values()];
}

export interface ScoreSummary {
  mean: number;
  rated: number;
  /** How many titles got each score, 1 to 10. */
  spread: number[];
  /** The score given most often. */
  favourite: number;
}

export function summarizeScores(scores: readonly number[]): ScoreSummary | undefined {
  if (!scores.length) return undefined;
  const spread = Array.from({ length: 10 }, () => 0);
  for (const score of scores) {
    const step = Math.min(10, Math.max(1, Math.round(score)));
    spread[step - 1] = (spread[step - 1] ?? 0) + 1;
  }
  return {
    mean: scores.reduce((sum, score) => sum + score, 0) / scores.length,
    rated: scores.length,
    spread,
    favourite: spread.indexOf(Math.max(...spread)) + 1,
  };
}

/** Aired episodes the viewer has not watched yet, for a show they are watching. */
export function newEpisodes(entry: AniListEntry, now = Date.now()): number {
  const next = entry.media.nextAiringEpisode;
  if (entry.status !== "CURRENT" || entry.media.type !== "ANIME" || !next) return 0;
  // A saved copy can be older than the next episode's air date.
  const aired = next.airingAt * 1_000 <= now ? next.episode : next.episode - 1;
  return Math.max(0, aired - entry.progress);
}

export interface SyncSummary {
  tone: "ok" | "busy" | "waiting";
  text: string;
  /** Simkl could not be reached: offer to try again. */
  retrySimkl: boolean;
}

/** One line for every connected account; an account that needs a word is named on its own. */
export function summarizeSync(
  {
    anilist,
    simkl,
  }: {
    anilist?: { syncing: boolean; pending: number; fetchedAt: string };
    simkl?: SimklStatus["library"] | null;
  },
  now = Date.now(),
): SyncSummary {
  const notes: string[] = [];
  const settled: string[] = [];
  const times: number[] = [];
  let busy = false;
  if (anilist) {
    if (anilist.syncing) {
      busy = true;
      notes.push("AniList updating");
    } else if (anilist.pending) {
      notes.push(`${counted(anilist.pending, "change")} waiting for AniList`);
    } else {
      settled.push("AniList");
      times.push(Date.parse(anilist.fetchedAt));
    }
  }
  const failed = Boolean(simkl?.error && !simkl.syncing);
  // `null`: Simkl is connected but has no library yet.
  if (simkl !== undefined) {
    if (simkl?.syncing) {
      busy = true;
      notes.push("Simkl updating");
    } else if (failed) notes.push("Simkl shows your saved copy");
    else if (simkl?.syncedAt) {
      settled.push("Simkl");
      times.push(Date.parse(simkl.syncedAt));
    } else notes.push("Simkl not synced yet");
  }
  if (settled.length) {
    // The oldest update speaks for both.
    const ago = timeAgo(Math.min(...times), now);
    settled.splice(
      0,
      settled.length,
      `${settled.join(" and ")} up to date${ago ? `, ${ago}` : ""}`,
    );
  }
  return {
    tone: busy ? "busy" : notes.length ? "waiting" : "ok",
    text: [...notes, ...settled].join(" · "),
    retrySimkl: failed,
  };
}

/** Empty within the first minute, where a time adds nothing. */
function timeAgo(then: number, now: number): string {
  const minutes = Math.round((now - then) / 60_000);
  if (!Number.isFinite(minutes) || minutes < 1) return "";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours} h ago` : `${Math.round(hours / 24)} d ago`;
}
