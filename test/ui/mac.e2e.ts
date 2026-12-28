import { expect, test } from "@playwright/test";
import { launchApp, openSection, waitForShell, type TestApp } from "./app";
import { stubTitles } from "./stub-titles";

// The window picks its Mac layout from the user agent, so it can be checked on any system. What
// macOS itself draws or does (traffic lights, moving the window) needs a real Mac.
const MAC_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko)";

test.describe("Mac layout", () => {
  let session: TestApp;
  test.beforeEach(async () => {
    session = await launchApp({
      setup: async (app) => {
        const page = await app.firstWindow();
        await page.addInitScript((userAgent) => {
          Object.defineProperty(Navigator.prototype, "userAgent", {
            configurable: true,
            get: () => userAgent,
          });
        }, MAC_USER_AGENT);
        await stubTitles(app);
      },
    });
    await waitForShell(session.window);
  });
  test.afterEach(async () => session?.close());

  test("the window can be dragged by its top edge and around the traffic lights", async () => {
    const { window } = session;
    await expect(window.locator("html")).toHaveAttribute("data-platform", "darwin");
    // macOS draws its own buttons.
    await expect(window.locator(".window-controls")).toHaveCount(0);

    const region = (selector: string) =>
      window.locator(selector).evaluate((element) => {
        const box = element.getBoundingClientRect();
        return {
          left: box.left,
          right: document.documentElement.clientWidth - box.right,
          bottom: box.bottom,
          drag: getComputedStyle(element).getPropertyValue("-webkit-app-region"),
        };
      });
    // Nothing of ours sits at the top right on a Mac, so the strip reaches the edge.
    const strip = await region(".window-drag-strip");
    expect(strip.drag).toBe("drag");
    expect(Math.abs(strip.right)).toBeLessThan(1);
    const corner = await region(".window-drag-corner");
    expect(corner).toMatchObject({ drag: "drag", left: 0 });
    // It ends above the logo, which must stay clickable.
    const logo = await window.locator(".side-rail-logo").boundingBox();
    expect(corner.bottom).toBeLessThanOrEqual(logo!.y);
  });

  test("leaves the traffic lights a centred spot, level with Back, on every kind of page", async () => {
    const { app, window } = session;
    // macOS puts them at x 12-72, y 23-37 (window-chrome.ts): the middle is (42, 30).
    const middle = async (selector: string) => {
      const box = (await window.locator(selector).first().boundingBox())!;
      return { x: box.x + box.width / 2, y: box.y + box.height / 2, left: box.x };
    };
    const logo = await middle(".side-rail-logo img");
    expect(logo.x).toBeCloseTo(42, 0);
    expect((await middle(".side-rail-icon")).x).toBeCloseTo(42, 0);

    // The smallest window still shows the last rail button.
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(960, 640));
    const inside = () =>
      window.evaluate(() => {
        const last = [...document.querySelectorAll(".side-rail-item")].at(-1)!;
        // A signed-in viewer has one more row (44 px, taken from the gap above the bottom group).
        const gap = document.querySelector(".side-rail-grow")!.getBoundingClientRect().height;
        return (
          innerHeight <= 645 && gap >= 44 && last.getBoundingClientRect().bottom <= innerHeight
        );
      });
    await expect.poll(inside).toBe(true);

    await window
      .getByRole("region", { name: "For You recommendations" })
      .getByRole("button", { name: "Watch Fixture Finished Show" })
      .click();
    await expect(window.locator(".watch-player-back")).toBeVisible();
    const back = await middle(".watch-player-back");
    expect(Math.abs(back.y - 30)).toBeLessThanOrEqual(1);
    expect(back.left).toBeGreaterThanOrEqual(84);
  });

  test("the update notice is not covered by the rail", async () => {
    const { window } = session;
    const textLeft = await window.evaluate(() => {
      const notice = document.createElement("aside");
      notice.className = "update-notice";
      notice.innerHTML = "<p>AniStream 9.9.9 is available.</p>";
      document.querySelector("main.app-shell")!.prepend(notice);
      return notice.querySelector("p")!.getBoundingClientRect().left;
    });
    // The rail is 84 px wide on a Mac.
    expect(textLeft).toBeGreaterThanOrEqual(84);
  });

  test("pages scroll without a visible scrollbar, as on Windows", async () => {
    const { window } = session;
    await openSection(window, "Anime");
    await expect(window.getByRole("region", { name: "Latest anime updates" })).toBeAttached();
    const page = () =>
      window.evaluate(() => {
        const root = document.documentElement;
        return {
          bar: innerWidth - root.clientWidth,
          overflows: root.scrollHeight > root.clientHeight,
        };
      });
    await expect.poll(page).toEqual({ bar: 0, overflows: true });
    await window.mouse.move(700, 400);
    await window.mouse.wheel(0, 300);
    await expect.poll(() => window.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  });

  test("shortcuts are written and work the Mac way", async () => {
    const { window } = session;
    const search = window
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("button", { name: "Search", exact: true });
    await expect(search).toHaveAttribute("title", "Search (⌘K)");

    await window.keyboard.press("Meta+k");
    await expect(window.locator(".section-search-field input")).toBeVisible();
    await expect(window.locator(".section-search-kbd")).toHaveText("⌘K");
    await openSection(window, "Anime");
    await expect(window.locator(".section-search-field input")).toHaveCount(0);
  });
});
