import { expect, test } from "@playwright/test";
import { expectAccessible, expectNoHorizontalScroll, login, watchErrors } from "./helpers";

// Thu 29 Oct 07:42 IST. Runs last on the morning server, after the check-in spec has logged today's weigh-in.
test.describe("voice logging", () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
  });

  test("say the morning numbers and a meal; the check-in fills in, the meal waits, undo puts it back", async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto("/checkin");
    const before = await page.getByTestId("weight-readout").textContent();
    await page.goto("/");
    // The box leads the home screen.
    const box = page.getByRole("form", { name: "Say it" });
    await expect(box).toBeVisible();
    await box.getByRole("textbox").fill("Weight 62.4. Slept 5 hours, napped 40 minutes. Ate 2 rotis and 150 g dal");
    await box.getByRole("button", { name: "Log it" }).click();
    await expect(box.getByRole("status")).toHaveText("Logged weight 62.4 kg, slept 5 h, nap 40 m. The rest is saved for tonight.");
    await expect(box.getByRole("textbox")).toHaveValue("");

    // The check-in form shows what was said, as a hand edit would.
    await page.goto("/checkin");
    await expect(page.getByTestId("weight-readout")).toHaveText("62.4");
    await expect(page.getByLabel("Naps today (minutes)")).toHaveValue("40");

    await page.goto("/voice");
    const entry = page.getByRole("region", { name: /^Entry at/ }).first();
    await expect(entry).toContainText("Part waits for tonight");
    await expect(entry).toContainText("For tonight: ate 2 rotis, 150 g dal");
    await expectAccessible(page);
    await expectNoHorizontalScroll(page);

    await entry.getByRole("button", { name: "Undo this entry" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Undone" })).toBeVisible();
    await expect(page.getByRole("region", { name: /^Entry at/ }).first()).toContainText("Undone");
    await page.goto("/checkin");
    await expect(page.getByTestId("weight-readout")).toHaveText(before!);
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
