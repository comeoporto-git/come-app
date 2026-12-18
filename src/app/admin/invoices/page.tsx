import { auth } from "@/lib/auth";
import { getTransactionsNeedingInvoice, getTransactionsTreated, getAiScanFailedTransactions, getFornecedores } from "@/lib/notion";
import { redirect } from "next/navigation";
import { InvoiceQueue } from "@/components/InvoiceQueue";

export default async function AdminInvoicesPage() {
  const session = await auth();
  if (!session || session.user.role !== "Admin") redirect("/");

  const [needingInvoice, treated, aiScanFailed, fornecedores] = await Promise.all([
    getTransactionsNeedingInvoice(),
    getTransactionsTreated(),
    getAiScanFailedTransactions(),
    getFornecedores(),
  ]);

  return (
    <div className="min-h-screen">
      <main className="max-w-4xl px-4 md:px-8 py-8">
        <div className="mb-6">
          <p className="text-ink-muted text-sm">Despesas que ainda precisam da fatura do fornecedor.</p>
        </div>
        <InvoiceQueue needingInvoice={needingInvoice} treated={treated} aiScanFailed={aiScanFailed} fornecedores={fornecedores} />
      </main>
    </div>
  );
}
