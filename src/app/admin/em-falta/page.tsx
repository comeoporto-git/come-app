import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { getGuideExpenses, getFinalisedSalesCount, getAiScanFailedTransactions, getFornecedores } from "@/lib/notion";
import Link from "next/link";
import { AiScanFailedSection } from "@/components/AiScanFailedSection";
import { countMissingHonorarios } from "@/lib/teamPay";

export default async function EmFaltaPage() {
  const session = await auth();
  if (!session || session.user.role !== "Admin") redirect("/");

  const [guideExpenses, finalisedCount, aiScanFailed, fornecedores, missingHonorarios] = await Promise.all([
    getGuideExpenses(),
    getFinalisedSalesCount(),
    getAiScanFailedTransactions(),
    getFornecedores(),
    countMissingHonorarios(),
  ]);

  return (
    <div className="min-h-screen bg-[#667470] text-[#32373c]">
      <main className="max-w-4xl mx-auto px-4 py-8">
        <div className="flex flex-col gap-4">

        {/* Faturas a Emitir */}
        <Link href="/admin/faturas-clientes">
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5 flex items-center gap-4 hover:border-[#667470]/30 active:scale-[0.98] transition-all cursor-pointer">
            <div className="w-12 h-12 rounded-2xl bg-blue-50 flex items-center justify-center text-2xl shrink-0">📋</div>
            <div className="flex-1">
              <p className="font-bold text-[#32373c]">Faturas a Emitir</p>
              <p className="text-sm text-gray-400">Serviços finalizados · aguardam fatura ao cliente</p>
            </div>
            {finalisedCount > 0 && (
              <span className="text-xs bg-blue-500 text-white font-bold px-2.5 py-1 rounded-full flex-shrink-0">
                {finalisedCount}
              </span>
            )}
            <span className="text-gray-300 text-lg flex-shrink-0">→</span>
          </div>
        </Link>

        {/* Faturas em Falta */}
        <Link href="/admin/invoices">
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5 flex items-center gap-4 hover:border-[#667470]/30 active:scale-[0.98] transition-all cursor-pointer">
            <div className="w-12 h-12 rounded-2xl bg-orange-50 flex items-center justify-center text-2xl shrink-0">🧾</div>
            <div>
              <p className="font-bold text-[#32373c]">Faturas em Falta</p>
              <p className="text-sm text-gray-400">Despesas sem fatura associada</p>
            </div>
            <span className="ml-auto text-gray-300 text-lg">→</span>
          </div>
        </Link>

        {/* Honorários em Falta */}
        <Link href="/admin/honorarios">
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5 flex items-center gap-4 hover:border-[#667470]/30 active:scale-[0.98] transition-all cursor-pointer">
            <div className="w-12 h-12 rounded-2xl bg-purple-50 flex items-center justify-center text-2xl shrink-0">💼</div>
            <div className="flex-1">
              <p className="font-bold text-[#32373c]">Honorários em Falta</p>
              <p className="text-sm text-gray-400">Serviços realizados · equipa ainda sem fatura de honorários</p>
            </div>
            {missingHonorarios > 0 && (
              <span className="text-xs bg-purple-500 text-white font-bold px-2.5 py-1 rounded-full flex-shrink-0">
                {missingHonorarios}
              </span>
            )}
            <span className="text-gray-300 text-lg flex-shrink-0">→</span>
          </div>
        </Link>

        {/* Transferências em Falta */}
        <Link href="/admin/transferencias">
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5 flex items-center gap-4 hover:border-[#667470]/30 active:scale-[0.98] transition-all cursor-pointer">
            <div className="w-12 h-12 rounded-2xl bg-red-50 flex items-center justify-center text-2xl shrink-0">💸</div>
            <div className="flex-1">
              <p className="font-bold text-[#32373c]">Transferências em Falta</p>
              <p className="text-sm text-gray-400">Despesas pagas pelo guia · aguardam reembolso</p>
            </div>
            {guideExpenses.length > 0 && (
              <span className="text-xs bg-red-500 text-white font-bold px-2.5 py-1 rounded-full flex-shrink-0">
                {guideExpenses.length}
              </span>
            )}
            <span className="text-gray-300 text-lg flex-shrink-0">→</span>
          </div>
        </Link>

        {/* Scan IA Falhou */}
        <AiScanFailedSection transactions={aiScanFailed} fornecedores={fornecedores} />

        </div>
      </main>
    </div>
  );
}
