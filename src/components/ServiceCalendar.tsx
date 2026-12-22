"use client";

import { useMemo, useRef, useState, type ReactNode } from "react";
import type { Tour } from "@/lib/notion";

const WEEKDAYS = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];

const TYPE_CHIPS = [
  "bg-emerald-100 text-emerald-800",
  "bg-orange-100 text-orange-800",
  "bg-blue-100 text-blue-800",
  "bg-violet-100 text-violet-800",
  "bg-rose-100 text-rose-800",
  "bg-amber-100 text-amber-800",
];
const TYPE_DOTS = ["bg-emerald-400", "bg-orange-400", "bg-blue-400", "bg-violet-400", "bg-rose-400", "bg-amber-400"];

// Same hash as the list view, so a service type keeps its colour across views.
function typeIndex(type: string): number {
  let h = 0;
  for (let i = 0; i < type.length; i++) h = (h * 31 + type.charCodeAt(i)) >>> 0;
  return h % TYPE_CHIPS.length;
}

function isCancelled(t: Tour): boolean {
  return t.status === "Cancelled" || t.status === "Canceled";
}

/** YYYY-MM-DD of the service in Lisbon time. */
function lisbonDay(iso: string): string {
  return new Date(iso).toLocaleDateString("en-CA", { timeZone: "Europe/Lisbon" });
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function dayKey(year: number, month: number, day: number): string {
  return `${year}-${pad(month + 1)}-${pad(day)}`;
}

/** The month's days laid out Monday-first, padded with nulls to whole weeks. */
function monthCells(year: number, month: number): (number | null)[] {
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const leading = (new Date(year, month, 1).getDay() + 6) % 7;
  const cells: (number | null)[] = [
    ...Array<null>(leading).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

const MAX_CHIPS = 3;
const SLIDE_MS = 220;

export function ServiceCalendar({
  tours,
  renderTour,
}: {
  tours: Tour[];
  /** Renders a service in the selected-day list — the same card as the list view. */
  renderTour: (tour: Tour, dayTours: Tour[]) => ReactNode;
}) {
  const todayKey = lisbonDay(new Date().toISOString());
  const [year, setYear]   = useState(() => Number(todayKey.slice(0, 4)));
  const [month, setMonth] = useState(() => Number(todayKey.slice(5, 7)) - 1);
  const [selected, setSelected] = useState<string | null>(todayKey);

  const byDay = useMemo(() => {
    const map = new Map<string, Tour[]>();
    for (const t of tours) {
      if (!t.date) continue;
      const key = lisbonDay(t.date);
      const list = map.get(key) ?? [];
      list.push(t);
      map.set(key, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => (a.startTime ?? "").localeCompare(b.startTime ?? ""));
    }
    return map;
  }, [tours]);

  const monthLabel = new Date(year, month, 1).toLocaleDateString("pt-PT", { month: "long", year: "numeric" });
  const monthTotal = Array.from(byDay.entries())
    .filter(([k]) => k.startsWith(`${year}-${pad(month + 1)}`))
    .reduce((n, [, list]) => n + list.filter((t) => !isCancelled(t)).length, 0);

  function shift(delta: number) {
    const d = new Date(year, month + delta, 1);
    setYear(d.getFullYear());
    setMonth(d.getMonth());
    setSelected(null);
  }

  function goToday() {
    setYear(Number(todayKey.slice(0, 4)));
    setMonth(Number(todayKey.slice(5, 7)) - 1);
    setSelected(todayKey);
  }

  // Swipe between months (touch only): the grid follows the finger, with the
  // neighbouring month beside it. Left goes to the next month, right to the previous.
  const viewportRef = useRef<HTMLDivElement>(null);
  const prevRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; y: number; id: number; at: number } | null>(null);
  const horizontal = useRef(false);
  const dragged = useRef(false);
  const settling = useRef(false);
  /** null when idle. The height is always explicit: CSS can't animate from `auto`. */
  const [slide, setSlide] = useState<{ dx: number; height?: number; settling: boolean } | null>(null);

  function onPointerDown(e: React.PointerEvent) {
    dragged.current = false;
    if (e.pointerType === "mouse" || !e.isPrimary || settling.current) return;
    start.current = { x: e.clientX, y: e.clientY, id: e.pointerId, at: e.timeStamp };
    horizontal.current = false;
  }

  function onPointerMove(e: React.PointerEvent) {
    const s = start.current;
    if (!s || s.id !== e.pointerId) return;
    const mx = e.clientX - s.x;
    const my = e.clientY - s.y;
    if (!horizontal.current) {
      if (Math.abs(mx) < 8 && Math.abs(my) < 8) return;
      // Vertical movement is a scroll, not a swipe.
      if (Math.abs(my) > Math.abs(mx)) { start.current = null; return; }
      horizontal.current = true;
      dragged.current = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    setSlide({ dx: mx, height: viewportRef.current?.offsetHeight, settling: false });
  }

  function onPointerEnd(e: React.PointerEvent) {
    const s = start.current;
    if (!s || s.id !== e.pointerId) return;
    start.current = null;
    if (!horizontal.current) return;
    horizontal.current = false;

    const viewport = viewportRef.current;
    const width = viewport?.offsetWidth ?? 0;
    const mx = e.clientX - s.x;
    const flick = Math.abs(mx) > 30 && e.timeStamp - s.at < 250;
    const change = e.type !== "pointercancel" && (flick || Math.abs(mx) > width / 4);
    const delta = !change ? 0 : mx < 0 ? 1 : -1;
    // Months have 4 to 6 weeks, so the height eases to the incoming month's.
    const target = delta === 1 ? nextRef.current : delta === -1 ? prevRef.current : viewport;

    settling.current = true;
    setSlide({ dx: -delta * width, height: target?.offsetHeight, settling: true });
    setTimeout(() => {
      settling.current = false;
      setSlide(null);
      if (delta) shift(delta);
    }, SLIDE_MS);
  }

  const selectedTours = selected ? byDay.get(selected) ?? [] : [];

  /** Day grid of a month; `monthIndex` may run past either end of the year. */
  function renderDays(ofYear: number, monthIndex: number) {
    const first = new Date(ofYear, monthIndex, 1);
    const y = first.getFullYear();
    const m = first.getMonth();
    return (
      <div className="grid grid-cols-7">
        {monthCells(y, m).map((day, i) => {
          if (day === null) {
            return <div key={`empty-${i}`} className="min-h-14 sm:min-h-28 border-b border-r border-gray-50 bg-gray-50/50" />;
          }
          const key = dayKey(y, m, day);
          const list = byDay.get(key) ?? [];
          const isToday = key === todayKey;
          const isSelected = key === selected;
          return (
            <button
              key={key}
              type="button"
              onClick={() => setSelected(isSelected ? null : key)}
              className={`min-h-14 sm:min-h-28 border-b border-r border-gray-50 p-1 sm:p-1.5 text-left align-top flex flex-col gap-1 transition-colors ${
                isSelected ? "bg-brand/10" : "hover:bg-gray-50"
              }`}
            >
              <span
                className={`text-xs w-6 h-6 flex items-center justify-center rounded-full shrink-0 ${
                  isToday ? "bg-ink text-white font-semibold" : "text-gray-500"
                }`}
              >
                {day}
              </span>

              {/* Chips on wider screens */}
              <div className="hidden sm:flex flex-col gap-0.5 w-full min-w-0">
                {list.slice(0, MAX_CHIPS).map((t) => (
                  <span
                    key={t.id}
                    title={`${t.startTime ?? ""} ${t.serviceName ?? t.saleId}`.trim()}
                    className={`block truncate text-[11px] leading-4 px-1.5 py-0.5 rounded-md ${
                      isCancelled(t) ? "bg-gray-100 text-gray-400 line-through" : TYPE_CHIPS[typeIndex(t.serviceType)]
                    }`}
                  >
                    {t.startTime && <span className="font-semibold">{t.startTime} </span>}
                    {t.serviceName || t.saleId}
                  </span>
                ))}
                {list.length > MAX_CHIPS && (
                  <span className="text-[11px] text-gray-400 px-1.5">+{list.length - MAX_CHIPS} mais</span>
                )}
              </div>

              {/* Dots on mobile */}
              {list.length > 0 && (
                <div className="flex sm:hidden flex-wrap gap-0.5 px-0.5">
                  {list.slice(0, 4).map((t) => (
                    <span key={t.id} className={`w-1.5 h-1.5 rounded-full ${isCancelled(t) ? "bg-gray-300" : TYPE_DOTS[typeIndex(t.serviceType)]}`} />
                  ))}
                </div>
              )}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div
        className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden text-ink touch-pan-y"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onClickCapture={(e) => {
          // The click that ends a swipe doesn't select a day.
          if (!dragged.current) return;
          dragged.current = false;
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-gray-100">
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => shift(-1)} aria-label="Mês anterior" className="p-1.5 rounded-lg hover:bg-gray-100">
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="m15 18-6-6 6-6" /></svg>
            </button>
            <button type="button" onClick={() => shift(1)} aria-label="Mês seguinte" className="p-1.5 rounded-lg hover:bg-gray-100">
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="m9 18 6-6-6-6" /></svg>
            </button>
            <h3 className="text-sm font-semibold capitalize ml-1">{monthLabel}</h3>
            <span className="text-xs text-gray-400 ml-1">· {monthTotal} serviços</span>
          </div>
          <button type="button" onClick={goToday} className="text-xs font-medium text-brand hover:text-ink px-2 py-1 rounded-lg hover:bg-gray-100">
            Hoje
          </button>
        </div>

        {/* Weekday labels */}
        <div className="grid grid-cols-7 border-b border-gray-100">
          {WEEKDAYS.map((d) => (
            <div key={d} className="px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-gray-400 text-center sm:text-left">
              {d}
            </div>
          ))}
        </div>

        {/* Days */}
        <div
          ref={viewportRef}
          className="relative overflow-hidden"
          style={slide ? { height: slide.height, transition: slide.settling ? `height ${SLIDE_MS}ms ease-out` : "none" } : undefined}
        >
          <div
            style={slide ? {
              transform: `translateX(${slide.dx}px)`,
              transition: slide.settling ? `transform ${SLIDE_MS}ms ease-out` : "none",
            } : undefined}
          >
            {slide && (
              <div ref={prevRef} inert className="absolute top-0 right-full w-full">
                {renderDays(year, month - 1)}
              </div>
            )}
            {renderDays(year, month)}
            {slide && (
              <div ref={nextRef} inert className="absolute top-0 left-full w-full">
                {renderDays(year, month + 1)}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Selected day */}
      {selected && (
        <div className="space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-widest text-ink">
            {new Date(`${selected}T12:00:00`).toLocaleDateString("pt-PT", { weekday: "long", day: "numeric", month: "long" })}
            {" · "}{selectedTours.length}
          </h3>
          {selectedTours.length === 0 ? (
            <p className="text-sm text-ink-muted py-4 text-center">Sem serviços neste dia</p>
          ) : (
            <ul className="flex flex-col gap-4">
              {selectedTours.map((t) => renderTour(t, selectedTours))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
