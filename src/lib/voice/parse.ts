// Reads what he says into log entries with plain code: weight, sleep, naps, waist,
// sets and food. No model. Anything it can't read is returned as leftover, kept word
// for word for the nightly routine (tasks, habits, the unexpected).
//
// Dictation on the iPhone writes numbers as digits ("22.5 kg for 9 reps"), but
// spoken-out numbers are converted too, so typed and dictated text read the same.
import { EXERCISES } from "@/lib/fitness/program";
import { namesOf, STARTER_FOODS } from "@/lib/food/library";
import { mealOf, namesKnownFood, readFoods, type FoodSaid, type Meal } from "./food";

export type VoiceItem =
  | { kind: "weight"; kg: number; protocolOk: boolean; text: string }
  | { kind: "sleep"; minutes: number; bed: string | null; wake: string | null; text: string }
  | { kind: "nap"; minutes: number; text: string }
  | { kind: "waist"; cm: number; text: string }
  | { kind: "sets"; exercise: string; weight: number | null; reps: number[]; text: string }
  | FoodSaid;

export interface ParseResult {
  items: VoiceItem[];
  leftover: string[];
}

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

const UNITS: Record<string, number> = {
  zero: 0, oh: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19,
};
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };

/** "twenty two point five" → "22.5". Digits pass through. Expects words split by single spaces. */
export function wordsToNumbers(text: string): string {
  const words = text.split(/\s+/).filter(Boolean);
  const digit = (w: string | undefined) => (w !== undefined && w in UNITS && UNITS[w] < 10 ? UNITS[w] : null);
  const out: string[] = [];
  for (let i = 0; i < words.length; ) {
    const w = words[i];
    let n: number | null = null;
    let j = i + 1;
    if (w in TENS) {
      n = TENS[w];
      const u = digit(words[j]);
      if (u !== null && u > 0) {
        n += u;
        j++;
      }
    } else if (w in UNITS && w !== "oh") n = UNITS[w];
    if (n === null) {
      out.push(w);
      i++;
      continue;
    }
    if (words[j] === "hundred" && n > 0 && n < 10) {
      n *= 100;
      j++;
      if (words[j] === "and") j++;
      const t = words[j] !== undefined && words[j] in TENS ? TENS[words[j]] : null;
      if (t !== null) {
        n += t;
        j++;
      }
      const u = digit(words[j]);
      if (u !== null && u > 0 && n % 10 === 0) {
        n += u;
        j++;
      }
    }
    let s = String(n);
    if (words[j] === "point") {
      let d = "";
      let k = j + 1;
      for (let u = digit(words[k]); u !== null; u = digit(words[++k])) d += String(u);
      if (d) {
        s += `.${d}`;
        j = k;
      }
    }
    out.push(s);
    i = j;
  }
  return out.join(" ");
}

function normalise(text: string): string {
  let s = ` ${text.toLowerCase()} `
    .replace(/[’']/g, "")
    .replace(/[–—]/g, "-")
    .replace(/×/g, " x ")
    .replace(/\ba\.m\./g, "am")
    .replace(/\bp\.m\./g, "pm")
    .replace(/,/g, " , ")
    .replace(/(?<!\d)\.|\.(?!\d)/g, " . ");
  s = s
    .replace(/\bhalf an hour\b/g, " 30 minutes ")
    .replace(/\ban hour and a half\b/g, " 1.5 hours ")
    .replace(/\b(an|a) hour\b/g, " 1 hour ")
    .replace(/\ba couple of hours\b/g, " 2 hours ");
  s = wordsToNumbers(s);
  s = s
    .replace(/(\d+) and a half\b/g, (_, n) => `${Number(n) + 0.5}`)
    .replace(/(\d+) and half\b/g, (_, n) => `${Number(n) + 0.5}`)
    .replace(/(\d+(?:\.\d+)?)\s*(?:kgs?|kilos?|kilograms?)\b/g, "$1 kg")
    .replace(/(\d+(?:\.\d+)?)\s*x\s*(\d+)/g, "$1 for $2")
    .replace(/(\d+(?:\.\d+)?)\s*(?:hrs?|hours?)\b/g, "$1 hours")
    .replace(/(\d+)\s*(?:mins?|minutes?)\b/g, "$1 minutes");
  return s.replace(/\s+/g, " ").replace(/ ([,.])/g, "$1").trim();
}

// ---------------------------------------------------------------------------
// Exercises
// ---------------------------------------------------------------------------

/** Spoken names beyond the program's own names. Tokens are matched after normalising. */
const ALIASES: Record<string, string[]> = {
  bench_press: ["bench", "bench press", "flat bench", "barbell bench"],
  incline_db_press: ["incline db", "incline db press", "incline press"],
  ohp: ["ohp", "overhead press", "military press", "barbell shoulder press"],
  incline_smith_press: ["incline smith", "smith incline"],
  cable_lateral_raise: ["cable lateral", "lateral raise", "lateral"],
  db_lateral_raise: ["db lateral", "lateral raise", "lateral", "side raise"],
  lean_away_lateral: ["lean away", "lean away lateral"],
  iso_shoulder_press: ["shoulder press", "machine shoulder press", "iso shoulder press"],
  btb_cable_lateral: ["behind the back lateral", "behind back lateral", "btb lateral"],
  oh_cable_ext: ["overhead cable extension", "overhead extension", "overhead tricep extension", "cable overhead extension"],
  cable_kickback: ["cable kickback", "kickback"],
  db_skullcrusher: ["skullcrusher", "skull crusher"],
  cable_pressdown: ["pressdown", "pushdown", "tricep pushdown", "tricep pressdown"],
  oh_db_ext: ["db overhead extension", "overhead db extension", "overhead extension"],
  db_kickback: ["db kickback", "kickback"],
  close_grip_pushup: ["close grip pushup", "diamond pushup", "pushup"],
  pullup: ["pullup", "chin"],
  cs_row: ["chest supported row", "cs row", "chest row"],
  reverse_pec_deck: ["reverse pec deck", "rear delt fly", "reverse fly", "rear delt", "pec deck"],
  seated_cable_row: ["seated row", "cable row", "seated cable row"],
  face_pull: ["face pull"],
  lat_pulldown: ["pulldown", "lat pulldown"],
  cs_tbar_row: ["tbar", "tbar row"],
  cable_rev_fly: ["cable reverse fly", "cable rear delt", "reverse fly"],
  iso_row: ["iso row", "machine row", "iso lateral row"],
  band_face_pull: ["band face pull"],
  incline_db_curl: ["incline curl", "incline db curl"],
  preacher_curl: ["preacher", "preacher curl", "ez preacher"],
  wrist_curl: ["wrist curl"],
  reverse_wrist_curl: ["reverse wrist curl"],
  face_away_curl: ["face away curl", "face away"],
  hammer_curl: ["hammer", "hammer curl"],
  spider_curl: ["spider", "spider curl"],
  bayesian_curl: ["bayesian", "bayesian curl"],
  db_preacher_curl: ["db preacher", "single arm preacher", "db preacher curl"],
  db_wrist_curl: ["db wrist curl"],
  db_reverse_wrist_curl: ["db reverse wrist curl"],
  cross_body_hammer: ["cross body hammer", "cross body curl", "cross body"],
  back_squat: ["squat", "back squat", "barbell squat"],
  leg_press: ["leg press"],
  standing_leg_curl: ["leg curl", "standing leg curl", "hamstring curl"],
  leg_extension: ["leg extension", "quad extension"],
  rdl: ["rdl", "romanian deadlift", "romanian"],
  deadlift: ["deadlift", "conventional deadlift"],
  lp_calf_raise: ["calf raise", "calf", "leg press calf raise"],
  hack_squat: ["hack squat", "hack"],
  sliding_leg_curl: ["sliding leg curl", "slider curl", "towel curl"],
  sissy_squat: ["sissy squat", "sissy"],
  db_rdl: ["db rdl", "db romanian deadlift"],
  trap_bar_deadlift: ["trap bar", "trap bar deadlift", "hex bar"],
  smith_calf_raise: ["smith calf", "smith calf raise"],
  smith_bench_press: ["smith bench", "smith bench press"],
  cable_crunch: ["cable crunch", "crunch"],
  hanging_leg_raise: ["hanging leg raise", "leg raise"],
  neck: ["neck curl", "neck"],
  ab_wheel: ["ab wheel", "ab roller", "rollout"],
  lying_leg_raise: ["lying leg raise"],
  manual_neck: ["manual neck"],
};

const TOKEN_FIX: [RegExp, string][] = [
  [/\bdumb ?bells?\b/g, "db"],
  [/\bd ?b'?s\b/g, "db"],
  [/\bd b\b/g, "db"],
  [/\bbar ?bells?\b/g, "barbell"],
  [/\bpull[- ]?ups?\b/g, "pullup"],
  [/\bchin[- ]?ups?\b/g, "chin"],
  [/\bpush[- ]?ups?\b/g, "pushup"],
  [/\bpush[- ]?downs?\b/g, "pushdown"],
  [/\bpress[- ]?downs?\b/g, "pressdown"],
  [/\bpull[- ]?downs?\b/g, "pulldown"],
  [/\bskull[- ]?crushers?\b/g, "skullcrusher"],
  [/\bkick[- ]?backs?\b/g, "kickback"],
  [/\broll[- ]?outs?\b/g, "rollout"],
  [/\bt[- ]?bar\b/g, "tbar"],
  [/\bez[- ]?bar\b/g, "ez"],
  [/\bexts?\b|\bextensions\b/g, "extension"],
  [/\btriceps\b/g, "tricep"],
  [/\bbiceps\b/g, "bicep"],
  [/\bdelts\b/g, "delt"],
  [/\bflyes\b|\bflies\b|\bflys\b/g, "fly"],
  [/\bcrunches\b/g, "crunch"],
  [/\bpresses\b/g, "press"],
  [/\braises\b/g, "raise"],
  [/\blaterals\b/g, "lateral"],
  [/\bcurls\b/g, "curl"],
  [/\brows\b/g, "row"],
  [/\bsquats\b/g, "squat"],
  [/\bdeadlifts\b/g, "deadlift"],
  [/\brdls\b/g, "rdl"],
  [/\bcalves\b/g, "calf"],
  [/\bhammers\b/g, "hammer"],
  [/\bpulls\b/g, "pull"],
  [/\bsingle[- ]arm\b/g, "single arm"],
  [/\boh\b/g, "overhead"],
  [/-/g, " "],
];

function exerciseTokens(text: string): string {
  let s = ` ${text.toLowerCase()} `;
  for (const [re, to] of TOKEN_FIX) s = s.replace(re, to);
  return s.replace(/[^a-z0-9. ]/g, " ").replace(/\s+/g, " ").trim();
}

interface Alias {
  exercise: string;
  tokens: string[];
}

const ALIAS_LIST: Alias[] = (() => {
  const out: Alias[] = [];
  for (const [key, def] of Object.entries(EXERCISES)) {
    const names = new Set<string>([exerciseTokens(def.name.replace(/\(.*?\)/g, "")), ...(ALIASES[key] ?? []).map(exerciseTokens)]);
    for (const n of names) if (n) out.push({ exercise: key, tokens: n.split(" ") });
  }
  return out;
})();

export interface Mention {
  exercise: string;
  start: number;
  end: number;
}

/**
 * Find an exercise named in a piece of text. All of an alias's words must appear in
 * order with nothing but other words between them; the most specific alias wins, and
 * among equals the one on today's card (preferred, in order).
 */
export function findExercise(text: string, preferred: string[] = []): Mention | null {
  const words = exerciseTokens(text).split(" ");
  let best: (Mention & { size: number; rank: number }) | null = null;
  for (const a of ALIAS_LIST) {
    for (let i = 0; i < words.length; i++) {
      if (words[i] !== a.tokens[0]) continue;
      let w = i;
      let ok = true;
      for (let t = 1; t < a.tokens.length; t++) {
        // the next alias word, allowing one word in between ("incline dumbbell bench press")
        if (words[w + 1] === a.tokens[t]) w += 1;
        else if (words[w + 2] === a.tokens[t]) w += 2;
        else {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      const idx = preferred.indexOf(a.exercise);
      const rank = idx === -1 ? 1000 : idx;
      const cand = { exercise: a.exercise, start: i, end: w + 1, size: a.tokens.length, rank };
      if (!best || cand.size > best.size || (cand.size === best.size && cand.rank < best.rank)) best = cand;
    }
  }
  return best ? { exercise: best.exercise, start: best.start, end: best.end } : null;
}

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------

const SLEEP_WORD = /\b(slept|sleep|asleep|went to bed|in bed|bed at|woke|wake|got up)\b/;
const NAP_WORD = /\b(nap|naps|napped|napping|power nap|siesta)\b/;
const WEIGHT_WORD = /\b(weigh|weighed|weighing|weight|bodyweight|body weight|scale|weigh in|weigh-in)\b/;
const WAIST_WORD = /\b(waist|navel)\b/;

type Kind = "sleep" | "nap" | "weight" | "waist" | "sets" | "food";

/** What a piece is about. `foods` are his food names (food keys), for food said without a meal word. */
function kindOf(piece: string, preferred: string[], foods: string[]): Kind | null {
  if (NAP_WORD.test(piece)) return "nap";
  if (SLEEP_WORD.test(piece)) return "sleep";
  if (WAIST_WORD.test(piece)) return "waist";
  if (mealOf(piece) !== null) return "food";
  const mention = findExercise(piece, preferred);
  if (mention) return "sets";
  if (WEIGHT_WORD.test(piece)) return "weight";
  if (namesKnownFood(piece, foods)) return "food";
  return null;
}

// Where a new check-in measurement starts. Dictation often drops the comma between two
// ("weight 62.55 kg sleep 8.5 hours"), and a piece reads as one kind only.
const MEASURE_START =
  /\b(?:weigh in|weigh-in|weighed|weighing|weigh|(?<!body |no )weight|scale|slept|sleep|asleep|went to bed|power nap|napped|naps|nap|waist|(?<!after |before )(?:breakfast|lunch|dinner|snacks?))\b/g;

/** Cut a piece where a different measurement starts after a number: "weight 62.5 sleep 8 hours". */
function splitMeasures(part: string, preferred: string[], foods: string[]): string[] {
  if (findExercise(part, preferred)) return [part];
  const out: string[] = [];
  let start = 0;
  for (const m of part.matchAll(MEASURE_START)) {
    const head = part.slice(start, m.index).trim();
    if (!head || (!/\d/.test(head) && mealOf(m[0]) === null)) continue;
    const kind = kindOf(head, preferred, foods);
    // A meal word always starts a new piece: "breakfast 2 eggs lunch 3 roti".
    if (kind === null || (kind === kindOf(m[0], preferred, foods) && mealOf(m[0]) === null)) continue;
    // "… 1 plate for dinner": a meal word at the end names the meal, it starts nothing.
    if (kind === "food" && !part.slice(m.index + m[0].length).trim()) continue;
    out.push(head);
    start = m.index;
  }
  out.push(part.slice(start).trim());
  return out.filter(Boolean);
}

/** Split on sentence ends, "then", and on ", " / " and " between two pieces that each name something. */
function pieces(text: string, preferred: string[], foods: string[]): { text: string; kind: Kind | null }[] {
  const sentences = text
    .split(/(?<!\d)\.(?!\d)|\.(?=\s|$)|[;!?\n]+|\b(?:and then|then|also|after that|next)\b/)
    .map((s) => s?.trim())
    .filter(Boolean) as string[];
  const out: { text: string; kind: Kind | null }[] = [];
  for (const sentence of sentences) {
    const parts = sentence
      .split(/,|\band\b|\bplus\b(?!\s*\d)/)
      .map((p) => p.trim())
      .filter(Boolean)
      .flatMap((p) => splitMeasures(p, preferred, foods));
    let group: { text: string; kind: Kind | null } | null = null;
    for (const part of parts) {
      const kind = kindOf(part, preferred, foods);
      // After food, each part is another food: "lunch 2 roti, dal and 150 g paneer".
      if (group?.kind === "food" && (kind === null || kind === "food")) {
        out.push(group);
        group = { text: part, kind: "food" };
        continue;
      }
      if (group && (kind === null || (kind === group.kind && kind !== "sets"))) {
        // Numbers or words that belong to the piece before ("for 8, 8, 7").
        if (kind === null && group.kind !== null && !/\d/.test(part) && group.kind !== "sleep") {
          out.push(group);
          group = { text: part, kind: null };
        } else group.text += `, ${part}`;
        continue;
      }
      if (group) out.push(group);
      group = { text: part, kind };
    }
    if (group) out.push(group);
  }
  // Join neighbouring unread pieces back together so the leftover reads as he said it.
  const merged: typeof out = [];
  for (const p of out) {
    const last = merged[merged.length - 1];
    if (last && last.kind === null && p.kind === null) last.text += `, ${p.text}`;
    else merged.push({ ...p });
  }
  return merged;
}

// ---------------------------------------------------------------------------
// Readers
// ---------------------------------------------------------------------------

/** "4.5 hours", "4 hours 30 minutes", "90 minutes", "4h30", "4:30 hours". */
function duration(s: string): number | null {
  let m = /(\d+(?:\.\d+)?)\s*hours?(?:\s*(?:and\s*)?(\d+)\s*minutes?)?/.exec(s);
  if (m) return Math.round(Number(m[1]) * 60 + (m[2] ? Number(m[2]) : 0));
  m = /\b(\d{1,2})\s*h\s*(\d{1,2})\b/.exec(s);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  m = /\b(\d{1,2}):(\d{2})\s*hours?/.exec(s);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  m = /(\d+)\s*minutes?/.exec(s);
  if (m) return Number(m[1]);
  return null;
}

/** "from 3 to 8", "at 2:30 ... woke at 7:15", "11 pm to 6 am" → HH:MM pair. */
function sleepTimes(s: string): { bed: string; wake: string } | null {
  const T = String.raw`(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?`;
  const re = new RegExp(String.raw`(?:from|at|by)\s*${T}\s*(?:to|till|until|-|.*?(?:woke(?: up)?|got up|up)\s*(?:at)?)\s*${T}`);
  const m = re.exec(s);
  if (!m) return null;
  const hhmm = (h: string, mi: string | undefined, mer: string | undefined, isBed: boolean) => {
    let hour = Number(h);
    const min = mi ? Number(mi) : 0;
    if (hour > 23 || min > 59) return null;
    const pm = mer?.startsWith("p");
    const am = mer?.startsWith("a");
    if (pm && hour < 12) hour += 12;
    else if (am && hour === 12) hour = 0;
    else if (!mer && isBed) {
      // A bed time without am/pm: 6–11 means evening, 12 means midnight.
      if (hour >= 6 && hour <= 11) hour += 12;
      else if (hour === 12) hour = 0;
    }
    return `${String(hour).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
  };
  const bed = hhmm(m[1], m[2], m[3], true);
  const wake = hhmm(m[4], m[5], m[6], false);
  return bed && wake ? { bed, wake } : null;
}

function minutesBetween(bed: string, wake: string): number {
  const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  let m = toMin(wake) - toMin(bed);
  if (m <= 0) m += 24 * 60;
  return m;
}

const OFF_PROTOCOL = /\b(after (?:food|eating|breakfast|lunch|dinner|a meal|meal|water|drinking|coffee|tea)|not fasted|after \d+ meals?)\b/;

function readWeight(s: string): VoiceItem | null {
  const nums = [...s.matchAll(/(\d+(?:\.\d+)?)/g)].map((m) => Number(m[1])).filter((n) => n >= 25 && n <= 250);
  if (nums.length !== 1) return null;
  return { kind: "weight", kg: Math.round(nums[0] * 100) / 100, protocolOk: !OFF_PROTOCOL.test(s), text: s };
}

function readWaist(s: string): VoiceItem | null {
  if (/\binch|inches\b/.test(s)) return null;
  const nums = [...s.matchAll(/(\d+(?:\.\d+)?)/g)].map((m) => Number(m[1])).filter((n) => n >= 40 && n <= 200);
  if (nums.length !== 1) return null;
  return { kind: "waist", cm: Math.round(nums[0] * 2) / 2, text: s };
}

function readSleep(s: string): VoiceItem | null {
  const times = sleepTimes(s);
  if (times) {
    const minutes = minutesBetween(times.bed, times.wake);
    if (minutes < 30 || minutes > 16 * 60) return null;
    return { kind: "sleep", minutes, bed: times.bed, wake: times.wake, text: s };
  }
  const d = duration(s);
  if (d === null || d < 30 || d > 16 * 60) return null;
  return { kind: "sleep", minutes: d, bed: null, wake: null, text: s };
}

function readNap(s: string): VoiceItem | null {
  const d = duration(s);
  if (d === null || d < 5 || d > 5 * 60) return null;
  return { kind: "nap", minutes: d, text: s };
}

const MAX_SETS = 10;

/** "bench 60 for 8, 8, 7", "3 sets of 10 at 22.5", "pullups plus 10 for 6", "leg raise 12 reps". */
function readSets(s: string, preferred: string[]): VoiceItem | null {
  const mention = findExercise(s, preferred);
  if (!mention) return null;
  const def = EXERCISES[mention.exercise];
  // Drop the exercise words so their digits ("t-bar", "45°") can't be read as numbers.
  const words = exerciseTokens(s).split(" ");
  const rest = [...words.slice(0, mention.start), ...words.slice(mention.end)].join(" ");

  let weight: number | null = null;
  let reps: number[] = [];
  let r = rest;

  const bodyweight = /\b(bodyweight|body weight|bw|no weight|just body)\b/.test(r);
  // "6 reps 3 sets", "6 reps for 3 sets", "6 reps x 3 sets".
  const repsSets = /(\d+)\s*reps?\s*(?:,|for|x|times|of)?\s*(\d+)\s*sets?\b/.exec(r);
  const setsOf = repsSets ? null : /(\d+)\s*sets?\s*(?:of|for|x)?\s*(\d+)/.exec(r);
  if (repsSets) {
    const each = Number(repsSets[1]);
    const n = Number(repsSets[2]);
    if (n >= 1 && n <= MAX_SETS) reps = Array(n).fill(each);
    r = r.replace(repsSets[0], " ");
  }
  if (setsOf) {
    const n = Number(setsOf[1]);
    const each = Number(setsOf[2]);
    if (n >= 1 && n <= MAX_SETS) reps = Array(n).fill(each);
    r = r.replace(setsOf[0], " ");
  }
  if (def.equipment !== "none" && !bodyweight) {
    const w =
      /(\d+(?:\.\d+)?)\s*kg/.exec(r) ??
      /\b(?:at|with|using|plus|added|on)\s*(\d+(?:\.\d+)?)/.exec(r) ??
      /(\d+(?:\.\d+)?)\s*(?:for|by)\s*\d/.exec(r);
    if (w) {
      weight = Number(w[1]);
      r = r.replace(w[0], w[0].replace(w[1], " ")).replace(/\bkg\b/, " ");
    }
  }
  if (!reps.length) {
    const list = /(?:for|reps? of|did)\s*(\d+(?:\s*(?:,|and|then|reps?)?\s*\d+)*)/.exec(r);
    if (list) reps = [...list[1].matchAll(/\d+/g)].map((m) => Number(m[0]));
    else reps = [...r.matchAll(/(\d+)\s*reps?/g)].map((m) => Number(m[1]));
  }
  if (!reps.length) {
    // Bare numbers: "bench 60 8 8 7" → weight first (if it takes one), then reps.
    // Belt lifts are bodyweight unless the weight is said ("plus 10", "10 kg"), so
    // "pull-ups 10, 8 and 7" is three sets of reps.
    const nums = [...r.matchAll(/(\d+(?:\.\d+)?)/g)].map((m) => Number(m[1]));
    if (def.equipment !== "none" && def.equipment !== "belt" && !bodyweight && weight === null && nums.length >= 2) {
      weight = nums.shift()!;
    }
    reps = nums.filter((n) => Number.isInteger(n));
  }
  if (bodyweight && def.equipment === "belt") weight = 0;
  if (!reps.length || reps.length > MAX_SETS || reps.some((n) => !Number.isInteger(n) || n < 1 || n > 100)) return null;
  if (weight !== null && (weight < 0 || weight > 500)) return null;
  return { kind: "sets", exercise: mention.exercise, weight, reps, text: s };
}

/**
 * Parse one thing he said. `preferred` lists today's card exercises first, so a
 * generic name ("lateral raise") resolves to the one he is doing today.
 */
const STARTER_NAMES = STARTER_FOODS.flatMap(namesOf);

export function parseVoice(raw: string, preferred: string[] = [], foodNames: string[] = STARTER_NAMES): ParseResult {
  const text = normalise(raw);
  const items: VoiceItem[] = [];
  const leftover: string[] = [];
  // The meal said last carries on to the foods after it.
  let meal: Meal = "";
  for (const p of pieces(text, preferred, foodNames)) {
    let item: VoiceItem | null = null;
    if (p.kind === "food") {
      meal = mealOf(p.text) || meal;
      const foods = readFoods(p.text, meal, foodNames);
      if (foods.length) items.push(...foods);
      else if (!/^(?:i )?(?:had|ate|have)?\s*(?:for )?(?:breakfast|lunch|dinner|snacks?)?$/.test(p.text)) leftover.push(p.text);
      continue;
    }
    if (p.kind === "weight") item = readWeight(p.text);
    else if (p.kind === "sleep") item = readSleep(p.text);
    else if (p.kind === "nap") item = readNap(p.text);
    else if (p.kind === "waist") item = readWaist(p.text);
    else if (p.kind === "sets") item = readSets(p.text, preferred);
    if (item) items.push(item);
    else leftover.push(p.text);
  }
  return { items, leftover };
}
