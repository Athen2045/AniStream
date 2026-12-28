import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowseAniListInput } from "../../src/shared/contracts";

vi.mock("electron", () => ({ shell: {} }));
const { AniListClient } = await import("../../src/main/anilist/client");

describe("AniList search filters", () => {
  let sent: Array<{ query: string; variables: Record<string, unknown> }>;
  beforeEach(() => {
    sent = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: unknown, init: RequestInit) => {
        sent.push(JSON.parse(String(init.body)));
        return Response.json({
          data: {
            Page: { pageInfo: { currentPage: 1, perPage: 30, hasNextPage: false }, media: [] },
          },
        });
      }),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  const ask = async (input: Partial<BrowseAniListInput>) => {
    await new AniListClient().browseMedia({ type: "ANIME", page: 1, ...input });
    return sent.at(-1)!;
  };

  it("includes titles at exactly the chosen score", async () => {
    // AniList compares with "greater than".
    expect((await ask({ minScore: 80 })).variables.averageScoreGreater).toBe(79);
    expect((await ask({})).variables).not.toHaveProperty("averageScoreGreater");
  });

  it("asks Newest for a real start date up to today, within a manga's year", async () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 31, 12), toFake: ["Date"] });
    try {
      const newest = { sort: "START_DATE_DESC" } as const;
      // Undated titles would otherwise come first.
      expect((await ask(newest)).variables).toMatchObject({
        startDateGreater: 10_000_000,
        startDateLesser: 20_270_101,
      });
      expect((await ask({ ...newest, type: "MANGA", year: 2020 })).variables).toMatchObject({
        startDateGreater: 20_199_999,
        startDateLesser: 20_210_000,
      });
      expect((await ask({ ...newest, year: 2027 })).variables).not.toHaveProperty(
        "startDateLesser",
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps Newest to released titles, unless coming ones are asked for", async () => {
    const newest = { sort: "START_DATE_DESC" } as const;
    const year = new Date().getFullYear();
    for (const query of [undefined, "Frieren"]) {
      const request = await ask({ ...newest, query });
      expect(request.variables.statusNot).toBe("NOT_YET_RELEASED");
      expect(request.query).toContain("status_not: $statusNot");
    }
    expect((await ask({ ...newest, year: year - 1 })).variables.statusNot).toBe("NOT_YET_RELEASED");
    for (const input of [
      { ...newest, year: year + 1 },
      { ...newest, status: "NOT_YET_RELEASED" },
      { sort: "POPULARITY_DESC" },
    ] as const)
      expect((await ask(input)).variables).not.toHaveProperty("statusNot");
  });
});
