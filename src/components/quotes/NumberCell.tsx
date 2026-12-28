"use client";

import { useState } from "react";

export const cell =
  "w-full border border-transparent hover:border-gray-200 focus:border-brand rounded-lg px-2 py-1.5 text-sm bg-transparent focus:bg-white focus:outline-none tabular-nums transition";

/** Number input that lets the user type freely (commas included) and commits a number. */
export function NumberCell({ value, onChange, label, step, warn }: { value: number; onChange: (v: number) => void; label: string; step?: number; warn?: boolean }) {
  const [text, setText] = useState(String(value));
  const [focused, setFocused] = useState(false);
  const shown = focused ? text : String(value).replace(".", ",");
  return (
    <input
      inputMode="decimal"
      aria-label={label}
      value={shown}
      step={step}
      onFocus={() => { setFocused(true); setText(String(value).replace(".", ",")); }}
      onBlur={() => setFocused(false)}
      onChange={(e) => {
        setText(e.target.value);
        const n = Number(e.target.value.replace(",", "."));
        if (Number.isFinite(n)) onChange(n);
      }}
      onKeyDown={(e) => {
        if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          e.preventDefault();
          const n = Math.max(0, Math.round((value + (e.key === "ArrowUp" ? 1 : -1) * (step ?? 1)) * 100) / 100);
          onChange(n);
          setText(String(n).replace(".", ","));
        }
      }}
      className={`${cell} text-right ${warn ? "bg-amber-50/60" : ""}`}
    />
  );
}
