"use server";

import { after } from "next/server";
import { runInboxSync, rememberAppUrl } from "@/lib/inboxSyncRunner";
import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { supabase, createTransaction, findOrCreateFornecedor, isSplitPart, updateTransactionRow } from "@/lib/notion";
import { categorizeLater } from "@/lib/despesaCategoriasServer";
import { getGoogleToken, GMAIL_SCOPE } from "@/lib/google-token";
import { sendReply, createReplyDraft, gmailThreadUrl, markThreadRead, trashThread } from "@/lib/gmail";
import { learnFromDecision, GUIDE_SECTIONS, detectGuideConflicts, resolveGuideConflict } from "@/lib/companyGuide";

/** After any change to the guide, look for contradictions in the background. */
function checkGuideLater() {
  after(async () => {
    try { await detectGuideConflicts(); } catch (e) { console.error("[guide] conflict check failed:", e); }
  });
}
import { applyRecordChange, type RecordChangePayload } from "@/lib/comeAi/records";
import {
  syncInbox, closeTasksDoneByAction, toAddonThreadId, linkThreadToSale, SALE_FIELDS,
  type SyncResult, type ReplyPayload, type CreateSalePayload, type UpdateSalePayload,
  type AddExpensePayload, type GuideEntryPayload, type SuggestionKind, type SaleField,
} from "@/lib/inboxAgent";

/**
 * Inbox actions. Every write to Gmail, sales or transactions starts here, from a
 * person pressing "Aceitar" on a suggestion. Edited or rejected suggestions
 * teach the company guide (in the background, after the response).
 */

/** The statuses a person can set by hand ("awaiting_approval" and "deleted" are set by the app). */
const MANUAL_THREAD_STATUSES = ["done", "replied", "no_reply", "needs_reply", "attention"] as const;
type ManualThreadStatus = (typeof MANUAL_THREAD_STATUSES)[number];

type Result<T = object> = ({ error?: undefined } & T) | { error: string };

async function requireAdmin() {
  const session = await auth();
  if (!session || session.user.role !== "Admin") throw new Error("Unauthorized");
  return session;
}

function revalidateInbox() {
  revalidatePath("/admin/inbox");
  revalidatePath("/admin/guia");
}

/** The Google account the inbox uses: the admin who connected Gmail. */
async function ownerUserId(sessionUserId: string): Promise<string> {
  const mine = await getGoogleToken(sessionUserId, [GMAIL_SCOPE]);
  if (mine.status === "ok") {
    await supabase.from("inbox_settings").update({ owner_user_id: sessionUserId }).eq("id", 1);
    return sessionUserId;
  }
  const { data } = await supabase.from("inbox_settings").select("owner_user_id").eq("id", 1).maybeSingle();
  if (data?.owner_user_id) return data.owner_user_id as string;
  throw new Error("Ninguém ligou o Gmail ainda. Clica em \"Ligar Gmail e Calendário\".");
}

async function gmailToken(sessionUserId: string): Promise<string> {
  const uid = await ownerUserId(sessionUserId);
  const tok = await getGoogleToken(uid, [GMAIL_SCOPE]);
  if (tok.status !== "ok") throw new Error("Ligação ao Gmail expirou — volta a ligar o Gmail.");
  return tok.token;
}

// ── Sync ──────────────────────────────────────────────────────────────────────

export async function syncInboxAction(): Promise<Result<{ result: SyncResult | null }>> {
  try {
    const session = await requireAdmin();
    const uid = await ownerUserId(session.user.id);
    await rememberAppUrl();
    // A short run so the button answers in time; the 2-minute job does the rest.
    const result = await runInboxSync({ userId: uid, maxAnalyses: 3 });
    revalidateInbox();
    return { result };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

export async function reanalyzeThreadAction(threadRowId: string): Promise<Result<{ result: SyncResult }>> {
  try {
    const session = await requireAdmin();
    const uid = await ownerUserId(session.user.id);
    const { data: row } = await supabase.from("inbox_threads").select("gmail_thread_id").eq("id", threadRowId).single();
    if (!row) return { error: "Conversa não encontrada" };
    const result = await syncInbox({ userId: uid, threadIds: [row.gmail_thread_id], maxAnalyses: 1 });
    revalidateInbox();
    return { result };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

export async function setThreadStatusAction(threadRowId: string, status: ManualThreadStatus): Promise<Result> {
  return setThreadsStatusAction([threadRowId], status);
}

/** Changes the status of one or more conversations at once (only the status: no new AI analysis). */
export async function setThreadsStatusAction(threadRowIds: string[], status: ManualThreadStatus): Promise<Result> {
  try {
    const session = await requireAdmin();
    if (!MANUAL_THREAD_STATUSES.includes(status)) return { error: "Estado inválido" };
    const ids = [...new Set(threadRowIds)];
    if (!ids.length) return { error: "Nenhuma conversa selecionada" };
    if (ids.length > 100) return { error: "Máximo de 100 conversas de cada vez" };
    // Closed = nothing to do: no longer unread, and pending suggestions are dropped.
    const closed = status === "done" || status === "replied" || status === "no_reply";
    const { data: rows, error } = await supabase.from("inbox_threads")
      .update({ status, ...(closed ? { unread: false } : {}), updated_at: new Date().toISOString() })
      .in("id", ids).neq("status", "deleted").select("id, gmail_thread_id");
    if (error) return { error: error.message };
    if (!rows?.length) return { error: "Conversa não encontrada" };
    if (closed) {
      const { error: suggError } = await supabase.from("inbox_suggestions").update({ status: "superseded" })
        .in("thread_id", rows.map((r) => r.id)).eq("status", "pending");
      if (suggError) console.error("[inbox] dropping suggestions failed:", suggError.message);
      // Also read in Gmail, a few at a time to stay under its rate limit.
      try {
        const token = await gmailToken(session.user.id);
        for (let i = 0; i < rows.length; i += 10) {
          const results = await Promise.allSettled(rows.slice(i, i + 10).map((r) => markThreadRead(token, r.gmail_thread_id)));
          for (const r of results) if (r.status === "rejected") console.error("[inbox] mark read failed:", r.reason);
        }
      } catch (e) {
        console.error("[inbox] mark read failed:", e);
      }
    }
    revalidateInbox();
    return {};
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Puts a conversation back in the queue: analysed again from scratch (reply,
 * "ponto de situação", tasks), in the background.
 */
export async function requeueThreadAction(threadRowId: string): Promise<Result> {
  try {
    const session = await requireAdmin();
    const uid = await ownerUserId(session.user.id);
    const { data: row } = await supabase.from("inbox_threads").select("gmail_thread_id").eq("id", threadRowId).single();
    if (!row) return { error: "Conversa não encontrada" };
    await supabase.from("inbox_threads").update({
      status: "needs_reply", analyzed_message_id: null, error: null, error_message_id: null, error_attempts: 0, updated_at: new Date().toISOString(),
    }).eq("id", threadRowId);
    after(async () => {
      try {
        await syncInbox({ userId: uid, threadIds: [row.gmail_thread_id], maxAnalyses: 1 });
      } catch (e) {
        console.error("[inbox] requeue analysis failed:", e);
      }
    });
    revalidateInbox();
    return {};
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

/** Moves the conversation to Gmail's trash and takes it off the app's lists. */
export async function trashThreadAction(threadRowId: string): Promise<Result> {
  try {
    const session = await requireAdmin();
    const { data: row } = await supabase.from("inbox_threads").select("gmail_thread_id").eq("id", threadRowId).single();
    if (!row) return { error: "Conversa não encontrada" };
    await trashThread(await gmailToken(session.user.id), row.gmail_thread_id);
    await supabase.from("inbox_suggestions").update({ status: "superseded" }).eq("thread_id", threadRowId).eq("status", "pending");
    await supabase.from("inbox_threads").update({ status: "deleted", updated_at: new Date().toISOString() }).eq("id", threadRowId);
    revalidateInbox();
    return {};
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

export async function linkThreadToSaleAction(threadRowId: string, saleId: string | null): Promise<Result> {
  try {
    await requireAdmin();
    await supabase.from("inbox_threads").update({ sale_id: saleId }).eq("id", threadRowId);
    if (saleId) {
      const { data: t } = await supabase.from("inbox_threads").select("gmail_thread_id").eq("id", threadRowId).single();
      if (t) await linkThreadToSale(saleId, t.gmail_thread_id);
    }
    revalidateInbox();
    return {};
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

// ── Accept / reject ───────────────────────────────────────────────────────────

/** Removes the "COME Food Tours / comeoporto.com / RNAAT" lines older drafts ended with. */
function stripOldSignature(html: string): string {
  // Only whole lines (after a <br>), never a mention inside a sentence.
  const line = String.raw`<br\s*\/?>\s*(?:<(?:a|span|strong|b|em)\b[^>]*>\s*)*(?:COME Food Tours|(?:https?:\/\/)?(?:www\.)?comeoporto\.com|RNAAT\s*\d+\/\d+)(?:\s*<\/(?:a|span|strong|b|em)>)*(?=\s*(?:<br|<\/p>|$))`;
  return html
    .replace(new RegExp(`<p>\\s*(?:COME Food Tours|(?:https?:\\/\\/)?(?:www\\.)?comeoporto\\.com|RNAAT\\s*\\d+\\/\\d+)\\s*<\\/p>`, "gi"), "")
    .replace(new RegExp(line, "gi"), "")
    .replace(/(<br\s*\/?>\s*)+<\/p>/gi, "</p>");
}

/** Checks the reply and fills in {{NOME}}; throws when it can't go out as it is. */
function prepareReply(p: ReplyPayload, senderName?: string | null): ReplyPayload {
  if (!p.to?.trim()) throw new Error("Falta o destinatário");
  // Sign with the name of the person approving when the draft didn't know who replies.
  const first = (senderName ?? "").trim();
  // Older drafts carried our signature lines; Gmail's own signature replaces them.
  p = { ...p, body_html: stripOldSignature(p.body_html) };
  if (p.body_html?.includes("{{NOME}}")) {
    if (!first) throw new Error("A resposta ainda tem o marcador {{NOME}} — escreve o teu nome no fim");
    p = { ...p, body_html: p.body_html.replace(/\{\{NOME\}\}/g, first) };
  }
  if (!p.body_html?.trim()) throw new Error("A resposta está vazia");
  if (p.body_html.includes("{{TABELA_PRECOS}}")) throw new Error("A resposta ainda tem o marcador {{TABELA_PRECOS}}");
  return p;
}

function outgoing(p: ReplyPayload) {
  return { threadId: p.gmail_thread_id, to: p.to, cc: p.cc, subject: p.subject, html: p.body_html, inReplyTo: p.in_reply_to, references: p.references };
}

/** Saves the reply as a draft in the Gmail thread, to add attachments and send from Gmail. */
async function execReplyDraft(p: ReplyPayload, sessionUserId: string, saleId: string | null, senderName?: string | null) {
  p = prepareReply(p, senderName);
  const token = await gmailToken(sessionUserId);
  const d = await createReplyDraft(token, outgoing(p));
  if (saleId) await linkThreadToSale(saleId, p.gmail_thread_id);
  return { draft: true, gmail_draft_id: d.draftId, gmail_message_id: d.messageId, gmail_url: gmailThreadUrl(d.threadId) };
}

async function execReply(p: ReplyPayload, sessionUserId: string, threadRowId: string | null, saleId: string | null, senderName?: string | null) {
  p = prepareReply(p, senderName);
  const token = await gmailToken(sessionUserId);
  const sent = await sendReply(token, outgoing(p));
  await markThreadRead(token, p.gmail_thread_id).catch(() => {});
  if (threadRowId) {
    await supabase.from("inbox_threads").update({
      // Not marked analysed: our reply is read like any new message, to update
      // the "ponto de situação" and the tasks.
      status: "replied", last_from_us: true, unread: false, last_message_id: sent.id, updated_at: new Date().toISOString(),
    }).eq("id", threadRowId);
  }
  if (saleId) await linkThreadToSale(saleId, p.gmail_thread_id);
  return { gmail_message_id: sent.id };
}

async function findOrCreateClient(name: string, email: string): Promise<string | null> {
  const e = email.trim().toLowerCase();
  if (e) {
    const { data } = await supabase.from("clients").select("id").ilike("email", e).limit(1);
    if (data?.[0]) return data[0].id;
  }
  if (!name.trim() && !e) return null;
  const { data, error } = await supabase.from("clients")
    .insert({ name: name.trim() || e, email: e || null, source: "Email" })
    .select("id").single();
  if (error) throw new Error(`Cliente: ${error.message}`);
  return data.id;
}

async function execCreateSale(p: CreateSalePayload, threadRowId: string | null) {
  if (!p.service_id || !p.date) throw new Error("Falta serviço ou data");
  if (!p.sale_code?.trim()) throw new Error("Falta o ID da venda (código da agência ou Nome_Apelido)");
  const clientId = p.client_id || (await findOrCreateClient(p.client_name, p.client_email));
  const { data: svc } = await supabase.from("services").select("name, type").eq("id", p.service_id).maybeSingle();
  const id = crypto.randomUUID();
  const { error } = await supabase.from("sales").insert({
    id,
    service_id: p.service_id,
    client_id: clientId,
    date: p.date,
    status: p.status || "Pending",
    type: svc?.type ?? null,
    notion_id: p.sale_code.trim(),
    number_of_guests: p.guests || null,
    children_10_18: p.children_10_18 || 0,
    children_3_9: p.children_3_9 || 0,
    children_0_2: p.children_0_2 || 0,
    start_time: p.start_time || null,
    transport_vehicle: p.transport_vehicle || null,
    names: p.names || null,
    phone_number: p.phone_number || null,
    meeting_point: p.meeting_point || null,
    notes: p.notes || null,
    dietary_restrictions: p.dietary_restrictions || null,
    mobility_restrictions: p.mobility_restrictions || null,
    emergency_contact: p.emergency_contact || null,
    thread_ids: p.gmail_thread_id ? toAddonThreadId(p.gmail_thread_id) : null,
  });
  if (error) throw new Error(`Venda: ${error.message}`);
  if (threadRowId) {
    await supabase.from("inbox_threads").update({ sale_id: id, client_id: clientId }).eq("id", threadRowId);
    // The pending reply for this thread now belongs to the new sale.
    await supabase.from("inbox_suggestions").update({ sale_id: id }).eq("thread_id", threadRowId).eq("status", "pending");
  }
  revalidatePath("/admin/gestao-servicos");
  revalidatePath("/admin/servicos");
  return { sale_id: id, client_id: clientId };
}

const NUMERIC_FIELDS = new Set<SaleField>(["number_of_guests", "children_10_18", "children_3_9", "children_0_2"]);

async function execUpdateSale(p: UpdateSalePayload) {
  const updates: Record<string, string | number | null> = {};
  for (const c of p.changes) {
    if (!(c.field in SALE_FIELDS)) continue;
    const v = c.new === null || String(c.new).trim() === "" ? null : c.new;
    updates[c.field] = NUMERIC_FIELDS.has(c.field) ? (v === null ? (c.field === "number_of_guests" ? null : 0) : Number(v)) : v;
  }
  const newTotal = p.earning ? Number(p.earning.new) : NaN;
  if (!Object.keys(updates).length && !Number.isFinite(newTotal)) throw new Error("Nenhuma alteração");
  if (Object.keys(updates).length) {
    const { error } = await supabase.from("sales").update(updates).eq("id", p.sale_id);
    if (error) throw new Error(`Venda: ${error.message}`);
  }
  // New invoiced amount (incl. VAT), unless the invoice was issued meanwhile.
  if (p.earning && Number.isFinite(newTotal)) {
    const { data: tx } = await supabase.from("transactions").select("id, id_fatura, sale_id").eq("id", p.earning.transaction_id).maybeSingle();
    if (!tx || tx.sale_id !== p.sale_id) throw new Error("A faturação desta venda já não foi encontrada");
    if (tx.id_fatura) throw new Error(`A fatura ${tx.id_fatura} já foi emitida: a faturação não foi alterada (emitir nota de crédito)`);
    const { error: txError } = await supabase.from("transactions").update({ valor: Math.round(newTotal * 100) / 100 }).eq("id", tx.id);
    if (txError) throw new Error(`Faturação: ${txError.message}`);
    revalidatePath("/admin/transacoes");
  }
  await linkThreadToSale(p.sale_id, p.gmail_thread_id);
  revalidatePath(`/guide/tours/${p.sale_id}`);
  revalidatePath("/admin/em-falta");
  return { sale_id: p.sale_id, updated: Object.keys(updates) };
}

async function execAddExpense(p: AddExpensePayload, createdBy: string | null) {
  if (p.attach_to_transaction_id) {
    // The expense already exists (from the bank or card): just add the invoice.
    const { data: tx } = await supabase.from("transactions").select("id, fatura_url, id_fatura").eq("id", p.attach_to_transaction_id).maybeSingle();
    if (!tx) throw new Error("A despesa existente já não foi encontrada");
    // On a split invoice the file and number go to every part; the VAT read from
    // the invoice is the whole invoice's, so a part keeps its own share.
    const keepAmounts = await isSplitPart(tx.id);
    const error = await updateTransactionRow(tx.id, {
      fatura_url: p.file_url,
      ...(tx.id_fatura ? {} : { id_fatura: p.invoice_id || null }),
      ...(p.tax_free && !keepAmounts ? { valor_sem_iva: p.tax_free, iva_6: p.iva6, iva_13: p.iva13, iva_23: p.iva23 } : {}),
      ...(p.socio_pessoal ? { socio_pessoal: p.socio_pessoal } : {}),
    });
    if (error) throw new Error(error);
    categorizeLater(tx.id, { force: true });
    revalidatePath("/admin/transacoes");
    return { transaction_id: tx.id, attached: true };
  }
  if (!p.total) throw new Error("Falta o valor total");
  let fornecedorId = p.fornecedor_id;
  if (!fornecedorId && p.supplier.trim()) fornecedorId = (await findOrCreateFornecedor(p.supplier)).fornecedor.id;
  const id = await createTransaction({
    supplier: p.supplier || "Despesa",
    fornecedorId,
    date: p.date,
    invoiceId: p.invoice_id,
    taxFree: p.tax_free,
    iva6: p.iva6,
    iva13: p.iva13,
    iva23: p.iva23,
    totalCost: p.total,
    whoPaid: p.who_paid || "Company",
    paymentMethod: p.payment_method,
    status: p.status,
    tourId: p.sale_id,
    bankReference: "",
    invoiceImageUrl: p.file_url,
    contaPagamento: p.conta_pagamento || "COME",
    socioPessoal: p.socio_pessoal || null,
  }, createdBy);
  if (p.file_url) categorizeLater(id);
  revalidatePath("/admin/transacoes");
  revalidatePath("/admin/transferencias");
  if (p.sale_id) revalidatePath(`/guide/tours/${p.sale_id}`);
  return { transaction_id: id };
}

async function execGuideEntry(p: GuideEntryPayload, suggestionId: string) {
  const section = (GUIDE_SECTIONS as readonly string[]).includes(p.section) ? p.section : "Processos";
  const { data, error } = await supabase.from("company_guide")
    .insert({ section, title: p.title, content: p.content, source: "learned", source_suggestion_id: suggestionId })
    .select("id").single();
  if (error) throw new Error(error.message);
  checkGuideLater();
  return { guide_id: data.id };
}

const stable = (v: unknown) => JSON.stringify(v, Object.keys((v ?? {}) as object).sort());

/**
 * Run a suggestion. `edited` is the payload after the person changed it
 * ("Alterar"); when it differs from the AI's proposal, the guide learns from it.
 */
export async function acceptSuggestionAction(
  id: string,
  edited?: unknown,
  feedback?: string,
  opts?: { asDraft?: boolean },
): Promise<Result<{ result: unknown }>> {
  let session;
  try {
    session = await requireAdmin();
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
  const { data: s } = await supabase.from("inbox_suggestions").select("*").eq("id", id).maybeSingle();
  if (!s) return { error: "Sugestão não encontrada" };
  if (s.status !== "pending" && s.status !== "failed") return { error: "Esta sugestão já foi tratada" };

  const payload = (edited ?? s.payload) as never;
  const modified = edited !== undefined && stable(edited) !== stable(s.payload);
  const asDraft = !!opts?.asDraft && s.kind === "reply";
  try {
    let result: unknown;
    switch (s.kind as SuggestionKind) {
      case "reply": {
        if (asDraft) {
          // Nothing is sent yet: the thread stays waiting for our reply, and is
          // read again once the draft is sent from Gmail.
          result = await execReplyDraft(payload, session.user.id, s.sale_id, session.user.name);
          break;
        }
        result = await execReply(payload, session.user.id, s.thread_id, s.sale_id, session.user.name);
        const threadId = (payload as ReplyPayload).gmail_thread_id;
        const uid = await ownerUserId(session.user.id);
        after(async () => {
          try {
            await syncInbox({ userId: uid, threadIds: [threadId], maxAnalyses: 1 });
          } catch (e) {
            console.error("[inbox] re-analysis after reply failed:", e);
          }
        });
        break;
      }
      case "create_sale": result = await execCreateSale(payload, s.thread_id); break;
      case "update_sale": result = await execUpdateSale(payload); break;
      case "add_expense": result = await execAddExpense(payload, session.user.notionId || null); break;
      case "guide_entry": result = await execGuideEntry(payload, s.id); break;
      case "record_change": {
        result = await applyRecordChange(payload as RecordChangePayload);
        if ((payload as RecordChangePayload).entity === "company_guide" || (payload as RecordChangePayload).entity === "business_rules") checkGuideLater();
        // The change can be on any page of the app.
        revalidatePath("/", "layout");
        break;
      }
      default: throw new Error(`Tipo desconhecido: ${s.kind}`);
    }
    // Tasks this action did (register the expense, send the guide's name…) are closed.
    if (s.kind !== "guide_entry" && !asDraft) {
      try {
        const saleId = s.sale_id ?? ((result as { sale_id?: string } | null)?.sale_id ?? null);
        const closed = await closeTasksDoneByAction({ threadRowId: s.thread_id, saleId, kind: s.kind, title: s.title, payload });
        if (closed.length) revalidatePath("/admin/tarefas");
      } catch (e) {
        console.error("[inbox] closing tasks failed:", e);
      }
    }

    await supabase.from("inbox_suggestions").update({
      status: modified ? "modified" : "accepted",
      final_payload: modified ? edited : null,
      feedback: feedback || null,
      result,
      error: null,
      decided_by: session.user.email,
      decided_at: new Date().toISOString(),
    }).eq("id", id);

    if (s.thread_id) {
      const { count } = await supabase.from("inbox_suggestions").select("id", { count: "exact", head: true }).eq("thread_id", s.thread_id).eq("status", "pending");
      if (!count && s.kind !== "reply" && s.kind !== "record_change") {
        await supabase.from("inbox_threads").update({ status: "done" }).eq("id", s.thread_id).eq("status", "awaiting_approval");
      }
      if (!count && asDraft) {
        await supabase.from("inbox_threads").update({ status: "needs_reply" }).eq("id", s.thread_id).eq("status", "awaiting_approval");
      }
    }

    if (modified || feedback) {
      after(async () => {
        try {
          await learnFromDecision({ suggestionId: id, kind: s.kind, decision: modified ? "modified" : "accepted", original: s.payload, final: edited, feedback, context: s.title });
        } catch (e) {
          console.error("[inbox] learn failed:", e);
        }
      });
    }
    revalidateInbox();
    return { result };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await supabase.from("inbox_suggestions").update({ status: "failed", error: msg }).eq("id", id);
    revalidateInbox();
    return { error: msg };
  }
}

export async function rejectSuggestionAction(id: string, feedback?: string): Promise<Result> {
  try {
    const session = await requireAdmin();
    const { data: s } = await supabase.from("inbox_suggestions").select("*").eq("id", id).maybeSingle();
    if (!s) return { error: "Sugestão não encontrada" };
    await supabase.from("inbox_suggestions").update({
      status: "rejected",
      feedback: feedback || null,
      decided_by: session.user.email,
      decided_at: new Date().toISOString(),
    }).eq("id", id);
    after(async () => {
      try {
        await learnFromDecision({ suggestionId: id, kind: s.kind, decision: "rejected", original: s.payload, feedback, context: s.title });
      } catch (e) {
        console.error("[inbox] learn failed:", e);
      }
    });
    revalidateInbox();
    return {};
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

// ── Company guide ─────────────────────────────────────────────────────────────

export async function saveGuideEntryAction(entry: { id?: string; section: string; title: string; content: string; active?: boolean }): Promise<Result> {
  try {
    await requireAdmin();
    if (!entry.title.trim() || !entry.content.trim()) return { error: "Título e conteúdo são obrigatórios" };
    const row = {
      section: entry.section,
      title: entry.title.trim(),
      content: entry.content.trim(),
      active: entry.active ?? true,
      updated_at: new Date().toISOString(),
    };
    const { error } = entry.id
      ? await supabase.from("company_guide").update(row).eq("id", entry.id)
      : await supabase.from("company_guide").insert({ ...row, source: "manual" });
    if (error) return { error: error.message };
    checkGuideLater();
    revalidateInbox();
    return {};
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

export async function deleteGuideEntryAction(id: string): Promise<Result> {
  try {
    await requireAdmin();
    const { error } = await supabase.from("company_guide").delete().eq("id", id);
    if (error) return { error: error.message };
    revalidateInbox();
    return {};
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

export async function saveInboxSettingsAction(s: { gmail_query: string; calendar_id: string; auto_archive_notifications: boolean; notifications_label: string }): Promise<Result> {
  try {
    await requireAdmin();
    const { error } = await supabase.from("inbox_settings").update({
      gmail_query: s.gmail_query.trim() || "in:inbox newer_than:30d",
      calendar_id: s.calendar_id.trim() || "primary",
      auto_archive_notifications: s.auto_archive_notifications,
      notifications_label: s.notifications_label.trim() || "Notificações",
    }).eq("id", 1);
    if (error) return { error: error.message };
    revalidateInbox();
    return {};
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}


/** Suggestions shown as cards inside the COME AI chat. */
export async function getSuggestionsAction(ids: string[]): Promise<InboxSuggestionRow[]> {
  await requireAdmin();
  const clean = ids.filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 30);
  if (!clean.length) return [];
  const { data } = await supabase.from("inbox_suggestions").select("*").in("id", clean);
  return (data ?? []) as InboxSuggestionRow[];
}

export type InboxSuggestionRow = {
  id: string; thread_id: string | null; sale_id: string | null; kind: string; title: string; rationale: string | null;
  payload: unknown; status: string; final_payload: unknown; feedback: string | null; error: string | null; source: string;
  created_at: string;
};


// ── Guide conflicts ───────────────────────────────────────────────────────────

/** Looks for contradictions in the whole guide now (button on the Guia page). */
export async function detectGuideConflictsAction(): Promise<Result<{ found: number }>> {
  try {
    await requireAdmin();
    const found = await detectGuideConflicts();
    revalidatePath("/admin/guia");
    return { found };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

export async function resolveGuideConflictAction(id: string, decision: { kind: "proposal" | "keep" | "dismiss"; keepId?: string; content?: string }): Promise<Result> {
  try {
    const session = await requireAdmin();
    await resolveGuideConflict(id, decision, session.user.email ?? "");
    revalidatePath("/admin/guia");
    return {};
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}
