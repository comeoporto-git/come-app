// Divisão de uma despesa por categoria de gasto (transactions.despesa_categorias).
// A mesma fatura pode juntar compras de tipos diferentes — peixe e uma vassoura
// no Continente — e a categoria do fornecedor só dá uma. Client-safe.

import { isMemberFeeMethod } from "@/lib/constants";

export type DespesaCategoriaLinha = {
  categoria: string;
  /** Detalhe dentro da categoria (ex.: Produto › Peixe e marisco). */
  subcategoria?: string;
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

/** Categorias de uma só coisa cuja fatura também é lida, mas só para o detalhe:
 *  todas as linhas ficam na categoria do fornecedor (ex.: Restaurante › Comida / Bebida). */
export const CATEGORIAS_SO_DETALHE = new Set(["Restaurante"]);

/** Subcategorias fixas por categoria. A IA usa estas e pode criar outras (guardadas
 *  em fornecedor_categorias com parent = categoria). */
export const SUBCATEGORIAS: Record<string, string[]> = {
  Produto: [
    "Peixe e marisco", "Carne", "Frutas e legumes", "Queijos e enchidos",
    "Padaria e pastelaria", "Mercearia", "Bebidas",
  ],
  Vinho: [
    "Vinho tinto", "Vinho branco", "Vinho rosé", "Espumante",
    "Vinho do Porto e fortificados", "Cerveja", "Destilados e licores",
  ],
  Material: [
    "Limpeza", "Descartáveis", "Utensílios de cozinha", "Embalagens",
    "Equipamento", "Papelaria e impressão",
  ],
  Decor: ["Flores e plantas", "Velas", "Têxteis", "Peças decorativas", "Iluminação", "Lavandaria"],
  Vestuario: ["Aventais", "Fardas", "Acessórios"],
  Gasolina: ["Combustível", "Portagens", "Estacionamento", "Lavagem"],
  Restaurante: ["Comida", "Bebida"],
};

/** Subcategoria mostrada quando a despesa não tem detalhe (fatura não lida). */
export const SEM_DETALHE = "Sem detalhe";

export const temSubcategorias = (categoria: string) => !!SUBCATEGORIAS[categoria];

/** Divisão feita pela IA que ainda não tem subcategoria numa categoria que as tem: ler de novo. */
export function faltaSubcategoria(d: DespesaCategorias | null | undefined): boolean {
  return !!d && d.fonte === "ai" && d.linhas.some((l) => temSubcategorias(l.categoria) && !l.subcategoria);
}

/** A despesa é candidata a ser dividida por categoria? Honorários e faturas de
 *  fee da equipa nunca são. */
export function podeDividirPorCategoria(opts: {
  fornecedorId: string | null | undefined;
  fornecedorCategoria: string | null | undefined;
  paymentMethod: string | null | undefined;
}): boolean {
  if (!opts.fornecedorId || isMemberFeeMethod(opts.paymentMethod)) return false;
  return !opts.fornecedorCategoria || CATEGORIAS_MISTAS.has(opts.fornecedorCategoria) || CATEGORIAS_SO_DETALHE.has(opts.fornecedorCategoria);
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
      subcategoria: String(l?.subcategoria ?? "").trim() || undefined,
      valor: Math.abs(Number(l?.valor) || 0),
      itens: Array.isArray(l?.itens) ? l.itens.map(String) : undefined,
    }))
    .filter((l: DespesaCategoriaLinha) => l.categoria && l.valor > 0);
  if (!linhas.length) return null;
  return { fonte: r.fonte === "manual" ? "manual" : "ai", linhas };
}

/** Junta linhas da mesma categoria (e subcategoria) e ordena da maior para a menor. */
export function mergeLinhas(linhas: DespesaCategoriaLinha[]): DespesaCategoriaLinha[] {
  const byCat = new Map<string, DespesaCategoriaLinha>();
  for (const l of linhas) {
    const sub = temSubcategorias(l.categoria) ? l.subcategoria?.trim() || undefined : undefined;
    const key = `${l.categoria}\u0000${sub ?? ""}`;
    const cur = byCat.get(key);
    if (cur) {
      cur.valor = Math.round((cur.valor + l.valor) * 100) / 100;
      cur.itens = [...(cur.itens ?? []), ...(l.itens ?? [])];
    } else {
      byCat.set(key, { categoria: l.categoria, ...(sub ? { subcategoria: sub } : {}), valor: Math.round(l.valor * 100) / 100, itens: [...(l.itens ?? [])] });
    }
  }
  return [...byCat.values()].sort((a, b) => b.valor - a.valor);
}

export type CustoParte = {
  label: string;
  /** Subcategoria (ex.: "Peixe e marisco"); "Sem detalhe" numa categoria com
   *  subcategorias quando a fatura não foi lida; undefined nas outras. */
  sub?: string;
  amount: number;
  /** A fatura foi dividida em 2+ categorias principais. */
  dividida: boolean;
};

/**
 * Como o custo de uma despesa se reparte por categorias nas análises.
 * Com divisão guardada (e despesa elegível) → o valor é repartido pela proporção
 * de cada linha; senão → tudo em `fallbackLabel` (categoria do fornecedor,
 * função da equipa ou "Outros"), como sempre. Pode haver várias partes com o
 * mesmo `label` (uma por subcategoria): quem soma por label obtém o total.
 */
export function custoPorCategoria(
  amount: number,
  tx: { fornecedorId: string | null; paymentMethod?: string; despesaCategorias?: DespesaCategorias | null },
  fornecedorCategoria: string | null | undefined,
  fallbackLabel: string,
): CustoParte[] {
  const d = tx.despesaCategorias;
  const elegivel = podeDividirPorCategoria({ fornecedorId: tx.fornecedorId, fornecedorCategoria, paymentMethod: tx.paymentMethod });
  const fallback = [{ label: fallbackLabel, sub: temSubcategorias(fallbackLabel) ? SEM_DETALHE : undefined, amount, dividida: false }];
  if (!d || !elegivel || d.linhas.length === 0) return fallback;
  const total = d.linhas.reduce((s, l) => s + l.valor, 0);
  if (total <= 0) return fallback;
  const dividida = new Set(d.linhas.map((l) => l.categoria)).size > 1;
  return d.linhas.map((l) => ({
    label: l.categoria,
    sub: temSubcategorias(l.categoria) ? l.subcategoria || SEM_DETALHE : undefined,
    amount: (amount * l.valor) / total,
    dividida,
  }));
}

/** Soma partes por um campo, da maior para a menor. */
export function somarPor<T>(items: T[], key: (t: T) => string | undefined, value: (t: T) => number): { label: string; total: number }[] {
  const m = new Map<string, number>();
  for (const it of items) {
    const k = key(it);
    if (k === undefined) continue;
    m.set(k, (m.get(k) ?? 0) + value(it));
  }
  return [...m.entries()].map(([label, total]) => ({ label, total })).sort((a, b) => b.total - a.total);
}
