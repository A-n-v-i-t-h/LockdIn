"use client";

import { useFormSubmit } from "@/components/useFormSubmit";
import { saveFoodAction, type FoodFormState } from "@/app/actions/food";
import { Icon } from "@/components/Icon";

export interface FoodFormValues {
  id: string | null;
  name: string;
  aliases: string;
  kcal: string;
  protein: string;
  carbs: string;
  fat: string;
  portions: string;
  defaultUnit: string;
  rawFactor: string;
  note: string;
}

export function FoodForm({ initial }: { initial: FoodFormValues }) {
  const [state, onSubmit, pending] = useFormSubmit<FoodFormState>(saveFoodAction);
  const text = (name: keyof FoodFormValues, label: string, hint?: string, placeholder?: string) => (
    <label className="field">
      <span>{label}</span>
      <input className="input" name={name} defaultValue={initial[name] ?? ""} placeholder={placeholder} autoComplete="off" aria-describedby={hint ? `${name}-hint` : undefined} />
      {hint ? (
        <span id={`${name}-hint`} className="sm t3" style={{ textTransform: "none", letterSpacing: 0, fontWeight: 500 }}>
          {hint}
        </span>
      ) : null}
    </label>
  );
  const number = (name: keyof FoodFormValues, label: string) => (
    <label className="field">
      <span>{label}</span>
      <input className="input num" name={name} inputMode="decimal" defaultValue={initial[name] ?? ""} autoComplete="off" required />
    </label>
  );

  return (
    <form onSubmit={onSubmit} className="stack">
      {initial.id ? <input type="hidden" name="id" value={initial.id} /> : null}
      <section className="card">
        {text("name", "Name", undefined, "e.g. Masala dosa")}
        {text("aliases", "Other names", "What you might say instead, separated by commas.", "dosa, plain dosa")}
      </section>
      <section className="card" aria-labelledby="per100-h">
        <span id="per100-h" className="lbl">
          Per 100 g, as eaten
        </span>
        <div className="grid2">
          {number("kcal", "Calories")}
          {number("protein", "Protein g")}
          {number("carbs", "Carbs g")}
          {number("fat", "Fat g")}
        </div>
      </section>
      <section className="card">
        {text("portions", "Portions in grams", "How much one of each weighs: “piece 40, katori 150”.", "piece 40, katori 150")}
        {text("defaultUnit", "Usual portion", "Used when you don't say an amount. One of the portions above.", "piece")}
        {text("rawFactor", "Cooked per raw (optional)", "For food counted cooked but sometimes weighed raw: rice is about 2.8.")}
        {text("note", "Note (optional)", "Where the numbers come from.")}
      </section>
      {state?.error ? (
        <p className="form-error" role="alert">
          {state.error}
        </p>
      ) : null}
      <button type="submit" className="btn" disabled={pending}>
        <Icon name="check" size={18} stroke={2.4} /> {pending ? "Saving…" : initial.id ? "Save food" : "Add food"}
      </button>
    </form>
  );
}
