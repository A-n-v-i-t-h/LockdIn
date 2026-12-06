"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { getCurrentUser, requireUser } from "@/lib/auth/session";
import { refreshCoach } from "@/lib/fitness/agent";
import { foodKey, parsePortions, type FoodDef } from "@/lib/food/library";
import { deleteFood, foodById, FoodInputError, removeEntry, saveFood, syncDayTotals } from "@/lib/food/repo";
import { addDays, localDate, logicalDate, now } from "@/lib/time";

function str(form: FormData, key: string): string {
  const v = form.get(key);
  return typeof v === "string" ? v.trim() : "";
}

function num(form: FormData, key: string): number {
  const s = str(form, key).replace(",", ".");
  return s ? Number(s) : NaN;
}

export interface FoodFormState {
  error?: string;
}

export async function saveFoodAction(_: FoodFormState | undefined, form: FormData): Promise<FoodFormState> {
  const user = await getCurrentUser();
  if (!user) return { error: "Signed out. Sign in again." };
  const portions = parsePortions(str(form, "portions"));
  if (typeof portions === "string") return { error: portions };
  const defaultUnit = foodKey(str(form, "defaultUnit"));
  const rawText = str(form, "rawFactor");
  const def: FoodDef = {
    name: str(form, "name"),
    aliases: str(form, "aliases").split(",").map((a) => a.trim()).filter(Boolean),
    kcal: num(form, "kcal"),
    protein: num(form, "protein"),
    carbs: num(form, "carbs"),
    fat: num(form, "fat"),
    portions,
    defaultUnit,
    rawFactor: rawText ? Number(rawText.replace(",", ".")) : null,
    // Saving it by hand means he has checked it.
    source: "mine",
    note: str(form, "note"),
  };
  for (const [k, v] of Object.entries({ calories: def.kcal, protein: def.protein, carbs: def.carbs, fat: def.fat })) {
    if (Number.isNaN(v)) return { error: `Enter ${k} per 100 g.` };
  }
  const id = str(form, "id") || null;
  const at = now();
  const db = await getDb();
  try {
    await db.tx((q) => saveFood(q, user.id, { ...def, id }, at.toISOString(), "user", addDays(localDate(at), -30)));
  } catch (e) {
    if (e instanceof FoodInputError) return { error: e.message };
    throw e;
  }
  // Re-priced past days change the coach's inputs.
  if (id) await refreshCoach(db, user.id, "edit", at);
  revalidatePath("/", "layout");
  redirect("/food/list?saved=food");
}

/** "Looks right": an estimated food becomes his, numbers unchanged. */
export async function confirmFoodAction(form: FormData): Promise<void> {
  const user = await requireUser();
  const db = await getDb();
  const food = await foodById(db, user.id, str(form, "id"));
  if (food) {
    await db.query(`update foods set source = 'mine', author = 'user', updated_at = $3::timestamptz where user_id = $1 and id = $2::uuid`, [
      user.id,
      food.id,
      now().toISOString(),
    ]);
  }
  revalidatePath("/", "layout");
  redirect(str(form, "back") === "list" ? "/food/list?saved=confirmed" : "/food?saved=confirmed");
}

export async function deleteFoodAction(form: FormData): Promise<void> {
  const user = await requireUser();
  await deleteFood(await getDb(), user.id, str(form, "id"), now().toISOString());
  revalidatePath("/", "layout");
  redirect("/food/list?saved=deleted");
}

export async function removeFoodEntryAction(form: FormData): Promise<void> {
  const user = await requireUser();
  const at = now();
  const stamp = at.toISOString();
  const db = await getDb();
  const date = await db.tx(async (q) => {
    const d = await removeEntry(q, user.id, str(form, "id"), stamp);
    if (d) await syncDayTotals(q, user.id, d, stamp);
    return d;
  });
  if (date) await refreshCoach(db, user.id, date < localDate(at) ? "edit" : "checkin", at);
  revalidatePath("/", "layout");
  redirect(date && date !== logicalDate(at) ? `/food?date=${date}` : "/food");
}
