import { describe, expect, it } from "vitest";
import { findExercise, parseVoice, wordsToNumbers } from "@/lib/voice/parse";
import { daySleep, readinessGate } from "@/lib/fitness/readiness";
import { RULES_V1, RULES_V2 } from "@/lib/fitness/rules";

// Push A's card order, as the apply layer passes it: main exercises, then substitutes.
const PUSH = ["bench_press", "incline_db_press", "cable_lateral_raise", "cable_pressdown", "smith_bench_press", "incline_smith_press", "db_lateral_raise"];

const items = (text: string, preferred = PUSH) => parseVoice(text, preferred).items;

describe("numbers", () => {
  it("turns spoken numbers into digits", () => {
    expect(wordsToNumbers("weighed sixty two point four kilos")).toBe("weighed 62.4 kilos");
    expect(wordsToNumbers("twenty two point five for nine")).toBe("22.5 for 9");
    expect(wordsToNumbers("one hundred twenty")).toBe("120");
    expect(wordsToNumbers("62.4 stays")).toBe("62.4 stays");
  });
});

describe("check-in phrases", () => {
  it("reads weight and a sleep length", () => {
    expect(items("Weight 62.4. Slept 4 and a half hours.")).toEqual([
      { kind: "weight", kg: 62.4, protocolOk: true, text: "weight 62.4" },
      { kind: "sleep", minutes: 270, bed: null, wake: null, text: "slept 4.5 hours" },
    ]);
  });

  it("reads two measurements said without a comma between them", () => {
    // Siri, 6 Dec: the weight was dropped because the whole line read as sleep.
    expect(items("Weight 62.55 KG sleep 8.5 hours")).toMatchObject([
      { kind: "weight", kg: 62.55 },
      { kind: "sleep", minutes: 510 },
    ]);
    expect(items("slept 8 hours weight 62.4")).toMatchObject([
      { kind: "sleep", minutes: 480 },
      { kind: "weight", kg: 62.4 },
    ]);
    expect(items("slept 7 hours nap 30 minutes waist 74")).toMatchObject([
      { kind: "sleep", minutes: 420 },
      { kind: "nap", minutes: 30 },
      { kind: "waist", cm: 74 },
    ]);
    // Bed-to-wake stays one piece.
    expect(items("went to bed at 11 woke at 6 weight 62")).toMatchObject([
      { kind: "sleep", minutes: 420 },
      { kind: "weight", kg: 62 },
    ]);
  });

  it("reads spoken numbers and bed-to-wake times", () => {
    expect(items("weighed sixty two point four kilos this morning and slept from 3 to 8:30")).toMatchObject([
      { kind: "weight", kg: 62.4 },
      { kind: "sleep", minutes: 330, bed: "03:00", wake: "08:30" },
    ]);
    expect(items("slept at 2:30 woke up at 7:15 and weight 62.1")).toMatchObject([
      { kind: "sleep", minutes: 285, bed: "02:30", wake: "07:15" },
      { kind: "weight", kg: 62.1 },
    ]);
    // A bed time without am/pm from 6 to 11 is the evening.
    expect(items("slept from 11 to 6")).toMatchObject([{ kind: "sleep", minutes: 420, bed: "23:00", wake: "06:00" }]);
  });

  it("reads naps in hours or minutes", () => {
    expect(items("napped for an hour and a half")).toMatchObject([{ kind: "nap", minutes: 90 }]);
    expect(items("took a 45 minute nap")).toMatchObject([{ kind: "nap", minutes: 45 }]);
    expect(items("Slept 5 hours, napped 90 minutes")).toMatchObject([
      { kind: "sleep", minutes: 300 },
      { kind: "nap", minutes: 90 },
    ]);
  });

  it("marks a weigh-in after food as off-protocol, and reads the waist", () => {
    expect(items("weight 62.3 after breakfast")).toMatchObject([{ kind: "weight", kg: 62.3, protocolOk: false }]);
    expect(items("waist 75.5")).toEqual([{ kind: "waist", cm: 75.5, text: "waist 75.5" }]);
    expect(items("waist 30 inches")).toEqual([]);
  });

  it("rejects numbers outside sane ranges", () => {
    expect(items("weight 6.24")).toEqual([]);
    expect(items("slept 20 hours")).toEqual([]);
  });
});

describe("sets", () => {
  it("reads weight and a list of reps", () => {
    expect(items("Bench 60 for 8, 8, 7")).toEqual([{ kind: "sets", exercise: "bench_press", weight: 60, reps: [8, 8, 7], text: "bench 60 for 8, 8, 7" }]);
    expect(items("bench 62.5 for 8 8 8")).toMatchObject([{ weight: 62.5, reps: [8, 8, 8] }]);
    expect(items("bench press 60 kg 8 reps")).toMatchObject([{ weight: 60, reps: [8] }]);
    expect(items("triceps pushdown 25x12")).toMatchObject([{ exercise: "cable_pressdown", weight: 25, reps: [12] }]);
  });

  it("reads 'N sets of R' and two exercises in one breath", () => {
    expect(items("incline dumbbell 22.5 for 9 and lateral raise 10 kg 3 sets of 12")).toMatchObject([
      { exercise: "incline_db_press", weight: 22.5, reps: [9] },
      { exercise: "cable_lateral_raise", weight: 10, reps: [12, 12, 12] },
    ]);
    expect(items("did 3 sets of 8 on squat at 70", [])).toMatchObject([{ exercise: "back_squat", weight: 70, reps: [8, 8, 8] }]);
    // Reps said before sets.
    expect(items("bench press 50 kilos 6 reps 3 sets", [])).toMatchObject([{ exercise: "bench_press", weight: 50, reps: [6, 6, 6] }]);
    expect(items("ohp 25 kg 8 reps for 2 sets", [])).toMatchObject([{ exercise: "ohp", weight: 25, reps: [8, 8] }]);
  });

  it("reads belt and bodyweight work", () => {
    expect(items("pull ups plus 10 for 6, 6, 5", [])).toMatchObject([{ exercise: "pullup", weight: 10, reps: [6, 6, 5] }]);
    expect(items("pullups bodyweight 8 reps", [])).toMatchObject([{ exercise: "pullup", weight: 0, reps: [8] }]);
    // Bare numbers on a belt lift are reps, not a belt weight.
    expect(items("pull-ups 10, 8 and 7", [])).toMatchObject([{ exercise: "pullup", weight: null, reps: [10, 8, 7] }]);
    expect(items("pull ups 10 8 7", [])).toMatchObject([{ exercise: "pullup", weight: null, reps: [10, 8, 7] }]);
    expect(items("hanging leg raise 3 sets of 10", [])).toMatchObject([{ exercise: "hanging_leg_raise", weight: null, reps: [10, 10, 10] }]);
  });

  it("leaves the weight empty when it isn't said (the card's weight is used)", () => {
    expect(items("incline db 10 reps")).toMatchObject([{ exercise: "incline_db_press", weight: null, reps: [10] }]);
  });

  it("prefers the exercise on today's card for a generic name", () => {
    expect(findExercise("lateral raise", ["db_lateral_raise"])?.exercise).toBe("db_lateral_raise");
    expect(findExercise("lateral raise", ["cable_lateral_raise"])?.exercise).toBe("cable_lateral_raise");
    // The more specific name wins regardless.
    expect(findExercise("cable lateral raise", ["db_lateral_raise"])?.exercise).toBe("cable_lateral_raise");
  });
});

describe("leftover", () => {
  it("keeps tasks word for word for the night", () => {
    expect(parseVoice("add a task to call mom tomorrow").leftover).toEqual(["add a task to call mom tomorrow"]);
    // A food name with no amount and no meal word isn't taken as food.
    expect(parseVoice("buy eggs")).toEqual({ items: [], leftover: ["buy eggs"] });
  });

  it("splits a mixed entry into what it read and what it didn't", () => {
    expect(parseVoice("Slept 5 hours, napped 90 minutes. 150 g chicken breast and 200 g rice. Call the plumber", PUSH)).toMatchObject({
      items: [{ kind: "sleep" }, { kind: "nap" }, { kind: "food", name: "chicken breast" }, { kind: "food", name: "rice" }],
      leftover: ["call the plumber"],
    });
  });
});

const food = (text: string) => parseVoice(text, PUSH).items.map((i) => (i.kind === "food" ? { meal: i.meal, name: i.name, qty: i.qty, unit: i.unit, raw: i.raw } : i.kind));

describe("food", () => {
  it("reads a meal: amounts before or after the name, with or without commas", () => {
    const lunch = [
      { meal: "lunch", name: "roti", qty: 2, unit: null, raw: false },
      { meal: "lunch", name: "dal", qty: null, unit: null, raw: false },
      { meal: "lunch", name: "paneer", qty: 150, unit: "g", raw: false },
    ];
    expect(food("Lunch 2 roti, dal and 150 g paneer")).toEqual(lunch);
    expect(food("lunch 2 roti dal 150 grams paneer")).toEqual(lunch);
    expect(food("for lunch I had 2 roti, dal, paneer 150 g")).toEqual(lunch);
  });

  it("reads household amounts: a, half, katori, glass, scoop, kg", () => {
    expect(food("Breakfast 3 eggs and a glass of milk")).toEqual([
      { meal: "breakfast", name: "eggs", qty: 3, unit: null, raw: false },
      { meal: "breakfast", name: "milk", qty: 1, unit: "glass", raw: false },
    ]);
    expect(food("dinner half katori rice with dal")).toEqual([
      { meal: "dinner", name: "rice", qty: 0.5, unit: "katori", raw: false },
      { meal: "dinner", name: "dal", qty: null, unit: null, raw: false },
    ]);
    expect(food("snack 1 scoop whey")).toEqual([{ meal: "snack", name: "whey", qty: 1, unit: "scoop", raw: false }]);
    expect(food("rice 80 g raw")).toEqual([{ meal: "", name: "rice", qty: 80, unit: "g", raw: true }]);
    expect(food("ate 0.25 kg chicken")).toEqual([{ meal: "", name: "chicken", qty: 250, unit: "g", raw: false }]);
  });

  it("keeps a dish whole and names its meal even when said last", () => {
    expect(food("egg fried rice 1 plate for dinner")).toEqual([{ meal: "dinner", name: "egg fried rice", qty: 1, unit: "plate", raw: false }]);
    expect(food("lunch was paneer butter masala and 3 rotis")).toEqual([
      { meal: "lunch", name: "paneer butter masala", qty: null, unit: null, raw: false },
      { meal: "lunch", name: "rotis", qty: 3, unit: null, raw: false },
    ]);
    // Two known foods side by side are two foods.
    expect(food("lunch dal rice")).toMatchObject([{ name: "dal" }, { name: "rice" }]);
  });

  it("starts a new meal at each meal word, and sits beside the check-in", () => {
    expect(food("Weight 62.4 and slept 8 hours breakfast 2 eggs and a banana lunch 3 roti")).toEqual([
      "weight",
      "sleep",
      { meal: "breakfast", name: "eggs", qty: 2, unit: null, raw: false },
      { meal: "breakfast", name: "banana", qty: 1, unit: null, raw: false },
      { meal: "lunch", name: "roti", qty: 3, unit: null, raw: false },
    ]);
    // "after breakfast" is about the weigh-in, not food.
    expect(food("weight 62.3 after breakfast")).toEqual(["weight"]);
    expect(food("Bench 60 for 8, 8, 7")).toEqual(["sets"]);
  });
});

describe("naps and the readiness gate", () => {
  const night = { bedAt: "2026-10-20T21:30:00.000Z", wakeAt: "2026-10-21T02:30:00.000Z" }; // 03:00–08:00 IST, 5 h

  it("v1 counts the night only; v2 adds that day's naps", () => {
    expect(daySleep({ ...night, napMinutes: 120 }, RULES_V1)).toEqual({ total: 300, nap: 0 });
    expect(daySleep({ ...night, napMinutes: 120 }, RULES_V2)).toEqual({ total: 420, nap: 120 });
  });

  it("uses a length said without times, and a nap alone is not a night", () => {
    expect(daySleep({ bedAt: null, wakeAt: null, sleepMinutes: 270, napMinutes: 90 }, RULES_V2)).toEqual({ total: 360, nap: 90 });
    expect(daySleep({ bedAt: null, wakeAt: null, napMinutes: 90 }, RULES_V2)).toEqual({ total: null, nap: 0 });
  });

  it("opens the gate on 5 h + 2 h nap under v2 and says so", () => {
    const gate = readinessGate({ phase: "full", sleepMinutes: 420, napMinutes: 120, yesterdayKcal: 2650, kcalTarget: 2650, rules: RULES_V2 });
    expect(gate.status).toBe("open");
    expect(gate.reasons[0]).toBe("Slept 5 h + 2 h nap = 7 h (≥ 7 h).");
  });
});
