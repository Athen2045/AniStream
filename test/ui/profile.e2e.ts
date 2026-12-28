import { expect, test } from "@playwright/test";
import { launchApp, stubMember, stubSimkl, waitForShell, type TestApp } from "./app";

async function openProfile({ window }: TestApp): Promise<void> {
  await waitForShell(window);
  await window
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Your profile" })
    .click({ position: { x: 30, y: 21 } });
}

function resize({ app }: TestApp, width: number, height: number): Promise<void> {
  return app.evaluate(
    ({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]!.setSize(size.width, size.height),
    { width, height },
  );
}

test.describe("Profile", () => {
  let session: TestApp;
  test.beforeAll(async () => {
    session = await launchApp({ setup: stubMember });
    await openProfile(session);
  });
  test.afterAll(async () => session?.close());

  test("shows the library's own filter, with no Add title search", async () => {
    const { window } = session;
    await expect(window.getByRole("heading", { name: "FixtureViewer" })).toBeVisible();
    await expect(window.getByRole("textbox", { name: "Filter this list" })).toBeVisible();
    await expect(window.getByRole("button", { name: "Add title" })).toHaveCount(0);
  });

  test("keeps the words of the bio apart", async () => {
    await expect(session.window.locator(".profile-about")).toHaveText(
      "Creator of AniStream and more",
    );
  });

  test("keeps Edit look clear of the window controls", async () => {
    const box = await session.window.getByRole("button", { name: "Edit look" }).boundingBox();
    // The controls end 48px from the top.
    expect(box!.y).toBeGreaterThanOrEqual(48 + 16);
  });

  test("hides what scrolls past above the pinned tabs", async () => {
    const { window } = session;
    const cover = window.locator(".profile-tabs .title-tabs-cover");
    await expect(cover).toBeHidden();
    await window.evaluate(() => window.scrollTo(0, 1200));
    await expect(cover).toBeVisible();
    const tabs = await window.locator(".profile-tabs").boundingBox();
    const box = await cover.boundingBox();
    expect(box!.y).toBeLessThanOrEqual(0);
    expect(box!.y + box!.height).toBeGreaterThanOrEqual(tabs!.y - 1);
    await window.evaluate(() => window.scrollTo(0, 0));
    await expect(cover).toBeHidden();
  });

  test("shows covers on the first screen, also in the smallest window", async () => {
    const { window } = session;
    for (const [width, height] of [
      [1440, 900],
      [960, 640],
    ] as const) {
      await resize(session, width, height);
      // The frame may add a pixel or two.
      await expect.poll(() => window.evaluate(() => window.innerWidth)).toBeLessThan(width + 8);
      const cover = await window.locator(".library-card-art").first().boundingBox();
      const view = await window.evaluate(() => window.innerHeight);
      expect(view - cover!.y).toBeGreaterThan(150);
      expect(
        await window.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        ),
      ).toBeLessThanOrEqual(0);
    }
    await resize(session, 1440, 900);
  });

  test("says how many episodes are waiting instead of when the entry changed", async () => {
    const cards = session.window.locator(".library-card");
    await expect(cards.nth(0).locator(".library-card-meta")).toContainText("3 new");
    await expect(cards.nth(1).locator(".library-new")).toHaveCount(0);
  });

  test("switches between the anime and manga libraries", async () => {
    const { window } = session;
    const sections = window.getByRole("navigation", { name: "Profile sections" });
    await sections.getByRole("button", { name: "Manga library" }).click();
    const manga = window.locator(".library-card--manga");
    // Manhwa by its country, and no progress line without a known chapter total.
    await expect(manga.locator(".library-card-meta")).toContainText("12 ch · Manhwa");
    await expect(manga.locator(".library-progress")).toBeHidden();
    await sections.getByRole("button", { name: "Anime library" }).click();
    await expect(manga).toHaveCount(0);
    await expect(window.locator(".library-card").first()).toBeVisible();
  });
});

test.describe("Profile with Simkl", () => {
  let session: TestApp;
  test.afterEach(async () => session?.close());

  test("joins both accounts in one sync line and one strip of figures", async () => {
    session = await launchApp({
      setup: async (app) => {
        await stubMember(app);
        await stubSimkl(app);
      },
    });
    await openProfile(session);
    const { window } = session;
    await expect(window.locator(".profile-sync")).toHaveText("AniList and Simkl up to date");
    const figures = window.locator(".profile-stats > div");
    await expect(figures).toHaveCount(5);
    await expect(figures.nth(2)).toContainText("4 hours of film");
    await expect(figures.nth(3)).toContainText("2 days of TV");
    await expect(figures.nth(4)).toContainText("8.5 mean");
    await window.getByRole("button", { name: "Movies", exact: true }).click();
    await expect(window.locator(".simkl-card")).toHaveCount(2);
    await expect(window.locator(".profile-credits")).toHaveCSS("display", "flex");
  });

  test("gives a Simkl-only profile the same layout", async () => {
    session = await launchApp({ setup: stubSimkl });
    await openProfile(session);
    const { window } = session;
    await expect(window.getByRole("heading", { name: "FixtureSimkl" })).toBeVisible();
    await expect(window.locator(".profile-stats > div")).toHaveCount(3);
    await expect(window.locator(".profile-sync")).toHaveText("Simkl up to date");
    await expect(window.locator(".simkl-card")).toHaveCount(2);
    await window.getByRole("button", { name: "Edit look" }).click();
    await expect(window.getByRole("dialog")).toBeVisible();
  });
});
