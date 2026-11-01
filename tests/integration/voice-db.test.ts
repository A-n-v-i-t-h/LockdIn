import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, type Db } from "@/lib/db";
import { createUser, type User } from "@/lib/auth/users";
import { getCurrentRun, loadWeighIns, saveNutrition, saveWeighIn, getSession, sessionSets } from "@/lib/fitness/repo";
import { replayHistory, runCoach } from "@/lib/fitness/agent";
import { listVoiceEntries, logVoice, undoVoiceEntry } from "@/lib/voice/apply";
import { createToken, listTokens, revokeToken, tokenUser } from "@/lib/voice/tokens";
import { toInstant } from "@/lib/time";

let db: Db;
let user: User;
const at = (date: string, hhmm: string) => toInstant(date, hhmm);

// Tuesday 20 Oct 2026, week 7: a six-day week, Pull A.
const DAY = "2026-10-20";

beforeAll(async () => {
  db = await openDb();
  user = await createUser(db, { email: "voice@example.com", password: "plate-rack-bench-9", displayName: "Voice" });
  // Yesterday's food, so the readiness gate has both inputs.
  await saveNutrition(db, user.id, { date: "2026-10-19", kcal: 2650, protein: 120, carbs: 385, fat: 70 }, at("2026-10-19", "23:00").toISOString());
});

afterAll(async () => {
  await db?.close();
});

describe("voice logging", () => {
  it("logs weight and a sleep length into the check-in, and the coach sees them", async () => {
    const r = await logVoice(db, user.id, { text: "Weight 62.4. Slept 5 hours.", source: "app", at: at(DAY, "08:10") });
    expect(r.entry).toMatchObject({ date: DAY, status: "done", leftover: "" });
    expect(r.say).toBe("Logged weight 62.4 kg, slept 5 h.");
    const w = (await loadWeighIns(db, user.id)).find((x) => x.date === DAY);
    expect(w).toMatchObject({ weight: 62.4, protocolOk: true, bedAt: null, wakeAt: null, sleepMinutes: 300 });
    const run = await getCurrentRun(db, user.id, DAY);
    expect(run?.output.morning).toMatchObject({ weight: 62.4, sleepMinutes: 300 });
    expect(run?.output.gate.status).toBe("closed");
    expect(run?.rulesVersion).toBe("v2");
  });

  it("adds an evening nap to the same day, and the gate counts it (v2)", async () => {
    const r = await logVoice(db, user.id, { text: "napped for 2 hours", source: "shortcut", at: at(DAY, "17:30") });
    expect(r.entry.items[0].summary).toBe("nap 2 h");
    const w = (await loadWeighIns(db, user.id)).find((x) => x.date === DAY);
    expect(w).toMatchObject({ weight: 62.4, sleepMinutes: 300, napMinutes: 120 });
    const run = await getCurrentRun(db, user.id, DAY);
    expect(run?.output.morning.sleepMinutes).toBe(420);
    expect(run?.output.gate).toMatchObject({ status: "open", napMinutes: 120 });
    expect(run?.output.gate.reasons[0]).toContain("+ 2 h nap");
  });

  it("logs sets into today's card slot, numbering on from what is logged", async () => {
    const run = await getCurrentRun(db, user.id, DAY);
    const card = run!.output.card;
    expect(card.session?.key).toBe("pull_a");
    const pull = card.slots.find((s) => s.exercise.key === "pullup")!;
    const r1 = await logVoice(db, user.id, { text: "pull ups plus 5 for 8, 8", source: "app", at: at(DAY, "19:10") });
    const r2 = await logVoice(db, user.id, { text: "pullups plus 5 for 7", source: "app", at: at(DAY, "19:15") });
    expect(r1.entry.items[0].summary).toMatch(/BW\+5 × 8, 8 · sets 1–2$/);
    expect(r2.entry.items[0].summary).toMatch(/BW\+5 × 7 · set 3$/);
    const session = await getSession(db, user.id, DAY);
    expect(session?.sessionKey).toBe("pull_a");
    const logged = await sessionSets(db, user.id, session!.id);
    expect(logged.map((s) => [s.slot, s.setIndex, s.exercise, s.track, s.weight, s.reps])).toEqual([
      [pull.slot, 1, "pullup", pull.track, 5, 8],
      [pull.slot, 2, "pullup", pull.track, 5, 8],
      [pull.slot, 3, "pullup", pull.track, 5, 7],
    ]);
  });

  it("puts an exercise that isn't on today's card in an added slot", async () => {
    const r = await logVoice(db, user.id, { text: "leg press 100 for 12", source: "app", at: at(DAY, "19:40") });
    expect(r.problems).toEqual([]);
    const session = await getSession(db, user.id, DAY);
    const extra = (await sessionSets(db, user.id, session!.id)).filter((s) => s.exercise === "leg_press");
    expect(extra).toMatchObject([{ slot: "x1", setIndex: 1, track: "leg_press", weight: 100, reps: 12 }]);
  });

  it("keeps what it can't read for the night, word for word", async () => {
    const r = await logVoice(db, user.id, { text: "Bench is not today. Ate 150 g chicken and 200 g rice", source: "app", at: at(DAY, "21:00") });
    expect(r.entry.status).toBe("pending");
    expect(r.entry.leftover).toContain("150 g chicken, 200 g rice");
    expect(r.say).toContain("saved for tonight");
  });

  it("dates entries before 04:00 to the day before", async () => {
    const r = await logVoice(db, user.id, { text: "ate 2 rotis", source: "app", at: at("2026-10-21", "02:30") });
    expect(r.entry.date).toBe(DAY);
  });

  it("undoes an entry, restoring what it replaced, unless it was edited by hand since", async () => {
    const entries = await listVoiceEntries(db, user.id);
    const nap = entries.find((e) => e.text === "napped for 2 hours")!;
    expect(await undoVoiceEntry(db, user.id, nap.id, at(DAY, "21:30"))).toBeNull();
    let w = (await loadWeighIns(db, user.id)).find((x) => x.date === DAY);
    expect(w).toMatchObject({ weight: 62.4, sleepMinutes: 300 });
    expect(w?.napMinutes).toBeUndefined();
    expect(await undoVoiceEntry(db, user.id, nap.id, at(DAY, "21:31"))).toBe("Already undone.");

    // The morning entry was overwritten by hand: its undo leaves the hand edit alone.
    await saveWeighIn(db, user.id, { date: DAY, weight: 62.5, protocolOk: true, bedAt: null, wakeAt: null, sleepMinutes: 300 }, at(DAY, "21:40").toISOString());
    const morning = entries.find((e) => e.text.startsWith("Weight 62.4"))!;
    expect(await undoVoiceEntry(db, user.id, morning.id, at(DAY, "21:45"))).toMatch(/except 1 change/);
    w = (await loadWeighIns(db, user.id)).find((x) => x.date === DAY);
    expect(w?.weight).toBe(62.5);

    const sets = entries.find((e) => e.text === "pull ups plus 5 for 8, 8")!;
    expect(await undoVoiceEntry(db, user.id, sets.id, at(DAY, "21:50"))).toBeNull();
    const session = await getSession(db, user.id, DAY);
    expect((await sessionSets(db, user.id, session!.id)).filter((s) => s.exercise === "pullup").map((s) => s.setIndex)).toEqual([3]);
  });

  it("undoes several entries on one day, newest first, back to nothing", async () => {
    const day = "2026-10-22";
    const say = (text: string, hhmm: string) => logVoice(db, user.id, { text, source: "app", at: at(day, hhmm) });
    const a = await say("Weight 61.8. Slept 5 hours, napped 40 minutes. Waist 75.5", "08:00");
    const b = await say("Weight 61.9. Slept from 1 to 6:30. Waist 75", "08:05");
    const c = await say("napped for an hour", "17:00");
    // Out of order: the later nap is still there, so the 08:05 entry leaves the check-in alone (its waist is still its own).
    expect(await undoVoiceEntry(db, user.id, b.entry.id, at(day, "18:00"))).toMatch(/except 1 change made since/);
    expect(await undoVoiceEntry(db, user.id, c.entry.id, at(day, "18:01"))).toBeNull();
    expect((await loadWeighIns(db, user.id)).find((x) => x.date === day)).toMatchObject({ weight: 61.9, napMinutes: 40 });
    expect(await undoVoiceEntry(db, user.id, a.entry.id, at(day, "18:02"))).toMatch(/except 1 change/);

    // Newest first, as he would tap them, on a clean day.
    const day2 = "2026-10-23";
    const say2 = (text: string, hhmm: string) => logVoice(db, user.id, { text, source: "app", at: at(day2, hhmm) });
    const d = await say2("Weight 61.8. Slept 5 hours, napped 40 minutes", "19:00");
    const e = await say2("Weight 61.9. Slept from 1 to 6:30", "19:05");
    const f = await say2("napped for an hour", "19:10");
    for (const [x, hhmm] of [[f, "19:20"], [e, "19:21"], [d, "19:22"]] as const) {
      expect(await undoVoiceEntry(db, user.id, x.entry.id, at(day2, hhmm))).toBeNull();
    }
    expect((await loadWeighIns(db, user.id)).find((x) => x.date === day2)).toBeUndefined();
  });

  it("replays every stored run with zero drift", async () => {
    await runCoach(db, user.id, { trigger: "cron", at: at("2026-10-21", "07:10") });
    const replay = await replayHistory(db, user.id);
    expect(replay.checked).toBeGreaterThan(0);
    expect(replay.divergences).toEqual([]);
  });
});

describe("shortcut tokens", () => {
  it("opens for the account that made it, until revoked", async () => {
    const { id, token } = await createToken(db, user.id, "iPhone", at(DAY, "09:00").toISOString());
    expect(token).toMatch(/^lk_[A-Za-z0-9_-]{40,}$/);
    expect(await tokenUser(db, `Bearer ${token}`, at(DAY, "09:01").toISOString())).toBe(user.id);
    expect(await tokenUser(db, `Bearer ${token}x`, at(DAY, "09:01").toISOString())).toBeNull();
    expect(await tokenUser(db, token, at(DAY, "09:01").toISOString())).toBeNull();
    expect((await listTokens(db, user.id))[0]).toMatchObject({ id, label: "iPhone", lastUsedAt: expect.any(String) });
    const stored = await db.query<{ token_hash: string }>("select token_hash from api_tokens where id = $1", [id]);
    expect(stored[0].token_hash).not.toContain(token.slice(3, 20));
    await revokeToken(db, user.id, id, at(DAY, "09:05").toISOString());
    expect(await tokenUser(db, `Bearer ${token}`, at(DAY, "09:06").toISOString())).toBeNull();
    expect(await listTokens(db, user.id)).toEqual([]);
  });
});
