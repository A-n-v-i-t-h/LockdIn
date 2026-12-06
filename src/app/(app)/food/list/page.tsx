import type { Metadata } from "next";
import Link from "next/link";
import { requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { ensureStarterFoods, listFoods } from "@/lib/food/repo";
import { fmtInt } from "@/lib/format";
import { now } from "@/lib/time";
import { Header } from "@/components/Header";

export const metadata: Metadata = { title: "Food list" };
export const dynamic = "force-dynamic";

const NOTES: Record<string, string> = {
  food: "Saved. Foods logged with it in the last 30 days are re-counted.",
  confirmed: "Marked as checked.",
  deleted: "Removed from the list. Foods already logged keep their numbers.",
};

export default async function FoodListPage({ searchParams }: { searchParams: Promise<{ saved?: string }> }) {
  const user = await requireUser();
  const db = await getDb();
  const { saved } = await searchParams;
  await db.tx((q) => ensureStarterFoods(q, user.id, now().toISOString()));
  const foods = await listFoods(db, user.id);

  return (
    <main id="main" className="scr">
      <Header chip="Food" />
      <div className="hd">
        <div className="eyebrow">What the app knows</div>
        <h1 className="h1">Food list</h1>
        <p className="sub">Say any of these names and they&apos;re counted at once. New foods are estimated at 04:30 and land here for you to check.</p>
      </div>
      {saved && NOTES[saved] ? (
        <p className="why" role="status">
          {NOTES[saved]}
        </p>
      ) : null}
      <Link href="/food/list/new" className="btn">
        Add a food
      </Link>
      <section className="card" aria-label="Foods">
        <ul className="food-list">
          {foods.map((f) => {
            const g = f.portions[f.defaultUnit];
            const k = (x: number) => Math.round((x * g) / 10) / 10;
            return (
              <li key={f.id}>
                <div className="grow">
                  <span>
                    <Link href={`/food/list/${f.id}`} className="link">
                      {f.name}
                    </Link>
                    {f.source === "estimated" ? <span className="chip warn small-chip">Check</span> : null}
                  </span>
                  <span className="sm t3">
                    1 {f.defaultUnit} ({g} g): {fmtInt(k(f.kcal))} kcal · {k(f.protein)} P · {k(f.carbs)} C · {k(f.fat)} F
                  </span>
                  {f.aliases.length ? <span className="sm t3">Also: {f.aliases.join(", ")}</span> : null}
                </div>
              </li>
            );
          })}
        </ul>
      </section>
      <Link href="/food" className="btn ghost">
        Back to today
      </Link>
    </main>
  );
}
