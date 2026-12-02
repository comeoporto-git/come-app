"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { Transaction } from "@/lib/notion";
import { getSplitSetupAction, splitExpenseAction, type SplitSetup } from "@/actions/splits";

const eur = (n: number) => `€${n.toFixed(2)}`;
const toNum = (s: string) => Number(String(s).replace(",", "."));
const cents = (n: number) => Math.round(n * 100);

function fmtDate(iso: string | null) {
  if (!iso) return "—";
  return new Date(`${iso}T00:00:00`).toLocaleDateString("pt-PT", { day: "numeric", month: "short", year: "numeric" });
}

/**
 * Splits one despesa / honorários invoice across several services. The current
 * service takes whatever isn't given to the others, until its amount is typed.
 */
export function SplitExpenseModal({ transaction, onClose }: { transaction: Transaction; onClose: () => void }) {
  const router = useRouter();
  const [setup, setSetup] = useState<SplitSetup | null>(null);
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [currentTouched, setCurrentTouched] = useState(false);
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    getSplitSetupAction(transaction.id).then((s) => {
      setSetup(s);
      if (s.error) setError(s.error);
      if (s.currentSaleId) setAmounts({ [s.currentSaleId]: s.total.toFixed(2) });
    });
  }, [transaction.id]);

  const total = setup?.total ?? Math.abs(transaction.totalCost);
  const current = setup?.currentSaleId ?? null;
  const selectedIds = Object.keys(amounts);

  // Until typed, the current service gets the remainder.
  const effective = useMemo(() => {
    const out: Record<string, number> = {};
    for (const id of selectedIds) out[id] = toNum(amounts[id]);
    if (current && current in amounts && !currentTouched) {
      const others = selectedIds.filter((id) => id !== current).reduce((s, id) => s + (toNum(amounts[id]) || 0), 0);
      out[current] = Math.round((total - others) * 100) / 100;
    }
    return out;
  }, [amounts, selectedIds, current, currentTouched, total]);

  const sum = selectedIds.reduce((s, id) => s + (effective[id] || 0), 0);
  const diff = Math.round((total - sum) * 100) / 100;
  const byId = new Map((setup?.candidates ?? []).map((c) => [c.saleId, c]));
  const closedSelected = selectedIds.filter((id) => byId.get(id)?.closed);
  const valid = selectedIds.length >= 2
    && selectedIds.every((id) => effective[id] > 0)
    && cents(sum) === cents(total);

  function toggle(saleId: string) {
    setAmounts((prev) => {
      const next = { ...prev };
      if (saleId in next) delete next[saleId];
      else {
        const c = byId.get(saleId);
        next[saleId] = c?.suggested != null ? c.suggested.toFixed(2) : "";
      }
      return next;
    });
  }

  function splitEqually() {
    const n = selectedIds.length;
    if (!n) return;
    const each = Math.floor(cents(total) / n);
    const rest = cents(total) - each * n;
    setAmounts(Object.fromEntries(selectedIds.map((id, i) => [id, ((each + (i === n - 1 ? rest : 0)) / 100).toFixed(2)])));
    setCurrentTouched(true);
  }

  async function save() {
    setSaving(true);
    setError("");
    const res = await splitExpenseAction(
      transaction.id,
      selectedIds.map((saleId) => ({ saleId, amount: effective[saleId] })),
    );
    setSaving(false);
    if (res.error) { setError(res.error); return; }
    router.refresh();
    onClose();
  }

  const q = query.trim().toLowerCase();
  const list = (setup?.candidates ?? []).filter((c) =>
    c.saleId in amounts || !q || c.ref.toLowerCase().includes(q) || c.serviceName.toLowerCase().includes(q));

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40" onClick={onClose}>
      <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl max-h-[90vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="px-5 pt-5 pb-3 border-b border-gray-100">
          <h2 className="text-lg font-bold text-gray-900">Dividir por serviços</h2>
          <p className="text-sm text-gray-500">
            {transaction.supplier} · {transaction.invoiceId || "sem nº"} · <span className="font-semibold text-gray-800">{eur(total)}</span>
          </p>
          {setup?.isHonorarios && setup.personName && (
            <p className="text-xs text-gray-400 mt-1">Honorários de {setup.personName} — os serviços dele/dela, com o valor combinado em cada um.</p>
          )}
          {setup && !setup.isHonorarios && (
            <p className="text-xs text-gray-400 mt-1">Serviços até 60 dias antes ou depois da data da fatura.</p>
          )}
        </div>

        <div className="px-5 py-3 overflow-y-auto flex-1 space-y-2">
          {!setup ? (
            <p className="text-sm text-gray-400 py-6 text-center">A carregar serviços…</p>
          ) : setup.candidates.length === 0 ? (
            <p className="text-sm text-gray-400 py-6 text-center">Sem serviços para dividir.</p>
          ) : (
            <>
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Procurar serviço…"
                className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#667470]/30"
              />
              <ul className="space-y-1.5">
                {list.map((c) => {
                  const on = c.saleId in amounts;
                  const isCurrent = c.saleId === current;
                  const shown = isCurrent && !currentTouched && on ? (effective[c.saleId] || 0).toFixed(2) : amounts[c.saleId] ?? "";
                  return (
                    <li key={c.saleId} className={`rounded-xl border px-3 py-2 ${on ? "border-[#667470]/40 bg-[#667470]/5" : "border-gray-100"}`}>
                      <div className="flex items-center gap-3">
                        <input type="checkbox" checked={on} onChange={() => toggle(c.saleId)} className="w-4 h-4 accent-[#667470]" aria-label={`Incluir ${c.ref}`} />
                        <button type="button" onClick={() => toggle(c.saleId)} className="flex-1 min-w-0 text-left">
                          <p className="text-sm font-medium text-gray-800 truncate">{c.ref || c.serviceName || "Serviço"}</p>
                          <p className="text-xs text-gray-400 truncate">
                            {fmtDate(c.date)}{c.serviceName && c.ref ? ` · ${c.serviceName}` : ""}
                            {c.note ? ` · ${c.note}` : ""}
                            {c.suggested != null ? ` · combinado ${eur(c.suggested)}` : ""}
                          </p>
                          {c.closed && <p className="text-[11px] text-amber-700 font-semibold">⚠ Despesas deste serviço já fechadas</p>}
                        </button>
                        {on && (
                          <input
                            inputMode="decimal"
                            value={shown}
                            onChange={(e) => {
                              if (isCurrent) setCurrentTouched(true);
                              setAmounts((prev) => ({ ...prev, [c.saleId]: e.target.value }));
                            }}
                            aria-label={`Valor para ${c.ref}`}
                            className="w-24 rounded-lg border border-gray-200 px-2 py-1 text-sm text-right"
                          />
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>

        <div className="px-5 py-4 border-t border-gray-100 space-y-2">
          <div className="flex items-center justify-between text-sm">
            <span className="text-gray-500">{selectedIds.length} serviço(s) · soma {eur(sum)}</span>
            {diff !== 0 ? (
              <span className="text-red-600 font-semibold">{diff > 0 ? `Faltam ${eur(diff)}` : `Excede ${eur(-diff)}`}</span>
            ) : (
              <span className="text-emerald-700 font-semibold">✓ Soma {eur(total)}</span>
            )}
          </div>
          {selectedIds.length >= 2 && (
            <button type="button" onClick={splitEqually} className="text-xs text-[#667470] font-semibold hover:underline">
              Dividir em partes iguais
            </button>
          )}
          {closedSelected.length > 0 && (
            <p className="text-xs text-amber-700 bg-amber-50 rounded-lg px-3 py-2">
              {closedSelected.length === 1 ? "Um dos serviços tem" : `${closedSelected.length} serviços têm`} as despesas fechadas — a parte é adicionada na mesma.
            </p>
          )}
          {error && <p className="text-xs text-red-600 bg-red-50 rounded-lg px-3 py-2">{error}</p>}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={save}
              disabled={!valid || saving}
              className="flex-1 bg-[#32373c] text-white text-sm font-semibold py-2.5 rounded-xl disabled:opacity-40"
            >
              {saving ? "A dividir…" : "Dividir"}
            </button>
            <button type="button" onClick={onClose} className="flex-1 border border-gray-200 text-gray-600 text-sm font-semibold py-2.5 rounded-xl">
              Cancelar
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
