import { auth } from "@/lib/auth";
import { redirect, notFound } from "next/navigation";
import { getFornecedorById, getFornecedores, getTransactionsByFornecedor, getCustomFornecedorCategorias } from "@/lib/notion";
import { mergeCategorias } from "@/lib/fornecedor-categories";
import { FornecedorDetailClient } from "@/components/fornecedores/FornecedorDetailClient";

export default async function FornecedorDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await auth();
  if (!session || session.user.role !== "Admin") redirect("/");

  const { id } = await params;

  const [fornecedor, fornecedores, transactions, customCategorias] = await Promise.all([
    getFornecedorById(id),
    getFornecedores(),
    getTransactionsByFornecedor(id),
    getCustomFornecedorCategorias(),
  ]);

  if (!fornecedor) notFound();

  return (
    <div className="min-h-screen text-ink">
      <main className="max-w-4xl px-4 md:px-8 py-8 space-y-4">
        <FornecedorDetailClient
          fornecedor={fornecedor}
          transactions={transactions}
          fornecedores={fornecedores}
          categorias={mergeCategorias(customCategorias, [fornecedor.categoria])}
        />
      </main>
    </div>
  );
}
