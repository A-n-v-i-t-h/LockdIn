import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { aiAuthorised, aiUserId } from "@/lib/ai/auth";
import { refreshCoach } from "@/lib/fitness/agent";
import { actFood, foodContext, FoodActError } from "@/lib/food/estimate";
import { now } from "@/lib/time";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** The nightly food estimate reads: its brief, his food list, the foods waiting. */
export async function GET(req: Request) {
  if (!aiAuthorised(req)) return Response.json({ error: "Unauthorised" }, { status: 401 });
  const db = await getDb();
  const userId = await aiUserId(db);
  if (!userId) return Response.json({ error: "AI_COACH_EMAIL doesn't match an account." }, { status: 500 });
  return Response.json(await foodContext(db, userId, now()), { headers: { "cache-control": "no-store" } });
}

/** Its reply: new foods (marked estimated) and what each waiting entry is. */
export async function POST(req: Request) {
  if (!aiAuthorised(req)) return Response.json({ error: "Unauthorised" }, { status: 401 });
  const text = await req.text();
  if (text.length > 100_000) return Response.json({ error: "Body too large." }, { status: 413 });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return Response.json({ error: "Body must be JSON." }, { status: 400 });
  }
  const db = await getDb();
  const userId = await aiUserId(db);
  if (!userId) return Response.json({ error: "AI_COACH_EMAIL doesn't match an account." }, { status: 500 });
  try {
    const at = now();
    const result = await actFood(db, userId, body, at);
    // Re-priced days are coach inputs (yesterday's totals feed today's note).
    if (result.priced || result.notFood) await refreshCoach(db, userId, "edit", at);
    revalidatePath("/", "layout");
    return Response.json(result);
  } catch (e) {
    if (e instanceof FoodActError) return Response.json({ error: e.message }, { status: 400 });
    console.error("ai food failed", e);
    return Response.json({ error: "Failed to apply." }, { status: 500 });
  }
}
