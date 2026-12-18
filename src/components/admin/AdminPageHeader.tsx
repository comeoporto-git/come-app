"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { findAdminLocation } from "@/lib/adminNav";

/**
 * Page header for every admin screen: eyebrow (menu group), serif title,
 * one-line description and — when the section has several pages — tabs with
 * an ink underline on the active one. Pages keep their own content below.
 */
export function AdminPageHeader() {
  const pathname = usePathname();
  const loc = findAdminLocation(pathname);
  if (!loc) return null;
  const { group, section, tab } = loc;
  const hasTabs = section.tabs.length > 1;

  return (
    <header className="bg-paper">
      <div className={`max-w-6xl px-4 md:px-8 pt-6 md:pt-9 ${hasTabs ? "pb-0" : "pb-1"}`}>
        {group && <p className="text-[13px] font-medium text-ink-muted mb-1">{group}</p>}
        <h1 className="text-[26px] md:text-[30px] font-semibold tracking-[-0.025em] leading-[1.15] text-ink">{section.label}</h1>
        {section.description && (
          <p className="mt-1.5 text-[14px] text-ink-muted">{section.description}</p>
        )}
        {hasTabs && (
          <nav
            aria-label={section.label}
            className="mt-5 flex gap-6 border-b border-line-soft overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {section.tabs.map((t) => {
              const active = t === tab;
              return (
                <Link
                  key={t.href}
                  href={t.href}
                  aria-current={active ? "page" : undefined}
                  className={`shrink-0 pb-3 -mb-px text-[14px] border-b-2 transition-colors ${
                    active
                      ? "border-brand text-ink font-semibold"
                      : "border-transparent text-ink-muted hover:text-ink hover:border-line"
                  }`}
                >
                  {t.label}
                </Link>
              );
            })}
          </nav>
        )}
      </div>
    </header>
  );
}
