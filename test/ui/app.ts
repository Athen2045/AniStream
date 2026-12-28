import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { _electron as electron, type ElectronApplication, type Page } from "@playwright/test";

const ROOT = resolve(import.meta.dirname, "../..");
// 1x1 transparent PNG for every remote image the window asks for.
const BLANK_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

export interface TestApp {
  app: ElectronApplication;
  window: Page;
  /** Quits and starts again on the same profile (e.g. "used yesterday, offline today"). */
  restart(options?: { offline?: boolean }): Promise<void>;
  close(): Promise<void>;
}

/**
 * Launches the built app (`npm run build` first) with a throwaway profile, the example provider
 * config (`.example` hosts only) and the fixture network from `fixtures/network.json`: no request
 * from the main process or the window reaches a real provider. `seed` edits the profile's
 * database between a first launch (which creates it) and the launch the test uses. `setup` runs
 * before the window loads the renderer the test uses, e.g. to stub a main-process handler.
 */
export async function launchApp(
  options: {
    tmdb?: boolean;
    seed?: (database: string) => void;
    setup?: (app: ElectronApplication) => Promise<void>;
    /** Start with no connection at all (see `setOffline`). */
    offline?: boolean;
    /** Display scaling to run at (1.5 = 150%); this computer's own when left out. */
    scale?: number;
  } = {},
): Promise<TestApp> {
  const workDir = mkdtempSync(join(tmpdir(), "anistream-ui-"));
  copyFileSync(join(ROOT, "providers.example.json"), join(workDir, "providers.local.json"));
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env))
    if (value !== undefined && !key.startsWith("ANISTREAM_") && key !== "ELECTRON_RENDERER_URL")
      env[key] = value;
  Object.assign(env, {
    ANISTREAM_TEST_FIXTURES: join(import.meta.dirname, "fixtures", "network.json"),
    ANISTREAM_TEST_USER_DATA: join(workDir, "profile"),
    ANISTREAM_ANIME_SOURCE_ENABLED: "0",
    ...(options.tmdb === false ? {} : { ANISTREAM_TMDB_ACCESS_TOKEN: "fixture-token" }),
  });
  if (options.seed) {
    const first = await start(workDir, env, undefined, options.scale);
    await waitForShell(first.window);
    await first.app.close();
    options.seed(join(workDir, "profile", "anistream.sqlite"));
  }
  const launch = (offline: boolean | undefined) =>
    start(
      workDir,
      env,
      async (started, page) => {
        await options.setup?.(started);
        if (offline) await setOffline(started, page, true);
      },
      options.scale,
    );
  const session: TestApp = {
    ...(await launch(options.offline)),
    async restart(next = {}) {
      await session.app.close();
      Object.assign(session, await launch(next.offline));
    },
    async close() {
      await session.app.close();
      rmSync(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    },
  };
  return session;
}

async function start(
  workDir: string,
  env: Record<string, string>,
  setup?: (app: ElectronApplication, window: Page) => Promise<void>,
  scale?: number,
): Promise<{ app: ElectronApplication; window: Page }> {
  const app = await electron.launch({
    args: scale ? [ROOT, `--force-device-scale-factor=${scale}`] : [ROOT],
    cwd: workDir,
    env,
  });
  app.process().stderr?.on("data", (chunk: Buffer) => {
    const text = chunk.toString();
    if (text.includes("[AniStream test]")) process.stderr.write(text);
  });
  const window = await app.firstWindow();
  // The window's own internet requests: images get a blank PNG, the rest fail (offline: all fail).
  await window.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) =>
    !offlineWindows.has(window) && route.request().resourceType() === "image"
      ? route.fulfill({ status: 200, contentType: "image/png", body: BLANK_PNG })
      : route.abort(offlineWindows.has(window) ? "internetdisconnected" : "failed"),
  );
  // `navigator.onLine` follows `setOffline` (Chromium's own offline mode would also cut the
  // window's loopback server, which a real disconnect never does).
  await window.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, "onLine", {
      configurable: true,
      get: () => localStorage.getItem("anistream.test.offline") !== "1",
    });
  });
  await window.evaluate(() => localStorage.removeItem("anistream.test.offline"));
  await setup?.(app, window);
  // Settings > Reduce motion (Windows ignores the system setting): no animation left half-run.
  await window.evaluate(() =>
    localStorage.setItem("anistream.preferences", JSON.stringify({ reduceMotion: true })),
  );
  await window.reload();
  return { app, window };
}

const offlineWindows = new WeakSet<Page>();

/**
 * Cuts (or restores) the internet the way a dropped connection does: the window's internet
 * requests fail and `navigator.onLine` turns false (with the offline/online event), and the main
 * process's `fetch` (data services) and `net.fetch` (downloads, stream proxy) fail. The window's
 * own loopback server keeps working, as it does on a real disconnect. Works at launch and
 * mid-session.
 */
export async function setOffline(
  app: ElectronApplication,
  window: Page,
  offline: boolean,
): Promise<void> {
  if (offline) offlineWindows.add(window);
  else offlineWindows.delete(window);
  await app.evaluate(({ net }, cut) => {
    // Data-service clients: the test-mode `fetch` they were built with checks this flag.
    (globalThis as { anistreamTestOffline?: boolean }).anistreamTestOffline = cut;
    // Downloads and the stream proxy call `net.fetch` or `net.request` (net-request-fetch.ts)
    // each time; the device check follows too.
    const saved = globalThis as {
      onlineNetFetch?: typeof net.fetch;
      onlineNetRequest?: typeof net.request;
      onlineCheck?: typeof net.isOnline;
    };
    saved.onlineNetFetch ??= net.fetch.bind(net);
    saved.onlineNetRequest ??= net.request.bind(net);
    saved.onlineCheck ??= net.isOnline.bind(net);
    net.fetch = cut
      ? ((async () => {
          throw new TypeError("fetch failed");
        }) as typeof net.fetch)
      : saved.onlineNetFetch;
    net.request = cut
      ? ((() => {
          throw new TypeError("fetch failed");
        }) as typeof net.request)
      : saved.onlineNetRequest;
    net.isOnline = cut ? () => false : saved.onlineCheck;
  }, offline);
  // The page hears about it last, as on a real reconnect (the network works before "online").
  await window.evaluate((cut) => {
    if (cut) localStorage.setItem("anistream.test.offline", "1");
    else localStorage.removeItem("anistream.test.offline");
    window.dispatchEvent(new Event(cut ? "offline" : "online"));
  }, offline);
}

/** Saves `value` as a home field's saved copy (`field_snapshot_v1`), for both title languages. */
export function seedFieldSnapshot(database: string, key: string, value: unknown): void {
  const db = new DatabaseSync(database);
  try {
    const write = db.prepare(
      "INSERT OR REPLACE INTO field_snapshot_v1 (key, payload, saved_at) VALUES (?, ?, ?)",
    );
    for (const scope of ["titles-en", "titles-anilist"])
      write.run(`${scope}:${key}`, JSON.stringify(value), Date.now());
  } finally {
    db.close();
  }
}

/** Waits for the launch checks to finish and the app shell to take input. */
export async function waitForShell(window: Page): Promise<void> {
  await window.getByRole("navigation", { name: "Main navigation" }).waitFor();
  await window.locator("main.app-shell:not([inert])").waitFor();
}

/** Opens a side-rail section. The buttons' hidden labels overhang the page, so click the icon. */
export async function openSection(
  window: Page,
  name: "Search" | "Anime" | "Manga" | "Movies & TV",
): Promise<void> {
  await window
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name, exact: true })
    .click({ position: { x: 30, y: 21 } });
}

/**
 * Starts watching for `selector` and returns whether a painted frame ever showed it. Sampled each
 * animation frame, so an element React replaces before the screen updates does not count.
 */
export async function watchPainted(
  window: Page,
  selector: string,
): Promise<() => Promise<boolean>> {
  const id = await window.evaluate((watched) => {
    const record = window as unknown as { painted?: Record<string, boolean> };
    const key = `${watched}#${Math.random()}`;
    record.painted = { ...record.painted, [key]: false };
    const sample = (): void => {
      if (document.querySelector(watched)) record.painted![key] = true;
      else requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
    return key;
  }, selector);
  return () =>
    window.evaluate(
      (key) => Boolean((window as { painted?: Record<string, boolean> }).painted?.[key]),
      id,
    );
}

/** The fixture AniList account `stubMember` signs in (renderer only; no token exists anywhere). */
export const FIXTURE_MEMBER = {
  id: 7_000_001,
  name: "FixtureViewer",
  avatarUrl: "https://img.anilist.example/avatar.png",
  siteUrl: "https://anilist.co/user/FixtureViewer",
  animeCount: 0,
  episodesWatched: 0,
  minutesWatched: 0,
  mangaCount: 0,
  chaptersRead: 0,
  volumesRead: 0,
  about: "Creator of[ AniStream](https://anistream.example)<br>and more",
};

/**
 * A `launchApp({ setup })` step: answers the window's AniList sign-in and library calls with a
 * signed-in fixture member with 60 anime on the list, so member-only screens (Profile, library) can be
 * tested. The main process itself stays signed out.
 */
export async function stubMember(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ ipcMain }, profile) => {
    // Enough titles for the page to scroll.
    const entries = Array.from({ length: 60 }, (_, index) => ({
      id: index + 1,
      status: "CURRENT",
      score: 0,
      progress: 1,
      repeat: 0,
      updatedAt: 1_790_000_000 - index,
      media: {
        id: 7_100_001 + index,
        type: "ANIME",
        title: `Fixture Library ${index + 1}`,
        coverUrl: "https://img.anilist.example/library.jpg",
        format: "TV",
        status: "FINISHED",
        totalProgress: 12,
        genres: [],
        siteUrl: `https://anilist.co/anime/${7_100_001 + index}`,
      },
    }));
    // The newest entry: scored, and three aired episodes behind.
    Object.assign(entries[0]!, { score: 8.2 });
    Object.assign(entries[0]!.media, {
      nextAiringEpisode: { episode: 5, airingAt: Math.floor(Date.now() / 1_000) + 86_400 },
    });
    const dashboard = {
      profile,
      animeLists: [{ name: "Watching", isCustomList: false, entries }],
      mangaLists: [
        {
          name: "Reading",
          isCustomList: false,
          entries: [
            {
              ...entries[0],
              id: 1_001,
              progress: 12,
              media: {
                ...entries[0]!.media,
                id: 7_200_001,
                type: "MANGA",
                // Too long for two lines anywhere.
                title: `Fixture Manhwa ${"With a Very Long Title ".repeat(8).trim()}`,
                format: "MANGA",
                countryOfOrigin: "KR",
                totalProgress: undefined,
              },
            },
          ],
        },
      ],
      fetchedAt: new Date().toISOString(),
    };
    for (const channel of ["anilist:auth-state", "anilist:dashboard", "anilist:cached-dashboard"])
      ipcMain.removeHandler(channel);
    ipcMain.handle("anilist:auth-state", () => ({ status: "signed-in", profile }));
    ipcMain.handle("anilist:dashboard", () => dashboard);
    ipcMain.handle("anilist:cached-dashboard", () => dashboard);
    // Library changes are only noted, for `memberChanges`.
    const changes: unknown[] = [];
    Object.assign(globalThis, { memberChanges: changes });
    for (const channel of ["anilist:update-entry", "anilist:delete-entry"]) {
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, (_event, input: unknown) => {
        changes.push(input);
        return { id: 1, status: "CURRENT", score: 0, progress: 0, queued: false };
      });
    }
  }, FIXTURE_MEMBER);
}

/** What the window asked AniList to change for `stubMember`: saved entries, or the id of a removed one. */
export function memberChanges(app: ElectronApplication): Promise<unknown[]> {
  return app.evaluate(() => (globalThis as { memberChanges?: unknown[] }).memberChanges ?? []);
}

/** A `launchApp({ setup })` step: a connected fixture Simkl account with two movies and a show. */
export async function stubSimkl(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ ipcMain }) => {
    const updatedAt = new Date().toISOString();
    const status = {
      auth: { status: "connected", userName: "FixtureSimkl", canWrite: true },
      library: { movies: 2, shows: 1, unmatched: 0, syncing: false, syncedAt: updatedAt },
    };
    const stats = { totalMinutes: 3_120, movieMinutes: 240, tvMinutes: 2_880, episodes: 6 };
    const item = { status: "completed", watchedEpisodes: 0, updatedAt };
    const items = [
      { ...item, type: "MOVIE", simklId: 1, tmdbId: 1, title: "Fixture Film One", rating: 9 },
      { ...item, type: "MOVIE", simklId: 2, tmdbId: 2, title: "Fixture Film Two" },
      {
        ...item,
        type: "TV",
        simklId: 3,
        tmdbId: 3,
        title: "Fixture Series",
        status: "watching",
        watchedEpisodes: 6,
        totalEpisodes: 12,
      },
    ];
    const answers = {
      "simkl:status": status,
      "simkl:sync": status,
      "simkl:profile": { name: "FixtureSimkl", stats, items },
      "simkl:stats": stats,
    };
    for (const [channel, answer] of Object.entries(answers)) {
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, () => answer);
    }
  });
}
