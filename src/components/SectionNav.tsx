"use client";

import { useEffect, useRef, useState } from "react";

export type SectionNavItem = { id: string; label: string };

type Props = {
  sections: SectionNavItem[];
  /** Tailwind `top-*` classes so the bar sits below any fixed/sticky header. */
  topClass?: string;
};

/**
 * Sticky pill bar that jumps to each section on the page and highlights
 * the one currently being read. Sections are found by `id`.
 */
export function SectionNav({ sections, topClass = "top-0" }: Props) {
  const navRef = useRef<HTMLElement>(null);
  const pillRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [active, setActive] = useState(sections[0]?.id);

  // Where the nav's bottom edge sits once stuck (its CSS top + its height).
  function stuckBottom() {
    const nav = navRef.current;
    if (!nav) return 0;
    return (parseFloat(getComputedStyle(nav).top) || 0) + nav.offsetHeight;
  }

  useEffect(() => {
    let frame = 0;
    function update() {
      frame = 0;
      const line = stuckBottom() + 24;
      let current = sections[0]?.id;
      for (const s of sections) {
        const el = document.getElementById(s.id);
        if (el && el.getBoundingClientRect().top <= line) current = s.id;
      }
      // At the very bottom, the last section may be too short to reach the line.
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) {
        current = sections[sections.length - 1]?.id;
      }
      setActive(current);
    }
    function onScroll() {
      if (!frame) frame = requestAnimationFrame(update);
    }
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [sections]);

  // Keep the active pill visible when the bar overflows horizontally (mobile).
  useEffect(() => {
    const pill = active ? pillRefs.current[active] : null;
    const nav = navRef.current;
    if (!pill || !nav) return;
    const left = pill.offsetLeft - nav.clientWidth / 2 + pill.offsetWidth / 2;
    nav.scrollTo({ left, behavior: "smooth" });
  }, [active]);

  function go(id: string) {
    const el = document.getElementById(id);
    if (!el) return;
    const top = el.getBoundingClientRect().top + window.scrollY - stuckBottom() - 12;
    window.scrollTo({ top, behavior: "smooth" });
    setActive(id);
  }

  if (sections.length < 2) return null;

  return (
    <nav
      ref={navRef}
      aria-label="Secções"
      className={`sticky ${topClass} z-20 -mx-4 px-4 py-2 bg-[#667470]/95 backdrop-blur-sm flex gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden`}
    >
      {sections.map((s) => {
        const isActive = s.id === active;
        return (
          <button
            key={s.id}
            ref={(el) => { pillRefs.current[s.id] = el; }}
            type="button"
            onClick={() => go(s.id)}
            aria-current={isActive ? "true" : undefined}
            className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${
              isActive ? "bg-white text-[#32373c] shadow-sm" : "text-white/80 hover:bg-white/15 hover:text-white"
            }`}
          >
            {s.label}
          </button>
        );
      })}
    </nav>
  );
}
