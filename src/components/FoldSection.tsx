import type { ReactNode } from "react";

/**
 * Card whose body folds away behind its header. The header stays visible —
 * title plus a short `aside` (count, total, warning) — so a folded section
 * still says what's in it. Opening is native <details>, so it works without JS
 * and `jumpToSection` can open it from the page's menu or summary.
 */
export function FoldSection({
  id,
  title,
  aside,
  defaultOpen = false,
  children,
}: {
  id?: string;
  title: ReactNode;
  aside?: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  return (
    <details
      id={id}
      open={defaultOpen}
      className="group bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden"
    >
      <summary className="list-none [&::-webkit-details-marker]:hidden cursor-pointer select-none px-4 py-3 flex items-center justify-between gap-3 hover:bg-gray-50 group-open:border-b group-open:border-gray-50">
        <h2 className="text-sm font-semibold text-gray-700 min-w-0">{title}</h2>
        <span className="flex items-center gap-2 shrink-0">
          {aside}
          <svg
            className="w-4 h-4 text-gray-400 transition-transform group-open:rotate-180"
            viewBox="0 0 20 20"
            fill="currentColor"
            aria-hidden="true"
          >
            <path fillRule="evenodd" d="M5.23 7.21a.75.75 0 0 1 1.06.02L10 11.17l3.71-3.94a.75.75 0 1 1 1.08 1.04l-4.25 4.5a.75.75 0 0 1-1.08 0l-4.25-4.5a.75.75 0 0 1 .02-1.06z" clipRule="evenodd" />
          </svg>
        </span>
      </summary>
      {children}
    </details>
  );
}
