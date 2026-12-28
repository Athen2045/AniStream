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

  test("switches between the anime and manga libraries", async () => {
    const { window } = session;
    const sections = window.getByRole("navigation", { name: "Profile sections" });
    await sections.getByRole("button", { name: "Manga library" }).click();
    await expect(window.getByPlaceholder("Filter manga by title")).toBeVisible();
    await sections.getByRole("button", { name: "Anime library" }).click();
    await expect(window.getByPlaceholder("Filter anime by title")).toBeVisible();
  });
});
