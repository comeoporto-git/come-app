type Item = { id: string; name: string; label: string; /** Read from Google for that day, not from the usual weekly schedule. */ live: boolean };

/** Red warning at the top of a service: suggested restaurants closed on the day, and the ones that are open. */
export function ClosedRestaurantsBanner({ closed, open }: { closed: Item[]; open: Item[] }) {
  if (!closed.length) return null;
  return (
    <a
      href="#restaurantes"
      role="alert"
      className="mb-5 flex items-start gap-3 rounded-2xl bg-red-600 px-4 py-4 text-white shadow-sm hover:bg-red-700 transition-colors"
    >
      <span className="text-2xl leading-none" aria-hidden="true">⚠️</span>
      <span className="flex-1 min-w-0">
        <span className="block text-xs font-semibold uppercase tracking-wide">
          {closed.length === 1 ? "Restaurante fechado no dia do serviço" : "Restaurantes fechados no dia do serviço"}
        </span>
        {closed.map((r) => (
          <span key={r.id} className="mt-1 block">
            <span className="block text-lg font-bold leading-tight">{r.name.trim()}</span>
            <span className="block text-sm">{r.label}</span>
          </span>
        ))}
        <span className="mt-2 block border-t border-white/30 pt-2 text-sm">
          {open.length ? <>Abertos: <strong>{open.map((r) => r.name.trim()).join(", ")}</strong>{open.some((r) => !r.live) && " (pelo horário habitual, liga a confirmar)"}</> : <strong>Nenhum dos sugeridos está aberto.</strong>}
        </span>
      </span>
    </a>
  );
}
