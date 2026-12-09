"use client";

import { useState } from "react";

export type ForeignVatField = "country" | "baseForeign" | "ivaForeign" | "ivaForeignRate";

/**
 * Row for VAT charged by another country (e.g. Spain 10%) in the IVA breakdown
 * tables. Kept apart from 6/13/23%: it isn't Portuguese IVA and isn't deductible.
 * Collapsed to a link until there's a value or the user opens it.
 */
export function ForeignVatRow({
  country,
  baseForeign,
  ivaForeign,
  ivaForeignRate,
  onChange,
}: {
  country?: string;
  baseForeign?: number;
  ivaForeign?: number;
  ivaForeignRate?: number;
  onChange: (field: ForeignVatField, value: string | number) => void;
}) {
  const hasValue = !!(baseForeign || ivaForeign);
  const [open, setOpen] = useState(hasValue);
  if (!open && !hasValue) {
    return (
      <div className="px-3 py-1.5 border-t border-gray-100">
        <button type="button" onClick={() => { setOpen(true); if (!country || country === "PT") onChange("country", "ES"); }}
          className="text-xs text-gray-400 hover:text-gray-600 underline">
          + IVA estrangeiro (ex.: Espanha)
        </button>
      </div>
    );
  }

  // Base or rate typed → fill in the IVA, as the other rows' amounts would be.
  function setBaseOrRate(field: "baseForeign" | "ivaForeignRate", value: number) {
    onChange(field, value);
    const base = field === "baseForeign" ? value : Number(baseForeign) || 0;
    const rate = field === "ivaForeignRate" ? value : Number(ivaForeignRate) || 0;
    if (base > 0 && rate > 0) onChange("ivaForeign", Math.round(base * rate) / 100);
  }

  return (
    <div className="border-t border-gray-100 bg-amber-50/40">
      <div className="grid grid-cols-3 gap-1 px-2 py-1.5">
        <span className="flex items-center gap-1 pl-1">
          <input value={country === "PT" ? "" : (country ?? "")} maxLength={2} placeholder="ES"
            onChange={(e) => onChange("country", e.target.value.toUpperCase())}
            title="País (código de 2 letras)"
            className="input text-xs py-1 px-1 w-9 text-center uppercase" />
          <input type="number" step="0.5" min="0" value={ivaForeignRate || ""} placeholder="%"
            onChange={(e) => setBaseOrRate("ivaForeignRate", parseFloat(e.target.value) || 0)}
            title="Taxa de IVA (%)"
            className="input text-xs py-1 px-1 w-11 text-right" />
          <span className="text-xs text-gray-400">%</span>
        </span>
        <input type="number" step="0.01" min="0" value={baseForeign || ""} placeholder="0.00"
          onChange={(e) => setBaseOrRate("baseForeign", parseFloat(e.target.value) || 0)}
          className="input text-right text-sm py-1 px-2" />
        <input type="number" step="0.01" min="0" value={ivaForeign || ""} placeholder="0.00"
          onChange={(e) => onChange("ivaForeign", parseFloat(e.target.value) || 0)}
          className="input text-right text-sm py-1 px-2" />
      </div>
      <p className="px-3 pb-1.5 text-[11px] text-amber-700">
        IVA estrangeiro — não dedutível em Portugal (fica separado do IVA 6/13/23%).
      </p>
    </div>
  );
}
