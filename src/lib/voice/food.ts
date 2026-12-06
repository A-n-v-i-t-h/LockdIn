// Reads food out of what he said: "lunch 2 roti, a katori of dal and 150 g paneer".
// Plain code. It only splits and measures; which food a name means is decided against
// his food list when the entry is applied, and unknown names wait for the nightly estimate.
import { foodKey, UNIT_WORDS } from "@/lib/food/library";

export type Meal = "" | "breakfast" | "lunch" | "dinner" | "snack";

export interface FoodSaid {
  kind: "food";
  meal: Meal;
  name: string;
  qty: number | null;
  unit: string | null;
  raw: boolean;
  text: string;
}

/** A meal word that starts food ("after breakfast" is a weigh-in note, not food). */
export const MEAL_WORD = /(?<!after |before )\b(breakfast|lunch|dinner|snacks?|ate|eaten)\b/;
const HAD = /^(?:i )?(?:had|have|drank)\b/;

export function mealOf(piece: string): Meal | null {
  const m = MEAL_WORD.exec(piece);
  if (m) return m[1].startsWith("snack") ? "snack" : m[1] === "ate" || m[1] === "eaten" ? "" : (m[1] as Meal);
  if (HAD.test(piece)) return "";
  return null;
}

/** Known food names (food keys) in the piece, with a number or "a/an" for an amount. */
export function namesKnownFood(piece: string, names: string[]): boolean {
  const k = ` ${foodKey(piece)} `;
  const hasName = names.some((n) => k.includes(` ${n} `) || k.includes(` ${n}s `) || k.includes(` ${n}es `));
  return hasName && /\d|\b(?:a|an|half)\b/.test(piece);
}

const FILLER = new Set(["i", "had", "have", "drank", "ate", "eaten", "for", "my", "the", "some", "also", "just", "of", "cooked", "today", "this", "morning", "evening", "night", "breakfast", "lunch", "dinner", "snack", "snacks", "as", "a", "an", "was", "were", "is", "it", "that", "about", "around", "approx", "approximately", "roughly", "like", "maybe", "got", "took", "eat", "eating", "drink", "drinking", "at", "in", "on", "me"]);
const NUM = /^\d+(?:\.\d+)?$/;
const MAX_NAME_WORDS = 6;

interface Seg {
  qty: number | null;
  unit: string | null;
  raw: boolean;
  name: string[];
  words: string[];
}

const newSeg = (): Seg => ({ qty: null, unit: null, raw: false, name: [], words: [] });

/** The longest known name starting at word i (as food keys, plurals allowed), in words. */
function knownAt(words: string[], i: number, names: Set<string>): number {
  for (let n = Math.min(4, words.length - i); n >= 1; n--) {
    const cand = words.slice(i, i + n).join(" ");
    if (names.has(cand) || (cand.endsWith("s") && names.has(cand.slice(0, -1))) || (cand.endsWith("es") && names.has(cand.slice(0, -2)))) return n;
  }
  return 0;
}

const isKnown = (name: string[], names: Set<string>) => name.length > 0 && knownAt(name, 0, names) === name.length;

/** Split one food piece into foods with their amounts. */
export function readFoods(piece: string, meal: Meal, knownNames: string[]): FoodSaid[] {
  const names = new Set(knownNames);
  const text = piece
    .replace(/(\d)([a-z])/g, "$1 $2")
    .replace(/\bhalf (?:a |an )?/g, "0.5 ")
    .replace(/\ba couple of\b/g, "2")
    .replace(/[^a-z0-9.\s]/g, " ")
    .replace(/(?<!\d)\.|\.(?!\d)/g, " ");
  const words = text.split(/\s+/).filter(Boolean);
  const segs: Seg[] = [];
  let cur = newSeg();
  const push = () => {
    if (cur.words.length) segs.push(cur);
    cur = newSeg();
  };

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w === "with" || w === "and" || w === "plus") {
      push();
      continue;
    }
    const isArticle = (w === "a" || w === "an") && i + 1 < words.length && !FILLER.has(words[i + 1]);
    if (NUM.test(w) || isArticle) {
      if (cur.name.length || cur.qty !== null) push();
      let qty = isArticle ? 1 : Number(w);
      cur.words.push(w);
      const next = words[i + 1];
      if (next === "kg" || next === "kgs" || next === "kilo" || next === "kilos" || next === "l" || next === "litre" || next === "litres" || next === "liter") {
        qty *= 1000;
        cur.unit = "g";
        cur.words.push(next);
        i++;
      } else if (next && UNIT_WORDS[next]) {
        cur.unit = UNIT_WORDS[next];
        cur.words.push(next);
        i++;
      }
      cur.qty = qty;
      continue;
    }
    if (w === "raw") {
      cur.raw = true;
      cur.words.push(w);
      continue;
    }
    if (UNIT_WORDS[w] && !cur.name.length && cur.unit === null && w.length > 2) {
      // "katori dal": a unit with no number is one of it.
      cur.unit = UNIT_WORDS[w];
      cur.qty ??= 1;
      cur.words.push(w);
      continue;
    }
    if (FILLER.has(w)) continue;
    const n = knownAt(words, i, names);
    // A known food after a complete known food starts a new item ("dal rice");
    // after an unknown word it is part of a dish ("egg fried rice").
    if (n && isKnown(cur.name, names)) push();
    const take = Math.max(1, n);
    for (const x of words.slice(i, i + take)) {
      cur.name.push(x);
      cur.words.push(x);
    }
    i += take - 1;
  }
  push();

  // An amount said after the name ("paneer 150 g") belongs to the food before it.
  const out: Seg[] = [];
  for (const s of segs) {
    const prev = out[out.length - 1];
    if (!s.name.length && prev && prev.qty === null) {
      prev.qty = s.qty;
      prev.unit = s.unit;
      prev.raw ||= s.raw;
      prev.words.push(...s.words);
    } else if (s.name.length) out.push(s);
  }
  return out
    .filter((s) => s.name.length <= MAX_NAME_WORDS)
    .map((s) => ({ kind: "food" as const, meal, name: s.name.join(" "), qty: s.qty, unit: s.unit, raw: s.raw, text: s.words.join(" ") }));
}
