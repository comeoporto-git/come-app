"use client";

import { useEffect, useRef, useState } from "react";

export type SectionNavItem = { id: string; label: string };

/**
 * Scrolls to a section, opening it (and any folded <details> around it) first,
 * so it lands just below the sticky header marked `data-sticky-header`.
 */
export function jumpToSection(id: string, offset?: number) {
  const el = document.getElementById(id);
  if (!el) return;
  for (let d = el.closest("details"); d; d = d.parentElement?.closest("details") ?? null) d.open = true;
  const header = document.querySelector<HTMLElement>("[data-sticky-header]");
  const pinned = offset ?? (header ? header.getBoundingClientRect().bottom : 0);
  const top = el.getBoundingClientRect().top + window.scrollY - pinned - 12;
  window.scrollTo({ top, behavior: "smooth" });
}

type Props = {
  sections: SectionNavItem[];
  /**
   * Tailwind `top-*` classes so the bar sits below any fixed/sticky header.
   * Ignored when `embedded` (the bar then lives inside a sticky header).
   */
  topClass?: string;
  /** Render inside an already-sticky header instead of being sticky itself. */
  embedded?: boolean;
  variant?: "dark" | "light";
};

/**
 * Pill bar that jumps to each section on the page and highlights the one
 * currently being read. Sections are found by `id`; pills whose section isn't
 * on the page (or is empty) are hidden.
 */
export function SectionNav({ sections, topClass = "top-0", embedded = false, variant = "dark" }: Props) {
  const navRef = useRef<HTMLElement>(null);
  const pillRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [present, setPresent] = useState<SectionNavItem[]>(sections);
  const [active, setActive] = useState(sections[0]?.id);

  // Bottom edge of the bar while pinned — content above this line is "passed".
  function pinnedBottom() {
    const nav = navRef.current;
    if (!nav) return 0;
    if (embedded) return nav.getBoundingClientRect().bottom;
    return (parseFloat(getComputedStyle(nav).top) || 0) + nav.offsetHeight;
  }

  useEffect(() => {
    const found = sections.filter((s) => {
      const el = document.getElementById(s.id);
      return !!el && el.offsetHeight > 0;
    });
    let frame = 0;
    function update() {
      frame = 0;
      const line = pinnedBottom() + 24;
      // The section passed most recently (highest top above the line); works
      // for one column (mobile) and two side-by-side columns (desktop).
      let current: string | undefined;
      let best = -Infinity;
      let lowest: string | undefined;
      let lowestTop = -Infinity;
      for (const s of found) {
        const top = document.getElementById(s.id)!.getBoundingClientRect().top;
        if (top <= line && top > best) { best = top; current = s.id; }
        if (top > lowestTop) { lowestTop = top; lowest = s.id; }
      }
      // At the very bottom, the last section may be too short to reach the line.
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) current = lowest;
      setActive(current ?? found[0]?.id);
    }
    function onScroll() {
      if (!frame) frame = requestAnimationFrame(update);
    }
    // First measurement after paint (pill visibility + active section).
    frame = requestAnimationFrame(() => { setPresent(found); update(); });
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sections, embedded]);

  // Keep the active pill visible when the bar overflows horizontally (mobile).
  useEffect(() => {
    const pill = active ? pillRefs.current[active] : null;
    const nav = navRef.current;
    if (!pill || !nav) return;
    const left = pill.offsetLeft - nav.clientWidth / 2 + pill.offsetWidth / 2;
    nav.scrollTo({ left, behavior: "smooth" });
  }, [active]);

  function go(id: string) {
    jumpToSection(id, pinnedBottom());
    setActive(id);
  }

  if (present.length < 2) return null;

  const light = variant === "light";
  const barCls = embedded
    ? "px-4 pb-2"
    : `sticky ${topClass} z-20 -mx-4 px-4 py-2 ${light ? "bg-gray-50/95" : "bg-brand/95"} backdrop-blur-sm`;

  return (
    <nav
      ref={navRef}
      aria-label="Secções"
      className={`${barCls} flex gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden`}
    >
      {present.map((s) => {
        const isActive = s.id === active;
        const pillCls = light
          ? isActive ? "bg-brand text-white shadow-sm" : "bg-gray-100 text-gray-600 hover:bg-gray-200"
          : isActive ? "bg-white text-ink shadow-sm" : "text-white/80 hover:bg-white/15 hover:text-white";
        return (
          <button
            key={s.id}
            ref={(el) => { pillRefs.current[s.id] = el; }}
            type="button"
            onClick={() => go(s.id)}
            aria-current={isActive ? "true" : undefined}
            className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${pillCls}`}
          >
            {s.label}
          </button>
        );
      })}
    </nav>
  );
}
