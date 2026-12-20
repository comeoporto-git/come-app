"use client";

import { jumpToSection } from "@/components/SectionNav";

export type OverviewTone = "default" | "good" | "warn" | "bad";

export type OverviewItem = {
  /** Section id on the page; the tile jumps there and opens it. */
  id: string;
  label: string;
  /** The one thing to know about the section. */
  value: string;
  /** Secondary line(s), kept short — the full detail lives in the section. */
  detail?: string;
  tone?: OverviewTone;
};

const VALUE_TONE: Record<OverviewTone, string> = {
  default: "text-gray-900",
  good: "text-emerald-600",
  warn: "text-amber-600",
  bad: "text-red-600",
};

const BORDER_TONE: Record<OverviewTone, string> = {
  default: "border-gray-100",
  good: "border-gray-100",
  warn: "border-amber-200 bg-amber-50/40",
  bad: "border-red-200 bg-red-50/40",
};

/** One tile per section with its key fact; tapping a tile takes you to that section. */
export function ServiceOverview({ items }: { items: OverviewItem[] }) {
  if (items.length === 0) return null;
  return (
    <section aria-label="Resumo do serviço" className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 sm:gap-2.5 mb-5">
      {items.map((it) => {
        const tone = it.tone ?? "default";
        return (
          <button
            key={it.id}
            type="button"
            onClick={() => jumpToSection(it.id)}
            className={`flex flex-col justify-start text-left bg-white rounded-2xl border shadow-sm px-3 py-2.5 sm:px-3.5 sm:py-3 hover:border-brand/40 hover:shadow transition-colors active:scale-[0.98] min-w-0 ${BORDER_TONE[tone]}`}
          >
            <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-400 flex items-center justify-between gap-2">
              <span className="truncate">{it.label}</span>
              <span aria-hidden="true" className="text-gray-300">→</span>
            </p>
            <p className={`text-sm font-bold mt-1 truncate ${VALUE_TONE[tone]}`}>{it.value}</p>
            {it.detail && <p className="text-xs text-gray-500 mt-0.5 line-clamp-2 break-words">{it.detail}</p>}
          </button>
        );
      })}
    </section>
  );
}
