import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { logVoice } from "@/lib/voice/apply";
import { tokenUser } from "@/lib/voice/tokens";
import { now } from "@/lib/time";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * The iOS Shortcut posts what he said: `Authorization: Bearer lk_…`, body JSON
 * `{ "text": "…" }` (or plain text). The reply's `say` is what Siri speaks back.
 */
export async function POST(req: Request) {
  const at = now();
  const db = await getDb();
  const userId = await tokenUser(db, req.headers.get("authorization"), at.toISOString());
  if (!userId) return Response.json({ error: "Unauthorised", say: "That token isn't valid. Make a new one in Settings." }, { status: 401 });
  const raw = await req.text();
  if (raw.length > 8000) return Response.json({ error: "Too long.", say: "That was too long. Split it up." }, { status: 413 });
  let text = raw;
  if ((req.headers.get("content-type") ?? "").includes("json")) {
    try {
      const body = JSON.parse(raw) as { text?: unknown };
      text = typeof body.text === "string" ? body.text : "";
    } catch {
      return Response.json({ error: "Body must be JSON.", say: "Something went wrong sending that." }, { status: 400 });
    }
  }
  if (!text.trim()) return Response.json({ error: "Empty.", say: "I didn't hear anything." }, { status: 400 });
  try {
    const result = await logVoice(db, userId, { text, source: "shortcut", at });
    revalidatePath("/", "layout");
    return Response.json({
      say: result.say,
      logged: result.entry.items.map((i) => i.summary),
      leftover: result.entry.leftover,
      problems: result.problems,
    });
  } catch (e) {
    console.error("voice log failed", e);
    return Response.json({ error: "Failed.", say: "Couldn't save that. Try the app." }, { status: 500 });
  }
}
