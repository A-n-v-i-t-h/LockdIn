import { expect, test } from "@playwright/test";
import { expectAccessible, expectNoHorizontalScroll, login, watchErrors } from "./helpers";

// Thu 29 Oct 07:42 IST. Runs last on the morning server, after the check-in spec has logged today's weigh-in.
test.describe("voice logging", () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
  });

  test("say the morning numbers, a meal and a task; the check-in and food fill in, the task waits, undo puts it back", async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto("/checkin");
    const before = await page.getByTestId("weight-readout").textContent();
    await page.goto("/");
    // The box leads the home screen.
    const box = page.getByRole("form", { name: "Say it" });
    await expect(box).toBeVisible();
    await box.getByRole("textbox").fill("Weight 62.4. Slept 5 hours, napped 40 minutes. Ate 2 rotis and 150 g dal. Call the plumber");
    await box.getByRole("button", { name: "Log it" }).click();
    await expect(box.getByRole("status")).toHaveText(
      "Logged weight 62.4 kg, slept 5 h, nap 40 m; 2 rotis, 150 g dal · 331 kcal, 15 P. The rest is saved for tonight.",
    );
    await expect(box.getByRole("textbox")).toHaveValue("");

    // The check-in form shows what was said, as a hand edit would.
    await page.goto("/checkin");
    await expect(page.getByTestId("weight-readout")).toHaveText("62.4");
    await expect(page.getByLabel("Naps today (minutes)")).toHaveValue("40");

    // The food page counts the meal.
    await page.goto("/food");
    await expect(page.getByRole("region", { name: "Other" })).toContainText("2 rotis");
    await expect(page.getByRole("region", { name: "Day totals" })).toContainText("331");

    await page.goto("/voice");
    const entry = page.getByRole("region", { name: /^Entry at/ }).first();
    await expect(entry).toContainText("Part waits for tonight");
    await expect(entry).toContainText("For tonight: call the plumber");
    await expectAccessible(page);
    await expectNoHorizontalScroll(page);

    await entry.getByRole("button", { name: "Undo this entry" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Undone" })).toBeVisible();
    await expect(page.getByRole("region", { name: /^Entry at/ }).first()).toContainText("Undone");
    await page.goto("/checkin");
    await expect(page.getByTestId("weight-readout")).toHaveText(before!);
    await page.goto("/food");
    await expect(page.getByText(/Nothing logged for/)).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("food: say a meal on the food page, check an estimate, edit a food", async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto("/food");
    const box = page.getByRole("form", { name: "Say it" });
    await box.getByRole("textbox").fill("Breakfast 3 eggs, a glass of milk and 2 idli");
    await box.getByRole("button", { name: "Log it" }).click();
    await expect(box.getByRole("status")).toContainText("idli waits for an estimate");
    const breakfast = page.getByRole("region", { name: "Breakfast" });
    await expect(breakfast).toContainText("3 eggs");
    await expect(breakfast).toContainText("Waiting");
    await expect(page.getByRole("region", { name: "Day totals" })).toContainText("1 waiting");

    // Roti, rice and dal start as estimates to check.
    const check = page.getByRole("region", { name: "Estimates to check" });
    await expect(check).toContainText("Roti");
    await check.getByRole("button", { name: "Looks right for Rice" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Marked as checked" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Estimates to check" })).not.toContainText("Rice");

    await breakfast.getByRole("button", { name: "Remove idli" }).click();
    await expect(page.getByRole("region", { name: "Day totals" })).toContainText("All counted");

    await page.getByRole("link", { name: "Your food list" }).click();
    await page.waitForURL("**/food/list");
    await page.getByRole("link", { name: "Paneer" }).click();
    await page.waitForURL(/\/food\/list\/[0-9a-f-]{36}$/);
    await page.getByLabel("Other names").fill("cottage cheese");
    await page.getByRole("button", { name: "Save food" }).click();
    await page.waitForURL("**/food/list?saved=food");
    await expect(page.getByText("Also: cottage cheese")).toBeVisible();
    await expectAccessible(page);
    expect(errors).toEqual([]);
  });

  test("the Shortcut: a token from Settings posts to /api/voice; no token, no entry", async ({ page, request }) => {
    const none = await request.post("/api/voice", { data: { text: "weight 62" } });
    expect(none.status()).toBe(401);
    expect((await none.json()).say).toContain("token");

    await page.goto("/settings#voice");
    await page.getByRole("button", { name: "Make a token" }).click();
    const token = await page.getByLabel("New token").inputValue();
    expect(token).toMatch(/^lk_/);
    await expectAccessible(page);

    const res = await request.post("/api/voice", {
      data: { text: "Weight 62.6. Slept from 3 to 8." },
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status()).toBe(200);
    expect(await res.json()).toMatchObject({ say: "Logged weight 62.6 kg, slept 5 h (03:00–08:00).", leftover: "" });

    await page.goto("/voice");
    await expect(page.getByRole("region", { name: /^Entry at/ }).first()).toContainText("Siri");

    await page.goto("/settings");
    await page.getByRole("button", { name: "Revoke" }).click();
    await expect(page.getByRole("status")).toContainText("Token revoked");
    const after = await request.post("/api/voice", { data: { text: "weight 62" }, headers: { Authorization: `Bearer ${token}` } });
    expect(after.status()).toBe(401);
  });
});
