"use client";

import { useState } from "react";
import Link from "next/link";
import type { FinalisedSale, Transaction } from "@/lib/notion";
import { ClientInvoiceModal } from "./ClientInvoiceModal";
import { childrenSummary } from "@/lib/pricing";

function SaleCard({
  sale,
  earningsBySale,
  onClick,
}: {
  sale: FinalisedSale;
  earningsBySale: Record<string, Transaction>;
  onClick: () => void;
}) {
  const base = sale.serviceTotal + sale.transportTotal;
  const estimatedTotal = Math.round(base * 1.23 * 100) / 100;
  const existing = earningsBySale[sale.id];
  const existingTotal = existing ? Math.abs(existing.totalCost) : null;
  const isMatch = existingTotal !== null && Math.abs(existingTotal - estimatedTotal) < 0.02;

  return (
    <li
      onClick={onClick}
      className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 cursor-pointer hover:border-brand/30 active:scale-[0.99] transition-all"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex-1 min-w-0">
          <p className="text-sm font-bold text-gray-900 truncate">
            {sale.clientName || sale.saleId}
          </p>
          <p className="text-xs text-gray-500 truncate mt-0.5">{sale.serviceName}</p>
          <p className="text-xs text-gray-400 mt-0.5">{sale.date?.slice(0, 10) ?? "—"}</p>
        </div>
        <div className="text-right shrink-0">
          <Link
            href={`/guide/tours/${sale.id}`}
            onClick={(e) => e.stopPropagation()}
            className="text-xs text-brand font-mono font-semibold hover:underline"
          >
            {sale.saleId}
          </Link>
          {sale.numGuests > 0 && (
            <p className="text-xs text-gray-500 mt-0.5">{sale.numGuests} pax</p>
          )}
          {estimatedTotal > 0 && (
            <p className="text-sm font-semibold text-ink mt-0.5">
              €{estimatedTotal.toFixed(2)} c/ IVA
            </p>
          )}
        </div>
      </div>

      {sale.pricePerPax > 0 && sale.numGuests > 0 && (
        <div className="mt-2 pt-2 border-t border-gray-100 text-xs text-gray-400">
          <SaleBreakdown sale={sale} />
        </div>
      )}

      {existingTotal !== null && (
        <div className={`mt-2 pt-2 border-t border-gray-100 flex items-center justify-between text-xs ${isMatch ? "text-green-600" : "text-orange-500"}`}>
          <span>{isMatch ? "✓ Valor IN- coincide" : "⚠ Valor IN- difere"}</span>
          <span className="font-semibold">€{existingTotal.toFixed(2)} na transação</span>
        </div>
      )}

      <p className="text-xs text-gray-300 text-right mt-1">toque para faturar →</p>
    </li>
  );
}

function saleValue(sale: FinalisedSale, earningsBySale: Record<string, Transaction>): number {
  const existing = earningsBySale[sale.id];
  if (existing) return Math.abs(existing.totalCost);
  return Math.round((sale.serviceTotal + sale.transportTotal) * 1.23 * 100) / 100;
}

function SaleBreakdown({ sale }: { sale: FinalisedSale }) {
  return (
    <span>
      {sale.chargedPax} × €{sale.pricePerPax.toFixed(2)}/pax ({sale.priceTierLabel} pax)
      {childrenSummary(sale.children) && <> · crianças: {childrenSummary(sale.children)}</>}
      {sale.transportTotal > 0 && <> + transporte {sale.transportVehicle} €{sale.transportTotal.toFixed(2)}</>}
      {" "}+ IVA 23%
    </span>
  );
}

export function FaturasClientesList({
  sales,
  invoicedSales,
  earningsBySale,
}: {
  sales: FinalisedSale[];
  invoicedSales: FinalisedSale[];
  earningsBySale: Record<string, Transaction>;
}) {
  const [selected, setSelected] = useState<FinalisedSale | null>(null);

  const totalisedTotal = sales.reduce((sum, s) => sum + saleValue(s, earningsBySale), 0);
  const invoicedTotal  = invoicedSales.reduce((sum, s) => sum + saleValue(s, earningsBySale), 0);

  return (
    <>
      <div className="flex gap-3 mb-6">
        {sales.length > 0 && (
          <div className="flex-1 min-w-0 bg-white border border-line rounded-2xl p-4 overflow-hidden">
            <p className="text-xs font-semibold text-ink-muted uppercase tracking-wider mb-1">Por faturar</p>
            <p className="text-2xl font-bold text-ink truncate">€{totalisedTotal.toFixed(2)}</p>
            <p className="text-xs text-ink-muted mt-0.5">{sales.length} serviço{sales.length !== 1 ? "s" : ""} Finalised</p>
          </div>
        )}
        {invoicedSales.length > 0 && (
          <div className="flex-1 min-w-0 bg-white border border-line-soft rounded-2xl p-4 overflow-hidden">
            <p className="text-xs font-semibold text-ink-muted uppercase tracking-wider mb-1">Faturado</p>
            <p className="text-2xl font-bold text-ink-muted truncate">€{invoicedTotal.toFixed(2)}</p>
            <p className="text-xs text-ink-muted mt-0.5">{invoicedSales.length} serviço{invoicedSales.length !== 1 ? "s" : ""} Invoiced</p>
          </div>
        )}
      </div>

      {sales.length > 0 && (
        <ul className="space-y-3">
          {sales.map((sale) => (
            <SaleCard
              key={sale.id}
              sale={sale}
              earningsBySale={earningsBySale}
              onClick={() => setSelected(sale)}
            />
          ))}
        </ul>
      )}

      {invoicedSales.length > 0 && (
        <div className={sales.length > 0 ? "mt-8" : ""}>
          <p className="text-xs font-semibold text-ink-muted uppercase tracking-wider mb-3">
            Faturado
          </p>
          <ul className="space-y-3">
            {invoicedSales.map((sale) => {
              const existing = earningsBySale[sale.id];
              const existingTotal = existing ? Math.abs(existing.totalCost) : null;
              const base = sale.serviceTotal + sale.transportTotal;
              const estimatedTotal = Math.round(base * 1.23 * 100) / 100;

              return (
                <li
                  key={sale.id}
                  className="bg-white/80 rounded-2xl border border-gray-100 shadow-sm p-4 opacity-75"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-bold text-gray-900 truncate">
                          {sale.clientName || sale.saleId}
                        </p>
                        <span className="shrink-0 text-[10px] font-semibold text-green-700 bg-green-100 rounded-full px-2 py-0.5">
                          Faturado
                        </span>
                      </div>
                      <p className="text-xs text-gray-500 truncate mt-0.5">{sale.serviceName}</p>
                      <p className="text-xs text-gray-400 mt-0.5">{sale.date?.slice(0, 10) ?? "—"}</p>
                    </div>
                    <div className="text-right shrink-0">
                      <Link
                        href={`/guide/tours/${sale.id}`}
                        className="text-xs text-brand font-mono font-semibold hover:underline"
                      >
                        {sale.saleId}
                      </Link>
                      {sale.numGuests > 0 && (
                        <p className="text-xs text-gray-500 mt-0.5">{sale.numGuests} pax</p>
                      )}
                      {estimatedTotal > 0 && (
                        <p className="text-sm font-semibold text-ink mt-0.5">
                          €{estimatedTotal.toFixed(2)} c/ IVA
                        </p>
                      )}
                    </div>
                  </div>

                  {sale.pricePerPax > 0 && sale.numGuests > 0 && (
                    <div className="mt-2 pt-2 border-t border-gray-100 text-xs text-gray-400">
                      <SaleBreakdown sale={sale} />
                    </div>
                  )}

                  {existing?.invoiceId && (
                    <div className="mt-2 pt-2 border-t border-gray-100 flex items-center justify-between text-xs text-gray-500">
                      <span>Fatura</span>
                      <span className="font-semibold">{existing.invoiceId}</span>
                    </div>
                  )}

                  {existingTotal !== null && (
                    <div className="mt-1 flex items-center justify-between text-xs text-green-600">
                      <span>✓ Valor faturado</span>
                      <span className="font-semibold">€{existingTotal.toFixed(2)}</span>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {selected && (
        <ClientInvoiceModal
          sale={selected}
          existingTransaction={earningsBySale[selected.id] ?? null}
          onClose={() => setSelected(null)}
        />
      )}
    </>
  );
}
