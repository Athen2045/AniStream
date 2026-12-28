import { expect, test } from "@playwright/test";
import { launchApp, openSection, waitForShell, type TestApp } from "./app";

test.describe("Section switching with motion on", () => {
  let session: TestApp;
  test.afterEach(async () => session?.close());

  // The page numbers glide (a shared-layout element). Appearing while their page fades out, they
  // used to join the page's exit without ever finishing it: the next section never opened.
  test("opens Search when Latest Updates loads while its page is leaving", async () => {
    session = await launchApp({
      // Latest Updates waits until the test calls `releaseLatest`.
      setup: async (app) => {
        await app.evaluate(({ ipcMain }) => {
          type Handler = (...input: unknown[]) => unknown;
          const latest = (
            ipcMain as unknown as { _invokeHandlers: Map<string, Handler> }
          )._invokeHandlers.get("anilist:latest-anime") as Handler;
          const held = new Promise<void>((resolve) => {
            (globalThis as { releaseLatest?: () => void }).releaseLatest = resolve;
          });
          ipcMain.removeHandler("anilist:latest-anime");
          ipcMain.handle("anilist:latest-anime", async (...input) => {
            const result = await latest(...input);
            await held;
            return result;
          });
        });
      },
    });
    const { app, window } = session;
    // The fixture app starts with Reduce motion on, which has no exit animation to interrupt.
    await window.evaluate(() =>
      localStorage.setItem("anistream.preferences", JSON.stringify({ reduceMotion: false })),
    );
    await window.reload();
    await waitForShell(window);
    await expect(window.locator(".latest-update-skeleton").first()).toBeAttached();
    // The page numbers must join the page after Search was chosen: if not, the test proves nothing.
    await expect(window.locator(".anime-catalog .pagination-indicator")).toHaveCount(0);
    await window.evaluate(() => {
      new MutationObserver(() => {
        if (document.querySelector(".anime-catalog .pagination-indicator"))
          (globalThis as { joinedLate?: boolean }).joinedLate = true;
      }).observe(document.body, { childList: true, subtree: true });
    });

    await openSection(window, "Search");
    await app.evaluate(() => (globalThis as { releaseLatest?: () => void }).releaseLatest?.());

    await expect(window.locator(".section-search-field input")).toBeVisible();
    await expect(window.locator(".anime-catalog")).toHaveCount(0);
    expect(await window.evaluate(() => (globalThis as { joinedLate?: boolean }).joinedLate)).toBe(
      true,
    );
  });
});

test.describe("Top of the window", () => {
  let session: TestApp;
  test.beforeAll(async () => {
    session = await launchApp();
    await waitForShell(session.window);
  });
  test.afterAll(async () => session?.close());

  test("puts a band behind the window controls once the page scrolls", async () => {
    const { window } = session;
    const band = () =>
      window.evaluate(
        () => getComputedStyle(document.querySelector(".app-shell") as Element, "::before").opacity,
      );
    await openSection(window, "Anime");
    await expect(window.getByRole("region", { name: "Latest anime updates" })).toBeAttached();
    expect(await band()).toBe("0");
    // It builds up with the scroll: a small one only tints the hero.
    await window.evaluate(() => window.scrollTo(0, 36));
    await expect.poll(async () => Number(await band())).toBeCloseTo(0.1, 1);
    await window.evaluate(() => window.scrollTo(0, 400));
    await expect.poll(band).toBe("1");
    await window.evaluate(() => window.scrollTo(0, 0));
    await expect.poll(band).toBe("0");
  });

  test("keeps the search bar clear of the controls and gives titles two lines", async () => {
    const { window } = session;
    await openSection(window, "Search");
    const bar = await window.locator(".section-search-bar").boundingBox();
    // The controls are 38px tall, 10px from the top.
    expect(bar!.y).toBeGreaterThanOrEqual(48 + 20);

    // Result titles take two lines.
    await window.locator(".section-search-field input").fill("Fixture Quest");
    const title = window.locator(".search-card > b").first();
    await expect(title).toBeVisible();
    await expect(title).toHaveCSS("-webkit-line-clamp", "2");
    await expect(title).toHaveCSS("white-space", "normal");
  });
});
