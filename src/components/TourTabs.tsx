"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import type { Tour, TaskCount } from "@/lib/notion";
import { roleNames } from "@/lib/tourTeam";
import { useServiceTasks, ServiceTaskBadge, ServiceTaskPanel } from "@/components/ServiceCardTasks";
import { ServiceCalendar } from "@/components/ServiceCalendar";
import { TodayServiceCard } from "@/components/TodayServiceCard";

type View = "list" | "calendar";

const STATUS_COLORS: Record<string, string> = {
  Confirmed: "bg-green-100 text-green-700",
  Pending:   "bg-yellow-100 text-yellow-700",
  Cancelled: "bg-red-100 text-red-700",
  Canceled:  "bg-red-100 text-red-700",
};

const TYPE_PALETTE = [
  { border: "border-l-4 border-l-emerald-400", badge: "bg-emerald-100 text-emerald-700" },
  { border: "border-l-4 border-l-orange-400",  badge: "bg-orange-100 text-orange-700" },
  { border: "border-l-4 border-l-blue-400",    badge: "bg-blue-100 text-blue-700" },
  { border: "border-l-4 border-l-violet-400",  badge: "bg-violet-100 text-violet-700" },
  { border: "border-l-4 border-l-rose-400",    badge: "bg-rose-100 text-rose-700" },
  { border: "border-l-4 border-l-amber-400",   badge: "bg-amber-100 text-amber-700" },
];

function typeStyle(type: string) {
  if (!type) return null;
  let h = 0;
  for (let i = 0; i < type.length; i++) h = (h * 31 + type.charCodeAt(i)) >>> 0;
  return TYPE_PALETTE[h % TYPE_PALETTE.length];
}

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("pt-PT", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "Europe/Lisbon",
  });
}

function dateKey(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("pt-PT", {
    timeZone: "Europe/Lisbon",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
}

/** YYYY-MM-DD in Lisbon time — sortable, unlike dateKey. */
function lisbonDayKey(iso: string): string {
  return new Date(iso).toLocaleDateString("en-CA", { timeZone: "Europe/Lisbon" });
}

function monthLabel(iso: string | null): string {
  if (!iso) return "Sem data";
  const label = new Date(iso).toLocaleDateString("pt-PT", { month: "long", year: "numeric", timeZone: "Europe/Lisbon" });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function todayLabel(): string {
  return new Date().toLocaleDateString("pt-PT", { weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Lisbon" });
}

function getDuplicateDates(tours: Tour[]): Set<string> {
  const counts = new Map<string, number>();
  for (const t of tours) {
    const key = dateKey(t.date);
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const duplicates = new Set<string>();
  for (const [key, count] of counts) {
    if (count > 1) duplicates.add(key);
  }
  return duplicates;
}

function TourCard({
  tour,
  past,
  guideName,
  isMyTour,
  hasDuplicate,
  taskCount,
  canManageTasks,
  myRate,
}: {
  tour: Tour;
  myRate?: number;
  past?: boolean;
  guideName?: string;
  isMyTour?: boolean;
  hasDuplicate?: boolean;
  taskCount?: TaskCount;
  canManageTasks: boolean;
}) {
  const ts = typeStyle(tour.serviceType);
  const isCanceled = tour.status === "Cancelled";
  const guides    = roleNames(tour, "Guide", guideName);
  const chefs     = roleNames(tour, "Chef", tour.chefName);
  const drivers   = roleNames(tour, "Driver", tour.driverName);
  const logistics = roleNames(tour, "Logistics", tour.logisticsName);
  const decoradores = roleNames(tour, "Decorador", tour.decoradorName);
  const { expanded, tasks, loading, count, toggle, updateTasks } = useServiceTasks(
    tour.id,
    taskCount ?? { done: 0, total: 0 },
  );
  return (
    <li
      className={`rounded-2xl overflow-hidden shadow-sm border ${
        isCanceled
          ? "bg-gray-100 border-gray-200 opacity-60"
          : past
            ? "bg-white/60 border-line"
            : "bg-white border-gray-100"
      } text-ink ${isCanceled ? "" : (ts?.border ?? "")} ${hasDuplicate && !isCanceled ? "ring-2 ring-amber-400" : ""}`}
    >
      <Link href={`/guide/tours/${tour.id}`} className="block transition-all active:scale-[0.98] cursor-pointer">
        <div className="flex items-start justify-between gap-3 p-5">
          <div className="flex-1 min-w-0 space-y-1">
            <p className={`text-xs ${past ? "text-ink/50" : "text-gray-400"}`}>
              {tour.saleId}
            </p>
            <p className={`font-bold text-xs flex items-center gap-1 ${past ? "text-ink/70" : "text-ink"}`}>
              {formatDate(tour.date)}
              {tour.startTime && (
                <span>{tour.startTime}{tour.endTime ? ` - ${tour.endTime}` : ""}</span>
              )}
              {hasDuplicate && (
                <span className="inline-flex items-center gap-0.5 text-amber-600 font-semibold bg-amber-50 px-1.5 py-0 rounded-full text-[10px] leading-5">
                  ⚠ same day
                </span>
              )}
            </p>
            {tour.serviceName && (
              <p className="text-xs text-gray-600">{tour.serviceName}</p>
            )}
            {guides ? (
              <p className={`text-xs ${isMyTour ? "text-ink font-bold" : "text-gray-400"}`}>
                {guides}{tour.numGuests > 0 ? ` · ${tour.numGuests} pax` : ""}
              </p>
            ) : tour.numGuests > 0 ? (
              <p className="text-xs text-gray-400">{tour.numGuests} pax</p>
            ) : null}
            {(chefs || drivers || logistics || decoradores) && (
              <p className="text-xs text-gray-400">
                {[
                  chefs ? `🧑‍🍳 ${chefs}` : null,
                  drivers ? `🚗 ${drivers}` : null,
                  logistics ? `📦 ${logistics}` : null,
                  decoradores ? `🎨 ${decoradores}` : null,
                ].filter(Boolean).join("  ·  ")}
              </p>
            )}
          </div>
          <div className="flex flex-col items-end gap-2 shrink-0">
            {ts && tour.serviceType && (
              <span className={`text-xs px-2 py-0.5 rounded-full font-semibold ${ts.badge}`}>
                {tour.serviceType}
              </span>
            )}
            {tour.status && (
              <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${STATUS_COLORS[tour.status] ?? "bg-gray-100 text-gray-500"}`}>
                {tour.status}
              </span>
            )}
            {myRate != null && (
              <span className="text-xs px-2 py-0.5 rounded-full font-semibold bg-emerald-50 text-emerald-700" title="O teu valor neste serviço">
                €{myRate.toFixed(2).replace(/\.00$/, "")}
              </span>
            )}
            {count.total > 0 && (
              <ServiceTaskBadge done={count.done} total={count.total} expanded={expanded} onClick={toggle} />
            )}
          </div>
        </div>
      </Link>
      {expanded && (
        <ServiceTaskPanel
          tourId={tour.id}
          tasks={tasks}
          loading={loading}
          canManage={canManageTasks}
          onTasksChange={updateTasks}
        />
      )}
    </li>
  );
}

type Filters = {
  status: string[];
  team: string[];
  serviceType: string[];
};

const EMPTY_FILTERS: Filters = { status: [], team: [], serviceType: [] };

function filterTours(
  tours: Tour[],
  query: string,
  filters: Filters,
  teamMap?: Record<string, string>,
): Tour[] {
  const q = query.trim().toLowerCase();
  return tours.filter((t) => {
    if (filters.status.length && !filters.status.includes(t.status)) return false;
    if (filters.team.length && !tourMemberIds(t).some((id) => filters.team.includes(id))) return false;
    if (filters.serviceType.length && !filters.serviceType.includes(t.serviceType)) return false;
    if (!q) return true;
    const guideName = teamMap?.[t.teamId ?? ""] ?? "";
    return (
      t.saleId.toLowerCase().includes(q) ||
      (t.serviceName ?? "").toLowerCase().includes(q) ||
      (t.clientName ?? "").toLowerCase().includes(q) ||
      guideName.toLowerCase().includes(q) ||
      (t.chefName ?? "").toLowerCase().includes(q) ||
      (t.driverName ?? "").toLowerCase().includes(q) ||
      (t.logisticsName ?? "").toLowerCase().includes(q) ||
      (t.decoradorName ?? "").toLowerCase().includes(q) ||
      t.extraTeam.some((m) => m.name.toLowerCase().includes(q))
    );
  });
}

function uniqueValues(tours: Tour[], key: "status" | "serviceType"): string[] {
  const set = new Set<string>();
  for (const t of tours) {
    if (t[key]) set.add(t[key]);
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

// Everyone assigned to the service, whatever their role (guide, chef, driver, logistics, decorador).
function tourMemberIds(t: Tour): string[] {
  return [t.guideId, t.chefId, t.driverId, t.logisticsId, t.decoradorId, ...t.extraTeam.map((m) => m.teamId)]
    .filter((id): id is string => !!id);
}

function uniqueTeamMembers(tours: Tour[], teamMap?: Record<string, string>): { value: string; label: string }[] {
  // Start from the full team roster so every member is selectable, then add anyone
  // assigned on a service who isn't in the roster.
  const names = new Map<string, string>(Object.entries(teamMap ?? {}));
  for (const t of tours) {
    const roleNames: [string | null, string][] = [
      [t.guideId, t.guideName],
      [t.chefId, t.chefName],
      [t.driverId, t.driverName],
      [t.logisticsId, t.logisticsName],
      [t.decoradorId, t.decoradorName],
      ...t.extraTeam.map((m): [string, string] => [m.teamId, m.name]),
    ];
    for (const [id, name] of roleNames) {
      if (id && !names.has(id)) names.set(id, teamMap?.[id] ?? (name || id));
    }
  }
  return Array.from(names, ([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
}

// Lowercase and strip accents so "antao" matches "Antão".
function normalize(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function MultiSelectDropdown({
  label,
  options,
  selected,
  onChange,
  searchable = false,
}: {
  label: string;
  options: { value: string; label: string }[];
  selected: string[];
  onChange: (values: string[]) => void;
  searchable?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function handleClickOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
        setSearch("");
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [open]);

  const needle = normalize(search.trim());
  const visibleOptions = needle
    ? options.filter((o) => normalize(o.label).includes(needle))
    : options;

  function toggle(value: string) {
    onChange(
      selected.includes(value)
        ? selected.filter((v) => v !== value)
        : [...selected, value],
    );
  }

  const buttonText =
    selected.length === 0
      ? `${label}: Todos`
      : selected.length === 1
        ? `${label}: ${options.find((o) => o.value === selected[0])?.label ?? selected[0]}`
        : `${label}: ${selected.length}`;

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => {
          setOpen((o) => !o);
          setSearch("");
        }}
        className={`flex items-center gap-1.5 text-sm rounded-xl px-3 py-2 transition-colors ${
          selected.length > 0
            ? "bg-ink text-white"
            : "bg-bone text-ink hover:bg-gray-50"
        }`}
      >
        {buttonText}
        <svg className="w-3 h-3 opacity-60" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open && (
        <div className="absolute z-10 mt-1 min-w-[10rem] bg-white text-ink rounded-xl shadow-lg border border-gray-100 py-1 max-h-64 overflow-y-auto">
          {searchable && (
            <div className="sticky top-0 bg-white px-2 pt-1 pb-1.5 border-b border-gray-100">
              <input
                type="text"
                autoFocus
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Pesquisar…"
                className="w-full text-sm rounded-lg bg-gray-50 px-2.5 py-1.5 outline-none focus:ring-1 focus:ring-gray-300"
              />
            </div>
          )}
          {visibleOptions.length === 0 ? (
            <p className="px-3 py-1.5 text-sm text-gray-400">{options.length === 0 ? "Sem opções" : "Sem resultados"}</p>
          ) : (
            visibleOptions.map((opt) => (
              <label
                key={opt.value}
                className="flex items-center gap-2 px-3 py-1.5 text-sm hover:bg-gray-50 cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={selected.includes(opt.value)}
                  onChange={() => toggle(opt.value)}
                  className="accent-ink"
                />
                {opt.label}
              </label>
            ))
          )}
        </div>
      )}
    </div>
  );
}

export function TourTabs({
  today = [],
  upcoming,
  past,
  teamMap,
  currentUserId,
  showFilters = false,
  taskCounts,
  canManageTasks = false,
  myRates,
  stickyTop = "top-0",
}: {
  /** Today's services — rendered separately above the list, but included in the calendar. */
  today?: Tour[];
  upcoming: Tour[];
  past: Tour[];
  teamMap?: Record<string, string>;
  currentUserId?: string;
  showFilters?: boolean;
  taskCounts?: Record<string, TaskCount>;
  canManageTasks?: boolean;
  /** The viewer's own pay per service id — shown as a badge on their cards. */
  myRates?: Record<string, number>;
  /** Tailwind `top-*` classes for the search bar, below the page's own fixed/sticky header. */
  stickyTop?: string;
}) {
  const [query, setQuery]   = useState("");
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [showCancelled, setShowCancelled] = useState(false);
  const [view, setView] = useState<View>("list");
  // The "Hoje" marker between past and future: the list opens scrolled to it.
  const todayRef = useRef<HTMLLIElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [todayOffscreen, setTodayOffscreen] = useState<"above" | "below" | null>(null);

  const allTours = [...upcoming, ...past];
  const statusOptions      = uniqueValues(allTours, "status");
  const serviceTypeOptions = uniqueValues(allTours, "serviceType");
  const teamOptions        = uniqueTeamMembers(allTours, teamMap);

  const activeFilters = showFilters ? filters : EMPTY_FILTERS;
  const hideCancelled = showFilters && !showCancelled;
  function excludeCancelledIfHidden(list: Tour[]): Tour[] {
    return hideCancelled ? list.filter((t) => t.status !== "Cancelled" && t.status !== "Canceled") : list;
  }

  // One timeline, oldest first: past (fetched newest-first, so reversed), today, then upcoming.
  const visiblePast     = filterTours(excludeCancelledIfHidden(past), query, activeFilters, teamMap).reverse();
  const visibleToday    = filterTours(excludeCancelledIfHidden(today), query, activeFilters, teamMap);
  const visibleUpcoming = filterTours(excludeCancelledIfHidden(upcoming), query, activeFilters, teamMap);

  const calendarTours = filterTours(excludeCancelledIfHidden([...today, ...upcoming, ...past]), query, activeFilters, teamMap);

  const duplicateDates = getDuplicateDates(excludeCancelledIfHidden([...past, ...today, ...upcoming]));

  const hasActiveFilters =
    filters.status.length > 0 || filters.team.length > 0 || filters.serviceType.length > 0;
  const filterCount =
    filters.status.length + filters.team.length + filters.serviceType.length + (showCancelled ? 1 : 0);

  // Wheel effect: cards ride along an arc as they move away from the focus point.
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const list = listRef.current;
    if (!list || view !== "list") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0;
    function update() {
      frame = 0;
      // The focus point sits a little above the middle, where today opens.
      const focus = window.innerHeight * 0.4;
      const half = window.innerHeight / 2;
      for (const el of Array.from(list!.children) as HTMLElement[]) {
        const r = el.getBoundingClientRect();
        if (r.bottom < -200 || r.top > window.innerHeight + 200) continue;
        const d = Math.max(-1, Math.min(1, (r.top + r.height / 2 - focus) / (half + r.height / 2)));
        const a = Math.abs(d);
        // Slide left along an arc (no tilt, no resize): every card keeps the same shape.
        // At most 15px, so it stays inside the page padding and never adds sideways scroll.
        const angle = d * (Math.PI / 3);
        el.style.transform = `translateX(${(-30 * (1 - Math.cos(angle))).toFixed(1)}px)`;
        // filter, not opacity, so it stacks on the dimming of cancelled cards.
        el.style.filter = `opacity(${(1 - a * a * 0.55).toFixed(3)})`;
      }
    }
    function onScroll() {
      if (!frame) frame = requestAnimationFrame(update);
    }
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    const mo = new MutationObserver(onScroll);
    mo.observe(list, { childList: true, subtree: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      mo.disconnect();
      for (const el of Array.from(list.children) as HTMLElement[]) {
        el.style.transform = "";
        el.style.filter = "";
      }
    };
  }, [view, query, filters, showCancelled]);

  // Open on today / the next service whenever the list is shown.
  useEffect(() => {
    if (view !== "list") return;
    scrollToToday("instant");
  }, [view]);

  // After a search or filter change, bring Hoje back under the bar (results before it are just above).
  const firstFilterRun = useRef(true);
  useEffect(() => {
    if (firstFilterRun.current) {
      firstFilterRun.current = false;
      return;
    }
    if (view === "list") scrollToToday("instant");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, filters, showCancelled]);

  // Put the Hoje marker just below the search bar, which stays pinned at the top.
  function scrollToToday(behavior: ScrollBehavior) {
    const el = todayRef.current;
    if (!el) return;
    const bar = barRef.current;
    const covered = bar ? parseFloat(getComputedStyle(bar).top) + bar.offsetHeight : 0;
    window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - covered - 12, behavior });
  }

  // Offer a way back to today once it has scrolled out of view.
  useEffect(() => {
    const el = todayRef.current;
    if (!el || view !== "list") return;
    const io = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) setTodayOffscreen(null);
      else setTodayOffscreen(entry.boundingClientRect.top < 0 ? "above" : "below");
    });
    io.observe(el);
    return () => io.disconnect();
  }, [view]);

  function cardFor(tour: Tour, isPast: boolean) {
    return (
      <TourCard
        key={tour.id}
        tour={tour}
        myRate={myRates?.[tour.id]}
        past={isPast}
        guideName={teamMap?.[tour.teamId ?? ""]}
        isMyTour={!!currentUserId && tour.teamId === currentUserId}
        hasDuplicate={duplicateDates.has(dateKey(tour.date))}
        taskCount={taskCounts?.[tour.id]}
        canManageTasks={canManageTasks}
      />
    );
  }

  // Month headings, so you know where you are while scrolling.
  function withMonths(tours: Tour[], isPast: boolean, startAfter: string | null) {
    const out: ReactNode[] = [];
    let last = startAfter;
    for (const t of tours) {
      const m = monthLabel(t.date);
      if (m !== last) {
        out.push(
          <li key={`m-${isPast ? "p" : "f"}-${m}`} className="pt-4 first:pt-0 text-xs font-bold uppercase tracking-widest text-ink-muted">
            {m}
          </li>,
        );
        last = m;
      }
      out.push(cardFor(t, isPast));
    }
    return out;
  }

  const currentMonth = monthLabel(new Date().toISOString());
  const nothingAtAll = visiblePast.length + visibleToday.length + visibleUpcoming.length === 0;

  return (
    <div className="space-y-4">
      {/* Search + filters stay pinned at the top while the list scrolls */}
      <div ref={barRef} className={`sticky ${stickyTop} z-20 -mx-4 px-4 py-3 bg-paper/95 backdrop-blur border-b border-line-soft space-y-2`}>
      <div className="flex items-center gap-2">
        <div className="relative flex-1 min-w-0">
          <svg
            className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-ink-muted pointer-events-none"
            viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
            strokeLinecap="round" strokeLinejoin="round"
          >
            <circle cx="11" cy="11" r="8" />
            <path d="m21 21-4.35-4.35" />
          </svg>
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Pesquisar serviços…"
            className="w-full bg-bone text-ink placeholder-gray-400 text-sm rounded-xl pl-9 pr-9 py-2.5 focus:outline-none focus:bg-white transition-colors"
          />
          {query && (
            <button
              onClick={() => setQuery("")}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink"
            >
              ✕
            </button>
          )}
        </div>

        <div className="flex bg-bone rounded-xl p-0.5" role="group" aria-label="Vista">
          {([
            ["list", "Lista", <path key="p" d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />],
            ["calendar", "Calendário", <g key="g"><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></g>],
          ] as const).map(([value, label, icon]) => (
            <button
              key={value}
              type="button"
              onClick={() => setView(value)}
              aria-pressed={view === value}
              aria-label={label}
              className={`flex items-center gap-1.5 text-sm rounded-[10px] px-3 py-1.5 transition-colors ${
                view === value ? "bg-ink text-white" : "text-ink hover:text-ink"
              }`}
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                {icon}
              </svg>
              <span className="hidden sm:inline">{label}</span>
            </button>
          ))}
        </div>

        {showFilters && (
          <button
            type="button"
            onClick={() => setFiltersOpen((o) => !o)}
            aria-expanded={filtersOpen}
            className={`md:hidden shrink-0 text-sm rounded-xl px-3 py-2 transition-colors ${
              filtersOpen || filterCount > 0 ? "bg-ink text-white" : "bg-bone text-ink"
            }`}
          >
            Filtros{filterCount > 0 ? ` · ${filterCount}` : ""}
          </button>
        )}
      </div>

      {showFilters && (
        <div className={`${filtersOpen ? "flex" : "hidden"} md:flex flex-wrap items-center gap-2`}>
          <MultiSelectDropdown
            label="Status"
            options={statusOptions.map((s) => ({ value: s, label: s }))}
            selected={filters.status}
            onChange={(values) => setFilters((f) => ({ ...f, status: values }))}
          />

          <MultiSelectDropdown
            label="Equipa"
            options={teamOptions}
            searchable
            selected={filters.team}
            onChange={(values) => setFilters((f) => ({ ...f, team: values }))}
          />

          <MultiSelectDropdown
            label="Tipo"
            options={serviceTypeOptions.map((t) => ({ value: t, label: t }))}
            selected={filters.serviceType}
            onChange={(values) => setFilters((f) => ({ ...f, serviceType: values }))}
          />

          <label className="flex items-center gap-1.5 text-sm text-ink-muted pl-1 cursor-pointer">
            <input
              type="checkbox"
              checked={showCancelled}
              onChange={(e) => setShowCancelled(e.target.checked)}
              className="accent-white"
            />
            Mostrar Serviços Cancelados
          </label>

          {hasActiveFilters && (
            <button
              onClick={() => setFilters(EMPTY_FILTERS)}
              className="text-xs text-ink-muted hover:text-ink underline"
            >
              Limpar filtros
            </button>
          )}
        </div>
      )}
      </div>

      {/* List / calendar */}
      {view === "calendar" ? (
        <ServiceCalendar
          tours={calendarTours}
          renderTour={(tour, dayTours) => (
            <TourCard
              key={tour.id}
              tour={tour}
              myRate={myRates?.[tour.id]}
              past={!!tour.date && lisbonDayKey(tour.date) < lisbonDayKey(new Date().toISOString())}
              guideName={teamMap?.[tour.teamId ?? ""]}
              isMyTour={!!currentUserId && tour.teamId === currentUserId}
              hasDuplicate={dayTours.filter((t) => t.status !== "Cancelled" && t.status !== "Canceled").length > 1}
              taskCount={taskCounts?.[tour.id]}
              canManageTasks={canManageTasks}
            />
          )}
        />
      ) : nothingAtAll ? (
        <p className="text-sm text-ink-muted text-center py-8">
          {query || hasActiveFilters ? "Sem resultados" : "Sem serviços"}
        </p>
      ) : (
        <ul ref={listRef} className="flex flex-col gap-4 pb-20 [&>li]:will-change-transform [&>li]:origin-center">
          {visiblePast.length > 0 ? (
            withMonths(visiblePast, true, null)
          ) : (
            <li className="text-xs text-ink-muted text-center">Sem serviços anteriores</li>
          )}

          {/* Today marker — the list opens here */}
          <li ref={todayRef} className="pt-4">
            <div className="flex items-center gap-3">
              <span className="text-xs font-bold uppercase tracking-widest text-white bg-sage rounded-full px-3 py-1">
                Hoje
              </span>
              <span className="text-xs text-ink-muted first-letter:uppercase">{todayLabel()}</span>
              <span className="flex-1 h-px bg-sage/40" />
            </div>
            {visibleToday.length === 0 && (
              <p className="text-xs text-ink-muted mt-2">
                Sem serviços hoje{visibleUpcoming.length > 0 ? " · o próximo está logo abaixo" : ""}
              </p>
            )}
          </li>
          {visibleToday.map((tour) => (
            <TodayServiceCard
              key={tour.id}
              tour={tour}
              guideName={teamMap?.[tour.teamId ?? ""]}
              chefName={tour.chefName}
              driverName={tour.driverName}
              logisticsName={tour.logisticsName}
              isMyTour={!!currentUserId && tour.teamId === currentUserId}
              taskCount={taskCounts?.[tour.id]}
              canManageTasks={canManageTasks}
            />
          ))}

          {visibleUpcoming.length > 0 ? (
            withMonths(visibleUpcoming, false, currentMonth)
          ) : (
            <li className="text-xs text-ink-muted text-center">Sem serviços futuros</li>
          )}
        </ul>
      )}

      {view === "list" && todayOffscreen && !nothingAtAll && (
        <button
          type="button"
          onClick={() => scrollToToday("smooth")}
          className="fixed bottom-5 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1.5 bg-ink text-white text-sm font-semibold rounded-full px-4 py-2.5 shadow-lg"
        >
          {todayOffscreen === "above" ? "↑" : "↓"} Hoje
        </button>
      )}
    </div>
  );
}
