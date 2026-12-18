"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { recategorizeExpenseAction, setDespesaCategoriasAction } from "@/actions/transactions";
import { SEM_DETALHE, SUBCATEGORIAS, type DespesaCategoriaLinha, type DespesaCategorias } from "@/lib/despesaCategorias";
import { categoriaBadgeClass, mergeCategorias } from "@/lib/fornecedor-categories";

/**
 * "Divisão por categoria" de uma despesa: a mesma fatura pode juntar compras de
 * tipos diferentes (peixe + vassoura). Mostra o que a IA leu e deixa corrigir.
 * Guarda à parte do resto do formulário.
 */
export function DespesaCategoriasEditor({
  transactionId,
  value,
  fornecedorCategoria,
  hasInvoice,
  expenseTotal,
}: {
  transactionId: string;
  value: DespesaCategorias | null | undefined;
  fornecedorCategoria: string | null;
  hasInvoice: boolean;
  expenseTotal: number;
}) {
  const router = useRouter();
  const [saved, setSaved] = useState<DespesaCategorias | null>(value ?? null);
  const [linhas, setLinhas] = useState<DespesaCategoriaLinha[]>(value?.linhas ?? []);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState<"" | "ai" | "save">("");
  const [error, setError] = useState("");
  const categorias = mergeCategorias([fornecedorCategoria, ...linhas.map((l) => l.categoria)]);
  // Subcategorias oferecidas: as fixas e as que já aparecem nesta despesa (criadas pela IA).
  const subsOf = (categoria: string) => SUBCATEGORIAS[categoria]
    ? [...new Set([...SUBCATEGORIAS[categoria], ...[...(saved?.linhas ?? []), ...linhas].filter((l) => l.categoria === categoria && l.subcategoria && l.subcategoria !== SEM_DETALHE).map((l) => l.subcategoria!)])]
    : [];
  const sum = linhas.reduce((s, l) => s + (Number(l.valor) || 0), 0);
  const total = Math.abs(expenseTotal);

  async function readWithAi() {
    setBusy("ai"); setError("");
    const res = await recategorizeExpenseAction(transactionId);
    setBusy("");
    if (res.error) { setError(res.error); return; }
    setSaved(res.value ?? null);
    setLinhas(res.value?.linhas ?? []);
    setEditing(false);
    router.refresh();
  }

  async function save() {
    setBusy("save"); setError("");
    const res = await setDespesaCategoriasAction(transactionId, linhas);
    setBusy("");
    if (res.error) { setError(res.error); return; }
    const clean = linhas.filter((l) => l.categoria && l.valor > 0);
    setSaved(clean.length ? { fonte: "manual", linhas: clean } : null);
    setEditing(false);
    router.refresh();
  }

  function startEditing() {
    setLinhas(saved?.linhas.length ? saved.linhas : [{ categoria: fornecedorCategoria ?? "Produto", valor: total, itens: [] }]);
    setEditing(true);
  }

  const setLinha = (i: number, patch: Partial<DespesaCategoriaLinha>) =>
    setLinhas((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  return (
    <div className="rounded-xl border border-gray-100 bg-gray-50/60 p-3">
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <label className="text-xs text-gray-500">Divisão por categoria</label>
        {!editing && (
          <div className="flex gap-3 text-xs">
            {hasInvoice && (
              <button type="button" onClick={readWithAi} disabled={!!busy} className="text-brand font-medium disabled:opacity-50">
                {busy === "ai" ? "A ler…" : saved ? "Ler de novo" : "Ler fatura com IA"}
              </button>
            )}
            <button type="button" onClick={startEditing} disabled={!!busy} className="text-gray-500 font-medium disabled:opacity-50">
              Editar
            </button>
          </div>
        )}
      </div>

      {!editing && (
        saved ? (
          <ul className="space-y-1">
            {saved.linhas.map((l) => (
              <li key={`${l.categoria}›${l.subcategoria ?? ""}`} className="text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span>
                    <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-medium ${categoriaBadgeClass(l.categoria)}`}>{l.categoria}</span>
                    {l.subcategoria && <span className="ml-1.5 text-gray-500">{l.subcategoria}</span>}
                  </span>
                  <span className="tabular-nums text-gray-700">€{l.valor.toFixed(2)}</span>
                </div>
                {!!l.itens?.length && <p className="text-[11px] text-gray-400 mt-0.5 line-clamp-2">{l.itens.join(", ")}</p>}
              </li>
            ))}
            <li className="text-[10px] text-gray-300 pt-0.5">{saved.fonte === "manual" ? "Corrigida à mão" : "Lida pela IA"}</li>
          </ul>
        ) : (
          <p className="text-xs text-gray-400">
            Ainda não dividida: conta tudo como {fornecedorCategoria || "a categoria do fornecedor"}.
          </p>
        )
      )}

      {editing && (
        <div className="space-y-2">
          {linhas.map((l, i) => (
            <div key={i}>
              <div className="flex gap-2 items-center">
                <select value={l.categoria} onChange={(e) => setLinha(i, { categoria: e.target.value, subcategoria: SUBCATEGORIAS[e.target.value]?.[0] })} className="input flex-1 min-w-0 !py-1.5 text-sm">
                  {categorias.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
                {subsOf(l.categoria).length > 0 && (
                  <select value={l.subcategoria && l.subcategoria !== SEM_DETALHE ? l.subcategoria : ""} onChange={(e) => setLinha(i, { subcategoria: e.target.value || undefined })} className="input flex-1 min-w-0 !py-1.5 text-sm">
                    <option value="">Sem detalhe</option>
                    {subsOf(l.categoria).map((sc) => <option key={sc} value={sc}>{sc}</option>)}
                  </select>
                )}
                <input
                  type="number" step="0.01" min="0" value={l.valor || ""}
                  onChange={(e) => setLinha(i, { valor: parseFloat(e.target.value) || 0 })}
                  className="input w-24 !py-1.5 text-sm text-right"
                />
                <button type="button" onClick={() => setLinhas((ls) => ls.filter((_, j) => j !== i))} className="text-gray-300 hover:text-red-500 text-lg leading-none px-1" aria-label="Remover">×</button>
              </div>
              {!!l.itens?.length && <p className="text-[11px] text-gray-400 mt-0.5 line-clamp-2">{l.itens.join(", ")}</p>}
            </div>
          ))}
          <div className="flex items-center justify-between text-xs">
            <button type="button" onClick={() => setLinhas((ls) => [...ls, { categoria: "Material", valor: Math.max(0, Math.round((total - sum) * 100) / 100), itens: [] }])} className="text-brand font-medium">
              + Categoria
            </button>
            <span className={`tabular-nums ${total > 0 && Math.abs(sum - total) > 0.05 ? "text-amber-600" : "text-gray-400"}`}>
              Soma €{sum.toFixed(2)} de €{total.toFixed(2)}
            </span>
          </div>
          <p className="text-[11px] text-gray-400">Nas análises conta a proporção de cada categoria no total da despesa.</p>
          <div className="flex justify-end gap-3 text-xs pt-1">
            <button type="button" onClick={() => { setEditing(false); setLinhas(saved?.linhas ?? []); }} className="text-gray-500">Cancelar</button>
            <button type="button" onClick={save} disabled={!!busy} className="px-3 py-1.5 rounded-lg bg-brand text-white font-medium disabled:opacity-50">
              {busy === "save" ? "A guardar…" : "Guardar divisão"}
            </button>
          </div>
        </div>
      )}
      {error && <p className="text-xs text-red-500 mt-1.5">{error}</p>}
    </div>
  );
}
