import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import {
  getUnmatchedBankTransactions,
  getReconciliationTransactions,
} from "@/lib/notion";
import { getStoredTransactions, getBankTransactionComments } from "@/lib/enablebanking";
import { BankLedger } from "@/components/BankLedger";

export default async function ReconciliationPage() {
  const session = await auth();
  if (!session || (session.user.role !== "Admin" && session.user.role !== "Accountant")) redirect("/");

  // Movements and invoice links must both load in full: with either missing, linked
  // movements would look unlinked, so a failure goes to error.tsx ("Tentar novamente").
  const [bankTxns, reconciliation, unmatchedPlaceholders, commentsMap] = await Promise.all([
    getStoredTransactions(0),
    getReconciliationTransactions(),
    getUnmatchedBankTransactions(),
    getBankTransactionComments(),
  ]);
  const { matchedMap, expenses: linkableExpenses, earnings: linkableEarnings } = reconciliation;

  // Build a map: bankRef → Notion placeholder ID (for archiving on manual link)
  const unmatchedPlaceholderMap: Record<string, string> = {};
  for (const t of unmatchedPlaceholders) {
    if (t.bankReference) unmatchedPlaceholderMap[t.bankReference] = t.id;
  }

  // Oldest transaction date for the footer
  const oldestDate = bankTxns.length > 0
    ? bankTxns.reduce((min, t) => t.transaction_date < min ? t.transaction_date : min, bankTxns[0].transaction_date)
    : undefined;

  return (
    <div className="min-h-screen text-ink">
      <main className="max-w-4xl px-4 md:px-8 py-6 space-y-6">

        {/* Unified ledger */}
        <BankLedger
          bankTxns={bankTxns}
          matchedMap={matchedMap}
          unmatchedPlaceholderMap={unmatchedPlaceholderMap}
          linkableExpenses={linkableExpenses}
          linkableEarnings={linkableEarnings}
          oldestDate={oldestDate}
          commentsMap={commentsMap}
          currentUserEmail={session.user.email ?? ""}
          isAdmin={session.user.role === "Admin"}
        />
      </main>
    </div>
  );
}
