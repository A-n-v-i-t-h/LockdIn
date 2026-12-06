// Applies what the parser read, through the same append-only writers the forms use,
// and keeps the entry word for word. Each applied item remembers what it replaced,
// so an entry can be undone as a whole. What wasn't read waits for the nightly routine.
import type { Db, Queryable } from "@/lib/db";
import { ensureTodayRun, loadEngineInput, refreshCoach } from "@/lib/fitness/agent";
import type { Card, CardSlot } from "@/lib/fitness/card";
import { sleepInstants } from "@/lib/fitness/checkin";
import { computeMorning } from "@/lib/fitness/engine";
import { fmtKg } from "@/lib/fitness/equipment";
import type { WeighIn } from "@/lib/fitness/nutrition";
import { EXERCISES, substituteTrack, TRACKS } from "@/lib/fitness/program";
import {
  currentMeasurement,
  currentWeighIn,
  getCurrentRun,
  logSet,
  measurementById,
  removeSet,
  restoreWeighIn,
  saveMeasurement,
  saveWeighIn,
  sessionSets,
  startSession,
  weighInById,
} from "@/lib/fitness/repo";
import { amountText } from "@/lib/food/library";
import { addEntries, ensureStarterFoods, foodNames, listFoods, removeVoiceFood, syncDayTotals, totalsOf, type FoodEntry } from "@/lib/food/repo";
import { fmtDuration, localDate, logicalDate } from "@/lib/time";
import type { FoodSaid } from "./food";
import { parseVoice, type VoiceItem } from "./parse";

export type VoiceSource = "app" | "shortcut";
export type VoiceStatus = "done" | "pending" | "processed" | "undone";

/** One applied item: what it said, what it wrote, and what to put back on undo. */
export type AppliedItem =
  | { kind: "checkin"; summary: string; date: string; rowId: string; previous: WeighIn | null }
  | { kind: "waist"; summary: string; date: string; rowId: string | null; previousCm: number | null }
  | { kind: "sets"; summary: string; sets: { sessionId: string; slot: string; setIndex: number; setId: string }[] }
  | { kind: "food"; summary: string; date: string; entryIds: string[] };

export interface VoiceEntry {
  id: string;
  date: string;
  saidAt: string;
  source: VoiceSource;
  text: string;
  items: AppliedItem[];
  leftover: string;
  status: VoiceStatus;
  undoneAt: string | null;
}

export interface VoiceResult {
  entry: VoiceEntry;
  /** A short reply for Siri to speak and the app to show. */
  say: string;
  problems: string[];
}

const MAX_TEXT = 4000;

// ---------------------------------------------------------------------------
// The card the sets belong to
// ---------------------------------------------------------------------------

async function cardFor(db: Db, userId: string, date: string, at: Date): Promise<{ card: Card; runId: string | null }> {
  if (date === localDate(at)) {
    const run = await ensureTodayRun(db, userId, at);
    return { card: run.output.card, runId: run.id };
  }
  const run = await getCurrentRun(db, userId, date);
  if (run) return { card: run.output.card, runId: run.id };
  return { card: computeMorning(await loadEngineInput(db, userId, date, at.toISOString())).card, runId: null };
}

/** Today's exercises first, then their substitutes: a generic name resolves to what he's doing. */
function preferredExercises(card: Card): string[] {
  return [...card.slots.map((s) => s.exercise.key), ...card.slots.flatMap((s) => (s.substitute ? [s.substitute.exercise.key] : []))];
}

interface Placement {
  slot: string;
  exercise: string;
  track: string;
  substituteFor: string | null;
  plannedWeight: number | null;
  plannedReps: number[];
  name: string;
}

/** Where a spoken exercise goes: its slot on today's card, the slot it substitutes, or an added slot. */
function place(card: Card, exercise: string, logged: { slot: string; exercise: string }[]): Placement | null {
  const def = EXERCISES[exercise];
  const main = card.slots.find((s) => s.exercise.key === exercise);
  if (main) return fromSlot(main, false);
  const sub = card.slots.find((s) => s.substitute?.exercise.key === exercise);
  if (sub) return fromSlot(sub, true);
  // Not on today's card: an added exercise, on its own progression track.
  let track = Object.entries(TRACKS).find(([, t]) => t.slot.exercise === exercise && !t.slot.percentOfMax)?.[0] ?? null;
  if (!track) {
    const mainTrack = Object.entries(TRACKS).find(([, t]) => EXERCISES[t.slot.exercise]?.substitute === exercise)?.[0];
    if (mainTrack) track = substituteTrack(exercise, mainTrack);
  }
  if (!track) return null;
  const used = new Set(logged.map((s) => s.slot));
  const existing = logged.find((s) => s.slot.startsWith("x") && s.exercise === exercise)?.slot;
  const slot = existing ?? Array.from({ length: 9 }, (_, i) => `x${i + 1}`).find((x) => !used.has(x));
  if (!slot) return null;
  return { slot, exercise, track, substituteFor: null, plannedWeight: null, plannedReps: [], name: def.name };
}

function fromSlot(s: CardSlot, useSub: boolean): Placement {
  if (useSub && s.substitute) {
    return {
      slot: s.slot,
      exercise: s.substitute.exercise.key,
      track: s.substitute.track,
      substituteFor: s.exercise.key,
      plannedWeight: s.substitute.weight,
      plannedReps: s.substitute.repTargets,
      name: s.substitute.exercise.name,
    };
  }
  return { slot: s.slot, exercise: s.exercise.key, track: s.track, substituteFor: null, plannedWeight: s.weight, plannedReps: s.repTargets, name: s.label };
}

// ---------------------------------------------------------------------------
// Logging
// ---------------------------------------------------------------------------

function loadText(exercise: string, kg: number | null): string {
  const eq = EXERCISES[exercise].equipment;
  if (eq === "none" || kg === null) return "BW";
  if (eq === "belt") return kg === 0 ? "BW" : `BW+${fmtKg(kg)}`;
  return `${fmtKg(kg)} kg`;
}

function checkinSummary(items: VoiceItem[]): string {
  const parts: string[] = [];
  for (const i of items) {
    if (i.kind === "weight") parts.push(`weight ${i.kg.toFixed(2).replace(/0$/, "")} kg${i.protocolOk ? "" : " (off-protocol)"}`);
    if (i.kind === "sleep") parts.push(`slept ${fmtDuration(i.minutes)}${i.bed ? ` (${i.bed}–${i.wake})` : ""}`);
    if (i.kind === "nap") parts.push(`nap ${fmtDuration(i.minutes)}`);
  }
  return parts.join(", ");
}

export async function logVoice(db: Db, userId: string, input: { text: string; source: VoiceSource; at: Date }): Promise<VoiceResult> {
  const text = input.text.trim().slice(0, MAX_TEXT);
  if (!text) throw new Error("Say something to log.");
  const at = input.at;
  const stamp = at.toISOString();
  // Before 04:00 it still belongs to the day before (late food, a late session).
  const date = logicalDate(at);
  const [{ card, runId }, foods] = await Promise.all([
    cardFor(db, userId, date, at),
    db.tx(async (q) => {
      await ensureStarterFoods(q, userId, stamp);
      return listFoods(q, userId);
    }),
  ]);
  const parsed = parseVoice(text, preferredExercises(card), foodNames(foods));
  const problems: string[] = [];
  const leftover = [...parsed.leftover];

  const result = await db.tx(async (q) => {
    const applied: AppliedItem[] = [];

    // Weight, sleep and naps go into the day's check-in row in one write.
    const checkin = parsed.items.filter((i) => i.kind === "weight" || i.kind === "sleep" || i.kind === "nap");
    if (checkin.length) {
      const previous = await currentWeighIn(q, userId, date);
      let next = {
        weight: previous?.weight ?? null,
        protocolOk: previous?.protocolOk ?? true,
        bedAt: previous?.bedAt ?? null,
        wakeAt: previous?.wakeAt ?? null,
        sleepMinutes: previous?.sleepMinutes ?? null,
        napMinutes: previous?.napMinutes ?? null,
      };
      for (const i of checkin) {
        if (i.kind === "weight") next = { ...next, weight: i.kg, protocolOk: i.protocolOk };
        if (i.kind === "sleep") {
          next = i.bed && i.wake
            ? { ...next, ...sleepInstants(date, i.bed, i.wake), sleepMinutes: null }
            : { ...next, bedAt: null, wakeAt: null, sleepMinutes: i.minutes };
        }
        // Naps add up: "another nap" is the usual case; corrections go through the check-in form.
        if (i.kind === "nap") next = { ...next, napMinutes: Math.min(600, (next.napMinutes ?? 0) + i.minutes) };
      }
      const rowId = await saveWeighIn(q, userId, { date, ...next }, stamp);
      applied.push({ kind: "checkin", summary: checkinSummary(checkin), date, rowId, previous });
    }

    for (const i of parsed.items) {
      if (i.kind !== "waist") continue;
      const prev = await currentMeasurement(q, userId, date, "waist");
      const rowId = await saveMeasurement(q, userId, { date, kind: "waist", valueCm: i.cm }, stamp);
      applied.push({ kind: "waist", summary: `waist ${i.cm} cm`, date, rowId, previousCm: prev?.valueCm ?? null });
    }

    const setItems = parsed.items.filter((i): i is Extract<VoiceItem, { kind: "sets" }> => i.kind === "sets");
    if (setItems.length) {
      const session = await startSession(q, userId, { date, sessionKey: card.session?.key ?? "free", runId }, stamp);
      const logged = (await sessionSets(q, userId, session.id)).map((s) => ({ slot: s.slot, exercise: s.exercise, setIndex: s.setIndex }));
      for (const item of setItems) {
        const p = place(card, item.exercise, logged);
        if (!p) {
          problems.push(`Couldn't place ${EXERCISES[item.exercise].name} in today's session.`);
          leftover.push(item.text);
          continue;
        }
        const needsWeight = EXERCISES[p.exercise].equipment !== "none";
        const weight = needsWeight ? (item.weight ?? p.plannedWeight) : null;
        if (needsWeight && weight === null) {
          problems.push(`${p.name}: say the weight too.`);
          leftover.push(item.text);
          continue;
        }
        const written: { sessionId: string; slot: string; setIndex: number; setId: string }[] = [];
        let next = Math.max(0, ...logged.filter((s) => s.slot === p.slot).map((s) => s.setIndex)) + 1;
        for (const reps of item.reps) {
          if (next > 20) break;
          const setId = await logSet(
            q,
            userId,
            session,
            {
              slot: p.slot,
              exercise: p.exercise,
              track: p.track,
              substituteFor: p.substituteFor,
              setIndex: next,
              weight,
              reps,
              plannedWeight: p.plannedWeight,
              plannedReps: p.plannedReps[next - 1] ?? null,
            },
            stamp,
          );
          written.push({ sessionId: session.id, slot: p.slot, setIndex: next, setId });
          logged.push({ slot: p.slot, exercise: p.exercise, setIndex: next });
          next++;
        }
        const first = written[0]?.setIndex;
        const last = written.at(-1)?.setIndex;
        const setLabel = first === last ? `set ${first}` : `sets ${first}–${last}`;
        const fromCard = item.weight === null && needsWeight ? " (card weight)" : "";
        applied.push({
          kind: "sets",
          summary: `${p.name} ${loadText(p.exercise, weight)}${fromCard} × ${item.reps.join(", ")} · ${setLabel}`,
          sets: written,
        });
      }
    }

    // The entry's id is made first so its food rows can point back to it (undo).
    const [{ id: entryId }] = await q.query<{ id: string }>(`select gen_random_uuid() as id`);
    const foodItems = parsed.items.filter((i): i is FoodSaid => i.kind === "food");
    if (foodItems.length) {
      const entries = await addEntries(
        q,
        userId,
        date,
        foodItems.map((i) => ({ meal: i.meal, said: i.text || i.name, name: i.name, qty: i.qty, unit: i.unit, raw: i.raw })),
        foods,
        stamp,
        entryId,
      );
      await syncDayTotals(q, userId, date, stamp);
      applied.push({ kind: "food", summary: foodSummary(entries), date, entryIds: entries.map((e) => e.id) });
    }

    const status: VoiceStatus = leftover.length ? "pending" : "done";
    const rows = await q.query<EntryRow>(
      `insert into voice_entries (id, user_id, date, said_at, source, text, items, leftover, status)
       values ($9::uuid, $1, $2::date, $3::timestamptz, $4, $5, $6::jsonb, $7, $8) returning ${ENTRY_COLS}`,
      [userId, date, stamp, input.source, text, JSON.stringify(applied), leftover.join("\n"), status, entryId],
    );
    return toEntry(rows[0]);
  });

  // A check-in, food (the day's totals are an input) or a past day's sets change the coach's inputs; today's sets feed tomorrow.
  if (result.items.some((i) => i.kind !== "sets") || date < localDate(at)) {
    await refreshCoach(db, userId, date === localDate(at) ? "checkin" : "edit", at);
  }
  return { entry: result, say: reply(result, problems), problems };
}

const MEAL_NAME = { breakfast: "Breakfast", lunch: "Lunch", dinner: "Dinner", snack: "Snack", "": "" } as const;

/** "Lunch: 2 roti, dal, 150 g paneer · 512 kcal, 38 P (chicken biryani waits for an estimate)". */
export function foodSummary(entries: FoodEntry[]): string {
  const meals = [...new Set(entries.map((e) => e.meal).filter(Boolean))];
  const meal = meals.length === 1 ? `${MEAL_NAME[meals[0]]}: ` : "";
  const list = entries.map((e) => [amountText(e), e.name].filter(Boolean).join(" ")).join(", ");
  const t = totalsOf(entries);
  const pending = entries.filter((e) => e.status === "pending").map((e) => e.name);
  const nums = t.priced ? ` · ${Math.round(t.kcal)} kcal, ${Math.round(t.protein)} P` : "";
  const wait = pending.length ? ` (${pending.join(", ")} ${pending.length === 1 ? "waits" : "wait"} for an estimate)` : "";
  return `${meal}${list}${nums}${wait}`;
}

function reply(entry: VoiceEntry, problems: string[]): string {
  const parts: string[] = [];
  if (entry.items.length) parts.push(`Logged ${entry.items.map((i) => i.summary).join("; ")}.`);
  if (problems.length) parts.push(problems.join(" "));
  if (entry.leftover) parts.push("The rest is saved for tonight.");
  return parts.join(" ") || "Saved.";
}

// ---------------------------------------------------------------------------
// Reading and undo
// ---------------------------------------------------------------------------

interface EntryRow {
  id: string; date: string; said_at: string; source: VoiceSource; text: string; items: AppliedItem[];
  leftover: string; status: VoiceStatus; undone_at: string | null;
}

const ENTRY_COLS = "id, date, said_at, source, text, items, leftover, status, undone_at";

const toEntry = (r: EntryRow): VoiceEntry => ({
  id: r.id,
  date: r.date,
  saidAt: r.said_at,
  source: r.source,
  text: r.text,
  items: r.items,
  leftover: r.leftover,
  status: r.status,
  undoneAt: r.undone_at,
});

export async function listVoiceEntries(q: Queryable, userId: string, limit = 30): Promise<VoiceEntry[]> {
  const rows = await q.query<EntryRow>(
    `select ${ENTRY_COLS} from voice_entries where user_id = $1 order by said_at desc limit $2::int`,
    [userId, limit],
  );
  return rows.map(toEntry);
}

/**
 * Undo an entry: each write it made is reverted if nothing has replaced it since
 * (an edit made by hand afterwards wins). The entry stays, marked undone.
 */
const sameCheckin = (a: WeighIn, b: WeighIn) =>
  a.weight === b.weight && a.protocolOk === b.protocolOk && a.bedAt === b.bedAt && a.wakeAt === b.wakeAt &&
  (a.sleepMinutes ?? null) === (b.sleepMinutes ?? null) && (a.napMinutes ?? null) === (b.napMinutes ?? null);

export async function undoVoiceEntry(db: Db, userId: string, id: string, at: Date): Promise<string | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return "That entry wasn't found.";
  const stamp = at.toISOString();
  const outcome = await db.tx(async (q) => {
    const rows = await q.query<EntryRow>(`select ${ENTRY_COLS} from voice_entries where user_id = $1 and id = $2::uuid`, [userId, id]);
    const entry = rows[0] ? toEntry(rows[0]) : null;
    if (!entry) return { error: "That entry wasn't found." };
    if (entry.status === "undone") return { error: "Already undone." };
    let kept = 0;
    const foodDays = new Set<string>();
    for (const item of [...entry.items].reverse()) {
      if (item.kind === "food") {
        for (const d of await removeVoiceFood(q, userId, entry.id, stamp)) foodDays.add(d);
        foodDays.add(item.date);
      } else if (item.kind === "sets") {
        for (const s of item.sets) {
          const live = await q.query(`select 1 from set_logs where id = $1::uuid and superseded_at is null`, [s.setId]);
          if (live.length) await removeSet(q, userId, s.sessionId, s.slot, s.setIndex, stamp);
          else kept++;
        }
      } else if (item.kind === "checkin") {
        // Compared by value, not row id: undoing a later entry writes a new row with
        // the values this entry left, and that must still count as this entry's.
        const [current, wrote] = await Promise.all([currentWeighIn(q, userId, item.date), weighInById(q, userId, item.rowId)]);
        if (current && wrote && sameCheckin(current, wrote)) await restoreWeighIn(q, userId, item.date, item.previous, stamp);
        else kept++;
      } else {
        const [current, wrote] = await Promise.all([currentMeasurement(q, userId, item.date, "waist"), item.rowId ? measurementById(q, userId, item.rowId) : null]);
        if (current && wrote !== null && current.valueCm === wrote) await saveMeasurement(q, userId, { date: item.date, kind: "waist", valueCm: item.previousCm }, stamp);
        else kept++;
      }
    }
    for (const d of foodDays) await syncDayTotals(q, userId, d, stamp);
    await q.query(`update voice_entries set status = 'undone', undone_at = $3::timestamptz where user_id = $1 and id = $2::uuid`, [userId, id, stamp]);
    return { error: null, kept, date: entry.date };
  });
  if (outcome.error) return outcome.error;
  await refreshCoach(db, userId, "edit", at);
  return outcome.kept ? `Undone, except ${outcome.kept} change${outcome.kept === 1 ? "" : "s"} made since (by hand or a later entry).` : null;
}
