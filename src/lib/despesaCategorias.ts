// Divisão de uma despesa por categoria de gasto (transactions.despesa_categorias).
// A mesma fatura pode juntar compras de tipos diferentes — peixe e uma vassoura
// no Continente — e a categoria do fornecedor só dá uma. Client-safe.

import { isMemberFeeMethod } from "@/lib/constants";

export type DespesaCategoriaLinha = {
  categoria: string;
  /** Valor com IVA lido da fatura. Só conta a proporção entre linhas. */
  valor: number;
  itens?: string[];
};

export type DespesaCategorias = {
  fonte: "ai" | "manual";
  linhas: DespesaCategoriaLinha[];
};

/** Categorias de fornecedor que podem juntar compras de vários tipos: só estas
 *  são lidas linha a linha. Restaurantes, transfers, serviços… são sempre a
 *  categoria do fornecedor. */
export const CATEGORIAS_MISTAS = new Set(["Produto", "Material", "Vinho", "Decor", "Vestuario", "Gasolina"]);

/** A despesa é candidata a ser dividida por categoria? Honorários e faturas de
 *  fee da equipa nunca são. */
export function podeDividirPorCategoria(opts: {
  fornecedorId: string | null | undefined;
  fornecedorCategoria: string | null | undefined;
  paymentMethod: string | null | undefined;
}): boolean {
  if (!opts.fornecedorId || isMemberFeeMethod(opts.paymentMethod)) return false;
  return !opts.fornecedorCategoria || CATEGORIAS_MISTAS.has(opts.fornecedorCategoria);
}

/** Lê o JSON guardado; devolve null se estiver vazio ou mal formado. */
export function parseDespesaCategorias(raw: unknown): DespesaCategorias | null {
  if (!raw || typeof raw !== "object") return null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const r = raw as any;
  if (!Array.isArray(r.linhas)) return null;
  const linhas: DespesaCategoriaLinha[] = r.linhas
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .map((l: any) => ({
      categoria: String(l?.categoria ?? "").trim(),
      valor: Math.abs(Number(l?.valor) || 0),
      itens: Array.isArray(l?.itens) ? l.itens.map(String) : undefined,
    }))
    .filter((l: DespesaCategoriaLinha) => l.categoria && l.valor > 0);
  if (!linhas.length) return null;
  return { fonte: r.fonte === "manual" ? "manual" : "ai", linhas };
}

/** Junta linhas da mesma categoria e ordena da maior para a menor. */
export function mergeLinhas(linhas: DespesaCategoriaLinha[]): DespesaCategoriaLinha[] {
  const byCat = new Map<string, DespesaCategoriaLinha>();
  for (const l of linhas) {
    const cur = byCat.get(l.categoria);
    if (cur) {
      cur.valor = Math.round((cur.valor + l.valor) * 100) / 100;
      cur.itens = [...(cur.itens ?? []), ...(l.itens ?? [])];
    } else {
      byCat.set(l.categoria, { categoria: l.categoria, valor: Math.round(l.valor * 100) / 100, itens: [...(l.itens ?? [])] });
    }
  }
  return [...byCat.values()].sort((a, b) => b.valor - a.valor);
}

/**
 * Como o custo de uma despesa se reparte por categorias nas análises.
 * Com divisão guardada (e despesa elegível) → o valor é repartido pela proporção
 * de cada categoria; senão → tudo em `fallbackLabel` (categoria do fornecedor,
 * função da equipa ou "Outros"), como sempre.
 */
export function custoPorCategoria(
  amount: number,
  tx: { fornecedorId: string | null; paymentMethod?: string; despesaCategorias?: DespesaCategorias | null },
  fornecedorCategoria: string | null | undefined,
  fallbackLabel: string,
): { label: string; amount: number; dividida: boolean }[] {
  const d = tx.despesaCategorias;
  const elegivel = podeDividirPorCategoria({ fornecedorId: tx.fornecedorId, fornecedorCategoria, paymentMethod: tx.paymentMethod });
  if (!d || !elegivel || d.linhas.length === 0) return [{ label: fallbackLabel, amount, dividida: false }];
  const total = d.linhas.reduce((s, l) => s + l.valor, 0);
  if (total <= 0) return [{ label: fallbackLabel, amount, dividida: false }];
  return d.linhas.map((l) => ({ label: l.categoria, amount: (amount * l.valor) / total, dividida: d.linhas.length > 1 }));
}
