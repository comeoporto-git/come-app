// Server-only: lê a fatura de uma despesa e guarda a divisão por categoria de
// gasto em transactions.despesa_categorias. Chamado em segundo plano quando
// uma despesa com fatura é registada/alterada e pelo backfill das antigas.

import { after } from "next/server";
import { supabase, updateTransactionRow, getCustomFornecedorCategorias, createFornecedorCategoria, getCustomSubcategorias, createSubcategoria } from "@/lib/notion";
import { CATEGORIA_NAMES } from "@/lib/fornecedor-categories";
import { categorizeInvoiceLines } from "@/lib/invoiceAi";
import { isBlobFileUrl } from "@/lib/fileUrl";
import {
  CATEGORIAS_MISTAS,
  CATEGORIAS_SO_DETALHE,
  SUBCATEGORIAS,
  SEM_DETALHE,
  mergeLinhas,
  parseDespesaCategorias,
  podeDividirPorCategoria,
  type DespesaCategorias,
} from "@/lib/despesaCategorias";

type MediaType = "image/jpeg" | "image/png" | "image/webp" | "image/gif" | "application/pdf";

function mediaTypeOf(url: string, contentType: string): MediaType {
  const lower = url.toLowerCase();
  if (contentType.includes("pdf") || lower.includes(".pdf")) return "application/pdf";
  if (contentType.includes("png") || lower.includes(".png")) return "image/png";
  if (contentType.includes("webp") || lower.includes(".webp")) return "image/webp";
  if (contentType.includes("gif") || lower.includes(".gif")) return "image/gif";
  return "image/jpeg";
}

/**
 * Phone photos of receipts can be well over the AI's 10 MB image limit. Big
 * images are turned upright and scaled to fit 2400 px as JPEG: still sharp
 * enough to read every line, a fraction of the size. PDFs go as they are.
 */
async function shrinkImage(data: Buffer, mediaType: MediaType): Promise<{ data: Buffer; mediaType: MediaType }> {
  if (mediaType === "application/pdf" || data.length <= 3_000_000) return { data, mediaType };
  const { default: sharp } = await import("sharp");
  const out = await sharp(data, { failOn: "none" })
    .rotate()
    .resize({ width: 2400, height: 2400, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 82 })
    .toBuffer();
  return { data: out, mediaType: "image/jpeg" };
}

export type CategorizeOutcome = "done" | "copied" | "skipped" | "cleared";

/**
 * Divide uma despesa por categoria a partir da sua fatura.
 * - Sem `force`, não mexe numa despesa que já tem divisão (nem nas manuais).
 * - Honorários, faturas de fee e fornecedores de uma só categoria (restaurantes,
 *   transfers…) ficam sem divisão: se tinham uma feita pela IA, é apagada.
 * - Numa fatura dividida entre serviços, todas as partes ficam com a mesma divisão.
 */
export async function categorizeTransaction(id: string, opts: { force?: boolean } = {}): Promise<CategorizeOutcome> {
  const { data: tx, error } = await supabase
    .from("transactions")
    .select("id, valor, type, notion_id, fatura_url, fornecedor_id, metodo_pagamento, despesa_categorias, split_group_id, sale_id")
    .eq("id", id)
    .maybeSingle();
  if (error || !tx) return "skipped";
  if (tx.type === "Earning" || String(tx.notion_id ?? "").startsWith("IN -") || Number(tx.valor) > 0) return "skipped";

  const current = parseDespesaCategorias(tx.despesa_categorias);
  let fornecedor: { name: string; categoria: string | null } | null = null;
  if (tx.fornecedor_id) {
    const { data } = await supabase.from("fornecedores").select("name, categoria").eq("id", tx.fornecedor_id).maybeSingle();
    fornecedor = data ? { name: data.name as string, categoria: (data.categoria as string | null) ?? null } : null;
  }
  const elegivel = podeDividirPorCategoria({
    fornecedorId: tx.fornecedor_id,
    fornecedorCategoria: fornecedor?.categoria,
    paymentMethod: tx.metodo_pagamento,
  });
  if (!elegivel) {
    if (current?.fonte === "ai") {
      await updateTransactionRow(id, { despesa_categorias: null });
      return "cleared";
    }
    return "skipped";
  }
  if (current && !opts.force) return "skipped";
  if (!tx.fatura_url || !isBlobFileUrl(tx.fatura_url)) return "skipped";

  // Outra parte da mesma fatura já foi lida: reaproveita.
  if (!opts.force && tx.split_group_id) {
    const { data: siblings } = await supabase
      .from("transactions")
      .select("despesa_categorias")
      .eq("split_group_id", tx.split_group_id)
      .not("despesa_categorias", "is", null)
      .limit(1);
    const copy = parseDespesaCategorias(siblings?.[0]?.despesa_categorias);
    if (copy) {
      await supabase.from("transactions").update({ despesa_categorias: copy }).eq("id", id);
      return "copied";
    }
  }

  const res = await fetch(tx.fatura_url);
  if (!res.ok) throw new Error(`Não foi possível abrir a fatura (HTTP ${res.status})`);
  const { data: fileData, mediaType } = await shrinkImage(
    Buffer.from(await res.arrayBuffer()),
    mediaTypeOf(tx.fatura_url, res.headers.get("content-type") ?? ""),
  );
  const base64 = fileData.toString("base64");

  // The usual mixed categories, plus any created in the app (including ones the AI
  // created on earlier receipts, so they get reused) and the supplier's own.
  // Transfer is offered too: delivery fees on a shop's invoice ("Transporte Urbano") go there.
  // A restaurant's invoice is read only for the detail (Comida / Bebida): every line
  // stays Restaurante, so a bottle of wine at lunch doesn't turn into "Vinho".
  const soDetalhe = fornecedor?.categoria && CATEGORIAS_SO_DETALHE.has(fornecedor.categoria) ? fornecedor.categoria : null;
  const categories = soDetalhe ? [soDetalhe]
    : [...new Set([...CATEGORIAS_MISTAS, "Transfer", ...(await getCustomFornecedorCategorias()), ...(fornecedor?.categoria ? [fornecedor.categoria] : [])])];
  const subcategories: Record<string, string[]> = {};
  for (const [cat, fixed] of Object.entries(SUBCATEGORIAS)) {
    if (soDetalhe && cat !== soDetalhe) continue;
    subcategories[cat] = soDetalhe ? [...fixed] : [...new Set([...fixed, ...(await getCustomSubcategorias(cat))])];
  }
  const read = await categorizeInvoiceLines(base64, mediaType, {
    supplier: fornecedor?.name ?? String(tx.notion_id ?? ""),
    supplierCategory: fornecedor?.categoria ?? null,
    categories,
    subcategories,
  });
  if (!read.length) return "skipped";
  // Restaurant: only its own category and its fixed subcategories (no new ones).
  const lines = soDetalhe
    ? read.map((l) => ({ ...l, categoria: soDetalhe, subcategoria: subcategories[soDetalhe]?.includes(l.subcategoria ?? "") ? l.subcategoria : undefined }))
    : read;

  // A line that fits none of the existing categories gets a new one: register it
  // so it shows up in the app's category lists and is offered on the next receipts.
  const known = new Set([...categories, ...CATEGORIA_NAMES]);
  for (const nova of new Set(lines.map((l) => l.categoria).filter((c) => !known.has(c)))) {
    try { await createFornecedorCategoria(nova); } catch (e) { console.error("[despesaCategorias] nova categoria", nova, e); }
  }
  for (const l of lines) {
    if (!l.subcategoria || subcategories[l.categoria]?.includes(l.subcategoria)) continue;
    subcategories[l.categoria]?.push(l.subcategoria);
    try { await createSubcategoria(l.subcategoria, l.categoria); } catch (e) { console.error("[despesaCategorias] nova subcategoria", l.subcategoria, e); }
  }

  const value: DespesaCategorias = {
    fonte: "ai",
    // A line the AI couldn't place in a subcategory is marked "Sem detalhe", so it isn't re-read on every backfill.
    linhas: mergeLinhas(lines.map((l) => ({
      categoria: l.categoria,
      subcategoria: l.subcategoria ?? (SUBCATEGORIAS[l.categoria] ? SEM_DETALHE : undefined),
      valor: l.valor,
      itens: l.descricao ? [l.descricao] : [],
    }))),
  };
  const err = await updateTransactionRow(id, { despesa_categorias: value });
  if (err) throw new Error(err);
  return "done";
}

/** Corre `categorizeTransaction` depois de a resposta ser enviada; falhas só ficam no log. */
export function categorizeLater(id: string | null | undefined, opts: { force?: boolean } = {}): void {
  if (!id) return;
  after(async () => {
    try {
      await categorizeTransaction(id, opts);
    } catch (e) {
      console.error("[despesaCategorias]", id, e instanceof Error ? e.message : e);
    }
  });
}
