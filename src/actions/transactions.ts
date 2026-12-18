"use server";

import {
  createTransaction,
  updateTransaction,
  updateTourTeam,
  updateTourServiceInfo,
  verifyTransaction,
  archiveTransaction,
  closeTour,
  findOrCreateFornecedor,
  updateFornecedor,
  createFornecedorCategoria,
  setFornecedoresCategoria,
  markTransferenciaFeita,
  setSocioTransferenciaFeita,
  setComprovativoUrl,
  getFornecedores,
  findTeamMemberIdByName,
  findDuplicateInvoices,
  isSplitPart,
  updateTransactionRow,
  supabase,
} from "@/lib/notion";
import type { Transaction, Fornecedor, TeamSlotRole, DuplicateInvoiceMatch } from "@/lib/notion";
import { revalidatePath, updateTag } from "next/cache";
import { auth } from "@/lib/auth";
import { notifyInvoiceAdded } from "@/lib/notifications";
import { analyzeInvoice } from "@/lib/invoiceAi";
import { TEAM_PAYMENT_METHOD_ROLE, isMemberFeeMethod } from "@/lib/constants";
import { saveSaleTeamRates, type AgreedRateInput } from "@/lib/teamPay";
import { assertCanModifyTransaction, canWorkOnSale } from "@/lib/txAccess";
import { isBlobFileUrl } from "@/lib/fileUrl";
import { foreignVatFields, type ForeignVat } from "@/lib/foreignVat";
import { categorizeLater, categorizeTransaction } from "@/lib/despesaCategoriasServer";
import { faltaSubcategoria, mergeLinhas, parseDespesaCategorias, podeDividirPorCategoria, type DespesaCategoriaLinha, type DespesaCategorias } from "@/lib/despesaCategorias";

async function requireAuth() {
  const session = await auth();
  if (!session) throw new Error("Unauthorized");
  return session;
}

export async function updateTourTeamAction(
  tourId: string,
  guideId: string | null,
  chefId: string | null,
  driverId: string | null,
  logisticsId: string | null,
  decoradorId: string | null,
  extraTeam: { teamId: string; role: TeamSlotRole }[] = [],
  rates?: AgreedRateInput[],
): Promise<{ error?: string }> {
  const session = await requireAuth();
  if (session.user.role !== "Super Guide" && session.user.role !== "Admin") {
    return { error: "Forbidden: apenas Super Guide ou Admin podem editar a equipa" };
  }
  const validRoles: TeamSlotRole[] = ["Guide", "Chef", "Driver", "Logistics", "Decorador"];
  if (extraTeam.some((m) => !validRoles.includes(m.role)) || rates?.some((r) => !validRoles.includes(r.role))) {
    return { error: "Função inválida" };
  }
  try {
    await updateTourTeam(tourId, guideId, chefId, driverId, logisticsId, decoradorId, extraTeam);
    if (rates) {
      // Only people still on the service keep an agreed value.
      const onService = new Set([
        ...([["Guide", guideId], ["Chef", chefId], ["Driver", driverId], ["Logistics", logisticsId], ["Decorador", decoradorId]] as const)
          .filter(([, id]) => id).map(([role, id]) => `${id}|${role}`),
        ...extraTeam.map((m) => `${m.teamId}|${m.role}`),
      ]);
      await saveSaleTeamRates(tourId, rates.filter((r) => onService.has(`${r.teamId}|${r.role}`)));
      revalidatePath("/guide/pagamentos");
      revalidatePath("/admin/honorarios");
    }
    revalidatePath(`/guide/tours/${tourId}`);
    return {};
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { error: msg };
  }
}

export async function updateTourServiceInfoAction(
  tourId: string,
  data: {
    numGuests: number | null;
    names: string;
    phoneNumber: string;
    notes: string;
    meetingPoint: string;
    dietaryRestrictions?: string;
    mobilityRestrictions?: string;
    emergencyContact?: string;
    status?: string;
    type?: string;
    notionId?: string;
    serviceId?: string;
    clientId?: string;
    date?: string;
    requestDate?: string | null;
    startTime?: string | null;
    endTime?: string | null;
    transportVehicle?: string | null;
    children?: { children1018: number; children39: number; children02: number };
  },
): Promise<{ error?: string }> {
  const session = await requireAuth();
  if (session.user.role !== "Super Guide" && session.user.role !== "Admin") {
    return { error: "Forbidden: apenas Super Guide ou Admin podem editar esta informação" };
  }
  try {
    await updateTourServiceInfo(tourId, data);
    revalidatePath(`/guide/tours/${tourId}`);
    return {};
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { error: msg };
  }
}

export async function createFornecedorAction(name: string): Promise<Fornecedor> {
  await requireAuth();
  const { fornecedor } = await findOrCreateFornecedor(name);
  updateTag("fornecedores");
  revalidatePath("/admin/fornecedores");
  return fornecedor;
}

export async function updateFornecedorAction(
  id: string,
  data: { name?: string; email?: string; contact?: string; iban?: string; contribuinte?: string; categoria?: string },
): Promise<{ error?: string }> {
  const session = await requireAuth();
  if (session.user.role !== "Admin") return { error: "Forbidden" };
  try {
    await updateFornecedor(id, data);
    revalidatePath(`/admin/fornecedores/${id}`);
    revalidatePath("/admin/fornecedores");
    return {};
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { error: msg };
  }
}

export async function setFornecedoresCategoriaAction(
  ids: string[],
  categoria: string,
): Promise<{ error?: string }> {
  const session = await requireAuth();
  if (session.user.role !== "Admin") return { error: "Forbidden" };
  try {
    await setFornecedoresCategoria(ids, categoria.trim() || null);
    revalidatePath("/admin/fornecedores", "layout");
    return {};
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { error: msg };
  }
}

export async function createFornecedorCategoriaAction(
  rawName: string,
): Promise<{ name?: string; error?: string }> {
  const session = await requireAuth();
  if (session.user.role !== "Admin") return { error: "Forbidden" };
  const name = rawName.trim().replace(/\s+/g, " ");
  if (!name) return { error: "Escreve o nome da categoria." };
  if (name.length > 40) return { error: "Nome demasiado longo (máx. 40 caracteres)." };
  try {
    await createFornecedorCategoria(name);
    revalidatePath("/admin/fornecedores", "layout");
    return { name };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { error: msg };
  }
}

export async function markInvoiceCollectedAction(
  transactionId: string,
  data: {
    invoiceId: string;
    taxFree: number;
    iva6: number;
    iva13: number;
    iva23: number;
    ivaForeign?: number;
    ivaForeignRate?: number | null;
    ivaCountry?: string | null;
    totalCost: number;
    invoiceImageUrl?: string;
    fornecedorId?: string | null;
    supplier?: string;
  }
): Promise<void> {
  const session = await requireAuth();
  if (session.user.role !== "Super Guide" && session.user.role !== "Admin") {
    throw new Error("Forbidden");
  }
  const { fornecedorId, supplier, ...rest } = data;
  // A split invoice shows here as one line with its total: each part keeps its own share.
  const keepAmounts = await isSplitPart(transactionId);
  const { invoiceId, invoiceImageUrl, ...amounts } = rest;
  await updateTransaction(transactionId, {
    invoiceId,
    ...(invoiceImageUrl ? { invoiceImageUrl } : {}),
    ...(keepAmounts ? {} : amounts),
    ...(fornecedorId !== undefined ? { fornecedorId } : {}),
    ...(supplier ? { supplier } : {}),
    precisaDeFatura: "Sim tratado",
    status: data.invoiceId ? "Paid" : "Pending Receipt",
  });
  if (invoiceImageUrl) categorizeLater(transactionId, { force: true });
  revalidatePath("/super-guide/invoices");
}

export async function markAiScanFailedAction(
  transactionId: string,
  invoiceImageUrl: string,
): Promise<void> {
  const session = await requireAuth();
  await assertCanModifyTransaction(session, transactionId);
  await updateTransaction(transactionId, {
    invoiceImageUrl,
    precisaDeFatura: "AI Scan Falhou",
  });
  revalidatePath("/admin/em-falta");
  revalidatePath("/admin/invoices");
  revalidatePath("/super-guide/invoices");
}

export async function markNoInvoiceNeededAction(
  transactionId: string,
): Promise<void> {
  const session = await requireAuth();
  if (session.user.role !== "Super Guide" && session.user.role !== "Admin") {
    throw new Error("Forbidden");
  }
  await updateTransaction(transactionId, { precisaDeFatura: "Não" });
  revalidatePath("/admin/invoices");
  revalidatePath("/super-guide/invoices");
}

// An expense typed or AI-scanned with a supplier name that isn't picked from the
// list would otherwise be saved with no fornecedor — link it, creating one if needed.
// Honorários / "… Fee" pay a team member, not a fornecedor, so they stay unlinked.
async function resolveFornecedorId(
  supplier: string | undefined,
  paymentMethod: string | undefined,
  fornecedorId: string | null | undefined,
): Promise<string | null> {
  if (fornecedorId || !supplier?.trim() || isMemberFeeMethod(paymentMethod)) return fornecedorId ?? null;
  const { fornecedor, created } = await findOrCreateFornecedor(supplier);
  if (created) {
    updateTag("fornecedores");
    revalidatePath("/admin/fornecedores");
  }
  return fornecedor.id;
}

const SELF_PAID_METHODS = [
  "Pelo Guia", "Pelo Chef", "Pelo Driver", "Pelo Logistics", "Pelo Decorador",
  "Guide Fee", "Chef Fee", "Driver Fee", "Logistics Fee", "Decorador Fee",
];

export async function logExpenseAction(
  data: Omit<Transaction, "id" | "accountantVerified">
): Promise<{ id?: string; error?: string }> {
  try {
    const session = await requireAuth();
    const role = session.user.role;
    if (
      role !== "Guide" &&
      role !== "Admin" &&
      role !== "Super Guide" &&
      role !== "Chef" &&
      role !== "Driver" &&
      role !== "Logistics" &&
      role !== "Decorador"
    ) {
      return { error: "Forbidden" };
    }
    // Team members log expenses only on services they're on.
    if (data.tourId && !(await canWorkOnSale(session, data.tourId))) return { error: "Forbidden" };
    // A service can have several chefs/drivers/…, so record which team member
    // paid out of pocket. Team members are always recorded as themselves (from the
    // session); Admin/Super Guide may name who paid via "Quem pagou?".
    const isManager = role === "Admin" || role === "Super Guide";
    const paidByTeamId = !SELF_PAID_METHODS.includes(data.paymentMethod) ? null
      : isManager ? (TEAM_PAYMENT_METHOD_ROLE[data.paymentMethod] ? (data.paidByTeamId ?? null) : null)
      : (session.user.notionId || null);
    // Honorários / "… Fee" belong to the team member they pay (so it shows on their
    // service page), and COME still owes it: never "Paid" until the transfer is made.
    const memberTeamId = data.paymentMethod === "Honorários" ? await findTeamMemberIdByName(data.supplier)
      : isMemberFeeMethod(data.paymentMethod) ? paidByTeamId
      : null;
    const status = isMemberFeeMethod(data.paymentMethod) && data.status === "Paid" ? "Pending Payment" : data.status;
    // Quem registou é sempre o utilizador da sessão; o cliente não o pode definir.
    const fornecedorId = await resolveFornecedorId(data.supplier, data.paymentMethod, data.fornecedorId);
    const id = await createTransaction({ ...data, fornecedorId, status, paidByTeamId, memberTeamId }, session.user.notionId || null);
    if (data.invoiceImageUrl) categorizeLater(id);
    if (data.tourId) {
      revalidatePath(`/guide/tours/${data.tourId}`);
    } else {
      revalidatePath("/admin");
    }
    if (data.socioPessoal) revalidatePath("/admin/socios");
    if (role === "Guide" || role === "Chef" || role === "Driver" || role === "Logistics" || role === "Decorador") {
      notifyInvoiceAdded({
        guideName: session.user.name ?? session.user.email ?? "Guia",
        supplier: data.supplier,
        totalCost: data.totalCost,
        tourId: data.tourId,
        tourName: data.tourName,
        invoiceId: data.invoiceId || undefined,
      }).catch(() => {});
    }
    return { id };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[logExpenseAction]", msg);
    return { error: msg };
  }
}

export async function finishPendingExpenseAction(
  transactionId: string,
  invoiceId: string,
  taxFree: number,
  iva6: number,
  iva13: number,
  iva23: number,
  totalCost: number,
  tourId: string | null,
  invoiceImageUrl?: string,
  originalStatus?: string,
  paymentMethod?: string,
  supplier?: string,
  foreignVat?: ForeignVat,
): Promise<{ error?: string }> {
  try {
    const session = await requireAuth();
    const role = session.user.role;
    if (
      role !== "Guide" &&
      role !== "Admin" &&
      role !== "Super Guide" &&
      role !== "Chef" &&
      role !== "Driver" &&
      role !== "Logistics" &&
      role !== "Decorador"
    ) {
      return { error: "Forbidden" };
    }
    await assertCanModifyTransaction(session, transactionId);
    const newStatus =
      (isMemberFeeMethod(paymentMethod) && originalStatus === "Pending Receipt")
        ? "Pending Payment"
        : originalStatus === "Pending Payment"
        ? "Pending Payment"
        : "Paid";
    // A split part keeps its own share: the scanned totals are the whole invoice's.
    const keepAmounts = await isSplitPart(transactionId);
    await updateTransaction(transactionId, {
      invoiceId,
      ...(keepAmounts ? {} : { taxFree, iva6, iva13, iva23, ...(foreignVat ?? {}), totalCost }),
      status: newStatus,
      ...(invoiceImageUrl ? { invoiceImageUrl } : {}),
    });
    if (invoiceImageUrl) categorizeLater(transactionId, { force: true });
    revalidatePath(`/guide/tours/${tourId}`);
    if (supplier && (role === "Guide" || role === "Chef" || role === "Driver" || role === "Logistics" || role === "Decorador")) {
      notifyInvoiceAdded({
        guideName: session.user.name ?? session.user.email ?? "Guia",
        supplier,
        totalCost,
        tourId,
        invoiceId: invoiceId || undefined,
      }).catch(() => {});
    }
    return {};
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[finishPendingExpenseAction]", msg);
    return { error: msg };
  }
}

export async function editExpenseAction(
  transactionId: string,
  tourId: string,
  data: {
    supplier: string;
    fornecedorId: string | null;
    date: string;
    invoiceId: string;
    taxFree: number;
    iva6: number;
    iva13: number;
    iva23: number;
    ivaForeign?: number;
    ivaForeignRate?: number | null;
    ivaCountry?: string | null;
    totalCost: number;
    whoPaid: string;
    paymentMethod: string;
    socioPessoal?: string | null;
    /** Admin/Super Guide only: who paid a "Pelo …" expense; null clears it, undefined leaves it. */
    paidByTeamId?: string | null;
    invoiceImageUrl?: string;
    originalStatus?: string;
    /** Edited from a list showing a split invoice as one line (amounts = invoice total):
     *  each part keeps its own amounts. */
    keepAmounts?: boolean;
  }
): Promise<void> {
  const session = await requireAuth();
  if (
    session.user.role !== "Guide" &&
    session.user.role !== "Admin" &&
    session.user.role !== "Super Guide" &&
    session.user.role !== "Chef" &&
    session.user.role !== "Driver" &&
    session.user.role !== "Logistics" &&
    session.user.role !== "Decorador"
  ) {
    throw new Error("Forbidden");
  }
  await assertCanModifyTransaction(session, transactionId);
  // Only Admin/Super Guide choose who paid. Moving an expense to a company/partner
  // method drops the team payer; fee invoices ("Chef Fee", …) keep who issued them.
  const isManager = session.user.role === "Admin" || session.user.role === "Super Guide";
  const paidByUpdate: string | null | undefined = !isManager ? undefined
    : !SELF_PAID_METHODS.includes(data.paymentMethod) ? null
    : TEAM_PAYMENT_METHOD_ROLE[data.paymentMethod] ? data.paidByTeamId
    : undefined;
  // Editing can supply the missing invoice number/receipt for an expense that
  // was logged as "Pending Receipt" — reflect that in status the same way
  // finishPendingExpenseAction does, instead of leaving it stuck as pending.
  const newStatus =
    data.originalStatus === "Pending Receipt" && data.invoiceId
      ? (isMemberFeeMethod(data.paymentMethod) ? "Pending Payment" : "Paid")
      : undefined;
  const keepAmounts = !!data.keepAmounts && await isSplitPart(transactionId);
  await updateTransaction(transactionId, {
    supplier: data.supplier,
    fornecedorId: await resolveFornecedorId(data.supplier, data.paymentMethod, data.fornecedorId),
    date: data.date,
    invoiceId: data.invoiceId,
    ...(keepAmounts ? {} : {
      taxFree: data.taxFree,
      iva6: data.iva6,
      iva13: data.iva13,
      iva23: data.iva23,
      ...(data.ivaForeign !== undefined ? {
        ivaForeign: data.ivaForeign,
        ivaForeignRate: data.ivaForeignRate ?? null,
        ivaCountry: data.ivaCountry ?? null,
      } : {}),
      totalCost: data.totalCost,
    }),
    whoPaid: data.whoPaid,
    paymentMethod: data.paymentMethod,
    socioPessoal: data.socioPessoal,
    ...(paidByUpdate !== undefined ? { paidByTeamId: paidByUpdate } : {}),
    ...(data.invoiceImageUrl ? { invoiceImageUrl: data.invoiceImageUrl } : {}),
    ...(newStatus ? { status: newStatus } : {}),
  });
  // New file → read it again; otherwise only fills in (or clears, e.g. now
  // Honorários or another fornecedor) without touching an existing division.
  categorizeLater(transactionId, { force: !!data.invoiceImageUrl });
  revalidatePath(`/guide/tours/${tourId}`);
  revalidatePath("/admin/socios");
}

// Admin-only fix for receipts a guide/chef logged as a "Despesa do Serviço"
// when it was actually their honorários invoice. Mirrors how honorários are
// created in AddExpenseModal: the team member is the supplier, the company pays,
// and there is no Fornecedor record.
export async function convertExpenseToHonorarioAction(
  transactionId: string,
  tourId: string,
  memberName: string,
): Promise<{ error?: string }> {
  const session = await requireAuth();
  if (session.user.role !== "Admin") return { error: "Forbidden" };
  if (!memberName.trim()) return { error: "Membro da equipa em falta" };
  try {
    const { data: row } = await supabase
      .from("transactions")
      .select("id_fatura, fatura_url, transferencia_feita, metodo_pagamento")
      .eq("id", transactionId)
      .maybeSingle();
    if (!row) return { error: "Despesa não encontrada" };
    if (row.metodo_pagamento === "Honorários") return {};
    const hasReceipt = !!(row.id_fatura || row.fatura_url);
    await updateTransaction(transactionId, {
      supplier: memberName.trim(),
      // Keeps it visible to the member on the service page once it carries their name.
      memberTeamId: await findTeamMemberIdByName(memberName),
      fornecedorId: null,
      whoPaid: "Company",
      paymentMethod: "Honorários",
      // Already transferred to the member → keep the current status so it
      // doesn't re-enter the payments queue.
      ...(row.transferencia_feita ? {} : { status: hasReceipt ? "Pending Payment" : "Pending Receipt" }),
    });
    categorizeLater(transactionId); // honorários: drops any division by category
    revalidatePath(`/guide/tours/${tourId}`);
    revalidatePath("/admin/transferencias");
    revalidatePath("/admin/em-falta");
    return {};
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

export async function closeTourAction(tourId: string): Promise<void> {
  const session = await requireAuth();
  if (session.user.role !== "Guide" && session.user.role !== "Admin" && session.user.role !== "Super Guide") {
    throw new Error("Forbidden");
  }
  if (!(await canWorkOnSale(session, tourId))) throw new Error("Forbidden");
  await closeTour(tourId);
  revalidatePath("/guide");
  revalidatePath(`/guide/tours/${tourId}`);
}

export async function verifyTransactionAction(
  transactionId: string,
  verified: boolean,
  tourId?: string
): Promise<void> {
  const session = await requireAuth();
  if (session.user.role !== "Accountant" && session.user.role !== "Admin") {
    throw new Error("Forbidden");
  }
  await verifyTransaction(transactionId, verified);
  revalidatePath("/accountant");
  if (tourId) revalidatePath(`/guide/tours/${tourId}`);
}

export async function uploadComprovantivoAction(
  transactionId: string,
  fileUrl: string,
  transferDate?: string,
): Promise<void> {
  const session = await requireAuth();
  if (session.user.role !== "Admin" && session.user.role !== "Super Guide") {
    throw new Error("Forbidden");
  }
  await setComprovativoUrl(transactionId, fileUrl, transferDate);
  revalidatePath("/admin/em-falta");
  revalidatePath("/admin/transacoes");
}

/** Mesmo comprovativo para várias despesas pagas numa única transferência. */
export async function uploadComprovantivoBulkAction(
  transactionIds: string[],
  fileUrl: string,
  transferDate?: string,
): Promise<void> {
  const session = await requireAuth();
  if (session.user.role !== "Admin" && session.user.role !== "Super Guide") {
    throw new Error("Forbidden");
  }
  await Promise.all(transactionIds.map((id) => setComprovativoUrl(id, fileUrl, transferDate)));
  revalidatePath("/admin/em-falta");
  revalidatePath("/admin/transacoes");
  revalidatePath("/admin/transferencias");
  revalidatePath("/super-guide/transferencias");
}

export async function markTransferenciaFeitaAction(
  transactionId: string,
): Promise<void> {
  const session = await requireAuth();
  if (session.user.role !== "Admin" && session.user.role !== "Super Guide") {
    throw new Error("Forbidden");
  }
  await markTransferenciaFeita(transactionId);
  revalidatePath("/admin/em-falta");
  revalidatePath("/admin/transferencias");
  revalidatePath("/super-guide/transferencias");
}

export async function setSocioTransferenciaFeitaAction(
  transactionId: string,
  done: boolean,
): Promise<void> {
  const session = await requireAuth();
  if (session.user.role !== "Admin" && session.user.role !== "Super Guide") {
    throw new Error("Forbidden");
  }
  await setSocioTransferenciaFeita(transactionId, done);
  revalidatePath("/admin/socios");
}

// "Saldar contas": marks every listed personal expense as settled at once.
export async function settleSocioTransferenciasAction(transactionIds: string[]): Promise<void> {
  const session = await requireAuth();
  if (session.user.role !== "Admin" && session.user.role !== "Super Guide") {
    throw new Error("Forbidden");
  }
  await Promise.all(transactionIds.map((id) => setSocioTransferenciaFeita(id, true)));
  revalidatePath("/admin/socios");
}

export async function deleteExpenseAction(
  transactionId: string,
  tourId: string,
): Promise<void> {
  const session = await requireAuth();
  if (
    session.user.role !== "Guide" &&
    session.user.role !== "Admin" &&
    session.user.role !== "Super Guide" &&
    session.user.role !== "Chef" &&
    session.user.role !== "Driver" &&
    session.user.role !== "Logistics" &&
    session.user.role !== "Decorador"
  ) {
    throw new Error("Forbidden");
  }
  await assertCanModifyTransaction(session, transactionId);
  // Deleting a split invoice removes it from every service it's on: managers only.
  if (session.user.role !== "Admin" && session.user.role !== "Super Guide" && await isSplitPart(transactionId)) {
    throw new Error("Esta fatura está dividida por vários serviços — pede a um Admin para a eliminar.");
  }
  await archiveTransaction(transactionId);
  revalidatePath(`/guide/tours/${tourId}`);
  revalidatePath("/accountant");
  revalidatePath("/admin/transacoes");
}

// ── Earning actions ───────────────────────────────────────────────────────────

export async function createEarningAction(
  tourId: string,
  data: {
    reference: string;
    date: string;
    invoiceId: string;
    contaPagamento?: string;
    taxFree: number;
    iva6: number;
    iva13: number;
    iva23: number;
    totalCost: number;
    invoiceImageUrl?: string;
  }
): Promise<{ error?: string }> {
  const session = await requireAuth();
  if (session.user.role !== "Admin") {
    return { error: "Forbidden" };
  }
  try {
    await createTransaction({
      supplier:      "IN - " + (data.reference || ""),
      fornecedorId:  null,
      date:          data.date,
      invoiceId:     data.invoiceId,
      contaPagamento: data.contaPagamento,
      taxFree:       data.taxFree,
      iva6:          data.iva6,
      iva13:         data.iva13,
      iva23:         data.iva23,
      totalCost:     data.totalCost,
      whoPaid:       "Company",
      paymentMethod: "COME",
      status:        data.contaPagamento && data.contaPagamento !== "COME" ? "Paid" : "Pending Payment",
      tourId,
      bankReference: "",
      invoiceImageUrl: data.invoiceImageUrl,
      precisaDeFatura: "",
    }, session.user.notionId || null);
    revalidatePath(`/guide/tours/${tourId}`);
    return {};
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

export async function createStandaloneEarningAction(data: {
  reference: string;
  date: string;
  invoiceId: string;
  taxFree: number;
  iva6: number;
  iva13: number;
  iva23: number;
  totalCost: number;
  invoiceImageUrl?: string;
}): Promise<{ error?: string }> {
  const session = await requireAuth();
  if (session.user.role !== "Admin") return { error: "Forbidden" };
  try {
    await createTransaction({
      supplier:        "IN - " + (data.reference || ""),
      fornecedorId:    null,
      date:            data.date,
      invoiceId:       data.invoiceId,
      taxFree:         data.taxFree,
      iva6:            data.iva6,
      iva13:           data.iva13,
      iva23:           data.iva23,
      totalCost:       data.totalCost,
      whoPaid:         "Company",
      paymentMethod:   "COME",
      status:          "Pending Payment",
      tourId:          null,
      bankReference:   "",
      invoiceImageUrl: data.invoiceImageUrl,
      precisaDeFatura: "",
    }, session.user.notionId || null);
    revalidatePath("/admin");
    revalidatePath("/admin/transacoes");
    return {};
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

export async function editEarningAction(
  transactionId: string,
  tourId: string,
  data: {
    reference: string;
    date: string;
    invoiceId: string;
    taxFree: number;
    iva6: number;
    iva13: number;
    iva23: number;
    totalCost: number;
    contaPagamento?: string;
    invoiceImageUrl?: string;
  }
): Promise<void> {
  const session = await requireAuth();
  if (session.user.role !== "Admin") {
    throw new Error("Forbidden");
  }
  await updateTransaction(transactionId, {
    supplier:       "IN - " + (data.reference || ""),
    date:           data.date,
    invoiceId:      data.invoiceId,
    taxFree:        data.taxFree,
    iva6:           data.iva6,
    iva13:          data.iva13,
    iva23:          data.iva23,
    totalCost:      data.totalCost,
    contaPagamento: data.contaPagamento,
    ...(data.invoiceImageUrl ? { invoiceImageUrl: data.invoiceImageUrl } : {}),
  });
  revalidatePath(`/guide/tours/${tourId}`);
}

export async function deleteEarningAction(
  transactionId: string,
  tourId: string,
): Promise<void> {
  const session = await requireAuth();
  if (session.user.role !== "Admin") {
    throw new Error("Forbidden");
  }
  await archiveTransaction(transactionId);
  revalidatePath(`/guide/tours/${tourId}`);
}

export async function retryAiScanAction(
  transactionId: string,
): Promise<{ success: boolean; error?: string }> {
  const session = await requireAuth();
  try { await assertCanModifyTransaction(session, transactionId); } catch { return { success: false, error: "Forbidden" }; }

  const { data: row } = await supabase
    .from("transactions")
    .select("fatura_url")
    .eq("id", transactionId)
    .maybeSingle();

  const imageUrl = row?.fatura_url as string | null;
  if (!imageUrl) return { success: false, error: "Sem imagem guardada para re-scan." };
  if (!isBlobFileUrl(imageUrl)) return { success: false, error: "Ficheiro inválido para re-scan." };

  let base64: string;
  let mediaType: "image/jpeg" | "image/png" | "image/webp" | "image/gif" | "application/pdf";
  try {
    const res = await fetch(imageUrl);
    const ct = res.headers.get("content-type") ?? "";
    if (ct.includes("pdf")) mediaType = "application/pdf";
    else if (ct.includes("png")) mediaType = "image/png";
    else if (ct.includes("webp")) mediaType = "image/webp";
    else mediaType = "image/jpeg";
    const buf = await res.arrayBuffer();
    base64 = btoa(String.fromCharCode(...new Uint8Array(buf)));
  } catch {
    return { success: false, error: "Erro ao carregar a imagem." };
  }

  try {
    const fornecedores = await getFornecedores();
    const result = await analyzeInvoice(base64, mediaType, fornecedores.map((f: Fornecedor) => f.name));
    const keepAmounts = await isSplitPart(transactionId);
    await updateTransaction(transactionId, {
      supplier: result.supplier || undefined,
      invoiceId: result.invoiceId || "",
      ...(keepAmounts ? {} : {
        taxFree: result.taxFree,
        iva6: result.iva6,
        iva13: result.iva13,
        iva23: result.iva23,
        ...foreignVatFields(result),
        totalCost: result.totalCost,
      }),
      precisaDeFatura: "Sim",
    });
    categorizeLater(transactionId, { force: true });
    revalidatePath("/admin/invoices");
    revalidatePath("/super-guide/invoices");
    return { success: true };
  } catch {
    return { success: false, error: "O scan de AI falhou novamente." };
  }
}

/** Looks up faturas already in the system that match a scanned/typed one, so the scanner can warn before saving a duplicate. */
export async function checkDuplicateInvoiceAction(params: {
  kind: "Expense" | "Earning";
  invoiceId: string;
  supplier?: string;
  date?: string | null;
  totalCost?: number;
  excludeId?: string;
}): Promise<DuplicateInvoiceMatch[]> {
  await requireAuth();
  try {
    return await findDuplicateInvoices(params);
  } catch (e) {
    console.error("[checkDuplicateInvoiceAction]", e);
    return [];
  }
}

// ── Divisão da despesa por categoria de gasto ────────────────────────────────

/** Admin / Super Guide corrige à mão a divisão por categoria (null = volta à categoria do fornecedor). */
export async function setDespesaCategoriasAction(
  transactionId: string,
  linhas: DespesaCategoriaLinha[] | null,
): Promise<{ error?: string }> {
  const session = await requireAuth();
  if (session.user.role !== "Admin" && session.user.role !== "Super Guide") return { error: "Forbidden" };
  const clean = linhas ? mergeLinhas(linhas.filter((l) => l.categoria?.trim() && Number(l.valor) > 0)
    .map((l) => ({ categoria: l.categoria.trim(), subcategoria: l.subcategoria?.trim() || undefined, valor: Math.abs(Number(l.valor)), itens: l.itens ?? [] }))) : [];
  const value: DespesaCategorias | null = clean.length ? { fonte: "manual", linhas: clean } : null;
  const err = await updateTransactionRow(transactionId, { despesa_categorias: value });
  if (err) return { error: err };
  revalidatePath("/admin/analytics");
  return {};
}

/** Volta a ler a fatura com a IA e substitui a divisão por categoria. */
export async function recategorizeExpenseAction(transactionId: string): Promise<{ error?: string; value?: DespesaCategorias | null }> {
  const session = await requireAuth();
  if (session.user.role !== "Admin" && session.user.role !== "Super Guide") return { error: "Forbidden" };
  try {
    const outcome = await categorizeTransaction(transactionId, { force: true });
    if (outcome !== "done") return { error: "Não foi possível ler as linhas desta fatura." };
    const { data } = await supabase.from("transactions").select("despesa_categorias").eq("id", transactionId).maybeSingle();
    revalidatePath("/admin/analytics");
    return { value: parseDespesaCategorias(data?.despesa_categorias) };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

export type DespesaCategoriasBackfill = {
  processed: number;
  done: number;
  failed: number;
  /** Ids sem resultado nesta volta: o cliente devolve-os em `exclude` para não os repetir. */
  skippedIds: string[];
  remaining: number;
  errors: string[];
};

/**
 * Admin: divide por categoria as despesas de serviços já registadas (fornecedores
 * de categorias mistas, com fatura, sem honorários). Limitado no tempo e retomável:
 * chamar de novo até `remaining` ser 0.
 */
export async function backfillDespesaCategoriasAction(exclude: string[] = []): Promise<DespesaCategoriasBackfill> {
  const session = await requireAuth();
  if (session.user.role !== "Admin") throw new Error("Forbidden");
  // Short rounds: a request cut off on a phone (screen off, weak signal) loses little.
  const deadline = Date.now() + 20_000;

  const [{ data: rows, error }, fornecedores] = await Promise.all([
    supabase
      .from("transactions")
      .select("id, fornecedor_id, metodo_pagamento, split_group_id, despesa_categorias")
      .lt("valor", 0)
      .not("sale_id", "is", null)
      .not("fatura_url", "is", null)
      .not("fornecedor_id", "is", null)
      .or("status.is.null,status.neq.Archived")
      .or("type.is.null,type.neq.Earning"),
    getFornecedores(),
  ]);
  if (error) throw new Error(error.message);
  const catById = new Map(fornecedores.map((f) => [f.id, f.categoria ?? null]));
  const skip = new Set(exclude);
  const seenGroups = new Set<string>();
  const candidates = (rows ?? []).filter((r) => {
    if (skip.has(r.id)) return false;
    // Not read yet, or read by the AI before subcategories existed (Produto without detail).
    const current = parseDespesaCategorias(r.despesa_categorias);
    if (current && !faltaSubcategoria(current)) return false;
    if (!podeDividirPorCategoria({ fornecedorId: r.fornecedor_id, fornecedorCategoria: catById.get(r.fornecedor_id), paymentMethod: r.metodo_pagamento })) return false;
    // One read per split invoice: the other parts get the same division.
    if (r.split_group_id) {
      if (seenGroups.has(r.split_group_id)) return false;
      seenGroups.add(r.split_group_id);
    }
    return true;
  });

  const out: DespesaCategoriasBackfill = { processed: 0, done: 0, failed: 0, skippedIds: [], remaining: 0, errors: [] };
  const queue = [...candidates];
  const worker = async () => {
    while (queue.length && Date.now() < deadline) {
      const row = queue.shift()!;
      out.processed++;
      try {
        const outcome = await categorizeTransaction(row.id, { force: !!row.despesa_categorias });
        if (outcome === "done" || outcome === "copied") {
          out.done++;
          if (row.split_group_id) {
            const { data: parts } = await supabase.from("transactions").select("id").eq("split_group_id", row.split_group_id).is("despesa_categorias", null);
            for (const p of parts ?? []) await categorizeTransaction(p.id);
          }
        } else {
          out.skippedIds.push(row.id);
        }
      } catch (e) {
        out.failed++;
        out.skippedIds.push(row.id);
        if (out.errors.length < 5) out.errors.push(e instanceof Error ? e.message : String(e));
      }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  out.remaining = queue.length;
  // No revalidatePath here: it would re-render the whole Relatórios page (every
  // transaction) into each round's response, which drops on phones. The button
  // refreshes the page once at the end.
  return out;
}
