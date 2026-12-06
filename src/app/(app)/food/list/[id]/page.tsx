import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { foodById } from "@/lib/food/repo";
import { confirmFoodAction, deleteFoodAction } from "@/app/actions/food";
import { Header } from "@/components/Header";
import { FoodForm, type FoodFormValues } from "../FoodForm";

export const metadata: Metadata = { title: "Food" };
export const dynamic = "force-dynamic";

const EMPTY: FoodFormValues = {
  id: null, name: "", aliases: "", kcal: "", protein: "", carbs: "", fat: "", portions: "", defaultUnit: "", rawFactor: "", note: "",
};

export default async function FoodEditPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const food = id === "new" ? null : await foodById(await getDb(), user.id, id);
  if (id !== "new" && !food) notFound();

  const initial: FoodFormValues = food
    ? {
        id: food.id,
        name: food.name,
        aliases: food.aliases.join(", "),
        kcal: String(food.kcal),
        protein: String(food.protein),
        carbs: String(food.carbs),
        fat: String(food.fat),
        portions: Object.entries(food.portions).map(([u, g]) => `${u} ${g}`).join(", "),
        defaultUnit: food.defaultUnit,
        rawFactor: food.rawFactor === null ? "" : String(food.rawFactor),
        note: food.note,
      }
    : EMPTY;

  return (
    <main id="main" className="scr">
      <Header chip="Food" />
      <div className="hd">
        <div className="eyebrow">{food ? (food.source === "estimated" ? "Estimated · check it" : "Your food") : "New food"}</div>
        <h1 className="h1">{food ? food.name : "Add a food"}</h1>
        {food ? <p className="sub">Saving re-counts the times you logged it in the last 30 days.</p> : null}
      </div>
      <FoodForm key={food?.id ?? "new"} initial={initial} />
      {food?.source === "estimated" ? (
        <form action={confirmFoodAction}>
          <input type="hidden" name="id" value={food.id} />
          <input type="hidden" name="back" value="list" />
          <button type="submit" className="btn ghost">
            Looks right as it is
          </button>
        </form>
      ) : null}
      {food ? (
        <details className="more">
          <summary>Remove this food</summary>
          <form action={deleteFoodAction} style={{ marginTop: 8 }}>
            <input type="hidden" name="id" value={food.id} />
            <p className="sm t3">Foods already logged keep their numbers. Saying its name again will wait for an estimate.</p>
            <button type="submit" className="btn warn">
              Remove {food.name}
            </button>
          </form>
        </details>
      ) : null}
      <Link href="/food/list" className="btn ghost">
        Back to the list
      </Link>
    </main>
  );
}
