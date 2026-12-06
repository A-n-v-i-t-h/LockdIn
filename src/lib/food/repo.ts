// His food list and what he ate. Foods are plain rows (edited in place, soft deleted);
// food entries are append-only like the rest of the log: a re-price or a removal
// supersedes the row. A day with entries has its totals written to nutrition_days
// (source 'foods'), which is what the coach and the Tonight page read.
import type { Queryable } from "@/lib/db";
import { clearNutrition, saveNutrition, type Author } from "@/lib/fitness/repo";
import type { Meal } from "@/lib/voice/food";
import { findFood, foodKey, priceFood, STARTER_FOODS, type Amount, type FoodDef } from "./library";

export interface Food extends FoodDef {
  id: string;
  author: Author;
  updatedAt: string;
}

export interface FoodEntry extends Amount {
  id: string;
  date: string;
  meal: Meal;
  said: string;
  name: string;
  foodId: string | null;
  grams: number | null;
  kcal: number | null;
  protein: number | null;
  carbs: number | null;
  fat: number | null;
  status: "priced" | "pending" | "rejected";
  author: Author;
  voiceEntryId: string | null;
  /** Order within what he said at once. */
  pos: number;
  recordedAt: string;
}

// ---------------------------------------------------------------------------
// Foods
// ---------------------------------------------------------------------------

interface FoodRow {
  id: string; name: string; aliases: string[]; kcal: number; protein_g: number; carbs_g: number; fat_g: number;
  portions: Record<string, number>; default_unit: string; raw_factor: number | null; source: "mine" | "estimated";
  author: Author; note: string; updated_at: string;
}

const FOOD_COLS = "id, name, aliases, kcal, protein_g, carbs_g, fat_g, portions, default_unit, raw_factor, source, author, note, updated_at";

const toFood = (r: FoodRow): Food => ({
  id: r.id,
  name: r.name,
  aliases: r.aliases ?? [],
  kcal: Number(r.kcal),
  protein: Number(r.protein_g),
  carbs: Number(r.carbs_g),
  fat: Number(r.fat_g),
  portions: r.portions ?? {},
  defaultUnit: r.default_unit,
  rawFactor: r.raw_factor === null ? null : Number(r.raw_factor),
  source: r.source,
  author: r.author,
  note: r.note,
  updatedAt: r.updated_at,
});

export async function listFoods(q: Queryable, userId: string): Promise<Food[]> {
  const rows = await q.query<FoodRow>(
    `select ${FOOD_COLS} from foods where user_id = $1 and deleted_at is null order by lower(name)`,
    [userId],
  );
  return rows.map(toFood);
}

export async function foodById(q: Queryable, userId: string, id: string): Promise<Food | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const rows = await q.query<FoodRow>(`select ${FOOD_COLS} from foods where user_id = $1 and id = $2::uuid and deleted_at is null`, [userId, id]);
  return rows[0] ? toFood(rows[0]) : null;
}

/** The starting list, once per account (a list he has emptied stays empty). */
export async function ensureStarterFoods(q: Queryable, userId: string, at: string): Promise<void> {
  const any = await q.query(`select 1 from foods where user_id = $1 limit 1`, [userId]);
  if (any.length) return;
  for (const f of STARTER_FOODS) await insertFood(q, userId, f, at, "user");
}

/** Every name in his list as food keys, for the voice parser. */
export function foodNames(foods: Pick<FoodDef, "name" | "aliases">[]): string[] {
  return [...new Set(foods.flatMap((f) => [f.name, ...f.aliases].map(foodKey).filter(Boolean)))];
}

export class FoodInputError extends Error {}

/** Checks a food's numbers before it is stored. Returns the cleaned food. */
export function cleanFood(f: FoodDef): FoodDef {
  const name = f.name.trim().replace(/\s+/g, " ");
  if (!name || name.length > 80) throw new FoodInputError("Give the food a name (up to 80 characters).");
  const num = (x: number, max: number, what: string) => {
    if (!Number.isFinite(x) || x < 0 || x > max) throw new FoodInputError(`${what} per 100 g should be between 0 and ${max}.`);
    return Math.round(x * 10) / 10;
  };
  const protein = num(f.protein, 100, "Protein");
  const carbs = num(f.carbs, 100, "Carbs");
  const fat = num(f.fat, 100, "Fat");
  if (protein + carbs + fat > 100.5) throw new FoodInputError("Protein, carbs and fat add up to more than 100 g per 100 g.");
  const kcal = num(f.kcal, 950, "Calories");
  const portions: Record<string, number> = {};
  for (const [unit, g] of Object.entries(f.portions)) {
    const u = foodKey(unit);
    if (!u || u === "g") continue;
    if (!Number.isFinite(g) || g <= 0 || g > 2000) throw new FoodInputError(`A ${u} should be between 1 and 2000 g.`);
    portions[u] = Math.round(g * 10) / 10;
  }
  const defaultUnit = foodKey(f.defaultUnit);
  if (!portions[defaultUnit]) throw new FoodInputError("The usual portion needs a size in grams.");
  if (f.rawFactor !== null && (!Number.isFinite(f.rawFactor) || f.rawFactor < 1 || f.rawFactor > 6)) {
    throw new FoodInputError("Cooked per raw should be between 1 and 6.");
  }
  const aliases = [...new Set(f.aliases.map((a) => a.trim().replace(/\s+/g, " ")).filter((a) => a && foodKey(a) !== foodKey(name)))].slice(0, 20);
  return { ...f, name, aliases, kcal, protein, carbs, fat, portions, defaultUnit, note: f.note.trim().slice(0, 500) };
}

/** Names that another food already answers to. */
async function nameClash(q: Queryable, userId: string, f: FoodDef, exceptId: string | null): Promise<string | null> {
  const others = (await listFoods(q, userId)).filter((o) => o.id !== exceptId);
  for (const n of [f.name, ...f.aliases]) {
    const hit = findFood(others, n);
    if (hit && foodKey(n) !== "" ) {
      const exact = [hit.name, ...hit.aliases].some((x) => foodKey(x) === foodKey(n));
      if (exact) return `“${n}” is already ${hit.name}.`;
    }
  }
  return null;
}

async function insertFood(q: Queryable, userId: string, f: FoodDef, at: string, author: Author): Promise<string> {
  const rows = await q.query<{ id: string }>(
    `insert into foods (user_id, name, aliases, kcal, protein_g, carbs_g, fat_g, portions, default_unit, raw_factor, source, author, note, created_at, updated_at)
     values ($1, $2, $3::jsonb, $4::numeric, $5::numeric, $6::numeric, $7::numeric, $8::jsonb, $9, $10::numeric, $11, $12, $13, $14::timestamptz, $14::timestamptz)
     returning id`,
    [userId, f.name, JSON.stringify(f.aliases), f.kcal, f.protein, f.carbs, f.fat, JSON.stringify(f.portions), f.defaultUnit, f.rawFactor, f.source, author, f.note, at],
  );
  return rows[0].id;
}

/**
 * Add or change a food. A change re-prices the entries that used it in the last
 * 30 days (they were priced with the old numbers) and rewrites those days' totals.
 */
export async function saveFood(
  q: Queryable,
  userId: string,
  input: FoodDef & { id?: string | null },
  at: string,
  author: Author,
  since: string,
): Promise<string> {
  const f = cleanFood(input);
  const clash = await nameClash(q, userId, f, input.id ?? null);
  if (clash) throw new FoodInputError(clash);
  if (!input.id) return insertFood(q, userId, f, at, author);
  const done = await q.query<{ id: string }>(
    `update foods set name = $3, aliases = $4::jsonb, kcal = $5::numeric, protein_g = $6::numeric, carbs_g = $7::numeric, fat_g = $8::numeric,
       portions = $9::jsonb, default_unit = $10, raw_factor = $11::numeric, source = $12, author = $13, note = $14, updated_at = $15::timestamptz
     where user_id = $1 and id = $2::uuid and deleted_at is null returning id`,
    [userId, input.id, f.name, JSON.stringify(f.aliases), f.kcal, f.protein, f.carbs, f.fat, JSON.stringify(f.portions), f.defaultUnit, f.rawFactor, f.source, author, f.note, at],
  );
  if (!done.length) throw new FoodInputError("That food wasn't found.");
  const food = (await foodById(q, userId, input.id))!;
  const used = (await currentEntries(q, userId, { since })).filter((e) => e.foodId === food.id && e.status === "priced");
  const days = new Set<string>();
  for (const e of used) {
    const priced = priceFood(food, e);
    if ("error" in priced) continue;
    await replaceEntry(q, userId, e, { foodId: food.id, status: "priced", ...priced }, at, e.author);
    days.add(e.date);
  }
  for (const d of days) await syncDayTotals(q, userId, d, at);
  return input.id;
}

/** Soft delete. Entries keep the numbers they were priced with. */
export async function deleteFood(q: Queryable, userId: string, id: string, at: string): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return false;
  const rows = await q.query(`update foods set deleted_at = $3::timestamptz where user_id = $1 and id = $2::uuid and deleted_at is null returning id`, [userId, id, at]);
  return rows.length > 0;
}

// ---------------------------------------------------------------------------
// Entries
// ---------------------------------------------------------------------------

interface EntryRow {
  id: string; date: string; meal: Meal; said: string; name: string; qty: number | null; unit: string | null; raw: boolean;
  food_id: string | null; grams: number | null; kcal: number | null; protein_g: number | null; carbs_g: number | null; fat_g: number | null;
  status: FoodEntry["status"]; author: Author; voice_entry_id: string | null; pos: number; recorded_at: string;
}

const ENTRY_COLS = "id, date, meal, said, name, qty, unit, raw, food_id, grams, kcal, protein_g, carbs_g, fat_g, status, author, voice_entry_id, pos, recorded_at";
const n = (x: number | null) => (x === null ? null : Number(x));

const toEntry = (r: EntryRow): FoodEntry => ({
  id: r.id,
  date: r.date,
  meal: r.meal,
  said: r.said,
  name: r.name,
  qty: n(r.qty),
  unit: r.unit,
  raw: r.raw,
  foodId: r.food_id,
  grams: n(r.grams),
  kcal: n(r.kcal),
  protein: n(r.protein_g),
  carbs: n(r.carbs_g),
  fat: n(r.fat_g),
  status: r.status,
  author: r.author,
  voiceEntryId: r.voice_entry_id,
  pos: r.pos,
  recordedAt: r.recorded_at,
});

/** Current entries: one day, everything since a date, or only those waiting for an estimate. */
export async function currentEntries(
  q: Queryable,
  userId: string,
  where: { date?: string; since?: string; pending?: boolean },
): Promise<FoodEntry[]> {
  const params: unknown[] = [userId];
  let sql = `select ${ENTRY_COLS} from food_entries where user_id = $1 and superseded_at is null`;
  if (where.date) {
    params.push(where.date);
    sql += ` and date = $${params.length}::date`;
  }
  if (where.since) {
    params.push(where.since);
    sql += ` and date >= $${params.length}::date`;
  }
  if (where.pending) sql += ` and status = 'pending'`;
  // A re-priced entry keeps its place: order by when it was first said, then position.
  sql += " order by date, coalesce((select min(o.recorded_at) from food_entries o where o.user_id = food_entries.user_id and o.voice_entry_id = food_entries.voice_entry_id), recorded_at), pos, id";
  return (await q.query<EntryRow>(sql, params)).map(toEntry);
}

export interface NewEntry extends Amount {
  meal: Meal;
  said: string;
  name: string;
}

/** Store what he said; foods in his list are priced now, the rest wait as 'pending'. */
export async function addEntries(
  q: Queryable,
  userId: string,
  date: string,
  items: NewEntry[],
  foods: Food[],
  at: string,
  voiceEntryId: string | null,
): Promise<FoodEntry[]> {
  const out: FoodEntry[] = [];
  for (const [pos, item] of items.entries()) {
    const food = findFood(foods, item.name);
    const priced = food ? priceFood(food, item) : null;
    const ok = priced && !("error" in priced) ? priced : null;
    const rows = await q.query<EntryRow>(
      `insert into food_entries (user_id, date, meal, said, name, qty, unit, raw, food_id, grams, kcal, protein_g, carbs_g, fat_g, status, voice_entry_id, recorded_at, pos)
       values ($1, $2::date, $3, $4, $5, $6::numeric, $7, $8, $9::uuid, $10::numeric, $11::numeric, $12::numeric, $13::numeric, $14::numeric, $15, $16::uuid, $17::timestamptz, $18::int)
       returning ${ENTRY_COLS}`,
      [
        userId, date, item.meal, item.said.slice(0, 200), item.name.slice(0, 120), item.qty, item.unit, item.raw,
        food?.id ?? null, ok?.grams ?? null, ok?.kcal ?? null, ok?.protein ?? null, ok?.carbs ?? null, ok?.fat ?? null,
        ok ? "priced" : "pending", voiceEntryId, at, pos,
      ],
    );
    out.push(toEntry(rows[0]));
  }
  return out;
}

type Pricing = { foodId: string | null; status: FoodEntry["status"]; grams?: number; kcal?: number; protein?: number; carbs?: number; fat?: number };

/** Supersede an entry with a re-priced (or rejected) copy. */
export async function replaceEntry(q: Queryable, userId: string, e: FoodEntry, p: Pricing, at: string, author: Author): Promise<string> {
  await q.query(`update food_entries set superseded_at = $3::timestamptz where user_id = $1 and id = $2::uuid and superseded_at is null`, [userId, e.id, at]);
  const rows = await q.query<{ id: string }>(
    `insert into food_entries (user_id, date, meal, said, name, qty, unit, raw, food_id, grams, kcal, protein_g, carbs_g, fat_g, status, author, voice_entry_id, recorded_at, supersedes, pos)
     values ($1, $2::date, $3, $4, $5, $6::numeric, $7, $8, $9::uuid, $10::numeric, $11::numeric, $12::numeric, $13::numeric, $14::numeric, $15, $16, $17::uuid, $18::timestamptz, $19::uuid, $20::int)
     returning id`,
    [
      userId, e.date, e.meal, e.said, e.name, e.qty, e.unit, e.raw, p.foodId, p.grams ?? null, p.kcal ?? null, p.protein ?? null,
      p.carbs ?? null, p.fat ?? null, p.status, author, e.voiceEntryId, at, e.id, e.pos,
    ],
  );
  return rows[0].id;
}

/** Take an entry away. Returns its date, or null if it wasn't current. */
export async function removeEntry(q: Queryable, userId: string, id: string, at: string): Promise<string | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const rows = await q.query<{ date: string }>(
    `update food_entries set superseded_at = $3::timestamptz where user_id = $1 and id = $2::uuid and superseded_at is null returning date`,
    [userId, id, at],
  );
  return rows[0]?.date ?? null;
}

/** Take away every current entry a voice entry made (including re-priced copies). Returns the dates touched. */
export async function removeVoiceFood(q: Queryable, userId: string, voiceEntryId: string, at: string): Promise<string[]> {
  const rows = await q.query<{ date: string }>(
    `update food_entries set superseded_at = $3::timestamptz
     where user_id = $1 and voice_entry_id = $2::uuid and superseded_at is null returning date`,
    [userId, voiceEntryId, at],
  );
  return [...new Set(rows.map((r) => r.date))];
}

export interface DayTotals {
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
  priced: number;
  pending: number;
}

export function totalsOf(entries: FoodEntry[]): DayTotals {
  const priced = entries.filter((e) => e.status === "priced");
  const sum = (k: "kcal" | "protein" | "carbs" | "fat") => Math.round(priced.reduce((a, e) => a + (e[k] ?? 0), 0) * 10) / 10;
  return { kcal: sum("kcal"), protein: sum("protein"), carbs: sum("carbs"), fat: sum("fat"), priced: priced.length, pending: entries.filter((e) => e.status === "pending").length };
}

/**
 * Write the day's totals from its foods. Foods are the record for a day that has
 * any: they replace totals typed on the Tonight page. A day whose last food is taken
 * away loses its food totals (typed totals are left alone).
 */
export async function syncDayTotals(q: Queryable, userId: string, date: string, at: string): Promise<void> {
  const [entries, current] = await Promise.all([
    currentEntries(q, userId, { date }),
    q.query<{ kcal: number; protein_g: number; carbs_g: number; fat_g: number; note: string; source: string }>(
      `select kcal, protein_g, carbs_g, fat_g, note, source from nutrition_days where user_id = $1 and date = $2::date and superseded_at is null`,
      [userId, date],
    ),
  ]);
  const live = entries.filter((e) => e.status !== "rejected");
  const now = current[0];
  if (!live.length) {
    if (now?.source === "foods") await clearNutrition(q, userId, date, at);
    return;
  }
  const t = totalsOf(live);
  const note = `From ${t.priced} food${t.priced === 1 ? "" : "s"}${t.pending ? `; ${t.pending} waiting for an estimate` : ""}.`;
  const next = { kcal: Math.round(t.kcal), protein: t.protein, carbs: t.carbs, fat: t.fat, note };
  if (
    now?.source === "foods" && Number(now.kcal) === next.kcal && Number(now.protein_g) === next.protein &&
    Number(now.carbs_g) === next.carbs && Number(now.fat_g) === next.fat && now.note === note
  ) return;
  await saveNutrition(q, userId, { date, ...next, source: "foods" }, at);
}
