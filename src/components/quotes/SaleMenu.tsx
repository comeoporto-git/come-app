"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { addMomentWineAction, createQuoteAction } from "@/actions/eventQuotes";
import { DEFAULT_PAX_PER_BOTTLE, type QuoteStatus } from "@/lib/eventQuotes";
import { AFTER, BEFORE, serviceSheetText, type SheetSection } from "@/lib/serviceSheet";

const card = "bg-white rounded-2xl shadow-sm border border-gray-100 text-ink overflow-hidden";
const fmt = (n: number) => String(n).replace(".", ",");

export type MenuQuote = { id: string; name: string; status: QuoteStatus };

/** The event's menu, moment by moment (Admin). It lives in the quote: wines can be added here, the rest is edited there. */
export function SaleMenu({ saleId, quote, sections }: { saleId: string; quote: MenuQuote | null; sections: SheetSection[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const moments = sections.filter((s) => s.key !== BEFORE && s.key !== AFTER);

  function create() {
    setError("");
    start(async () => {
      const res = await createQuoteAction({ saleId });
      if (res.error !== undefined) setError(res.error);
      else router.push(`/admin/orcamentos/${res.id}#menu`);
    });
  }

  const button = "shrink-0 text-xs font-semibold bg-ink text-white rounded-xl px-3 py-2 hover:bg-port disabled:opacity-50";
  return (
    <section id="menu" className={card}>
      <div className="px-4 py-3 border-b border-gray-50 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-gray-700">Menu</h2>
          {quote && <p className="text-xs text-gray-500 truncate">Do orçamento {quote.name} · {quote.status}</p>}
        </div>
        {quote ? (
          <Link href={`/admin/orcamentos/${quote.id}#menu`} className={button}>{moments.length ? "Editar menu" : "+ Adicionar momentos"}</Link>
        ) : (
          <button type="button" onClick={create} disabled={pending} className={button}>{pending ? "A criar…" : "+ Criar menu"}</button>
        )}
      </div>
      {error && <p className="mx-4 mt-3 text-xs bg-rose-50 text-rose-700 rounded-xl px-3 py-2">{error}</p>}
      {moments.length === 0 ? (
        <p className="px-4 py-5 text-sm text-gray-500 text-center">
          {quote ? "Este orçamento ainda não tem momentos." : "O menu faz parte do orçamento: ao criá-lo, abre um orçamento novo para este serviço."}
        </p>
      ) : (
        <ol className="divide-y divide-gray-50">
          {moments.map((m, i) => (
            <li key={m.key} className="px-4 py-3 flex items-start gap-3">
              <span className="w-6 h-6 rounded-full bg-brand/10 text-brand text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">{i + 1}</span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-gray-800">{m.title}</p>
                {m.dish && <p className="text-sm text-gray-600">{m.dish}</p>}
                {m.drinks.map((d, j) => (
                  <p key={j} className="text-sm text-gray-600">
                    <span aria-hidden="true">🍷 </span>{d.name} <span className="text-xs text-gray-500">· {fmt(d.units)} garr.</span>
                  </p>
                ))}
                {quote && <AddWine quoteId={quote.id} moment={m.key} />}
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function AddWine({ quoteId, moment }: { quoteId: string; moment: string }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();

  function close() {
    setOpen(false);
    setName("");
    setPrice("");
    setError("");
  }
  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    start(async () => {
      try {
        const res = await addMomentWineAction(quoteId, moment, name, Number(price.replace(",", ".")));
        if (res.error !== undefined) setError(res.error);
        else close();
      } catch {
        setError("Sem ligação — não foi possível guardar");
      }
    });
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="mt-1 py-1 text-xs font-semibold text-brand-hover hover:text-ink" aria-label={`Adicionar vinho a ${moment}`}>
        + Vinho
      </button>
    );
  }
  const input = "min-w-0 border border-gray-200 rounded-xl px-3 py-1.5 text-sm focus:outline-none focus:border-brand";
  return (
    <form onSubmit={submit} className="mt-2 space-y-1.5">
      <div className="flex flex-wrap gap-2">
        <input value={name} onChange={(e) => setName(e.target.value)} autoFocus placeholder="Vinho (ex.: Alvarinho Soalheiro)" aria-label="Nome do vinho" className={`${input} flex-1 basis-48`} />
        <input value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" placeholder="€/garrafa" aria-label="Preço por garrafa sem IVA" className={`${input} w-24`} />
        <button type="submit" disabled={pending || !name.trim()} className="text-xs font-semibold bg-ink text-white rounded-xl px-3 py-2 disabled:opacity-40">{pending ? "A guardar…" : "Adicionar"}</button>
        <button type="button" onClick={close} className="text-xs text-gray-500 hover:text-ink px-1">Cancelar</button>
      </div>
      <p className="text-[11px] text-gray-500">Preço s/ IVA. Conta 1 garrafa para {DEFAULT_PAX_PER_BOTTLE} pessoas; muda-o em Editar menu.</p>
      {error && <p className="text-xs text-rose-700">{error}</p>}
    </form>
  );
}

// Prints only the sheet: everything outside it is taken out of the layout, so no blank pages follow.
const PRINT_CSS = `
@media print {
  @page { size: A4; margin: 14mm; }
  body *:has(#folha-servico) { display: block !important; margin: 0 !important; padding: 0 !important; max-width: none !important; min-height: 0 !important; }
  body:has(#folha-servico) > *:not(:has(#folha-servico)),
  body *:has(#folha-servico) > *:not(:has(#folha-servico)):not(#folha-servico) { display: none !important; }
  #folha-servico { box-shadow: none !important; border: 0 !important; overflow: visible !important; }
  #folha-servico li { break-inside: avoid; }
  html, body { background: #fff !important; min-height: 0 !important; }
}`;

/** Folha de serviço for the team: what to do at each moment. No prices. */
export function ServiceSheet({ heading, sections, draft, bookedGuests }: {
  /** Event name, date and place, restrictions: one line each. */
  heading: string[];
  sections: SheetSection[];
  /** Set (Admin only) while the quote isn't accepted yet. */
  draft?: boolean;
  /** Set (Admin only) when the booking has a different number of guests from the quote. */
  bookedGuests?: number;
}) {
  const [copied, setCopied] = useState("");
  const outdated = sections.filter((s) => s.outdated);

  async function copy() {
    try {
      await navigator.clipboard.writeText(serviceSheetText(heading, sections));
      setCopied("Copiado ✓");
    } catch {
      setCopied("Não foi possível copiar");
    }
    setTimeout(() => setCopied(""), 2500);
  }

  const button = "text-xs font-semibold border border-line bg-white rounded-xl px-3 py-2 hover:bg-gray-50";
  return (
    <section id="folha-servico" className={card}>
      <style>{PRINT_CSS}</style>
      <div className="px-4 py-3 border-b border-gray-50 flex items-start justify-between gap-2 flex-wrap">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-gray-700">Folha de serviço</h2>
          {heading.map((h) => <p key={h} className="text-xs text-gray-500">{h}</p>)}
        </div>
        <div className="flex gap-2 print:hidden">
          <button type="button" onClick={copy} className={button}>{copied || "Copiar"}</button>
          <button type="button" onClick={() => window.print()} className={button}>Imprimir</button>
        </div>
      </div>
      {draft && (
        <p className="mx-4 mt-3 text-xs bg-amber-50 text-amber-800 rounded-xl px-3 py-2 print:hidden">
          Só tu vês esta folha: a equipa passa a vê-la quando o orçamento estiver Aceite.
        </p>
      )}
      {bookedGuests !== undefined && (
        <p className="mx-4 mt-3 text-xs bg-amber-50 text-amber-800 rounded-xl px-3 py-2 print:hidden">
          O serviço tem {bookedGuests} pax, mas o orçamento foi feito para outro número. As quantidades desta folha são as do orçamento.
        </p>
      )}
      {draft !== undefined && outdated.length > 0 && (
        <p className="mx-4 mt-3 text-xs bg-amber-50 text-amber-800 rounded-xl px-3 py-2 print:hidden">
          O menu mudou depois de editares os passos de {outdated.map((s) => s.title).join(", ")}. Confirma-os no orçamento.
        </p>
      )}
      <ol className="divide-y divide-gray-50">
        {sections.map((s) => (
          <li key={s.key} className="px-4 py-3">
            <p className="text-sm font-semibold text-gray-800">
              {s.title}
              {s.dish && <span className="font-normal text-gray-600"> — {s.dish}</span>}
            </p>
            <ol className="mt-1.5 space-y-1.5 list-decimal list-outside pl-5 text-[15px] text-gray-800 marker:text-gray-400">
              {s.steps.map((t, i) => <li key={i}>{t}</li>)}
            </ol>
            {s.material.length > 0 && (
              <p className="mt-2 text-xs text-gray-500">Material: {s.material.map((m) => `${m.name} (${fmt(m.units)})`).join(" · ")}</p>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
