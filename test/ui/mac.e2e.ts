import { expect, test } from "@playwright/test";
import { launchApp, openSection, waitForShell, type TestApp } from "./app";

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
