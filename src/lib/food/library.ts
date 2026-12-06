// Food definitions and pricing: plain code. A food has numbers per 100 g as eaten
// (or raw, for meat and fish weighed raw), named portions in grams, and a default
// portion for when he says no amount. Pricing an entry is grams × numbers / 100.

export interface Per100 {
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
}

export interface FoodDef extends Per100 {
  name: string;
  aliases: string[];
  /** Grams per named portion: { piece: 40, katori: 150 }. */
  portions: Record<string, number>;
  /** The portion used when no amount is said; a key of `portions`. */
  defaultUnit: string;
  /** Cooked grams per raw gram, for foods counted cooked but sometimes weighed raw (rice, dal). */
  rawFactor: number | null;
  source: "mine" | "estimated";
  note: string;
}

/** Units as he says them → the unit stored. Weights become grams at parse time. */
export const UNIT_WORDS: Record<string, string> = {
  g: "g", gm: "g", gms: "g", gram: "g", grams: "g", gramme: "g", grammes: "g",
  ml: "g", millilitre: "g", millilitres: "g", milliliter: "g", milliliters: "g",
  piece: "piece", pieces: "piece", pc: "piece", pcs: "piece", nos: "piece", no: "piece",
  katori: "katori", katoris: "katori", katoras: "katori", bowl: "bowl", bowls: "bowl",
  cup: "cup", cups: "cup", glass: "glass", glasses: "glass", plate: "plate", plates: "plate",
  tbsp: "tbsp", tablespoon: "tbsp", tablespoons: "tbsp", tsp: "tsp", teaspoon: "tsp", teaspoons: "tsp",
  spoon: "spoon", spoons: "spoon", spoonful: "spoon", spoonfuls: "spoon",
  scoop: "scoop", scoops: "scoop", slice: "slice", slices: "slice",
  handful: "handful", handfuls: "handful", serving: "serving", servings: "serving", portion: "serving", portions: "serving",
};

/** Household portions in grams, used when a food doesn't name its own. "piece" never has a default. */
export const GENERIC_PORTIONS: Record<string, number> = {
  katori: 150, bowl: 150, cup: 200, glass: 250, plate: 300, tbsp: 15, tsp: 5, spoon: 10, scoop: 30, slice: 30, handful: 30,
};

const kcalOf = (p: number, c: number, f: number) => Math.round((p * 4 + c * 4 + f * 9) * 10) / 10;
const def = (d: Omit<FoodDef, "kcal">): FoodDef => ({ ...d, kcal: kcalOf(d.protein, d.carbs, d.fat) });

/**
 * His starting list: the plan's food library (02-nutrition.md) put per 100 g. Where the
 * library counted a raw ingredient and he'd say a cooked portion (roti, rice, dal), the
 * conversion is an estimate and the food is marked so, for him to check once.
 */
export const STARTER_FOODS: FoodDef[] = [
  def({ name: "Roti", aliases: ["chapati", "chapathi", "phulka", "rotis", "chapatis", "phulkas"], protein: 8.8, carbs: 50, fat: 1.3,
    portions: { piece: 40 }, defaultUnit: "piece", rawFactor: null, source: "estimated",
    note: "Library: 1 roti = 30 g atta = 3.5 P / 20 C / 0.5 F. Taken as 40 g cooked, no ghee." }),
  def({ name: "Rice", aliases: ["white rice", "chawal"], protein: 2.5, carbs: 28.6, fat: 0.3,
    portions: { katori: 150, plate: 300, cup: 160 }, defaultUnit: "katori", rawFactor: 2.8, source: "estimated",
    note: "Cooked. Library: 100 g raw = 7 P / 80 C / 0.7 F; cooked taken as 2.8× the raw weight. Say \"raw\" for raw grams." }),
  def({ name: "Dal", aliases: ["daal", "toor dal", "dhal"], protein: 5.5, carbs: 15.8, fat: 0.4,
    portions: { katori: 150 }, defaultUnit: "katori", rawFactor: 4, source: "estimated",
    note: "Cooked toor dal. Library: 100 g raw = 22 P / 63 C / 1.5 F; cooked taken as 4× the raw weight, tadka oil not counted." }),
  def({ name: "Chicken breast", aliases: ["chicken"], protein: 23, carbs: 0, fat: 2,
    portions: { serving: 150 }, defaultUnit: "serving", rawFactor: null, source: "mine", note: "Raw weight (library)." }),
  def({ name: "Egg", aliases: ["eggs", "whole egg", "whole eggs", "boiled egg", "boiled eggs"], protein: 12.6, carbs: 0.8, fat: 10,
    portions: { piece: 50 }, defaultUnit: "piece", rawFactor: null, source: "mine", note: "Library: 1 egg = 6.3 P / 0.4 C / 5 F." }),
  def({ name: "Egg white", aliases: ["egg whites", "whites"], protein: 10.9, carbs: 0, fat: 0,
    portions: { piece: 33 }, defaultUnit: "piece", rawFactor: null, source: "mine", note: "Library: 1 white = 3.6 P." }),
  def({ name: "Fish", aliases: ["rohu", "surmai"], protein: 19, carbs: 0, fat: 3,
    portions: { serving: 150 }, defaultUnit: "serving", rawFactor: null, source: "mine", note: "Rohu/surmai, raw weight (library)." }),
  def({ name: "Paneer", aliases: [], protein: 18, carbs: 3, fat: 20,
    portions: { serving: 100 }, defaultUnit: "serving", rawFactor: null, source: "mine", note: "Library. A fat trap: 100 g is 20 g fat." }),
  def({ name: "Curd", aliases: ["dahi", "yogurt", "yoghurt"], protein: 3.5, carbs: 4.5, fat: 4,
    portions: { katori: 150, cup: 200 }, defaultUnit: "katori", rawFactor: null, source: "mine", note: "Library: 200 g = 7 P / 9 C / 8 F." }),
  def({ name: "Whey", aliases: ["protein shake", "whey protein", "protein"], protein: 80, carbs: 6.7, fat: 5,
    portions: { scoop: 30 }, defaultUnit: "scoop", rawFactor: null, source: "mine", note: "Library: 1 scoop (30 g) = 24 P / 2 C / 1.5 F." }),
  def({ name: "Milk", aliases: ["full fat milk", "full cream milk"], protein: 3.2, carbs: 4.8, fat: 3.2,
    portions: { glass: 250, cup: 200 }, defaultUnit: "glass", rawFactor: null, source: "mine", note: "Full fat. Library: 250 ml = 8 P / 12 C / 8 F." }),
  def({ name: "Banana", aliases: ["bananas"], protein: 0.8, carbs: 22.9, fat: 0,
    portions: { piece: 118 }, defaultUnit: "piece", rawFactor: null, source: "mine", note: "Library: 1 medium = 1 P / 27 C / 0 F (118 g)." }),
  def({ name: "Peanut butter", aliases: ["pb"], protein: 26.7, carbs: 20, fat: 53.3,
    portions: { tbsp: 15 }, defaultUnit: "tbsp", rawFactor: null, source: "mine", note: "Library: 15 g = 4 P / 3 C / 8 F." }),
];

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

/** Lower case, letters and digits only, single spaces. */
export function foodKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

/** Every name a food answers to, plus simple singulars ("rotis" → "roti"). */
export function namesOf(f: Pick<FoodDef, "name" | "aliases">): string[] {
  const out = new Set<string>();
  for (const n of [f.name, ...f.aliases]) {
    const k = foodKey(n);
    if (k) out.add(k);
  }
  return [...out];
}

const singular = (k: string) => (k.endsWith("es") && k.length > 4 ? [k.slice(0, -2), k.slice(0, -1)] : k.endsWith("s") && k.length > 3 ? [k.slice(0, -1)] : []);

/** "piece 40, katori 150" → { piece: 40, katori: 150 }. */
export function parsePortions(text: string): Record<string, number> | string {
  const out: Record<string, number> = {};
  for (const part of text.split(/[,;\n]+/).map((p) => p.trim()).filter(Boolean)) {
    const m = /^([a-z][a-z ]*?)\s*[:=]?\s*(\d+(?:\.\d+)?)\s*g?$/i.exec(part);
    if (!m) return `Write portions as “piece 40, katori 150” (grams). “${part}” didn't read.`;
    out[foodKey(m[1])] = Number(m[2]);
  }
  return out;
}

/** The food a spoken name means: an exact name or alias, then its singular. Never a partial match. */
export function findFood<F extends Pick<FoodDef, "name" | "aliases">>(foods: F[], spoken: string): F | null {
  const k = foodKey(spoken);
  if (!k) return null;
  for (const cand of [k, ...singular(k)]) {
    const hit = foods.find((f) => namesOf(f).includes(cand));
    if (hit) return hit;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Pricing
// ---------------------------------------------------------------------------

export interface Amount {
  qty: number | null;
  unit: string | null;
  raw: boolean;
}

export interface Priced extends Per100 {
  grams: number;
}

const r1 = (x: number) => Math.round(x * 10) / 10;

/** Grams of the food (on its own basis) for what he said, or why it can't be priced. */
export function gramsFor(food: Pick<FoodDef, "portions" | "defaultUnit" | "rawFactor">, a: Amount): { grams: number } | { error: string } {
  const portion = (unit: string): number | null => {
    if (unit === "serving") return food.portions[food.defaultUnit] ?? food.portions.serving ?? null;
    return food.portions[unit] ?? GENERIC_PORTIONS[unit] ?? null;
  };
  let grams: number;
  if (a.unit === "g") {
    if (a.qty === null) return { error: "No amount." };
    grams = a.qty;
    if (a.raw && food.rawFactor) grams *= food.rawFactor;
  } else if (a.unit) {
    const g = portion(a.unit);
    if (g === null) return { error: `No size for a ${a.unit}.` };
    grams = (a.qty ?? 1) * g;
  } else {
    const g = portion(food.defaultUnit);
    if (a.qty !== null && a.qty >= 20) {
      // "paneer 150", "rice 200": a number that large is grams.
      grams = a.qty;
      if (a.raw && food.rawFactor) grams *= food.rawFactor;
    } else if (g === null) return { error: "No default portion." };
    else grams = (a.qty ?? 1) * g;
  }
  if (!(grams > 0) || grams > 5000) return { error: "That amount looks off." };
  return { grams: r1(grams) };
}

export function priceFood(food: FoodDef | (Per100 & Pick<FoodDef, "portions" | "defaultUnit" | "rawFactor">), a: Amount): Priced | { error: string } {
  const g = gramsFor(food, a);
  if ("error" in g) return g;
  const f = g.grams / 100;
  return { grams: g.grams, kcal: r1(food.kcal * f), protein: r1(food.protein * f), carbs: r1(food.carbs * f), fat: r1(food.fat * f) };
}

/** "2 piece" → "2 pieces"-ish short text for summaries. */
export function amountText(a: Amount): string {
  if (a.unit === "g") return a.qty === null ? "" : `${fmtNum(a.qty)} g${a.raw ? " raw" : ""}`;
  if (a.unit) return `${fmtNum(a.qty ?? 1)} ${a.unit}${(a.qty ?? 1) === 1 || a.unit === "tbsp" || a.unit === "tsp" ? "" : "s"}`;
  if (a.qty !== null) return a.qty >= 20 ? `${fmtNum(a.qty)} g${a.raw ? " raw" : ""}` : fmtNum(a.qty);
  return "";
}

function fmtNum(x: number): string {
  return x === 0.5 ? "½" : String(Math.round(x * 100) / 100);
}
