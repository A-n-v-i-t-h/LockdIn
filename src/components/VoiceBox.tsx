"use client";

import Link from "next/link";
import { useRef } from "react";
import { useFormSubmit } from "@/components/useFormSubmit";
import { submitVoiceAction, type VoiceState } from "@/app/actions/voice";
import { Icon } from "@/components/Icon";

/**
 * Say it or type it: the keyboard's mic button dictates into the box. Weight,
 * sleep, naps, waist, sets and food are logged at once; the rest waits for the night.
 */
export function VoiceBox({ compact = false, placeholder }: { compact?: boolean; placeholder?: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [state, onSubmit, pending] = useFormSubmit<VoiceState>(submitVoiceAction, {
    resetOn: (s) => !!s.say && !s.error,
  });
  return (
    <form onSubmit={onSubmit} className="card" aria-labelledby="voice-h">
      <div className="row">
        <span id="voice-h" className="lbl">
          Say it
        </span>
        <Link href="/voice" className="link sm">
          Voice log
        </Link>
      </div>
      <label className="field">
        <span className={compact ? "sr-only" : "sm t2"}>
          Tap the keyboard mic and talk: “weight 62.4, slept 5 hours”, “bench 60 for 8, 8, 7”, what you ate.
        </span>
        <textarea
          ref={ref}
          className="textarea"
          name="text"
          rows={compact ? 2 : 3}
          maxLength={4000}
          placeholder={placeholder ?? "Weight 62.4. Slept 4 and a half hours, napped 1 hour."}
          aria-describedby={state?.say ? "voice-say" : undefined}
        />
      </label>
      {state?.error ? (
        <p className="form-error" role="alert">
          {state.error}
        </p>
      ) : null}
      {state?.say ? (
        <p id="voice-say" className="why" role="status">
          {state.say}
        </p>
      ) : null}
      <button type="submit" className="btn" disabled={pending}>
        <Icon name="mic" size={18} /> {pending ? "Logging…" : "Log it"}
      </button>
    </form>
  );
}
