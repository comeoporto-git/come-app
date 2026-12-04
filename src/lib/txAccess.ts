import type { Session } from "next-auth";
import { supabase, isMemberOnSale } from "@/lib/notion";

// Who may touch a transaction (expense/honorário) by id.
// Admin and Super Guide manage every transaction; the Accountant reads them all.
// Every other team role only the ones they logged, paid or are assigned to — the
// same rule getMemberTransactionsForTour uses to show them on a service page.

const MANAGER_ROLES = ["Admin", "Super Guide"];
const READ_ALL_ROLES = ["Admin", "Super Guide", "Accountant"];

async function isMemberTransaction(memberId: string | undefined, transactionId: string): Promise<boolean> {
  // memberId comes from the session, but it goes into a PostgREST filter string: keep it to id characters.
  if (!memberId || !/^[A-Za-z0-9-]+$/.test(memberId) || !transactionId) return false;
  const { data } = await supabase
    .from("transactions")
    .select("id")
    .eq("id", transactionId)
    .or(`created_by_team_id.eq.${memberId},paid_by_team_id.eq.${memberId},team_id.eq.${memberId}`)
    .maybeSingle();
  return !!data;
}

export async function canModifyTransaction(session: Session, transactionId: string): Promise<boolean> {
  if (MANAGER_ROLES.includes(session.user.role)) return true;
  return isMemberTransaction(session.user.notionId, transactionId);
}

export async function assertCanModifyTransaction(session: Session, transactionId: string): Promise<void> {
  if (!(await canModifyTransaction(session, transactionId))) throw new Error("Forbidden");
}

export async function canReadTransaction(session: Session, transactionId: string): Promise<boolean> {
  if (READ_ALL_ROLES.includes(session.user.role)) return true;
  return isMemberTransaction(session.user.notionId, transactionId);
}

/** Admin and Super Guide work on every service; other team roles only on the ones they're assigned to. */
export async function canWorkOnSale(session: Session, saleId: string | null | undefined): Promise<boolean> {
  if (MANAGER_ROLES.includes(session.user.role)) return true;
  return isMemberOnSale(session.user.notionId, saleId);
}
