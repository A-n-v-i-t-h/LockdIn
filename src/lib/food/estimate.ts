// The nightly food estimate (his decision 2026-12-06): a Claude routine at 04:30 IST
// reads the foods he said that aren't in his list yet, and either maps each one to a
// food in the list, adds a new food (marked 'estimated', for him to check once), or
// marks it as not food. It never changes a food already in his list.
import { z } from "zod";
import type { Db } from "@/lib/db";
import { addDays, localDate } from "@/lib/time";
import { cleanFood, currentEntries, ensureStarterFoods, FoodInputError, listFoods, replaceEntry, saveFood, syncDayTotals, type Food } from "./repo";
import { findFood, foodKey, priceFood, type FoodDef } from "./library";

export const FOOD_BRIEF = `You estimate food for LockdIn, the log of one athlete (Anvith, India, bulking at about 62 kg).
He says what he ate; plain code prices the foods already in his list. You handle the rest: the
"pending" entries. For each one, do exactly one of:

1. Map it to a food already in "foods" (he used another name: "boiled eggs" is Egg, "chapati" is Roti).
   entries: { "id": "<entry id>", "food": "<that food's name>" }
2. Add a new food and map to it. foods: one object per new food (shape below), then the entry as in 1.
   Add one food per dish, not one per entry: two entries "biryani" and "chicken biryani" can share "Chicken biryani".
3. Not food (a task, a mis-hearing, a word like "nothing"): entries: { "id": "...", "notFood": "<why, a few words>" }

Optional on a mapped entry: "grams": the weight when his words give it better than the food's portions do
("a big plate", "half the packet"). Otherwise his amount and the food's portions are used.

A new food:
{ "name": "Chicken biryani", "aliases": ["biryani"], "per100": { "kcal": 0, "protein": 0, "carbs": 0, "fat": 0 },
  "portions": { "plate": 350, "katori": 150 }, "defaultUnit": "plate", "rawFactor": null,
  "note": "Source in one line" }
- Numbers are per 100 g of the food as eaten (cooked dish, drink as served). kcal must be close to
  4 × protein + 4 × carbs + 9 × fat (within 15%; fibre and alcohol aside). Protein + carbs + fat ≤ 100.
- Sources, in this order: IFCT 2017 (Indian Food Composition Tables, NIN Hyderabad) for Indian ingredients;
  for a dish, a typical Indian home recipe built from its ingredients including the oil or ghee, worked out per
  100 g cooked; for a packaged or branded product, its label. Say which in "note" ("IFCT 2017", "Home recipe:
  rice, chicken, oil 2 tbsp per 4 servings", "Label: Amul Taaza"). Restaurant or outside food: assume more oil
  than at home and say so.
- Portions: grams of the food for the household amounts he'd say: piece, katori (about 150 g), plate, cup,
  glass, slice, tbsp, scoop, serving. "defaultUnit" is one of them: his usual single serving, used when he says
  no amount. rawFactor (cooked grams per raw gram) only for something counted cooked but sometimes weighed raw
  (rice, dal, oats); otherwise null.
- Names plain and singular ("Masala dosa", "Chai with sugar"). Aliases: the words he used, so it is priced at
  once next time. Don't add a near-duplicate of a food in the list: map to it.
- Be honest about uncertainty in "note"; never invent a brand. You cannot change a food already in his list.

Reply with one JSON object: { "foods": [ ... ], "entries": [ ... ] }. Every pending entry should appear once.`;

const Per100 = z.object({
  kcal: z.number().min(0).max(950),
  protein: z.number().min(0).max(100),
  carbs: z.number().min(0).max(100),
  fat: z.number().min(0).max(100),
});

const NewFood = z.object({
  name: z.string().min(1).max(80),
  aliases: z.array(z.string().min(1).max(80)).max(20).default([]),
  per100: Per100,
  portions: z.record(z.string(), z.number().positive().max(2000)),
  defaultUnit: z.string().min(1).max(30),
  rawFactor: z.number().min(1).max(6).nullable().default(null),
  note: z.string().max(500).default(""),
});

const EntryAct = z.union([
  z.object({ id: z.string().uuid(), food: z.string().min(1).max(80), grams: z.number().positive().max(5000).optional() }),
  z.object({ id: z.string().uuid(), notFood: z.string().min(1).max(200) }),
]);

export const FoodActSchema = z.object({
  foods: z.array(NewFood).max(50).default([]),
  entries: z.array(EntryAct).max(200).default([]),
});

export class FoodActError extends Error {}

/** What the routine reads: its brief, his food list and the entries waiting (last 30 days). */
export async function foodContext(db: Db, userId: string, at: Date) {
  const stamp = at.toISOString();
  const today = localDate(at);
  await db.tx((q) => ensureStarterFoods(q, userId, stamp));
  const [foods, pending] = await Promise.all([listFoods(db, userId), currentEntries(db, userId, { pending: true, since: addDays(today, -30) })]);
  return {
    brief: FOOD_BRIEF,
    today,
    foods: foods.map((f) => ({
      name: f.name,
      aliases: f.aliases,
      per100: { kcal: f.kcal, protein: f.protein, carbs: f.carbs, fat: f.fat },
      portions: f.portions,
      defaultUnit: f.defaultUnit,
      source: f.source,
    })),
    pending: pending.map((e) => ({ id: e.id, date: e.date, meal: e.meal, said: e.said, name: e.name, qty: e.qty, unit: e.unit, raw: e.raw })),
  };
}

export interface FoodActResult {
  added: string[];
  priced: number;
  notFood: number;
  problems: string[];
}

/** Apply the routine's reply. Each part stands alone: one bad food doesn't stop the rest. */
export async function actFood(db: Db, userId: string, body: unknown, at: Date): Promise<FoodActResult> {
  const parsed = FoodActSchema.safeParse(body);
  if (!parsed.success) throw new FoodActError(parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  const act = parsed.data;
  const stamp = at.toISOString();
  const since = addDays(localDate(at), -30);
  const out: FoodActResult = { added: [], priced: 0, notFood: 0, problems: [] };

  await db.tx(async (q) => {
    await ensureStarterFoods(q, userId, stamp);
    let foods: Food[] = await listFoods(q, userId);
    for (const nf of act.foods) {
      if (findFood(foods, nf.name)) {
        out.problems.push(`${nf.name}: already in the list; mapped to it instead.`);
        continue;
      }
      const kcalFromMacros = nf.per100.protein * 4 + nf.per100.carbs * 4 + nf.per100.fat * 9;
      if (nf.per100.kcal > 20 && Math.abs(kcalFromMacros - nf.per100.kcal) / nf.per100.kcal > 0.25) {
        out.problems.push(`${nf.name}: kcal ${nf.per100.kcal} doesn't match its macros (${Math.round(kcalFromMacros)}); not added.`);
        continue;
      }
      const def: FoodDef = {
        name: nf.name,
        aliases: nf.aliases.filter((a) => !findFood(foods, a)),
        ...nf.per100,
        portions: nf.portions,
        defaultUnit: nf.defaultUnit,
        rawFactor: nf.rawFactor,
        source: "estimated",
        note: nf.note,
      };
      try {
        cleanFood(def);
        await saveFood(q, userId, def, stamp, "ai", since);
        out.added.push(nf.name);
        foods = await listFoods(q, userId);
      } catch (e) {
        if (!(e instanceof FoodInputError)) throw e;
        out.problems.push(`${nf.name}: ${e.message}`);
      }
    }

    const pending = new Map((await currentEntries(q, userId, { pending: true })).map((e) => [e.id, e]));
    const days = new Set<string>();
    for (const a of act.entries) {
      const e = pending.get(a.id);
      if (!e) {
        out.problems.push(`${a.id}: not a waiting entry.`);
        continue;
      }
      if ("notFood" in a) {
        await replaceEntry(q, userId, e, { foodId: null, status: "rejected" }, stamp, "ai");
        out.notFood++;
        days.add(e.date);
        pending.delete(a.id);
        continue;
      }
      const food = findFood(foods, a.food);
      if (!food) {
        out.problems.push(`${e.name}: no food called ${a.food}.`);
        continue;
      }
      const priced = a.grams !== undefined ? priceFood(food, { qty: a.grams, unit: "g", raw: false }) : priceFood(food, e);
      if ("error" in priced) {
        out.problems.push(`${e.name}: ${priced.error} Give grams.`);
        continue;
      }
      await replaceEntry(q, userId, e, { foodId: food.id, status: "priced", ...priced }, stamp, "ai");
      out.priced++;
      days.add(e.date);
      pending.delete(a.id);
      // Teach the list the name he used, so it is priced at once next time.
      if (!findFood(foods, e.name) && foodKey(e.name)) {
        await q.query(
          `update foods set aliases = aliases || $3::jsonb, updated_at = $4::timestamptz where user_id = $1 and id = $2::uuid`,
          [userId, food.id, JSON.stringify([e.name]), stamp],
        );
        foods = await listFoods(q, userId);
      }
    }
    for (const d of days) await syncDayTotals(q, userId, d, stamp);
  });
  return out;
}
