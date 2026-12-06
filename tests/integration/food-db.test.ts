import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, type Db } from "@/lib/db";
import { createUser, type User } from "@/lib/auth/users";
import { loadNutrition, saveNutrition } from "@/lib/fitness/repo";
import { replayHistory, runCoach } from "@/lib/fitness/agent";
import { logVoice, undoVoiceEntry } from "@/lib/voice/apply";
import { actFood, foodContext, FoodActError } from "@/lib/food/estimate";
import { currentEntries, listFoods, removeEntry, saveFood, syncDayTotals } from "@/lib/food/repo";
import { toInstant } from "@/lib/time";

let db: Db;
let user: User;
const at = (date: string, hhmm: string) => toInstant(date, hhmm);
const DAY = "2026-10-20";
const day = async (date: string) => (await loadNutrition(db, user.id)).find((n) => n.date === date);
const say = (text: string, hhmm: string, date = DAY) => logVoice(db, user.id, { text, source: "app", at: at(date, hhmm) });

beforeAll(async () => {
  db = await openDb();
  user = await createUser(db, { email: "food@example.com", password: "plate-rack-bench-9", displayName: "Food" });
});

afterAll(async () => {
  await db?.close();
});

describe("food by voice", () => {
  it("prices foods in his list at once and writes the day's totals", async () => {
    const r = await say("Lunch 2 roti, a katori of dal and 150 g paneer", "13:30");
    expect(r.entry.status).toBe("done");
    expect(r.say).toBe("Logged Lunch: 2 roti, 1 katori dal, 150 g paneer · 727 kcal, 42 P.");
    const entries = await currentEntries(db, user.id, { date: DAY });
    expect(entries.map((e) => [e.meal, e.name, e.grams, e.status])).toEqual([
      ["lunch", "roti", 80, "priced"],
      ["lunch", "dal", 150, "priced"],
      ["lunch", "paneer", 150, "priced"],
    ]);
    // Roti 2 × 40 g at 8.8 P; dal 150 g at 5.5 P; paneer 150 g at 18 P.
    expect(entries.map((e) => e.protein)).toEqual([7, 8.3, 27]);
    expect(await day(DAY)).toMatchObject({ kcal: 727, protein: 42.3, note: "From 3 foods." });
  });

  it("keeps a food it doesn't know as waiting, and counts the rest", async () => {
    const r = await say("dinner 1 plate chicken biryani and 1 glass milk", "21:00");
    expect(r.say).toContain("chicken biryani waits for an estimate");
    expect(await day(DAY)).toMatchObject({ note: "From 4 foods; 1 waiting for an estimate." });
  });

  it("the nightly estimate adds the food, prices the entry and teaches the list the name", async () => {
    const ctx = await foodContext(db, user.id, at("2026-10-21", "04:30"));
    expect(ctx.brief).toContain("IFCT 2017");
    expect(ctx.pending).toHaveLength(1);
    const pending = ctx.pending[0];
    expect(pending).toMatchObject({ date: DAY, meal: "dinner", name: "chicken biryani", qty: 1, unit: "plate" });

    // Bad numbers are refused one food at a time.
    const bad = await actFood(db, user.id, {
      foods: [{ name: "Junk", per100: { kcal: 900, protein: 1, carbs: 1, fat: 1 }, portions: { plate: 100 }, defaultUnit: "plate" }],
    }, at("2026-10-21", "04:31"));
    expect(bad.added).toEqual([]);
    expect(bad.problems[0]).toContain("doesn't match its macros");
    await expect(actFood(db, user.id, { entries: [{ id: "nope" }] }, at("2026-10-21", "04:31"))).rejects.toBeInstanceOf(FoodActError);

    const res = await actFood(db, user.id, {
      foods: [{
        name: "Chicken biryani", aliases: ["biryani"], per100: { kcal: 170, protein: 9, carbs: 20, fat: 6 },
        portions: { plate: 350, katori: 150 }, defaultUnit: "plate", note: "Home recipe estimate",
      }],
      entries: [{ id: pending.id, food: "Chicken biryani" }],
    }, at("2026-10-21", "04:32"));
    expect(res).toEqual({ added: ["Chicken biryani"], priced: 1, notFood: 0, problems: [] });
    const biryani = (await listFoods(db, user.id)).find((f) => f.name === "Chicken biryani")!;
    expect(biryani).toMatchObject({ source: "estimated", author: "ai", aliases: ["biryani"] });
    const n = await day(DAY);
    // 727 + milk 152 + biryani 595 (350 g at 170).
    expect(n).toMatchObject({ kcal: 1474, note: "From 5 foods." });

    // Next time it is priced at once.
    const again = await say("dinner biryani", "20:00", "2026-10-21");
    expect(again.say).toBe("Logged Dinner: biryani · 595 kcal, 32 P.");
  });

  it("marks a word that isn't food as not food", async () => {
    await say("I had a bad day", "22:00", "2026-10-21");
    const ctx = await foodContext(db, user.id, at("2026-10-22", "04:30"));
    expect(ctx.pending.map((p) => p.name)).toEqual(["bad day"]);
    const res = await actFood(db, user.id, { entries: [{ id: ctx.pending[0].id, notFood: "a mood, not a food" }] }, at("2026-10-22", "04:31"));
    expect(res.notFood).toBe(1);
    expect(await day("2026-10-21")).toMatchObject({ kcal: 595, note: "From 1 food." });
  });

  it("correcting a food re-counts the days that used it", async () => {
    const biryani = (await listFoods(db, user.id)).find((f) => f.name === "Chicken biryani")!;
    await db.tx((q) => saveFood(q, user.id, { ...biryani, kcal: 200, protein: 10, carbs: 22, fat: 8, source: "mine" }, at("2026-10-22", "09:00").toISOString(), "user", "2026-09-22"));
    expect(await day("2026-10-21")).toMatchObject({ kcal: 700, protein: 35 });
    expect((await listFoods(db, user.id)).find((f) => f.name === "Chicken biryani")).toMatchObject({ source: "mine" });
  });

  it("removing a food and undoing an entry take their numbers away", async () => {
    const d = "2026-10-22";
    const r = await say("breakfast 3 eggs and 1 banana", "08:00", d);
    // 3 eggs (3 × 50 g at 143.6) + a banana (118 g at 94.8).
    expect(await day(d)).toMatchObject({ kcal: 327 });
    const banana = (await currentEntries(db, user.id, { date: d })).find((e) => e.name === "banana")!;
    await db.tx(async (q) => {
      await removeEntry(q, user.id, banana.id, at(d, "08:05").toISOString());
      await syncDayTotals(q, user.id, d, at(d, "08:05").toISOString());
    });
    expect(await day(d)).toMatchObject({ kcal: 215 });
    expect(await undoVoiceEntry(db, user.id, r.entry.id, at(d, "08:10"))).toBeNull();
    expect(await day(d)).toBeUndefined();
  });

  it("leaves typed totals alone on a day without food", async () => {
    const d = "2026-10-23";
    await saveNutrition(db, user.id, { date: d, kcal: 2500, protein: 120, carbs: 350, fat: 65 }, at(d, "22:00").toISOString());
    const r = await say("weight 62", "22:30", d);
    await undoVoiceEntry(db, user.id, r.entry.id, at(d, "22:31"));
    expect(await day(d)).toMatchObject({ kcal: 2500 });
  });

  it("replays every stored run with zero drift", async () => {
    await runCoach(db, user.id, { trigger: "cron", at: at("2026-10-24", "07:10") });
    const replay = await replayHistory(db, user.id);
    expect(replay.divergences).toEqual([]);
  });
});
