"use client";

import { netCost } from "@/lib/foreignVat";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { setSocioTransferenciaFeitaAction, settleSocioTransferenciasAction } from "@/actions/transactions";
import type { Transaction, Fornecedor } from "@/lib/notion";
import { PARTNERS, ownershipForDate } from "@/lib/constants";
import { EditExpenseModal } from "./EditExpenseModal";

export function SocioPersonalExpenseList({
  expenses,
  fornecedores = [],
}: {
  expenses: Transaction[];
  fornecedores?: Fornecedor[];
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<Transaction | null>(null);
  const [settling, setSettling] = useState(false);
  const [settleError, setSettleError] = useState<string | null>(null);

  if (expenses.length === 0) return null;

  const transfers = computePendingTransfers(expenses);
  const openIds = expenses.filter((e) => !e.socioTransferenciaFeita).map((e) => e.id);

  async function handleSettle() {
    const summary = transfers
      .map((t) => `${t.from} → ${t.to}: €${t.amount.toFixed(2)}`)
      .join("\n");
    const msg =
      `Saldar contas?\n\n${summary ? `Transferências a fazer:\n${summary}\n\n` : ""}` +
      `Todas as ${openIds.length} despesas em aberto serão marcadas como feitas.`;
    if (!window.confirm(msg)) return;
    setSettling(true);
    setSettleError(null);
    try {
      await settleSocioTransferenciasAction(openIds);
      router.refresh();
    } catch {
      setSettleError("Não foi possível saldar as contas. Tenta novamente.");
    } finally {
      setSettling(false);
    }
  }

  return (
    <section className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
      <div className="px-5 py-3.5 border-b border-gray-50">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-ink">Despesas Pessoais a Redistribuir</h2>
            <p className="text-xs text-gray-400 mt-0.5">
              Despesas pagas com o cartão da empresa para uso pessoal de um sócio
            </p>
          </div>
          {openIds.length > 0 && (
            <button
              type="button"
              onClick={handleSettle}
              disabled={settling}
              className="shrink-0 text-xs font-medium px-3 py-1.5 rounded-lg bg-ink text-white hover:opacity-90 disabled:opacity-50 transition-opacity"
            >
              {settling ? "A saldar…" : "Saldar contas"}
            </button>
          )}
        </div>
        {transfers.length > 0 && (
          <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2.5">
            {transfers.map((t) => (
              <span key={`${t.from}-${t.to}`} className="text-xs text-gray-500">
                <span className="font-medium text-gray-600">{t.from}</span> deve a{" "}
                <span className="font-medium text-gray-600">{t.to}</span>:{" "}
                <span className="font-semibold text-ink">€{t.amount.toFixed(2)}</span>
              </span>
            ))}
          </div>
        )}
        {settleError && <p className="text-xs text-red-500 mt-2">{settleError}</p>}
      </div>
      <ul className="divide-y divide-gray-50">
        {expenses.map((e) => (
          <SocioExpenseRow key={e.id} expense={e} onEdit={() => setEditing(e)} />
        ))}
      </ul>

      {editing && (
        <EditExpenseModal
          transaction={editing}
          tourId={editing.tourId ?? ""}
          fornecedores={fornecedores}
          userRole="Admin"
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  );
}

// Amount split between partners. VAT-exempt expenses logged with only a total
// (no IVA, taxFree 0) use the total, otherwise the split would show €0.
// Foreign VAT isn't recoverable, so it's part of the amount split.
function splitBase(e: Transaction): number {
  if (e.taxFree) return netCost(e);
  const noIva = !e.iva6 && !e.iva13 && !e.iva23 && !e.ivaForeign;
  return noIva ? Math.abs(e.totalCost) : 0;
}

// Settlement with the fewest transfers. First work out each partner's net
// balance across all open expenses (positive = is owed money, negative =
// owes money): the partner whose personal expense it was (socioPessoal) owes
// each other partner their ownership share of it. Then repeatedly pay the
// biggest creditor from the biggest debtor, which needs at most
// (partners - 1) transfers and never routes money through a middleman
// (e.g. "Manel → António → Bernardo" becomes "Manel → Bernardo").
function computePendingTransfers(expenses: Transaction[]): { from: string; to: string; amount: number }[] {
  const cents: Record<string, number> = {};
  for (const p of PARTNERS) cents[p] = 0;

  for (const e of expenses) {
    if (e.socioTransferenciaFeita) continue;
    const beneficiary = e.socioPessoal;
    if (!beneficiary) continue;
    const ownership = ownershipForDate(e.date);
    const base = splitBase(e);
    for (const p of PARTNERS) {
      if (p === beneficiary) continue;
      const amount = Math.round(((ownership[p] ?? 0) / 100) * base * 100);
      cents[p] = (cents[p] ?? 0) + amount;
      cents[beneficiary] = (cents[beneficiary] ?? 0) - amount;
    }
  }

  const creditors = Object.entries(cents).filter(([, c]) => c > 0).map(([name, c]) => ({ name, c }));
  const debtors = Object.entries(cents).filter(([, c]) => c < 0).map(([name, c]) => ({ name, c: -c }));

  const transfers: { from: string; to: string; amount: number }[] = [];
  while (creditors.length && debtors.length) {
    creditors.sort((a, b) => b.c - a.c);
    debtors.sort((a, b) => b.c - a.c);
    const cr = creditors[0];
    const db = debtors[0];
    const amount = Math.min(cr.c, db.c);
    if (amount > 0) transfers.push({ from: db.name, to: cr.name, amount: amount / 100 });
    cr.c -= amount;
    db.c -= amount;
    if (cr.c <= 0) creditors.shift();
    if (db.c <= 0) debtors.shift();
  }
  return transfers;
}

function SocioExpenseRow({ expense, onEdit }: { expense: Transaction; onEdit: () => void }) {
  const router = useRouter();
  const [marking, setMarking] = useState(false);
  const [done, setDone] = useState(!!expense.socioTransferenciaFeita);

  const payer = expense.socioPessoal ?? "";
  const ownership = ownershipForDate(expense.date);
  const base = splitBase(expense);
  const split = PARTNERS.map((p) => ({
    name: p,
    pct: ownership[p] ?? 0,
    amount: ((ownership[p] ?? 0) / 100) * base,
  })).filter((s) => s.pct > 0);
  const owed = split.filter((s) => s.name !== payer);

  async function handleToggle() {
    const next = !done;
    setMarking(true);
    setDone(next);
    try {
      await setSocioTransferenciaFeitaAction(expense.id, next);
      router.refresh();
    } catch {
      setDone(!next);
    } finally {
      setMarking(false);
    }
  }

  return (
    <li className={`px-5 py-3.5 flex items-start justify-between gap-3 transition-opacity ${done ? "opacity-50" : ""}`}>
      <button
        type="button"
        onClick={onEdit}
        title="Editar despesa"
        className="min-w-0 flex-1 text-left rounded-lg -mx-1.5 px-1.5 -my-1 py-1 hover:bg-gray-50 transition-colors"
      >
        <p className="text-sm font-semibold text-ink truncate">
          {expense.supplier || "—"} <span className="text-gray-400 font-normal">· {payer}</span>
        </p>
        <p className="text-xs text-gray-400">
          {expense.date ?? "—"} · €{base.toFixed(2)} sem IVA
        </p>
        <p className="text-xs text-gray-500 mt-1">
          Divisão:{" "}
          {split.map((s, i) => (
            <span key={s.name}>
              {i > 0 && " · "}
              <span className={s.name === payer ? "font-semibold text-gray-600" : ""}>
                {s.name} {s.pct}% €{s.amount.toFixed(2)}
              </span>
            </span>
          ))}
        </p>
        {payer && owed.length > 0 && (
          <p className="text-xs text-gray-500">
            {payer} transfere:{" "}
            {owed.map((o) => `${o.name} €${o.amount.toFixed(2)}`).join(" · ")}
          </p>
        )}
      </button>
      <label className="flex items-center gap-2 cursor-pointer select-none shrink-0">
        <div
          onClick={marking ? undefined : handleToggle}
          className={`w-5 h-5 rounded border-2 flex items-center justify-center transition-colors ${
            done ? "bg-emerald-500 border-emerald-500" : "border-gray-300 hover:bg-gray-50 cursor-pointer"
          }`}
        >
          {done && (
            <svg className="w-3 h-3 text-white" viewBox="0 0 12 12" fill="none">
              <path d="M2 6l3 3 5-5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          )}
        </div>
        <span className="text-xs font-medium text-gray-600">Feito</span>
      </label>
    </li>
  );
}
