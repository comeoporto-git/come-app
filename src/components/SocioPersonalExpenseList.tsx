"use client";

import { netCost } from "@/lib/foreignVat";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { setSocioTransferenciaFeitaAction } from "@/actions/transactions";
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
  const [editing, setEditing] = useState<Transaction | null>(null);

  if (expenses.length === 0) return null;

  const transfers = computePendingTransfers(expenses);

  return (
    <section className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
      <div className="px-5 py-3.5 border-b border-gray-50">
        <h2 className="text-sm font-semibold text-[#32373c]">Despesas Pessoais a Redistribuir</h2>
        <p className="text-xs text-gray-400 mt-0.5">
          Despesas pagas com o cartão da empresa para uso pessoal de um sócio
        </p>
        {transfers.length > 0 && (
          <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2.5">
            {transfers.map((t) => (
              <span key={`${t.from}-${t.to}`} className="text-xs text-gray-500">
                <span className="font-medium text-gray-600">{t.from}</span> deve a{" "}
                <span className="font-medium text-gray-600">{t.to}</span>:{" "}
                <span className="font-semibold text-[#32373c]">€{t.amount.toFixed(2)}</span>
              </span>
            ))}
          </div>
        )}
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

// Amount each partner still owes each other partner, netted out per pair
// (a partner can both owe and be owed by the same person, since expenses
// for different partners' personal use are mixed together). The partner
// whose personal expense it was (socioPessoal) is the one who owes the
// others their share back.
function computePendingTransfers(expenses: Transaction[]): { from: string; to: string; amount: number }[] {
  const owedTo: Record<string, number> = {}; // key `${beneficiary}->${owed partner}`

  for (const e of expenses) {
    if (e.socioTransferenciaFeita) continue;
    const beneficiary = e.socioPessoal;
    if (!beneficiary) continue;
    const ownership = ownershipForDate(e.date);
    for (const p of PARTNERS) {
      if (p === beneficiary) continue;
      const amount = ((ownership[p] ?? 0) / 100) * splitBase(e);
      const key = `${beneficiary}->${p}`;
      owedTo[key] = (owedTo[key] ?? 0) + amount;
    }
  }

  const transfers: { from: string; to: string; amount: number }[] = [];
  for (let i = 0; i < PARTNERS.length; i++) {
    for (let j = i + 1; j < PARTNERS.length; j++) {
      const [a, b] = [PARTNERS[i], PARTNERS[j]];
      const net = (owedTo[`${a}->${b}`] ?? 0) - (owedTo[`${b}->${a}`] ?? 0);
      if (net > 0.005) transfers.push({ from: a, to: b, amount: net });
      else if (net < -0.005) transfers.push({ from: b, to: a, amount: -net });
    }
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
        <p className="text-sm font-semibold text-[#32373c] truncate">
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
