"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { categoriaBadgeClass } from "@/lib/fornecedor-categories";
import { updateFornecedorAction, createFornecedorCategoriaAction } from "@/actions/transactions";

type FornecedorRow = {
  id: string;
  name: string;
  count: number;
  total: number;
  categoria: string | null;
  contact: string | null;
  email: string | null;
};

const UNCATEGORIZED = "__uncategorized__";

export function FornecedoresList({
  items,
  categorias: initialCategorias,
  customCategorias,
}: {
  items: FornecedorRow[];
  categorias: string[];
  customCategorias: string[];
}) {
  const [rows, setRows] = useState(items);
  const [allCategorias, setAllCategorias] = useState(initialCategorias);
  // Created in the app: shown as filter chips even before any fornecedor uses them.
  const [extraChips, setExtraChips] = useState(customCategorias);
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [savingId, setSavingId] = useState<string | null>(null);

  const categories = useMemo(() => {
    const set = new Set<string>(extraChips);
    let hasUncategorized = false;
    for (const f of rows) {
      if (f.categoria) set.add(f.categoria);
      else hasUncategorized = true;
    }
    const sorted = Array.from(set).sort((a, b) => a.localeCompare(b));
    return hasUncategorized ? [...sorted, UNCATEGORIZED] : sorted;
  }, [rows, extraChips]);

  const filtered = rows.filter((f) => {
    const matchesSearch = !search.trim() || f.name.toLowerCase().includes(search.trim().toLowerCase());
    const matchesCategory =
      !categoryFilter || (categoryFilter === UNCATEGORIZED ? !f.categoria : f.categoria === categoryFilter);
    return matchesSearch && matchesCategory;
  });

  async function handleCategoryChange(id: string, newCategoria: string) {
    const previous = rows;
    const value = newCategoria || null;
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, categoria: value } : r)));
    setSavingId(id);
    const res = await updateFornecedorAction(id, { categoria: newCategoria });
    setSavingId(null);
    if (res.error) setRows(previous);
  }

  async function handleCreateCategoria(e: React.FormEvent) {
    e.preventDefault();
    const typed = newName.trim().replace(/\s+/g, " ");
    if (!typed) return;
    const existing = allCategorias.find((c) => c.toLowerCase() === typed.toLowerCase());
    if (existing) {
      setCreateError(`A categoria "${existing}" já existe.`);
      return;
    }
    setCreating(true);
    setCreateError(null);
    const res = await createFornecedorCategoriaAction(typed);
    setCreating(false);
    if (res.error || !res.name) {
      setCreateError(res.error ?? "Não foi possível criar a categoria.");
      return;
    }
    const name = res.name;
    setAllCategorias((prev) => [...prev, name].sort((a, b) => a.localeCompare(b)));
    setExtraChips((prev) => [...prev, name]);
    setNewName("");
    setAdding(false);
  }

  return (
    <>
      <input
        type="search"
        placeholder="Pesquisar fornecedor…"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        className="w-full bg-white rounded-2xl border border-gray-100 shadow-sm px-4 py-2.5 text-sm text-ink placeholder-gray-400 focus:outline-none focus:border-brand/40"
      />

      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setCategoryFilter("")}
            className={`text-xs px-2.5 py-1 rounded-full font-medium border transition-colors ${
              categoryFilter === ""
                ? "bg-brand text-white border-brand"
                : "bg-white text-gray-500 border-gray-200 hover:border-gray-300"
            }`}
          >
            Todas
          </button>
          {categories.map((c) => {
            const isUncategorized = c === UNCATEGORIZED;
            const label = isUncategorized ? "Sem categoria" : c;
            const active = categoryFilter === c;
            const colorClass = isUncategorized ? "bg-gray-100 text-gray-500" : categoriaBadgeClass(c);
            return (
              <button
                key={c}
                type="button"
                onClick={() => setCategoryFilter(active ? "" : c)}
                className={`text-xs px-2.5 py-1 rounded-full font-medium border transition-colors ${
                  active
                    ? `${colorClass} border-transparent ring-2 ring-offset-1 ring-brand/30`
                    : "bg-white text-gray-500 border-gray-200 hover:border-gray-300"
                }`}
              >
                {label}
              </button>
            );
          })}
          {adding ? (
            <form onSubmit={handleCreateCategoria} className="flex items-center gap-1">
              <input
                autoFocus
                value={newName}
                onChange={(e) => {
                  setNewName(e.target.value);
                  setCreateError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setAdding(false);
                    setNewName("");
                    setCreateError(null);
                  }
                }}
                maxLength={40}
                placeholder="Nome da categoria"
                disabled={creating}
                className="text-xs px-2.5 py-1 rounded-full border border-brand/40 bg-white text-ink w-40 focus:outline-none focus:ring-2 focus:ring-brand/30"
              />
              <button
                type="submit"
                disabled={creating || !newName.trim()}
                className="text-xs px-2.5 py-1 rounded-full font-medium bg-brand text-white border border-brand disabled:opacity-50"
              >
                {creating ? "A criar…" : "Criar"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setAdding(false);
                  setNewName("");
                  setCreateError(null);
                }}
                className="text-xs px-2 py-1 text-gray-400 hover:text-gray-600"
              >
                Cancelar
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => setAdding(true)}
              className="text-xs px-2.5 py-1 rounded-full font-medium border border-dashed border-gray-300 text-gray-500 hover:border-gray-400 hover:text-gray-700 transition-colors"
            >
              + Nova categoria
            </button>
          )}
        </div>
        {createError && <p className="text-xs text-red-500">{createError}</p>}
      </div>

      <section className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
        {filtered.length === 0 ? (
          <div className="px-5 py-10 text-center text-gray-400 text-sm">
            {rows.length === 0 ? "Sem fornecedores registados" : "Nenhum fornecedor encontrado"}
          </div>
        ) : (
          <ul className="divide-y divide-gray-50">
            {filtered.map((f) => (
              <li key={f.id} className="flex items-center gap-3 px-5 py-3.5 hover:bg-gray-50 transition-colors">
                <Link href={`/admin/fornecedores/${f.id}`} className="flex items-center gap-3 flex-1 min-w-0">
                  <div className="w-8 h-8 rounded-full bg-brand/10 flex items-center justify-center text-xs font-bold text-brand flex-shrink-0">
                    {f.name.charAt(0).toUpperCase()}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-ink truncate">{f.name}</p>
                    <p className="text-xs text-gray-400 mt-0.5 truncate">
                      {f.count} {f.count === 1 ? "transação" : "transações"}
                      {f.contact && ` · ${f.contact}`}
                      {f.email && ` · ${f.email}`}
                    </p>
                  </div>
                </Link>

                <select
                  value={f.categoria ?? ""}
                  onChange={(e) => handleCategoryChange(f.id, e.target.value)}
                  disabled={savingId === f.id}
                  className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium flex-shrink-0 border-none cursor-pointer focus:outline-none focus:ring-2 focus:ring-brand/30 disabled:opacity-50 ${categoriaBadgeClass(f.categoria)}`}
                >
                  <option value="">Sem categoria</option>
                  {f.categoria && !allCategorias.includes(f.categoria) && (
                    <option value={f.categoria}>{f.categoria}</option>
                  )}
                  {allCategorias.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>

                <Link href={`/admin/fornecedores/${f.id}`} className="flex items-center gap-2 flex-shrink-0">
                  {f.count > 0 && (
                    <p className="text-sm font-semibold text-ink">{f.total.toFixed(2)} €</p>
                  )}
                  <span className="text-gray-300">→</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
