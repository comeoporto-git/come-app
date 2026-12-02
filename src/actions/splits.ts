"use server";

// Splitting one invoice (despesa or honorários) across several services.
// Admin and Super Guide only; client invoices (receitas) can't be split.

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { supabase, splitTransaction, removeSplitPart, splitPartIds, type SplitInput } from "@/lib/notion";
import { isMemberFeeMethod } from "@/lib/constants";
import { getMemberPayments } from "@/lib/teamPay";

async function requireManager() {
  const session = await auth();
  if (!session || (session.user.role !== "Admin" && session.user.role !== "Super Guide")) {
    throw new Error("Apenas Admin ou Super Guide podem dividir faturas");
  }
  return session;
}

export type SplitCandidate = {
  saleId: string;
  ref: string;
  serviceName: string;
  date: string | null;
  /** Despesas do serviço já fechadas. */
  closed: boolean;
  /** Suggested amount: the person's rate on that service, for honorários. */
  suggested: number | null;
  /** Honorários status on that service ("Fatura em falta", "Já faturado"…). */
  note: string | null;
};

export type SplitSetup = {
  total: number;
  isHonorarios: boolean;
  personName: string | null;
  currentSaleId: string | null;
  candidates: SplitCandidate[];
  error?: string;
};

const DAY = 24 * 60 * 60 * 1000;
const isoShift = (iso: string, days: number) => new Date(new Date(`${iso}T12:00:00Z`).getTime() + days * DAY).toISOString().slice(0, 10);

/** Services an invoice can be split into, with suggested amounts for honorários. */
export async function getSplitSetupAction(transactionId: string): Promise<SplitSetup> {
  const empty: SplitSetup = { total: 0, isHonorarios: false, personName: null, currentSaleId: null, candidates: [] };
  try {
    await requireManager();
    const { data: tx } = await supabase.from("transactions")
      .select("id, sale_id, data, valor, type, notion_id, metodo_pagamento, team_id, paid_by_team_id, split_group_id")
      .eq("id", transactionId).maybeSingle();
    if (!tx) return { ...empty, error: "Despesa não encontrada" };
    if (tx.type === "Earning" || String(tx.notion_id ?? "").startsWith("IN -")) {
      return { ...empty, error: "Faturas a clientes não podem ser divididas" };
    }

    // Services already holding another part of this invoice can't take a second one.
    const taken = new Set<string>();
    if (tx.split_group_id) {
      const { data: siblings } = await supabase.from("transactions")
        .select("id, sale_id").eq("split_group_id", tx.split_group_id).neq("id", tx.id);
      for (const s of siblings ?? []) if (s.sale_id) taken.add(s.sale_id);
    }

    const isHonorarios = isMemberFeeMethod(tx.metodo_pagamento);
    const owner = (tx.team_id ?? tx.paid_by_team_id) as string | null;
    const anchor = (tx.data ? String(tx.data).slice(0, 10) : null) ?? new Date().toISOString().slice(0, 10);
    let candidates: SplitCandidate[] = [];
    let personName: string | null = null;

    if (isHonorarios && owner) {
      // The person's own services, with what they're paid on each.
      const pay = await getMemberPayments(owner);
      const { data: member } = await supabase.from("team").select("name").eq("id", owner).maybeSingle();
      personName = member?.name ?? null;
      const NOTE: Record<string, string> = {
        missing: "Fatura em falta", upcoming: "Por realizar", invoiced: "Já faturado", paid: "Já pago", none: "Sem honorários",
      };
      candidates = Object.values(pay.bySale)
        .filter((l) => !l.date || (l.date >= isoShift(anchor, -180) && l.date <= isoShift(anchor, 90)))
        .map((l) => ({
          saleId: l.saleId, ref: l.saleRef, serviceName: l.serviceName, date: l.date, closed: false,
          suggested: l.expected,
          note: l.saleId === tx.sale_id ? "Serviço atual" : NOTE[l.status] ?? null,
        }));
    } else {
      // Despesas: services around the invoice date.
      const { data: sales } = await supabase.from("sales")
        .select("id, notion_id, date, status, services(name)")
        .gte("date", isoShift(anchor, -60))
        .lte("date", isoShift(anchor, 60))
        .order("date");
      candidates = (sales ?? [])
        .filter((s) => s.status !== "Cancelled" && s.status !== "Canceled")
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .map((s: any) => ({
          saleId: s.id, ref: s.notion_id ?? "", serviceName: s.services?.name ?? "", date: s.date ?? null,
          closed: false, suggested: null, note: s.id === tx.sale_id ? "Serviço atual" : null,
        }));
    }

    // The service it's on now is always offered, even outside the date window.
    if (tx.sale_id && !candidates.some((c) => c.saleId === tx.sale_id)) {
      const { data: cur } = await supabase.from("sales").select("id, notion_id, date, services(name)").eq("id", tx.sale_id).maybeSingle();
      if (cur) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const c = cur as any;
        candidates.unshift({ saleId: c.id, ref: c.notion_id ?? "", serviceName: c.services?.name ?? "", date: c.date ?? null, closed: false, suggested: null, note: "Serviço atual" });
      }
    }
    candidates = candidates.filter((c) => !taken.has(c.saleId) || c.saleId === tx.sale_id);

    // Closed services are allowed, with a warning in the form.
    const ids = candidates.map((c) => c.saleId);
    if (ids.length) {
      const { data: closed } = await supabase.from("sales").select("id").in("id", ids).eq("expenses_closed", "Closed");
      const closedIds = new Set((closed ?? []).map((r) => r.id));
      candidates = candidates.map((c) => ({ ...c, closed: closedIds.has(c.saleId) }));
    }
    candidates.sort((a, b) => Number(b.saleId === tx.sale_id) - Number(a.saleId === tx.sale_id) || (a.date ?? "").localeCompare(b.date ?? ""));

    return {
      total: Math.abs(Number(tx.valor ?? 0)),
      isHonorarios,
      personName,
      currentSaleId: tx.sale_id ?? null,
      candidates,
    };
  } catch (err) {
    return { ...empty, error: err instanceof Error ? err.message : String(err) };
  }
}

function revalidateAfterSplit(saleIds: (string | null | undefined)[]) {
  for (const id of new Set(saleIds.filter(Boolean))) revalidatePath(`/guide/tours/${id}`);
  revalidatePath("/admin/transacoes");
  revalidatePath("/admin/transferencias");
  revalidatePath("/admin/honorarios");
  revalidatePath("/guide/pagamentos");
  revalidatePath("/accountant");
}

export async function splitExpenseAction(transactionId: string, parts: SplitInput[]): Promise<{ error?: string }> {
  try {
    await requireManager();
    const { data: before } = await supabase.from("transactions").select("sale_id").eq("id", transactionId).maybeSingle();
    await splitTransaction(transactionId, parts);
    revalidateAfterSplit([before?.sale_id, ...parts.map((p) => p.saleId)]);
    return {};
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

/** Takes one service out of a split invoice; its amount goes back to another part. */
export async function removeSplitPartAction(transactionId: string, giveToId?: string): Promise<{ error?: string }> {
  try {
    await requireManager();
    const ids = await splitPartIds(transactionId);
    const { data: rows } = await supabase.from("transactions").select("sale_id").in("id", ids);
    await removeSplitPart(transactionId, giveToId);
    revalidateAfterSplit((rows ?? []).map((r) => r.sale_id));
    return {};
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}
