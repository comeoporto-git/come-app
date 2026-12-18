import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { getSupplierItems } from "@/lib/eventQuotesData";
import { getFornecedores } from "@/lib/notion";
import { PriceCatalog } from "@/components/quotes/PriceCatalog";

export default async function PrecosFornecedoresPage() {
  const session = await auth();
  if (!session) redirect("/login");
  if (session.user.role !== "Admin") redirect("/");

  const [items, fornecedores] = await Promise.all([getSupplierItems(), getFornecedores()]);

  return (
    <div className="min-h-screen text-ink">
      <main className="max-w-6xl px-4 md:px-8 py-8 space-y-6">
        <div>
          <p className="text-sm text-ink-muted">Aluguer de material para eventos, sem IVA. Cada preço novo fica no histórico.</p>
        </div>
        <PriceCatalog items={items} fornecedores={fornecedores.map((f) => ({ id: f.id, name: f.name, categoria: f.categoria ?? null }))} />
      </main>
    </div>
  );
}
