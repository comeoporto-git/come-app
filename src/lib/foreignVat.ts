// IVA estrangeiro (ex.: faturas de Espanha a 10%). Fica separado das colunas
// iva6/13/23: não é IVA português e não se deduz na declaração periódica.
// Client-safe: no server imports.

export type ForeignVat = {
  ivaForeign: number;
  /** % (ex.: 10); null quando a fatura tem várias taxas */
  ivaForeignRate: number | null;
  /** ISO de 2 letras (ex.: "ES") */
  ivaCountry: string | null;
};

const r2 = (n: unknown) => Math.round((Number(n) || 0) * 100) / 100;

/** The Transaction fields for the foreign VAT on a scanned/edited invoice form. */
export function foreignVatFields(d: {
  ivaForeign?: number;
  ivaForeignRate?: number;
  country?: string;
}): ForeignVat {
  const ivaForeign = r2(d.ivaForeign);
  if (!ivaForeign) return { ivaForeign: 0, ivaForeignRate: null, ivaCountry: null };
  const country = String(d.country ?? "").trim().toUpperCase().slice(0, 2);
  return {
    ivaForeign,
    ivaForeignRate: Number(d.ivaForeignRate) || null,
    ivaCountry: country && country !== "PT" ? country : null,
  };
}

/** Form values (country/base/rate) back from a stored transaction. */
export function foreignVatForm(t: {
  taxFree?: number;
  ivaForeign?: number;
  ivaForeignRate?: number | null;
  ivaCountry?: string | null;
}): { country: string; baseForeign: number; ivaForeign: number; ivaForeignRate: number } {
  const ivaForeign = Math.abs(Number(t.ivaForeign) || 0);
  const rate = Number(t.ivaForeignRate) || 0;
  return {
    country: t.ivaCountry ?? (ivaForeign ? "" : "PT"),
    baseForeign: ivaForeign && rate ? r2(ivaForeign / (rate / 100)) : 0,
    ivaForeign,
    ivaForeignRate: rate,
  };
}

/** Short label, e.g. "IVA ES 10%", "IVA estrangeiro". */
export function foreignVatLabel(t: { ivaForeignRate?: number | null; ivaCountry?: string | null }): string {
  const parts = ["IVA", t.ivaCountry || "estrangeiro"];
  if (t.ivaForeignRate) parts.push(`${t.ivaForeignRate}%`);
  return parts.join(" ");
}

/**
 * Real cost of an expense before recoverable IVA: the base plus any foreign VAT,
 * which can't be deducted in Portugal and so is part of what the expense costs.
 */
export function netCost(t: { taxFree: number; ivaForeign?: number }): number {
  return Math.abs(Number(t.taxFree) || 0) + Math.abs(Number(t.ivaForeign) || 0);
}
