import { expect, test, type Page } from "@playwright/test";
import {
  launchApp,
  openSection,
  seedFieldSnapshot,
  waitForShell,
  watchPainted,
  type TestApp,
} from "./app";

function pick(id: number, title: string) {
  return {
    item: {
      id,
      type: "MOVIE",
      title,
      posterUrl: `https://image.tmdb.org/t/p/w500/rec-${id}.jpg`,
      genres: ["Drama"],
      siteUrl: `https://www.themoviedb.org/movie/${id}`,
    },
    reasonCodes: ["similar-to"],
    relatedTitle: "Fixture Seed",
  };
}

/** A guest's saved More For You feed, as the app keeps it between launches. */
const SAVED_FEED = {
  status: "ready",
  basis: "more",
  requestId: "fixture-more-feed",
  sectionTitles: 3,
  items: [pick(9200001, "Fixture Pick One"), pick(9200002, "Fixture Pick Two")],
  rows: [
    {
      seedTitle: "Fixture Seed",
      seedType: "MOVIE",
      seedId: 9200100,
      items: [pick(9200003, "Fixture Row Pick")],
    },
  ],
};

const forYou = (window: Page) => window.getByRole("region", { name: "For You", exact: true });

test.describe("More For You", () => {
  let session: TestApp;
  test.beforeAll(async () => {
    session = await launchApp({
      seed: (database) => seedFieldSnapshot(database, "more-for-you:0", SAVED_FEED),
    });
    await waitForShell(session.window);
  });
  test.afterAll(async () => session?.close());

  test("shows the saved feed and its Because you watched row", async () => {
    const { window } = session;
    await openSection(window, "Movies & TV");
    await expect(
      forYou(window).getByText("Fixture Pick One", { exact: true }).first(),
    ).toBeVisible();
    await expect(forYou(window).getByText("Fixture Pick Two").first()).toBeVisible();
    await expect(
      window
        .getByRole("region", { name: "Because you watched Fixture Seed", exact: true })
        .getByText("Fixture Row Pick")
        .first(),
    ).toBeVisible();
  });

  test("keeps the feed when More is opened again", async () => {
    const { window } = session;
    await openSection(window, "Anime");
    await expect(forYou(window)).toHaveCount(0);
    const sawMissing = await watchPainted(
      window,
      '.more-page:not(:has(section[aria-label="For You"]))',
    );
    await openSection(window, "Movies & TV");
    await expect(
      forYou(window).getByText("Fixture Pick One", { exact: true }).first(),
    ).toBeVisible();
    expect(await sawMissing()).toBe(false);
  });

  test("hides a Not interested title, also after switching sections", async () => {
    const { window } = session;
    const card = forYou(window).getByRole("button", { name: "Not interested in Fixture Pick One" });
    await card.click({ force: true });
    await expect(forYou(window).getByText("Fixture Pick One", { exact: true })).toHaveCount(0);
    await expect(window.getByText("Fixture Pick One hidden from For You.")).toBeVisible();
    await expect(forYou(window).getByText("Fixture Pick Two").first()).toBeVisible();

    await openSection(window, "Anime");
    await openSection(window, "Movies & TV");
    await expect(forYou(window).getByText("Fixture Pick Two").first()).toBeVisible();
    await expect(forYou(window).getByText("Fixture Pick One", { exact: true })).toHaveCount(0);
  });

  test("Undo restores the choice and asks for a rebuilt feed", async () => {
    const { window } = session;
    await forYou(window)
      .getByRole("button", { name: "Not interested in Fixture Pick Two" })
      .click({ force: true });
    await expect(window.getByText("Fixture Pick Two hidden from For You.")).toBeVisible();
    await window.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(window.getByText("Fixture Pick Two hidden from For You.")).toHaveCount(0);
    // This throwaway profile has no watch history, so the rebuilt feed is still learning and
    // the rail steps aside for the page's own rows.
    await expect(forYou(window)).toHaveCount(0);
    await expect(window.getByText("Could not undo this choice")).toHaveCount(0);
  });
});

test.describe("More For You choices and measurements", () => {
  let session: TestApp;
  const picks = Array.from({ length: 20 }, (_, at) =>
    pick(9300001 + at, `Fixture Wide Pick ${at + 1}`),
  );
  test.beforeAll(async () => {
    session = await launchApp({
      seed: (database) =>
        seedFieldSnapshot(database, "more-for-you:0", { ...SAVED_FEED, items: picks }),
      // Records what the page reports as seen instead of storing it.
      setup: (app) =>
        app.evaluate(({ ipcMain }) => {
          const seen: number[] = [];
          (globalThis as { seenCards?: number[] }).seenCards = seen;
          ipcMain.removeHandler("more:for-you-impression");
          ipcMain.handle("more:for-you-impression", (_event, input: { tmdbId: number }) => {
            seen.push(input.tmdbId);
          });
        }),
    });
    await waitForShell(session.window);
  });
  test.afterAll(async () => session?.close());
  const card = (title: string) =>
    forYou(session.window).getByRole("button", { name: `Open ${title}`, exact: true });
  const seen = (): Promise<number[]> =>
    session.app.evaluate(() => [...((globalThis as { seenCards?: number[] }).seenCards ?? [])]);

  test("counts a card as shown only once it was on screen", async () => {
    const { window } = session;
    await openSection(window, "Movies & TV");
    await expect(card("Fixture Wide Pick 1")).toHaveCount(1);
    await card("Fixture Wide Pick 1").scrollIntoViewIfNeeded();
    await expect.poll(seen).toContain(9300001);
    expect(await seen()).not.toContain(9300020);
    await card("Fixture Wide Pick 20").scrollIntoViewIfNeeded();
    await expect.poll(seen).toContain(9300020);
    const all = await seen();
    expect(new Set(all).size).toBe(all.length);
  });

  test("Not interested on a title's page takes it out of the feed", async () => {
    const { window } = session;
    await openSection(window, "Movies & TV");
    await card("Fixture Wide Pick 2").focus();
    await window.keyboard.press("Enter");
    const choice = window.getByRole("group", { name: "Your interest in Fixture Wide Pick 2" });
    await choice.getByRole("button", { name: "Not interested" }).click();
    await expect(choice.getByRole("button", { name: /^Not interested/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await window.getByRole("button", { name: "Back to Movies & TV" }).click();
    await expect(card("Fixture Wide Pick 3")).toHaveCount(1);
    await expect(card("Fixture Wide Pick 2")).toHaveCount(0);
  });

  test("turning activity learning off drops the feed built from it", async () => {
    const { window } = session;
    await openSection(window, "Movies & TV");
    await expect(card("Fixture Wide Pick 3")).toHaveCount(1);
    await window
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("button", { name: "Settings", exact: true })
      .click({ position: { x: 30, y: 21 } });
    await window.getByRole("tab", { name: "For You", exact: true }).click();
    const toggle = window.getByRole("switch", { name: "Learn from my activity" });
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await window.keyboard.press("Escape");
    await openSection(window, "Movies & TV");
    await expect(window.locator(".more-page")).toBeVisible();
    // This profile has no lists or ratings, so nothing is left to build a feed from.
    await expect(forYou(window)).toHaveCount(0);
  });
});
