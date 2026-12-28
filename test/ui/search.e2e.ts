import { expect, test, type Page } from "@playwright/test";
import { launchApp, openSection, waitForShell, watchPainted, type TestApp } from "./app";

const field = (window: Page) => window.getByRole("searchbox", { name: "Search anime" });
const results = (window: Page) => window.locator(".section-search-results");

const titlePage = (window: Page) => window.getByRole("dialog", { name: / details$/ });

test.describe("Anime search", () => {
  let session: TestApp;
  test.beforeAll(async () => {
    session = await launchApp();
    await waitForShell(session.window);
  });
  test.afterAll(async () => session?.close());

  test("shows Trending now while the field is empty", async () => {
    const { window } = session;
    await openSection(window, "Anime");
    await openSection(window, "Search");
    await expect(field(window)).toBeFocused();
    await expect(window.getByRole("heading", { name: "Trending now" })).toBeVisible();
    await expect(results(window).getByText("Fixture Anime One").first()).toBeVisible();
  });

  test("finds titles while typing and loads more on request", async () => {
    const { window } = session;
    await field(window).fill("Fixture Quest");
    await expect(results(window).getByText("Fixture Quest Returns").first()).toBeVisible();
    await expect(results(window).getByText("1+ anime")).toBeVisible();
    const counted = Number.parseInt(
      await results(window).locator(".section-search-head small").first().innerText(),
      10,
    );
    // The count is the cards under the heading, without the top result above them.
    expect(counted).toBe(
      await results(window).locator(".section-search-grid .search-card").count(),
    );
    // Results update under the field; no suggestion list covers the top result (2026-10-28).
    await expect(window.getByRole("listbox")).toHaveCount(0);

    await window.getByRole("button", { name: "Show more results" }).click();
    await expect(results(window).getByText("Fixture Quest Finale").first()).toBeVisible();
    await expect(results(window).getByText("Fixture Quest Returns").first()).toBeVisible();
    await expect(window.getByRole("button", { name: "Show more results" })).toHaveCount(0);
  });

  test("keeps the search when returning from another section", async () => {
    const { window } = session;
    await openSection(window, "Anime");
    const sawSearching = await watchPainted(window, ".section-search-results.is-pending");
    await openSection(window, "Search");
    await expect(field(window)).toHaveValue("Fixture Quest");
    // The pages loaded with "Show more" come back too, without searching again.
    await expect(results(window).getByText("Fixture Quest Finale").first()).toBeVisible();
    await expect(results(window).getByText("Fixture Quest Returns").first()).toBeVisible();
    expect(await sawSearching()).toBe(false);
  });

  test("offers the likely title when a typo finds nothing", async () => {
    const { window } = session;
    await field(window).fill("Fixtre Quest");
    const suggestion = window.getByRole("button", { name: "Search “Fixture Quest” instead" });
    await expect(suggestion).toBeVisible();
    await suggestion.click();
    await expect(field(window)).toHaveValue("Fixture Quest");
    await expect(results(window).getByText("Fixture Quest Returns").first()).toBeVisible();
  });
});

/** Answers every search itself: each query finds one title of that name, "Slow" ones after 3 s. */
async function stubSearch(app: TestApp["app"]): Promise<void> {
  await app.evaluate(({ ipcMain }) => {
    const pageInfo = {
      currentPage: 1,
      perPage: 30,
      lastPage: 1,
      totalPages: 1,
      hasNextPage: false,
    };
    const answer = (
      channel: string,
      reply: (input: Record<string, unknown>, requestId?: string) => unknown,
    ): void => {
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, (_event, input, requestId) => reply(input, requestId));
    };
    const log: string[] = [];
    const asked = new Map<string, string>();
    Object.assign(globalThis, { searchLog: log });
    ipcMain.removeHandler("request:cancel");
    ipcMain.handle("request:cancel", (_event, id: string) => {
      log.push(`cancelled ${asked.get(id)}`);
    });
    answer("anilist:browse", async ({ query }, requestId) => {
      const title = String(query ?? "Fixture Trend");
      if (requestId) asked.set(requestId, title);
      log.push(`asked ${title}`);
      if (title.includes("Slow")) await new Promise((done) => setTimeout(done, 3_000));
      const id = 8_600_000 + title.length;
      return {
        pageInfo,
        items: [
          { id, type: "ANIME", title, genres: [], siteUrl: `https://anilist.co/anime/${id}` },
        ],
      };
    });
    answer("more:browse", ({ type, genre }) => ({
      pageInfo: { ...pageInfo, totalResults: 1 },
      items: [
        {
          id: 9_600_001,
          type,
          title: `Browse ${genre ?? "any"} ${type}`,
          genres: [],
          voteCount: 1,
          siteUrl: "",
        },
      ],
    }));
  });
}

/** What the window asked and cancelled, as `stubSearch` saw it. */
const searchLog = (app: TestApp["app"]): Promise<string[]> =>
  app.evaluate(() => (globalThis as { searchLog?: string[] }).searchLog ?? []);

test.describe("Search while typing and filtering", () => {
  let session: TestApp;
  test.beforeAll(async () => {
    session = await launchApp({ setup: stubSearch });
    await waitForShell(session.window);
    await openSection(session.window, "Search");
  });
  test.afterAll(async () => session?.close());

  test("Enter never opens the previous search's top result", async () => {
    const { window } = session;
    await field(window).fill("Fixture Quest");
    await expect(results(window).getByText("Top result · Anime")).toBeVisible();
    await field(window).fill("Fixture Slow Quest");
    await field(window).press("Enter");
    await expect(
      results(window).getByRole("heading", { name: "Fixture Slow Quest" }).first(),
    ).toBeVisible();
    // The old title never opened; Enter opens the new one now that it has answered.
    await expect(titlePage(window)).toHaveCount(0);
    await field(window).press("Enter");
    await expect(titlePage(window).getByText("Fixture Slow Quest").first()).toBeVisible();
  });

  test("typing on cancels the search it replaces", async () => {
    const { app, window } = session;
    await window.reload();
    await waitForShell(window);
    await openSection(window, "Search");
    await field(window).fill("Slow first try");
    await expect.poll(() => searchLog(app)).toContain("asked Slow first try");
    await field(window).fill("Second try");
    await expect(
      results(window).getByRole("heading", { name: "Second try" }).first(),
    ).toBeVisible();
    const log = await searchLog(app);
    expect(log.filter((line) => line.startsWith("cancelled"))).toEqual([
      "cancelled Slow first try",
    ]);
  });

  test("choosing Shows drops a genre only movies have", async () => {
    const { window } = session;
    await window.reload();
    await waitForShell(window);
    await openSection(window, "Search");
    await window.getByRole("radio", { name: "Movies & TV" }).click();
    await window.getByRole("button", { name: /^Filters/ }).click();
    const panel = window.getByRole("dialog", { name: "Search filters" });
    await panel.getByRole("button", { name: "Horror", exact: true }).click();
    await panel.getByRole("button", { name: "Shows", exact: true }).click();
    await panel.getByRole("button", { name: "Show results" }).click();
    await expect(window.getByRole("button", { name: "Remove Shows" })).toBeVisible();
    await expect(window.getByRole("button", { name: "Remove Horror" })).toHaveCount(0);
    await expect(results(window).getByText("Browse any TV").first()).toBeVisible();
  });
});
