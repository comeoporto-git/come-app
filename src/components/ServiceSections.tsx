"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

export type SectionTone = "default" | "good" | "bad";

export type SectionRow = {
  id: string;
  label: string;
  /** One line: the most important thing in the section. */
  summary?: string;
  /** Short figure on the right (count, total). */
  value?: string;
  tone?: SectionTone;
};

export type SectionGroup = { label: string; rows: SectionRow[] };

const SUMMARY_TONE: Record<SectionTone, string> = {
  default: "text-gray-500",
  good: "text-emerald-700",
  bad: "text-red-700 font-semibold",
};
const VALUE_TONE: Record<SectionTone, string> = {
  default: "text-gray-700",
  good: "text-emerald-700",
  bad: "text-red-700",
};

function hashId(): string | null {
  const h = window.location.hash.slice(1);
  return h ? decodeURIComponent(h) : null;
}

/**
 * Service page as "essentials + index": the hero card, the service info and one row per section,
 * each with its key fact. A row opens the full section — on a phone in place of
 * the index (the browser's back button returns to it), on a wide screen beside
 * it. The open section lives in the URL hash so a link or reload keeps it.
 */
export function ServiceSections({
  hero,
  info,
  footer,
  groups,
  sections,
  defaultWide,
}: {
  hero: ReactNode;
  /** Service info card, shown in full under the hero (not behind a row). */
  info?: ReactNode;
  /** Shown after the index (e.g. the admin's delete button). */
  footer?: ReactNode;
  groups: SectionGroup[];
  sections: Record<string, ReactNode>;
  /** Section shown beside the index on wide screens when none is chosen. */
  defaultWide: string;
}) {
  const [active, setActive] = useState<string | null>(null);
  // True while the open section was pushed from the index in this visit.
  const pushed = useRef(false);

  useEffect(() => {
    const sync = () => {
      const id = hashId();
      if (!id) pushed.current = false;
      setActive(id && id in sections ? id : null);
    };
    sync();
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
    };
  }, [sections]);

  const open = useCallback((id: string) => {
    if (hashId() !== id) {
      if (active && pushed.current) history.replaceState(null, "", `#${id}`);
      else history.pushState(null, "", `#${id}`);
      pushed.current = true;
    }
    setActive(id);
    window.scrollTo({ top: 0 });
  }, [active]);

  const backToIndex = useCallback(() => {
    // Opened from the index → step back to it; a link straight to a section
    // has no index entry behind it, so drop the hash instead.
    if (pushed.current) {
      pushed.current = false;
      history.back();
    } else {
      history.replaceState(null, "", window.location.pathname + window.location.search);
      setActive(null);
    }
    window.scrollTo({ top: 0 });
  }, []);

  const wideId = active ?? (defaultWide in sections ? defaultWide : Object.keys(sections)[0]);
  const title = groups.flatMap((g) => g.rows).find((r) => r.id === active)?.label ?? "";

  return (
    <div className="md:grid md:grid-cols-[minmax(0,340px)_minmax(0,1fr)] md:gap-6 md:items-start">
      {/* Index: the only view on a phone until a row is opened; always on the left when wide. */}
      <div className={`${active ? "hidden md:flex" : "flex"} flex-col gap-5`}>
        {hero}
        {info}
        {groups.map((g) => (
          <div key={g.label}>
            <p className="mb-1.5 ml-1 text-xs font-semibold uppercase tracking-wide text-gray-500">{g.label}</p>
            <nav aria-label={g.label} className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden divide-y divide-gray-100">
              {g.rows.map((r) => {
                const tone = r.tone ?? "default";
                const selected = r.id === wideId;
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => open(r.id)}
                    aria-current={selected ? "true" : undefined}
                    className={`w-full min-h-[56px] flex items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-gray-50 ${selected ? "md:bg-brand/10 md:hover:bg-brand/10" : ""}`}
                  >
                    <span className="flex-1 min-w-0">
                      <span className="block text-[15px] font-semibold text-gray-900">{r.label}</span>
                      {r.summary && <span className={`block text-xs mt-0.5 truncate ${SUMMARY_TONE[tone]}`}>{r.summary}</span>}
                    </span>
                    {r.value && <span className={`text-[15px] font-bold tabular-nums shrink-0 ${VALUE_TONE[tone]}`}>{r.value}</span>}
                    <svg className="w-4 h-4 text-gray-300 shrink-0" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                      <path fillRule="evenodd" d="M7.21 14.77a.75.75 0 0 1 .02-1.06L11.17 10 7.23 6.29a.75.75 0 1 1 1.04-1.08l4.5 4.25a.75.75 0 0 1 0 1.08l-4.5 4.25a.75.75 0 0 1-1.06-.02z" clipRule="evenodd" />
                    </svg>
                  </button>
                );
              })}
            </nav>
          </div>
        ))}
        {footer}
      </div>

      {/* Section: replaces the index on a phone; the right-hand pane when wide. */}
      <div className={`${active ? "block" : "hidden md:block"} min-w-0 space-y-5`}>
        <button
          type="button"
          onClick={backToIndex}
          className="md:hidden flex items-center gap-2 -mt-1 min-h-[44px] text-sm font-semibold text-brand"
        >
          <span aria-hidden="true">←</span> Resumo
          {title && <span className="text-gray-400 font-normal">· {title}</span>}
        </button>
        {sections[wideId]}
      </div>
    </div>
  );
}
