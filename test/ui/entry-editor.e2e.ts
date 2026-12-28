import { expect, test, type Locator } from "@playwright/test";
import { launchApp, memberChanges, stubMember, waitForShell, type TestApp } from "./app";

test.describe("Title editor", () => {
  let session: TestApp;
  test.beforeEach(async () => {
    session = await launchApp({ setup: stubMember });
    const { window } = session;
    await waitForShell(window);
    await window
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("button", { name: "Your profile" })
      .click({ position: { x: 30, y: 21 } });
  });
  test.afterEach(async () => session?.close());

  async function open(title: string): Promise<Locator> {
    const card = session.window.locator(".library-card", { hasText: title }).first();
    await card.hover();
    await card.getByRole("button", { name: `Edit ${title}` }).click();
    return session.window.getByRole("dialog");
  }

  test("replaces the score with what is typed, and saves without touching notes", async () => {
    const { app, window } = session;
    const editor = await open("Fixture Library 2");
    await expect(editor.getByText("Notes")).toHaveCount(0);
    const score = editor.getByRole("textbox", { name: "Your score" });
    await expect(score).toHaveValue("");
    await score.click();
    await window.keyboard.type("6");
    await expect(score).toHaveValue("6");
    await editor.getByRole("button", { name: "Decrease your score" }).click();
    await expect(score).toHaveValue("5.5");
    await score.click();
    await window.keyboard.type("7.5");
    await expect(score).toHaveValue("7.5");
    await editor.getByRole("button", { name: "9 out of 10" }).click();
    await expect(score).toHaveValue("9");
    const progress = editor.getByRole("textbox", { name: "Episodes watched" });
    await progress.click();
    await window.keyboard.type("6");
    await editor.getByRole("radio", { name: "Paused" }).click();
    await editor.getByRole("button", { name: "Save changes" }).click();
    await expect(editor).toHaveCount(0);
    const [saved] = await memberChanges(app);
    expect(saved).toEqual({ id: 2, status: "PAUSED", progress: 6, score: 9 });
  });

  test("saves a title whose score is not a half point", async () => {
    const editor = await open("Fixture Library 1");
    await expect(editor.getByRole("textbox", { name: "Your score" })).toHaveValue("8.2");
    await editor.getByRole("button", { name: "Increase episodes watched" }).click();
    await editor.getByRole("button", { name: "Save changes" }).click();
    await expect(editor).toHaveCount(0);
    expect(await memberChanges(session.app)).toMatchObject([{ id: 1, progress: 2, score: 8.2 }]);
  });

  test("asks before removing, also with a very long title", async () => {
    const { app, window } = session;
    await window.getByRole("button", { name: "Manga library" }).click();
    const card = window.locator(".library-card--manga");
    await card.hover();
    await card.locator(".library-card-edit").click();
    const editor = window.getByRole("dialog");
    await editor.getByRole("button", { name: "Remove from library" }).click();
    const keep = editor.getByRole("button", { name: "Keep" });
    const remove = editor.getByRole("button", { name: "Remove", exact: true });
    await expect(keep).toBeFocused();
    const frame = (await editor.boundingBox())!;
    const question = (await editor.locator("#entry-remove-question").boundingBox())!;
    const [left, right] = [(await keep.boundingBox())!, (await remove.boundingBox())!];
    expect(question.x + question.width).toBeLessThanOrEqual(left.x);
    expect(question.height).toBeLessThan(64);
    expect(left.y).toBe(right.y);
    expect(right.x + right.width).toBeLessThanOrEqual(frame.x + frame.width - 20);

    // Escape keeps the title and the editor.
    await window.keyboard.press("Escape");
    await expect(keep).toHaveCount(0);
    await expect(editor.getByRole("button", { name: "Remove from library" })).toBeFocused();
    expect(await memberChanges(app)).toEqual([]);

    await editor.getByRole("button", { name: "Remove from library" }).click();
    await remove.click();
    await expect(editor).toHaveCount(0);
    expect(await memberChanges(app)).toEqual([1_001]);
  });
});
