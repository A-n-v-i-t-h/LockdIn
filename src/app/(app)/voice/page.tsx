import type { Metadata } from "next";
import Link from "next/link";
import { requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { listVoiceEntries, type VoiceEntry } from "@/lib/voice/apply";
import { fmtShort, localDate, localTime } from "@/lib/time";
import { undoVoiceAction } from "@/app/actions/voice";
import { Header } from "@/components/Header";
import { VoiceBox } from "@/components/VoiceBox";

export const metadata: Metadata = { title: "Voice log" };
export const dynamic = "force-dynamic";

const STATUS: Record<VoiceEntry["status"], string> = {
  done: "Logged",
  pending: "Part waits for tonight",
  processed: "Done tonight",
  undone: "Undone",
};

export default async function VoicePage({ searchParams }: { searchParams: Promise<{ note?: string }> }) {
  const user = await requireUser();
  const { note } = await searchParams;
  const entries = await listVoiceEntries(await getDb(), user.id, 40);

  return (
    <main id="main" className="scr">
      <Header chip="Voice" />
      <div className="hd">
        <div className="eyebrow">Say it, it&apos;s logged</div>
        <h1 className="h1">Voice log</h1>
      </div>
      <VoiceBox />
      <p className="sm t3">
        Weight, sleep, naps, waist, sets and food are logged as soon as you say them; a food not in{" "}
        <Link href="/food/list" className="link">your list</Link> is estimated at 04:30. Tasks, habits and anything else are kept word for word. Siri works too: <Link href="/settings#voice" className="link">set up the Shortcut</Link>.
      </p>
      {note ? (
        <p className="why" role="status">
          {note}
        </p>
      ) : null}

      <div className="sec">What you said</div>
      {entries.length === 0 ? <p className="empty">Nothing yet. Try “weight 62.4, slept 6 hours”.</p> : null}
      <div className="stack">
        {entries.map((e) => (
          <section key={e.id} className={`card${e.status === "undone" ? "" : e.status === "pending" ? " warn-edge" : ""}`} aria-label={`Entry at ${localTime(new Date(e.saidAt))}`}>
            <div className="row">
              <span className="lbl">
                {e.date === localDate(new Date(e.saidAt)) ? "" : `${fmtShort(e.date)} · `}
                {fmtShort(localDate(new Date(e.saidAt)))} {localTime(new Date(e.saidAt))}
                {e.source === "shortcut" ? " · Siri" : ""}
              </span>
              <span className={`chip${e.status === "done" || e.status === "processed" ? " good" : e.status === "pending" ? " warn" : ""}`}>{STATUS[e.status]}</span>
            </div>
            <p className={e.status === "undone" ? "t3" : ""}>“{e.text}”</p>
            {e.items.length ? (
              <ul className="sm t2" style={{ margin: 0, paddingLeft: 18 }}>
                {e.items.map((i, n) => (
                  <li key={n} style={e.status === "undone" ? { textDecoration: "line-through" } : undefined}>
                    {i.summary}
                  </li>
                ))}
              </ul>
            ) : null}
            {e.leftover && e.status !== "undone" ? (
              <p className="sm t3">
                {e.status === "processed" ? "Handled tonight: " : "For tonight: "}
                {e.leftover.split("\n").join(" · ")}
              </p>
            ) : null}
            {e.status !== "undone" && e.items.length ? (
              <form action={undoVoiceAction}>
                <input type="hidden" name="id" value={e.id} />
                <button type="submit" className="btn ghost small">
                  Undo this entry
                </button>
              </form>
            ) : null}
          </section>
        ))}
      </div>
    </main>
  );
}
