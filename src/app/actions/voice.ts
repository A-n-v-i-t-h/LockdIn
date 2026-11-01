"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { getCurrentUser, requireUser } from "@/lib/auth/session";
import { logVoice, undoVoiceEntry } from "@/lib/voice/apply";
import { createToken, revokeToken } from "@/lib/voice/tokens";
import { now } from "@/lib/time";

export interface VoiceState {
  error?: string;
  say?: string;
  /** Changes on every save so the box can clear itself. */
  savedAt?: string;
}

export async function submitVoiceAction(_: VoiceState | undefined, form: FormData): Promise<VoiceState> {
  const user = await getCurrentUser();
  if (!user) return { error: "Signed out. Sign in again." };
  const text = String(form.get("text") ?? "").trim();
  if (!text) return { error: "Say or type something first." };
  if (text.length > 4000) return { error: "That's too long. Split it into a few entries." };
  try {
    const at = now();
    const result = await logVoice(await getDb(), user.id, { text, source: "app", at });
    revalidatePath("/", "layout");
    return { say: result.say, savedAt: at.toISOString() };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Couldn't save." };
  }
}

export async function undoVoiceAction(form: FormData): Promise<void> {
  const user = await requireUser();
  const message = await undoVoiceEntry(await getDb(), user.id, String(form.get("id") ?? ""), now());
  revalidatePath("/", "layout");
  redirect(message ? `/voice?note=${encodeURIComponent(message)}` : "/voice?saved=voiceundone");
}

export interface TokenState {
  error?: string;
  token?: string;
}

export async function createTokenAction(_: TokenState | undefined, form: FormData): Promise<TokenState> {
  const user = await getCurrentUser();
  if (!user) return { error: "Signed out. Sign in again." };
  const label = String(form.get("label") ?? "").trim() || "iPhone Shortcut";
  const { token } = await createToken(await getDb(), user.id, label, now().toISOString());
  revalidatePath("/settings");
  return { token };
}

export async function revokeTokenAction(form: FormData): Promise<void> {
  const user = await requireUser();
  await revokeToken(await getDb(), user.id, String(form.get("id") ?? ""), now().toISOString());
  revalidatePath("/settings");
  redirect("/settings?saved=token#voice");
}
