import type { ElectronApplication } from "@playwright/test";
import { expect, test } from "@playwright/test";
import { launchApp, stubMember, waitForShell, type TestApp } from "./app";

/**
 * Answers schedule requests in the main process: the member's list has nothing this week and one show
 * next Monday; everything airing has five shows on Monday and one on Tuesday, every week.
 */
async function stubSchedule(app: ElectronApplication): Promise<void> {
  await stubMember(app);
  await app.evaluate(({ ipcMain }) => {
    const show = (id: number, title: string, popularity: number) => ({
      id,
      type: "ANIME",
      title,
      coverUrl: "https://img.anilist.example/show.jpg",
      format: "TV",
      status: "RELEASING",
      genres: [],
      popularity,
      siteUrl: `https://anilist.co/anime/${id}`,
    });
    const thisMonday = new Date();
    thisMonday.setHours(0, 0, 0, 0);
    thisMonday.setDate(thisMonday.getDate() - ((thisMonday.getDay() + 6) % 7));
    ipcMain.removeHandler("anilist:schedule");
    ipcMain.handle(
      "anilist:schedule",
      (_event, input: { start: number; end: number; mediaIds?: number[] }) => {
        const at = (hours: number) => input.start + hours * 3_600;
        if (input.mediaIds) {
          const later = input.start > thisMonday.getTime() / 1000 + 3 * 86_400;
          return {
            partial: false,
            entries: later
              ? [{ media: show(7_100_001, "Fixture Library 1", 1), episode: 5, airingAt: at(20) }]
              : [],
          };
        }
        return {
          partial: false,
          entries: [
            ...[10, 50, 20, 40, 30].map((popularity, index) => ({
              media: show(7_200_001 + index, `Popular ${popularity}`, popularity),
              episode: 3,
              airingAt: at(1 + index),
            })),
            { media: show(7_100_002, "Fixture Library 2", 5), episode: 4, airingAt: at(30) },
          ],
        };
      },
    );
    ipcMain.removeHandler("personal:anime-updates");
    ipcMain.handle("personal:anime-updates", () => [
      { aniListId: 7_100_003, episode: 6, airedAt: Math.floor(Date.now() / 1000) - 3_600 },
    ]);
  });
}

test.describe("Airing schedule", () => {
  let session: TestApp;
  test.beforeAll(async () => {
    session = await launchApp({ setup: stubSchedule });
    await waitForShell(session.window);
    await session.window
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("button", { name: /^Schedule/ })
      .click({ position: { x: 30, y: 21 } });
  });
  test.afterAll(async () => session?.close());

  test("fills a week with nothing from the list with popular shows", async () => {
    const { window } = session;
    await expect(window.getByRole("heading", { name: "This week" })).toBeVisible();
    await expect(
      window.getByText("Nothing on your list airs this week, so here are popular shows that do."),
    ).toBeVisible();
    await expect(window.locator(".schedule-column")).toHaveCount(7);
    // The two best-known of Monday's five, in time order.
    await expect(
      window.locator(".schedule-column").first().locator(".schedule-card strong"),
    ).toHaveText(["Popular 50", "Popular 40"]);
    await expect(window.getByText("Nothing airs", { exact: true })).toHaveCount(5);
  });

  test("opens and closes a busy day below the week", async () => {
    const { window } = session;
    const more = window.getByRole("button", { name: "3 more on Monday" });
    await more.click();
    const day = window.getByRole("region", { name: /^Monday/ }).last();
    await expect(day.locator(".schedule-card")).toHaveCount(5);
    await window.getByRole("button", { name: "Close day" }).click();
    await expect(window.locator(".schedule-open-day")).toHaveCount(0);
    await expect(more).toBeFocused();
  });

  test("shows new episodes as posters", async () => {
    const { window } = session;
    const ready = window.locator(".schedule-ready");
    await expect(ready.getByRole("heading", { name: "Ready for you" })).toBeVisible();
    await expect(
      ready.getByRole("button", { name: "Watch Fixture Library 3, Episode 6" }),
    ).toBeVisible();
  });

  test("keeps what is shown apart from how it is laid out", async () => {
    const { window } = session;
    const shows = window.getByRole("group", { name: "Shows" });
    const layout = window.getByRole("group", { name: "Layout" });
    await shows.getByRole("button", { name: "Everything" }).click();
    await expect(window.getByText(/^Nothing on your list/)).toHaveCount(0);
    await expect(window.getByRole("button", { name: "2 more on Monday" })).toBeVisible();
    await expect(
      window.getByRole("button", { name: /^Fixture Library 2, .*on your list$/ }),
    ).toBeVisible();
    // Everything airing is loaded a week at a time.
    await expect(layout.getByRole("button", { name: "Month" })).toBeDisabled();
    await shows.getByRole("button", { name: "My list" }).click();
    await layout.getByRole("button", { name: "Month" }).click();
    await expect(window.locator(".schedule-month")).toBeVisible();
    await layout.getByRole("button", { name: "Week" }).click();
    await expect(window.locator(".schedule-board")).toBeVisible();
  });

  test("shows the list's own episodes on their day", async () => {
    const { window } = session;
    await window.getByRole("button", { name: "Next week" }).click();
    await expect(window.getByRole("heading", { name: "Next week" })).toBeVisible();
    const cards = window.locator(".schedule-board .schedule-card");
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toHaveAccessibleName(/^Fixture Library 1, Episode 5/);
    await expect(window.getByText("Nothing airs", { exact: true })).toHaveCount(6);
  });
});
