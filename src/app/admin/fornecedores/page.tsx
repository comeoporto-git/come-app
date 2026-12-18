import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { getFornecedoresFresh, getFornecedorStats, getTotalDespesas, getCustomFornecedorCategorias } from "@/lib/notion";
import { mergeCategorias } from "@/lib/fornecedor-categories";
import { FornecedoresList } from "@/components/FornecedoresList";

export default async function FornecedoresPage() {
  const session = await auth();
  if (!session || session.user.role !== "Admin") redirect("/");

  const [fornecedores, stats, totalGeral, customCategorias] = await Promise.all([
    getFornecedoresFresh(),
    getFornecedorStats(),
    getTotalDespesas(),
    getCustomFornecedorCategorias(),
  ]);
  const categorias = mergeCategorias(customCategorias, fornecedores.map((f) => f.categoria));

  const items = fornecedores
    .map((f) => {
      const s = stats.get(f.id) ?? { count: 0, total: 0 };
      return {
        id: f.id,
        name: f.name,
        count: s.count,
        total: Math.abs(s.total),
        categoria: f.categoria ?? null,
        contact: f.contact ?? null,
        email: f.email ?? null,
      };
    })
    .sort((a, b) => b.total - a.total);

  return (
    <div className="min-h-screen text-ink">
      <main className="max-w-4xl px-4 md:px-8 py-8 space-y-4">
        {/* Header card */}
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm px-5 py-4 flex items-center justify-between">
          <div>
            <p className="text-sm font-medium text-ink">{fornecedores.length} fornecedores registados</p>
          </div>
          <div className="text-right">
            <p className="text-xs text-gray-400">Total gasto</p>
            <p className="text-base font-bold text-ink">{totalGeral.toFixed(2)} €</p>
          </div>
        </div>

        <FornecedoresList items={items} categorias={categorias} customCategorias={customCategorias} />
      </main>
    </div>
  );
}
