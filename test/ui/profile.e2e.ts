import { expect, test } from "@playwright/test";
import { launchApp, stubMember, waitForShell, type TestApp } from "./app";

test.describe("Profile", () => {
  let session: TestApp;
  test.beforeAll(async () => {
    session = await launchApp({ setup: stubMember });
    await waitForShell(session.window);
    await session.window
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("button", { name: "Your profile" })
      .click({ position: { x: 30, y: 21 } });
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

  test("switches between the anime and manga libraries", async () => {
    const { window } = session;
    const sections = window.getByRole("navigation", { name: "Profile sections" });
    await sections.getByRole("button", { name: "Manga library" }).click();
    await expect(window.getByPlaceholder("Filter manga by title")).toBeVisible();
    await sections.getByRole("button", { name: "Anime library" }).click();
    await expect(window.getByPlaceholder("Filter anime by title")).toBeVisible();
  });
});
