import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowseAniListInput } from "../../src/shared/contracts";

const handlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => Promise<unknown>>());
vi.mock("electron", () => ({ shell: {} }));
vi.mock("../../src/main/ipc", () => ({
  registerTrustedIpcHandler: (
    _origin: string,
    channel: string,
    handler: (...args: unknown[]) => unknown,
  ) => handlers.set(channel, async (...args) => handler({}, ...args)),
}));

const { AniListClient } = await import("../../src/main/anilist/client");
const { TmdbClient } = await import("../../src/main/tmdb");
const { registerTrackerDomain } = await import("../../src/main/domains/tracker");
const { registerMoreDomain } = await import("../../src/main/domains/more");
const { registerMangaDomain } = await import("../../src/main/domains/manga");

const anime = (query: string): BrowseAniListInput => ({ type: "ANIME", page: 1, query });
const call = (channel: string, ...args: unknown[]) => handlers.get(channel)!(...args);

/** Every request a provider got, in order; "Held" ones answer only when they are aborted. */
let sent: string[];
const provider = async (input: unknown, init?: RequestInit): Promise<Response> => {
  const url = new URL(String(input));
  const label = init?.body
    ? JSON.parse(String(init.body)).variables.search
    : `${url.searchParams.get("query") ?? url.pathname.split("/")[2]} ${url.hostname}`;
  sent.push(label);
  if (label.startsWith("Held"))
    await new Promise((_resolve, reject) =>
      init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason)),
    );
  return Response.json(
    init?.body
      ? { data: { Page: { pageInfo: { currentPage: 1, perPage: 30 }, media: [] } } }
      : { page: 1, total_pages: 1, total_results: 0, results: [] },
  );
};

describe("search requests", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn(provider));
    sent = [];
    handlers.clear();
    registerTrackerDomain("app://x", { aniList: new AniListClient(), database: undefined });
    registerMoreDomain("app://x", {
      tmdb: new TmdbClient("test-token", provider as typeof fetch),
      database: undefined,
      players: [],
      frameUserAgent: () => undefined,
    });
    registerMangaDomain("app://x", {
      mangaDex: undefined,
      mangaTitle: undefined,
      aniList: undefined,
      mal: undefined,
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("sends a search ahead of the background requests already waiting", async () => {
    const background = ["row 1", "row 2", "row 3", "row 4"].map((row) =>
      call("anilist:browse", anime(row)),
    );
    const search = call("anilist:browse", anime("Frieren"), "search:1");
    await vi.advanceTimersByTimeAsync(5_000);
    await Promise.all([...background, search]);
    // The first was already on its way; the search takes the next slot.
    expect(sent).toEqual(["row 1", "Frieren", "row 2", "row 3", "row 4"]);
  });

  it("never sends a search cancelled while it waited", async () => {
    const first = call("anilist:browse", anime("row 1"));
    const outdated = call("anilist:browse", anime("One Pi"), "search:1");
    const refused = expect(outdated).rejects.toThrow(/abort/i);
    const current = call("anilist:browse", anime("One Piece"), "search:2");
    await call("request:cancel", "search:1");
    await vi.advanceTimersByTimeAsync(5_000);
    await refused;
    await Promise.all([first, current]);
    expect(sent).toEqual(["row 1", "One Piece"]);
  });

  it("stops a search already sent, without failing others that wait for the same one", async () => {
    const cancelled = call("anilist:browse", anime("Held"), "search:1");
    const refused = expect(cancelled).rejects.toThrow(/abort/i);
    await vi.advanceTimersByTimeAsync(0);
    const joined = call("anilist:browse", anime("Held"), "search:2");
    let failure: unknown;
    joined.catch((error: unknown) => (failure = error));
    await call("request:cancel", "search:1");
    await vi.advanceTimersByTimeAsync(1_000);
    await refused;
    // The second search asks again itself instead of reporting AniList as unreachable.
    expect(sent).toEqual(["Held", "Held"]);
    expect(failure).toBeUndefined();
    await call("request:cancel", "search:2");
    await vi.advanceTimersByTimeAsync(0);
    expect(String(failure)).toMatch(/abort/i);
  });

  it("cancels TMDB searches and filtered browsing, without trying the other host", async () => {
    const search = call("more:search", "Held", "MOVIE", 1, "search:1");
    const browse = call(
      "more:browse",
      { type: "TV", page: 1, sort: "newest", query: "Held show" },
      "search:2",
    );
    const refused = Promise.all([
      expect(search).rejects.toThrow(/abort/i),
      expect(browse).rejects.toThrow(/abort/i),
    ]);
    await vi.advanceTimersByTimeAsync(0);
    await call("request:cancel", "search:1");
    await call("request:cancel", "search:2");
    await vi.advanceTimersByTimeAsync(0);
    await refused;
    expect(sent).toEqual(["Held api.themoviedb.org", "Held show api.themoviedb.org"]);
  });
});
