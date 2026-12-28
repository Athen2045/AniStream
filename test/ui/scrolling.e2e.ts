import { expect, test } from "@playwright/test";
import { launchApp, openSection, waitForShell, type TestApp } from "./app";

/** Turns the mouse wheel over the page like a real mouse: whole notches, not touchpad pixels. */
async function turnWheel(session: TestApp, notches: number): Promise<void> {
  await session.app.evaluate(async ({ BrowserWindow }, count) => {
    const { webContents } = BrowserWindow.getAllWindows()[0]!;
    for (let notch = 0; notch < count; notch += 1) {
      webContents.sendInputEvent({
        type: "mouseWheel",
        x: 700,
        y: 500,
        deltaX: 0,
        deltaY: -120,
        wheelTicksX: 0,
        wheelTicksY: -1,
        hasPreciseScrollingDeltas: false,
        canScroll: true,
      });
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
  }, notches);
}

// Common Windows display scalings, each with another window size.
const DISPLAYS = [
  { scale: 1, width: 1600, height: 1000 },
  { scale: 1.25, width: 1440, height: 900 },
  { scale: 1.5, width: 1200, height: 760 },
  { scale: 2, width: 960, height: 640 },
];

for (const { scale, width, height } of DISPLAYS)
  test.describe(`Mouse wheel scrolling at ${scale * 100}% display scaling`, () => {
    test.skip(process.platform !== "win32", "Windows turns wheel notches into a glide of its own.");
    let session: TestApp;
    test.beforeAll(async () => {
      session = await launchApp({ scale });
      // The fixture app starts with Reduce motion on; scrolling must also hold with motion.
      await session.window.evaluate(() =>
        localStorage.setItem("anistream.preferences", JSON.stringify({ reduceMotion: false })),
      );
      await session.window.reload();
      await waitForShell(session.window);
      await session.app.evaluate(
        ({ BrowserWindow }, size) =>
          BrowserWindow.getAllWindows()[0]!.setSize(size.width, size.height),
        { width, height },
      );
      expect(await session.window.evaluate(() => window.devicePixelRatio)).toBeCloseTo(scale, 2);
      await openSection(session.window, "Anime");
      await expect(session.window.locator(".rail-card").first()).toBeVisible();
      // Tall enough to scroll whatever the fixture rows hold.
      await session.window.addStyleTag({ content: "body { min-height: 5000px; }" });
      // Let the taller page reach the screen before the first wheel turn.
      await session.window.waitForTimeout(500);
    });
    test.afterAll(async () => session?.close());

    // The app once moved the page itself, never quite reached its target at 125% scaling, and pulled
    // the page back after anything else scrolled it.
    test("lands where the wheel sent it and then leaves the page alone", async () => {
      const { window } = session;
      const top = () => window.evaluate(() => window.scrollY);
      for (const notches of [2, 5, 7]) {
        await turnWheel(session, notches);
        await window.waitForTimeout(700);
        expect(await top()).toBeCloseTo(notches * 120, 0);
        await window.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
        await window.waitForTimeout(500);
        expect(await top()).toBe(0);
      }
    });

    test("opens the next section at its top, even mid-scroll", async () => {
      const { window } = session;
      await turnWheel(session, 5);
      await openSection(window, "Manga");
      await expect(window.locator(".manga-catalog")).toBeVisible();
      await window.waitForTimeout(500);
      expect(await window.evaluate(() => window.scrollY)).toBe(0);
    });

    test("leaves other scrolling alone right after a section opens", async () => {
      const { window } = session;
      await openSection(window, "Anime");
      await window.waitForTimeout(500);
      const landed = await window.evaluate(async () => {
        const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
        const section = [...document.querySelectorAll<HTMLElement>("nav button")].find(
          (button) => button.textContent?.trim() === "Manga",
        );
        section!.click();
        await pause(100);
        window.scrollTo({ top: 300, behavior: "instant" });
        await pause(500);
        return window.scrollY;
      });
      await expect(window.locator(".manga-catalog")).toBeVisible();
      expect(landed).toBeCloseTo(300, 0);
    });
  });
