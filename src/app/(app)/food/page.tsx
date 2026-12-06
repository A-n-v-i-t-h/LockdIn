import type { Metadata } from "next";
import Link from "next/link";
import { requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { loadTargets } from "@/lib/fitness/repo";
import { targetOn } from "@/lib/fitness/nutrition";
import { amountText } from "@/lib/food/library";
import { currentEntries, ensureStarterFoods, listFoods, totalsOf, type FoodEntry } from "@/lib/food/repo";
import { addDays, fmtShort, logicalDate, now } from "@/lib/time";
import { fmtInt } from "@/lib/format";
import { confirmFoodAction, removeFoodEntryAction } from "@/app/actions/food";
import { Header } from "@/components/Header";
import { VoiceBox } from "@/components/VoiceBox";

export const metadata: Metadata = { title: "Food" };
export const dynamic = "force-dynamic";

const MEALS: { key: FoodEntry["meal"]; label: string }[] = [
  { key: "breakfast", label: "Breakfast" },
  { key: "lunch", label: "Lunch" },
  { key: "snack", label: "Snacks" },
  { key: "dinner", label: "Dinner" },
  { key: "", label: "Other" },
];

const NOTES: Record<string, string> = {
  confirmed: "Marked as checked.",
};

export default async function FoodPage({ searchParams }: { searchParams: Promise<{ date?: string; saved?: string }> }) {
  const user = await requireUser();
  const db = await getDb();
  const at = now();
  const day = logicalDate(at);
  const { date: asked, saved } = await searchParams;
  const date = asked && asked <= day && asked >= addDays(day, -30) ? asked : day;
  await db.tx((q) => ensureStarterFoods(q, user.id, at.toISOString()));
  const [entries, targets, foods] = await Promise.all([currentEntries(db, user.id, { date }), loadTargets(db, user.id), listFoods(db, user.id)]);
  const live = entries.filter((e) => e.status !== "rejected");
  const t = totalsOf(live);
  const target = targetOn(targets, date);
  const toCheck = foods.filter((f) => f.source === "estimated");
  const yesterday = addDays(day, -1);

  const stat = (label: string, value: number, of: number, unit: string) => (
    <div>
      <span className="lbl">{label}</span>
      <b>{label === "Kcal" ? fmtInt(value) : Math.round(value)}</b>
      <span className="sm t2">
        of {label === "Kcal" ? fmtInt(of) : Math.round(of)}
        {unit}
      </span>
    </div>
  );

  return (
    <main id="main" className="scr">
      <Header chip={fmtShort(date)} />
      <div className="hd">
        <div className="eyebrow">Say what you ate</div>
        <h1 className="h1">Food</h1>
      </div>
      <nav className="seg" aria-label="Which day">
        <Link href="/food" aria-current={date === day ? "page" : undefined}>
          {fmtShort(day)}
        </Link>
        <Link href={`/food?date=${yesterday}`} aria-current={date === yesterday ? "page" : undefined}>
          {fmtShort(yesterday)}
        </Link>
      </nav>
      {date === day ? <VoiceBox compact placeholder="Lunch 2 roti, a katori of dal and 150 g paneer" /> : null}
      {saved && NOTES[saved] ? (
        <p className="why" role="status">
          {NOTES[saved]}
        </p>
      ) : null}

      <section className="card" aria-label="Day totals">
        <div className="row">
          <span className="lbl">{date === day ? "So far today" : fmtShort(date)}</span>
          {t.pending ? <span className="chip warn">{t.pending} waiting</span> : live.length ? <span className="chip good">All counted</span> : null}
        </div>
        <div className="st-grid four">
          {stat("Kcal", t.kcal, target.kcal, "")}
          {stat("P", t.protein, target.protein, " g")}
          {stat("C", t.carbs, target.carbs, " g")}
          {stat("F", t.fat, target.fat, " g")}
        </div>
        {t.pending ? (
          <p className="sm t3">
            {t.pending === 1 ? "One food isn't" : `${t.pending} foods aren't`} in your list yet. Tonight&apos;s estimate (04:30) adds{" "}
            {t.pending === 1 ? "it" : "them"} and the totals follow.
          </p>
        ) : null}
      </section>

      {live.length === 0 ? (
        <p className="empty">Nothing logged for {fmtShort(date)}. Try “breakfast 3 eggs and a glass of milk”.</p>
      ) : (
        MEALS.map(({ key, label }) => {
          const list = live.filter((e) => e.meal === key);
          if (!list.length) return null;
          const mt = totalsOf(list);
          return (
            <section key={key || "other"} className="card" aria-label={label}>
              <div className="row">
                <span className="lbl">{label}</span>
                <span className="sm t2">
                  {fmtInt(mt.kcal)} kcal · {Math.round(mt.protein)} P
                </span>
              </div>
              <ul className="food-list">
                {list.map((e) => (
                  <li key={e.id}>
                    <div className="grow">
                      <span>
                        {[amountText(e), e.name].filter(Boolean).join(" ")}
                        {e.status === "pending" ? <span className="chip warn small-chip">Waiting</span> : null}
                      </span>
                      <span className="sm t3">
                        {e.status === "priced"
                          ? `${e.grams} g · ${fmtInt(e.kcal)} kcal · ${e.protein} P · ${e.carbs} C · ${e.fat} F`
                          : "Not in your list yet"}
                      </span>
                    </div>
                    <form action={removeFoodEntryAction}>
                      <input type="hidden" name="id" value={e.id} />
                      <button type="submit" className="btn ghost small">
                        Remove<span className="sr-only"> {e.name}</span>
                      </button>
                    </form>
                  </li>
                ))}
              </ul>
            </section>
          );
        })
      )}

      {toCheck.length ? (
        <section className="card warn-edge" aria-labelledby="check-h">
          <div className="row">
            <span id="check-h" className="lbl">
              Estimates to check
            </span>
            <span className="chip warn">{toCheck.length}</span>
          </div>
          <p className="sm t3">Numbers worked out for you, not from a label. Check each once; after that it&apos;s yours.</p>
          <ul className="food-list">
            {toCheck.map((f) => {
              const g = f.portions[f.defaultUnit];
              const k = (x: number) => Math.round((x * g) / 10) / 10;
              return (
                <li key={f.id}>
                  <div className="grow">
                    <Link href={`/food/list/${f.id}`} className="link">
                      {f.name}
                    </Link>
                    <span className="sm t3">
                      1 {f.defaultUnit} ({g} g): {fmtInt(k(f.kcal))} kcal · {k(f.protein)} P · {k(f.carbs)} C · {k(f.fat)} F
                    </span>
                    {f.note ? <span className="sm t3">{f.note}</span> : null}
                  </div>
                  <form action={confirmFoodAction}>
                    <input type="hidden" name="id" value={f.id} />
                    <button type="submit" className="btn ghost small">
                      Looks right<span className="sr-only"> for {f.name}</span>
                    </button>
                  </form>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <div className="btn-row">
        <Link href="/food/list" className="btn ghost">
          Your food list
        </Link>
        <Link href={date === day ? "/tonight" : `/tonight?date=${date}`} className="btn ghost">
          Type totals
        </Link>
      </div>
    </main>
  );
}
