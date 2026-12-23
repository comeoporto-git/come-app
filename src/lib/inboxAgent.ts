import { put } from "@vercel/blob";
import type Anthropic from "@anthropic-ai/sdk";
import { supabase, getFornecedores, createSaleTask, updateTaskStatus } from "@/lib/notion";
import { structured, obj, arr, str, int, bool, nullable, TASK_MODEL, isOutOfCredits, isOutOfCreditsText } from "@/lib/claude";
import { guidePrompt } from "@/lib/companyGuide";
import { getAvailability, type DayAvailability } from "@/lib/availability";
import { priceLines, priceTableHtml, priceLinesText, type PricedLine } from "@/lib/priceTable";
import { TRANSPORT_BY_DMC } from "@/lib/pricing";
import { analyzeInvoice } from "@/lib/invoiceAi";
import {
  getProfile, listChangedThreadIds, isRateLimit, listThreadIds, getThreadMeta, getThread, getAttachment, toApiThreadId, parseAddress,
  ensureLabel, archiveThread, highlightThread,
  type GmailThread, type GmailMessage,
} from "@/lib/gmail";
import { getGoogleToken, GMAIL_SCOPE, CALENDAR_SCOPE } from "@/lib/google-token";

/**
 * The inbox agent. Reads Gmail threads, links each to its tour (sale), and
 * turns what it reads into SUGGESTIONS: a reply with the proposed price table,
 * a new sale, changes to an existing sale, an expense from an attached invoice.
 * Nothing here sends an email or writes a sale/expense — that only happens in
 * actions/inbox.ts when a person accepts a suggestion.
 */

// ── Types ─────────────────────────────────────────────────────────────────────

export type SaleChange = { field: SaleField; label: string; old: string | number | null; new: string | number | null };

export type ReplyPayload = {
  gmail_thread_id: string;
  to: string;
  cc: string;
  subject: string;
  body_html: string;
  in_reply_to: string;
  references: string;
  language: string;
  price_summary: string;
  missing_info: string[];
  internal_note: string;
  warnings?: string[];
};

export type CreateSalePayload = {
  service_id: string;
  service_name: string;
  date: string;
  start_time: string | null;
  guests: number;
  children_10_18: number;
  children_3_9: number;
  children_0_2: number;
  transport_vehicle: string | null;
  client_id: string | null;
  client_name: string;
  client_email: string;
  phone_number: string;
  names: string;
  dietary_restrictions: string;
  mobility_restrictions: string;
  emergency_contact: string;
  meeting_point: string;
  notes: string;
  status: string;
  gmail_thread_id: string | null;
  /** Sale ID (sales.notion_id): the agency reference; several services from one request get _1, _2, _3… */
  sale_code?: string;
};

/** New invoiced amount (incl. VAT) for the sale's earning, when the changes alter its price. */
export type EarningChange = { transaction_id: string; old: number; new: number };

export type UpdateSalePayload = { sale_id: string; sale_label: string; changes: SaleChange[]; gmail_thread_id: string | null; earning?: EarningChange | null };

export type AddExpensePayload = {
  supplier: string;
  fornecedor_id: string | null;
  date: string | null;
  invoice_id: string;
  tax_free: number;
  iva6: number;
  iva13: number;
  iva23: number;
  total: number;
  file_url: string;
  filename: string;
  sale_id: string | null;
  payment_method: string;
  status: string;
  duplicate_of: string | null;
  /** Learned from earlier expenses of the same supplier. */
  who_paid?: string;
  conta_pagamento?: string;
  /** Partner's personal expense paid by the company (transactions.socio_pessoal). */
  socio_pessoal?: string | null;
  /** An existing expense (e.g. created from the bank) this invoice belongs to: attach instead of creating. */
  attach_to_transaction_id?: string | null;
  history_note?: string;
};

type SupplierTx = {
  id: string; notion_id: string | null; valor: number | null; data: string | null; status: string | null;
  pago_por: string | null; metodo_pagamento: string | null; conta_pagamento: string | null; fatura_url: string | null; id_fatura: string | null;
  socio_pessoal: string | null; fornecedor_id: string | null;
};
const TX_COLUMNS = "id, notion_id, valor, data, status, pago_por, metodo_pagamento, conta_pagamento, fatura_url, id_fatura, socio_pessoal, fornecedor_id";

/** Defaults learned from earlier expenses (newest first). */
function learnDefaults(rows: SupplierTx[]) {
  const recent = rows.slice(0, 6);
  // A partner expense only when most recent ones were.
  const socios = recent.map((r) => r.socio_pessoal).filter(Boolean);
  return {
    count: rows.length,
    name: mostCommon(recent.map((r) => r.notion_id)),
    paymentMethod: mostCommon(recent.map((r) => r.metodo_pagamento)),
    account: mostCommon(recent.map((r) => r.conta_pagamento)),
    whoPaid: mostCommon(recent.map((r) => r.pago_por)),
    status: mostCommon(recent.map((r) => r.status)),
    socio: socios.length * 2 >= recent.length ? mostCommon(socios) : null,
    last: rows[0] ?? null,
  };
}

/**
 * Recurring expense with the same amount (e.g. a monthly insurance debit),
 * when the supplier isn't recognised by name.
 */
async function recurringByAmount(total: number) {
  if (!(total > 0)) return null;
  const since = new Date(Date.now() - 200 * 86400_000).toISOString().slice(0, 10);
  const { data } = await supabase
    .from("transactions")
    .select(TX_COLUMNS)
    .gte("data", since)
    .lte("valor", -(total - 0.05))
    .gte("valor", -(total + 0.05))
    .order("data", { ascending: false })
    .limit(12);
  const rows = (data ?? []) as SupplierTx[];
  const forn = mostCommon(rows.map((r) => r.fornecedor_id));
  const same = rows.filter((r) => r.fornecedor_id === forn);
  return same.length >= 2 ? { fornecedorId: forn, rows: same } : null;
}

/** Most frequent non-empty value. */
function mostCommon(values: (string | null)[]): string | null {
  const c = new Map<string, number>();
  for (const v of values) if (v) c.set(v, (c.get(v) ?? 0) + 1);
  return [...c.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/**
 * How this supplier's invoices were registered before: name used, payment
 * method, account, who paid, status — and whether this invoice's expense
 * already exists (e.g. created from the bank statement or a monthly card charge).
 */
async function supplierHistory(fornecedorId: string, total: number, date: string | null, invoiceId: string) {
  const { data } = await supabase
    .from("transactions")
    .select(TX_COLUMNS)
    .eq("fornecedor_id", fornecedorId)
    .order("data", { ascending: false, nullsFirst: false })
    .limit(12);
  const rows = (data ?? []) as SupplierTx[];
  const near = (d: string | null) => !date || !d ? true : Math.abs(new Date(d).getTime() - new Date(date).getTime()) <= 12 * 86400_000;
  const match = rows.find((r) =>
    (invoiceId && r.id_fatura && r.id_fatura.trim() === invoiceId.trim()) ||
    (total > 0 && Math.abs(Math.abs(Number(r.valor ?? 0)) - total) < 0.06 && near(r.data)),
  ) ?? null;
  return { ...learnDefaults(rows), match };
}

/** Words that say nothing about which supplier it is (never used to match). */
const GENERIC_NAME_WORDS = new Set([
  "lda", "limited", "limitada", "inc", "company", "companhia", "seguros", "seguro", "portugal", "porto", "lisboa",
  "mail", "email", "billing", "invoice", "invoices", "statements", "stripe", "faturas", "fatura", "clientes", "cliente",
  "servicos", "services", "grupo", "group", "comercial", "unipessoal", "sociedade", "noreply", "reply",
]);

/** Supplier for an invoice: exact name, then a word of the name, then the sender's domain. */
function findFornecedor(fornecedores: { id: string; name: string }[], supplier: string | null, senderEmail: string) {
  const norm = (x: string) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
  const s = norm(supplier ?? "");
  if (s) {
    const exact = fornecedores.find((f) => norm(f.name) === s);
    if (exact) return exact;
    const words = s.split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !GENERIC_NAME_WORDS.has(w));
    const byWord = fornecedores.find((f) => words.some((w) => norm(f.name).includes(w)));
    if (byWord) return byWord;
  }
  const domainWords = (senderEmail.split("@")[1] ?? "").split(".").filter((w) => w.length >= 4 && !GENERIC_NAME_WORDS.has(w));
  return fornecedores.find((f) => domainWords.some((w) => norm(f.name).includes(w))) ?? null;
}

export type GuideEntryPayload = { section: string; title: string; content: string };

export type SuggestionKind = "reply" | "create_sale" | "update_sale" | "add_expense" | "guide_entry" | "record_change";

// Editable sale columns and their labels (pt).
export const SALE_FIELDS = {
  date: "Data",
  start_time: "Hora início",
  end_time: "Hora fim",
  number_of_guests: "Nº Pax",
  children_10_18: "Crianças 10-18",
  children_3_9: "Crianças 3-9",
  children_0_2: "Bebés 0-2",
  names: "Nomes",
  phone_number: "Contacto",
  meeting_point: "Ponto de encontro",
  notes: "Notas",
  dietary_restrictions: "Restrições alimentares",
  mobility_restrictions: "Mobilidade",
  emergency_contact: "Contacto de emergência",
  status: "Estado",
  service_id: "Serviço",
  transport_vehicle: "Transporte",
} as const;
export type SaleField = keyof typeof SALE_FIELDS;

/** Client-facing info every confirmed service needs (what we ask the client for). */
const CLIENT_INFO_FIELDS: { field: SaleField; label: string }[] = [
  { field: "number_of_guests", label: "Nº de pessoas" },
  { field: "names", label: "Nomes dos participantes" },
  { field: "phone_number", label: "Contacto telefónico" },
  { field: "dietary_restrictions", label: "Restrições alimentares / alergias" },
  { field: "mobility_restrictions", label: "Restrições de mobilidade" },
  { field: "emergency_contact", label: "Contacto de emergência" },
];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function missingClientInfo(row: Record<string, any>): string[] {
  return CLIENT_INFO_FIELDS.filter(({ field }) => {
    const v = row[field];
    return v === null || v === undefined || String(v).trim() === "" || v === 0;
  }).map((f) => f.label);
}

/** Sale fields that change what the client pays. */
const PRICE_FIELDS = new Set<SaleField>(["service_id", "date", "number_of_guests", "children_10_18", "children_3_9", "children_0_2", "transport_vehicle"]);

const blank = (v: unknown) => v === null || v === undefined || String(v).trim() === "";

/** "thread-f:<decimal>" — the format sales.thread_ids already uses (Gmail add-on). */
/**
 * Adds the conversation to the sale's emails (sales.thread_ids, in the add-on's
 * "thread-f:" form), so it shows in the "Emails" section of the service page.
 */
export async function linkThreadToSale(saleId: string, apiThreadId: string | null | undefined): Promise<void> {
  if (!apiThreadId) return;
  const { data } = await supabase.from("sales").select("thread_ids").eq("id", saleId).maybeSingle();
  const ids = String(data?.thread_ids ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const addon = toAddonThreadId(apiThreadId);
  if (ids.includes(addon) || ids.includes(apiThreadId)) return;
  await supabase.from("sales").update({ thread_ids: [...ids, addon].join(",") }).eq("id", saleId);
}

export function toAddonThreadId(apiId: string): string {
  try {
    return `thread-f:${BigInt(`0x${apiId}`).toString(10)}`;
  } catch {
    return apiId;
  }
}

const SALE_COLUMNS = `id, notion_id, date, status, number_of_guests, names, phone_number, meeting_point, notes,
  start_time, end_time, dietary_restrictions, mobility_restrictions, emergency_contact, transport_vehicle,
  children_10_18, children_3_9, children_0_2, thread_ids, service_id, client_id, guide_id,
  services(name), clients(name, email), guide:team!sales_guide_id_fkey(name)`;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SaleRow = Record<string, any>;

export function saleLabel(s: SaleRow): string {
  return [s.services?.name, s.date, s.clients?.name ?? s.notion_id].filter(Boolean).join(" · ");
}

function saleForPrompt(s: SaleRow) {
  return {
    sale_id: s.id,
    label: s.notion_id,
    service: s.services?.name ?? null,
    service_id: s.service_id,
    date: s.date,
    status: s.status,
    client: s.clients?.name ?? null,
    client_email: s.clients?.email ?? null,
    guests: s.number_of_guests,
    children: { "10_18": s.children_10_18, "3_9": s.children_3_9, "0_2": s.children_0_2 },
    start_time: s.start_time,
    end_time: s.end_time,
    names: s.names,
    phone_number: s.phone_number,
    meeting_point: s.meeting_point,
    notes: s.notes,
    dietary_restrictions: s.dietary_restrictions,
    mobility_restrictions: s.mobility_restrictions,
    emergency_contact: s.emergency_contact,
    transport_vehicle: s.transport_vehicle,
    guide: s.guide?.name ?? null,
    missing_client_info: missingClientInfo(s),
  };
}

function today(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Lisbon" }).format(new Date());
}

function addDays(ymd: string, n: number): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// ── Context ───────────────────────────────────────────────────────────────────

async function servicesForPrompt() {
  const { data } = await supabase
    .from("services")
    .select("id, name, type, description, duration_minutes, available_until, service_price_tiers(year)")
    .order("name");
  const year = new Date().getFullYear();
  return (data ?? [])
    .filter((s) => s.available_until === null || s.available_until >= year)
    .map((s) => ({
      id: s.id,
      name: String(s.name).trim(),
      type: s.type,
      duration_minutes: s.duration_minutes,
      has_price_table: ((s.service_price_tiers as unknown[]) ?? []).length > 0,
      description: (s.description ?? "").slice(0, 300),
    }));
}

/** Sales linked to the thread, the sender's sales, and the upcoming calendar. */
/**
 * Agency booking references in a conversation (MFSP…, TFY PR…/OC…, TLO nº):
 * the reliable way to find the sale an email is about.
 */
export function agencyRefs(text: string): string[] {
  const refs = new Set<string>();
  for (const m of text.matchAll(/\bMFSP\s?-?(\d{5,})\b/gi)) refs.add(`MFSP${m[1]}`);
  for (const m of text.matchAll(/\b((?:PR|OC)\d{4,}[A-Z]{0,3})\b/g)) refs.add(m[1]);
  for (const m of text.matchAll(/\bTLO\b[^\n]{0,60}?[-–]\s*(P?\d{3,5})\b/gi)) refs.add(m[1].toUpperCase());
  return [...refs];
}

/** "Gene & Kelley Shrock" → "Gene Shrock"; "Dick and Ruth Weisberg" → "Dick Weisberg". */
function firstGuest(names: string | null): string {
  const all = (names ?? "").trim();
  if (!all) return "";
  const first = (all.split(/[,;&\n]| e | and /i)[0] ?? "").trim();
  if (first.includes(" ")) return first;
  const surname = all.split(/\s+/).pop() ?? "";
  return surname && surname !== first ? `${first} ${surname}` : first;
}

/** PostgREST filter matching sales.notion_id against agency references. */
function refFilterFor(refs: string[]): string {
  return refs.map((raw) => {
    const r = raw.replace(/[%,()]/g, "");
    // TLO numbers are short digits: match them exactly or next to "TLO", never inside other codes.
    if (/^P?\d{3,5}$/.test(r)) {
      const n = r.replace(/^P/, "");
      return `notion_id.eq.${n},notion_id.eq.P${n},notion_id.ilike.${n}_%,notion_id.ilike.P${n}_%,notion_id.ilike.%TLO%${n}%`;
    }
    return `notion_id.ilike.%${r}%`;
  }).join(",");
}

/**
 * Automatic step for every incoming email: if the conversation isn't linked
 * to a sale yet and it carries an agency reference that matches exactly one
 * existing sale, link them (conversation row + the sale's Emails section).
 */
export async function autoLinkBySaleRef(threadRowId: string, apiThreadId: string, text: string): Promise<string | null> {
  const refs = agencyRefs(text);
  if (!refs.length) return null;
  const { data } = await supabase.from("sales").select("id, notion_id").or(refFilterFor(refs)).neq("status", "Cancelled").limit(10);
  if (!data?.length) return null;
  // One booking = one base ID; its services are REF, REF_1, REF_2…
  const bases = new Set(data.map((s) => String(s.notion_id ?? "").trim().replace(/_\d+$/, "").toUpperCase()));
  if (bases.size !== 1) return null; // different bookings: leave it to the person
  const sorted = [...data].sort((a, b) => String(a.notion_id).localeCompare(String(b.notion_id), undefined, { numeric: true }));
  await supabase.from("inbox_threads").update({ sale_id: sorted[0].id }).eq("id", threadRowId).is("sale_id", null);
  for (const s of sorted) await linkThreadToSale(s.id as string, apiThreadId);
  return sorted[0].id as string;
}

async function candidateSales(apiThreadId: string, senderEmails: string[], refs: string[] = []) {
  const addon = toAddonThreadId(apiThreadId);
  const refFilter = refFilterFor(refs);
  const [{ data: byThread }, { data: clients }, { data: byRef }] = await Promise.all([
    supabase.from("sales").select(SALE_COLUMNS).or(`thread_ids.ilike.%${addon}%,thread_ids.ilike.%${apiThreadId}%`),
    senderEmails.length
      ? supabase.from("clients").select("id, name, email").in("email", senderEmails)
      : Promise.resolve({ data: [] as { id: string; name: string; email: string }[] }),
    refFilter
      ? supabase.from("sales").select(SALE_COLUMNS).or(refFilter).neq("status", "Cancelled")
      : Promise.resolve({ data: [] as SaleRow[] }),
  ]);
  // Same agency reference = same booking, even if the email isn't linked yet.
  const linked = [...(byThread ?? []) as SaleRow[]];
  for (const s of (byRef ?? []) as SaleRow[]) if (!linked.some((l) => l.id === s.id)) linked.push(s);
  const clientIds = (clients ?? []).map((c) => c.id);
  const { data: byClient } = clientIds.length
    ? await supabase.from("sales").select(SALE_COLUMNS).in("client_id", clientIds).gte("date", addDays(today(), -14)).order("date")
    : { data: [] as SaleRow[] };
  const { data: upcoming } = await supabase
    .from("sales")
    .select("id, notion_id, date, status, number_of_guests, services(name), clients(name)")
    .gte("date", today())
    .lte("date", addDays(today(), 180))
    .neq("status", "Cancelled")
    .order("date")
    .limit(120);
  return {
    linked,
    clientSales: (byClient ?? []) as SaleRow[],
    clients: (clients ?? []) as { id: string; name: string; email: string }[],
    upcoming: (upcoming ?? []) as SaleRow[],
  };
}

function threadForPrompt(thread: GmailThread, myEmail: string): string {
  const msgs = thread.messages.slice(-8);
  return msgs
    .map((m, i) => {
      // The last 3 messages in full; older ones shortened — keeps long
      // threads cheap (email bodies usually quote the earlier messages anyway).
      const limit = i >= msgs.length - 3 ? 5000 : 1200;
      const who = m.fromEmail === myEmail || m.labelIds.includes("SENT") ? "COME (nós)" : m.from;
      const atts = m.attachments.length ? `\nAnexos: ${m.attachments.map((a) => `${a.filename} (${a.mimeType})`).join(", ")}` : "";
      return `--- Mensagem ${m.id} | De: ${who} | Para: ${m.to}${m.cc ? ` | Cc: ${m.cc}` : ""} | Data: ${m.date}\nAssunto: ${m.subject}\n\n${m.body.slice(0, limit)}${m.body.length > limit ? " […]" : ""}${atts}`;
    })
    .join("\n\n");
}

/**
 * The other email conversations already linked to the sale(s) this email is
 * about (sales.thread_ids) — e.g. the availability request before this
 * confirmation. Gives the agent the whole history of the booking.
 */
async function relatedThreadsText(token: string, sales: SaleRow[], currentId: string, myEmail: string): Promise<string> {
  const ids = new Set<string>();
  for (const sale of sales.slice(0, 2)) {
    for (const raw of String(sale.thread_ids ?? "").split(",").map((x) => x.trim()).filter(Boolean)) {
      const id = toApiThreadId(raw);
      if (id && id !== currentId) ids.add(id);
    }
  }
  const parts: string[] = [];
  for (const id of [...ids].slice(-3)) {
    try {
      const t = await getThread(token, id);
      if (!t.messages.length) continue;
      parts.push(`### Conversa ${id} (${t.messages[0].subject})\n${threadForPrompt({ ...t, messages: t.messages.slice(-4) }, myEmail).slice(0, 4000)}`);
    } catch (e) {
      if (isRateLimit(e)) break;
    }
  }
  return parts.join("\n\n");
}

/** One line per sale that tells the model exactly which booking is which (by id and agency code). */
function saleIdLine(s: SaleRow): string {
  return `id ${s.id} | código ${s.notion_id ?? "—"} | ${s.date ?? "?"} | ${s.services?.name ?? ""} | ${s.status ?? ""}`;
}

// ── Pass 1: read the thread ───────────────────────────────────────────────────

type EmailImage = { label: string; mediaType: "image/jpeg" | "image/png" | "image/gif" | "image/webp"; data: string };

/**
 * Images the other side sent in its latest messages (pasted into the body or
 * attached), e.g. a screenshot of a traveller list with names and phone
 * numbers. Small images (logos, signature icons) are left out.
 */
async function emailImages(token: string, thread: GmailThread, myEmail: string): Promise<EmailImage[]> {
  const ok = ["image/jpeg", "image/png", "image/gif", "image/webp"] as const;
  const atts = thread.messages.slice(-3)
    .filter((m) => m.fromEmail !== myEmail && !m.labelIds.includes("SENT"))
    .flatMap((m) => m.attachments)
    .map((a) => ({ ...a, mimeType: a.mimeType === "image/jpg" ? "image/jpeg" : a.mimeType }))
    .filter((a) => (ok as readonly string[]).includes(a.mimeType) && a.size >= 15_000 && a.size <= 4_500_000)
    .slice(-4);
  const out: EmailImage[] = [];
  for (const a of atts) {
    try {
      out.push({ label: `${a.filename} (mensagem ${a.messageId})`, mediaType: a.mimeType as EmailImage["mediaType"], data: await getAttachment(token, a.messageId, a.attachmentId) });
    } catch (e) {
      if (isRateLimit(e)) break;
      console.error("[inbox] image download failed:", e);
    }
  }
  return out;
}

type Extraction = {
  category: "booking_request" | "booking_change" | "question" | "invoice" | "supplier" | "internal" | "other";
  summary: string;
  language: "pt" | "en" | "fr" | "es" | "other";
  needs_reply: boolean;
  linked_sale_id: string | null;
  new_booking: boolean;
  client: { name: string | null; email: string | null; phone: string | null };
  requests: {
    service_id: string | null;
    service_hint: string;
    date: string | null;
    alternative_dates: string[];
    start_time: string | null;
    guests: number | null;
    children_10_18: number;
    children_3_9: number;
    children_0_2: number;
    transport_vehicle: string | null;
    /** The service has a "+ Chef" variant and the email doesn't say which one. */
    chef_unclear: boolean;
  }[];
  sale_updates: { field: SaleField; new_value: string | null; reason: string }[];
  booking_info: {
    names: string | null;
    phone_number: string | null;
    dietary_restrictions: string | null;
    mobility_restrictions: string | null;
    emergency_contact: string | null;
    meeting_point: string | null;
    notes: string | null;
  };
  invoice_attachments: string[];
  open_questions: string[];
  tasks: AgentTask[];
  is_notification: boolean;
  important: boolean;
  situation: Situation;
};

/** "Ponto de situação" of a conversation, rewritten on every new message (ours or theirs). */
export type Situation = { estado: string; combinado: string; falta: string; proximo_passo: string; aguarda: "nós" | "cliente" | "ninguém" };

export type AgentTask = { key: string; name: string; description: string; due_date: string; owner: string; done: boolean };
const TASK_OWNERS = ["Bernardo", "António", "Manel"] as const;

const EXTRACTION_SCHEMA = obj({
  category: { type: "string", enum: ["booking_request", "booking_change", "question", "invoice", "supplier", "internal", "other"] },
  summary: str,
  language: { type: "string", enum: ["pt", "en", "fr", "es", "other"] },
  needs_reply: bool,
  linked_sale_id: nullable(str),
  new_booking: bool,
  client: obj({ name: str, email: str, phone: str }),
  requests: arr(obj({
    service_id: nullable(str),
    service_hint: str,
    date: nullable(str),
    alternative_dates: arr(str),
    start_time: nullable(str),
    guests: nullable(int),
    children_10_18: int,
    children_3_9: int,
    children_0_2: int,
    transport_vehicle: nullable(str),
    chef_unclear: bool,
  })),
  sale_updates: arr(obj({
    field: { type: "string", enum: Object.keys(SALE_FIELDS) },
    new_value: nullable(str),
    reason: str,
  })),
  booking_info: obj({
    names: str,
    phone_number: str,
    dietary_restrictions: str,
    mobility_restrictions: str,
    emergency_contact: str,
    meeting_point: str,
    notes: str,
  }),
  invoice_attachments: arr(str),
  open_questions: arr(str),
  is_notification: bool,
  important: bool,
  situation: obj({
    estado: str,
    combinado: str,
    falta: str,
    proximo_passo: str,
    aguarda: { type: "string", enum: ["nós", "cliente", "ninguém"] },
  }),
  tasks: arr(obj({
    key: str,
    name: str,
    description: str,
    due_date: str,
    owner: { type: "string", enum: [...TASK_OWNERS] },
    done: bool,
  })),
});

/** The prompt text followed by the email's images, each with its name. */
function withImages(text: string, images: EmailImage[]): string | Anthropic.ContentBlockParam[] {
  if (!images.length) return text;
  return [
    { type: "text", text: `${text}\n\n## Imagens enviadas na conversa (lê-as: podem ter nomes, contactos, restrições…)` },
    ...images.flatMap((img): Anthropic.ContentBlockParam[] => [
      { type: "text", text: img.label },
      { type: "image", source: { type: "base64", media_type: img.mediaType, data: img.data } },
    ]),
  ];
}

/** "" from the model means unknown. */
function blankToNull<T extends Record<string, string | null>>(o: T): T {
  return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === "string" && v.trim() ? v.trim() : null])) as T;
}

async function extract(opts: {
  thread: GmailThread;
  myEmail: string;
  guide: string;
  services: Awaited<ReturnType<typeof servicesForPrompt>>;
  cands: Awaited<ReturnType<typeof candidateSales>>;
  related?: string;
  teamNotes?: string;
  existingTasks?: { key: string; name: string; status: string }[];
  images?: EmailImage[];
}): Promise<Extraction> {
  const { cands } = opts;
  const linkedIds = new Set(cands.linked.map((s) => s.id));
  const clientSales = cands.clientSales.filter((s) => !linkedIds.has(s.id));
  const ex = await structured<Extraction>({
    model: TASK_MODEL.inboxExtract,
    effort: "medium",
    // Same for every email (rules + guide): cached. Today's date goes after it.
    cachedSystem: `És o assistente de gestão da caixa de entrada da COME Porto (food tours, cooking classes, chef em casa e eventos no Porto/Douro).
Lê a conversa de email e extrai a informação estruturada. Não inventes: deixa a null o que não está escrito.

Regras:
- linked_sale_id: o sale_id da venda a que esta conversa diz respeito. Usa as vendas "ligadas a esta conversa" se existirem; senão uma venda do mesmo cliente ou da lista de próximas vendas SÓ se for claramente a mesma (mesmo cliente/data/serviço). Caso contrário null.
- new_booking: true se é um pedido de reserva/orçamento novo que ainda não existe como venda.
- requests: cada serviço/data pedido (para orçamento, disponibilidade ou reserva). service_id tem de ser um id da lista de serviços (o mais próximo do pedido) ou null. Datas em yyyy-mm-dd (assume o próximo ano em que a data faz sentido se o ano não for dito). guests = total de pessoas incluindo crianças. chef_unclear: true se o serviço existe com e sem chef na lista (ex.: "Old School to New School" e "Old School to New School + Chef") e o email não diz claramente qual dos dois querem; nesse caso service_id é a versão sem chef (a app orçamenta as duas, numa tabela para cada). Senão false.
- sale_updates: só para a venda ligada, só campos cujo valor no email é NOVO ou DIFERENTE do que está na venda. Para "notes" dá o texto completo novo (notas atuais + o que acrescentar). status só "Confirmed" ou "Cancelled" quando o cliente confirma/cancela explicitamente — aceitar a nossa proposta ou dizer que podemos avançar com a reserva também é confirmar (se a venda está Pending, propõe "Confirmed"). transport_vehicle: se a outra parte diz que assegura o transporte ou não precisa do nosso, propõe "none" (sem transporte); se pede transporte, o veículo. number_of_guests e crianças como número em texto. date yyyy-mm-dd, horas HH:MM. start_time/end_time só quando o cliente indica ou aceita claramente essa hora; nunca as mudes para a duração standard por iniciativa nossa (se há diferença, a resposta pede uma confirmação clara).
- booking_info: informação partilhada pelo cliente ou agência, no texto OU nas imagens (ex.: captura de uma "traveller list") — nomes (com idades se dadas), contactos telefónicos (com o nome de cada um), alergias, mobilidade, contacto de emergência, ponto de encontro, notas. Se dizem explicitamente que não há restrições (ou a lista diz N/A/none), escreve "Nenhuma" nesse campo. notes: factos úteis para o guia/equipa ditos nesta mensagem (ex.: "Família de produtores de morangos nos EUA", "Podem terminar um pouco mais tarde") — só o que é novo.
- Para a venda ligada, toda a informação nova partilhada (incl. booking_info) deve ser proposta para atualizar o serviço: campos vazios vão por booking_info; se o campo já tem valor e a informação nova o completa ou corrige, propõe-no em sale_updates com o texto completo (valor atual + o novo).
- invoice_attachments: nomes exatos dos ficheiros anexos que são faturas/recibos que a COME tem de pagar ou registar como despesa (fornecedores, restaurantes, transportes, aluguer de material, software como Vercel/Anthropic, seguros, taxas como a do RNAAT…). Notas de crédito/reembolsos também contam (valor negativo). Uma fatura-recibo é SEMPRE uma despesa a registar, mesmo já paga, por débito direto, ou quando o email diz que "é o comprovativo de pagamento" (ex.: seguro automóvel da Generali Tranquilidade). Só não contam comprovativos de transferência bancária. Não incluas faturas emitidas pela COME a clientes.
- needs_reply: true se a última mensagem é de alguém externo e espera resposta nossa. Também true (resposta curta) para reconfirmações ("Chequeo", "Reconfirmation", "FINAL DETAILS"), comprovativos de pagamento que pedem para confirmar, e informações enviadas por agências (contactos, alergias). false para newsletters, questionários, notificações automáticas, respostas automáticas, spam comercial, recibos/faturas de fornecedores sem pergunta, ou se a última mensagem é nossa.
- client e booking_info: "" quando a informação não está escrita.
- tasks: tarefas internas que esta conversa cria para a equipa — tudo o que alguém da COME tem de FAZER além de responder ao email (a resposta já é tratada à parte). Exemplos: "Enviar fatura MFSP148054", "Pagar taxa RNAAT", "Enviar nome e contacto do guia à TLO", "Reservar transporte para 6 pax", "Registar despesa Vercel", "Preparar proposta para a Ovation (52 pax)", "Confirmar com o Barro a cooking class de 30/09". Não cries tarefas para "responder ao email". key: identificador curto e estável em minúsculas (ex.: "enviar-fatura", "nome-guia", "pagar-rnaat") — usa a MESMA key em análises seguintes da mesma conversa para a mesma tarefa: se a tarefa já está em "Tarefas já criadas para esta conversa", repete essa key exatamente (mesmo que mudes o nome) e não cries outra para o mesmo trabalho. Não cries tarefas para registar/lançar/anexar as faturas que pões em invoice_attachments — a app já cria uma sugestão de despesa para cada uma; para essas faturas só faz sentido uma tarefa de pagamento, e só se não for paga por débito direto/cartão. name: imperativo curto em português, com o cliente/código. description: 1-2 frases com o contexto. due_date: yyyy-mm-dd se houver prazo (ex.: prazo do email, ou 2 semanas antes da tour para o nome do guia, 7 dias após o serviço para faturas), senão "". owner: Bernardo (operação, guias, tours, chefs, fornecedores do serviço), António (faturação, pagamentos, despesas, contabilidade, administração, parcerias) ou Manel (reservas e comunicação com agências e clientes). done: true se a conversa mostra que a tarefa já foi feita (ex.: fatura enviada, pagamento confirmado). Se não houver tarefas, lista vazia.
- is_notification: true se é um email automático sem uma pessoa à espera de resposta — notificações de sistemas (Vercel, GitHub, Supabase, deploys, merges, pushes), newsletters, marketing, questionários, apps de viagem, redes sociais, respostas automáticas. false para clientes, agências, fornecedores, parceiros, contabilista, bancos e organismos que pedem algo, e para faturas/recibos.
- important: só para notificações — true se exige atenção da equipa (falha de deploy/build, erro, alerta de segurança, pagamento falhado, conta suspensa, limite atingido, prazo legal); false para avisos de rotina (deploy concluído, merge, push, newsletter).
- situation: ponto de situação da conversa INTEIRA (em português, frases curtas, "" se não se aplica). estado: onde estamos (ex.: "Reserva confirmada para 25/04, 2 pax, OSNS + Chef"). combinado: o que já ficou acordado (data, hora, preço, ponto de encontro…). falta: o que ainda falta (de nós ou do cliente: contacto, alergias, fatura, nome do guia, confirmação…). proximo_passo: a próxima ação concreta e de quem. aguarda: "nós" se a bola está do nosso lado, "cliente" se esperamos pela outra parte, "ninguém" se está tudo tratado.
- Se a última mensagem é NOSSA: needs_reply é false; usa-a para atualizar situation e tasks (ex.: enviámos a fatura → tarefa de faturar done; prometemos enviar o nome do guia → nova tarefa).
- summary: 1-2 frases em português.

${opts.guide}`,
    system: `Hoje é ${today()}. O nosso email é ${opts.myEmail}.`,
    content: withImages(`## Serviços (id | nome | tipo | tem tabela de preços)
${opts.services.map((s) => `${s.id} | ${s.name} | ${s.type ?? ""} | ${s.has_price_table ? "sim" : "não"}`).join("\n")}

## Vendas ligadas a esta conversa
${cands.linked.length ? JSON.stringify(cands.linked.map(saleForPrompt), null, 1) : "(nenhuma)"}

## Outras vendas deste cliente
${clientSales.length ? JSON.stringify(clientSales.map(saleForPrompt), null, 1) : "(nenhuma)"}

## Próximas vendas (180 dias)
${cands.upcoming.map((s) => `${s.id} | ${s.date} | ${s.services?.name ?? ""} | ${s.clients?.name ?? s.notion_id ?? ""} | ${s.number_of_guests ?? "?"} pax | ${s.status}`).join("\n") || "(nenhuma)"}

## Conversa
${threadForPrompt(opts.thread, opts.myEmail)}${opts.related ? `

## Outras conversas já associadas a esta venda (histórico da reserva)
${opts.related}` : ""}${opts.teamNotes ? `

## Notas da equipa sobre esta conversa (do COME AI — têm prioridade sobre o email)
${opts.teamNotes}` : ""}${opts.existingTasks?.length ? `

## Tarefas já criadas para esta conversa (key | nome | estado)
${opts.existingTasks.map((t) => `${t.key} | ${t.name} | ${t.status}`).join("\n")}` : ""}`, opts.images ?? []),
    schema: EXTRACTION_SCHEMA,
  });
  return {
    ...ex,
    client: blankToNull(ex.client),
    booking_info: blankToNull(ex.booking_info),
    tasks: (ex.tasks ?? []).filter((t) => t.key && t.name),
  };
}

// ── Pass 2: draft the reply ───────────────────────────────────────────────────

type Draft = { body_html: string; missing_info_requested: string[]; internal_note: string; warnings: string[]; proposed_date: string };

/** What an email reply needs from the guide: everything but the social media rules. */
const REPLY_GUIDE = { except: ["Marca e redes sociais"] };

export async function draftReply(opts: {
  thread: GmailThread;
  myEmail: string;
  guide: string;
  summary: string;
  language: string;
  sale: SaleRow | null;
  newBooking: Partial<CreateSalePayload> | null;
  availability: DayAvailability[];
  calendarChecked: boolean;
  /** Why the calendar wasn't checked (shown to the admin). */
  calendarProblem?: string;
  /** Dates the client asked for; the other checked dates are nearby alternatives. */
  askedDates?: string[];
  prices: PricedLine[];
  missingInfo: string[];
  openQuestions: string[];
  purpose?: string;
  related?: string;
  teamNotes?: string;
  /** Sales on the requested dates that are THIS booking (same id) — not a conflict. */
  sameBookingNote?: string;
}): Promise<Draft> {
  const avail = opts.availability.map((d) =>
    `${opts.askedDates && !opts.askedDates.includes(d.date) ? "[alternativa] " : "[pedida] "}${d.date} (${d.weekday}): ${d.available ? "DISPONÍVEL" : "NÃO DISPONÍVEL"}${d.reasons.length ? ` — ${d.reasons.join("; ")}` : ""} | ${d.totalBookings} serviço(s) marcados | guias livres: ${d.freeGuides.join(", ") || "nenhum"}`,
  ).join("\n");
  return structured<Draft>({
    model: TASK_MODEL.replyDraft,
    effort: "medium",
    // Not cached: replies are usually more than 5 minutes apart, so the cache
    // expired unused and only added its 25% surcharge.
    system: `## Guia da empresa
${opts.guide}

Escreves rascunhos de resposta de email em nome da COME Porto. O rascunho será revisto e aprovado por um administrador antes de ser enviado.
Hoje é ${today()}.

Regras:
- Escreve na língua do cliente (${opts.language}). Tom caloroso e próximo; segue o estilo e as regras do guia e das regras de negócio acima.
- Usa o estilo das nossas mensagens anteriores nesta conversa, se existirem.
- Fecho e assinatura: termina com o fecho ("Obrigado,"/"Kind regards,"…) e, na linha seguinte, SÓ o nome de quem responde (nome completo, como no guia) — o nome que assinou as nossas mensagens anteriores nesta conversa; se não houver, escreve exatamente {{NOME}} (a app põe o nome de quem aprova). Nunca escrevas "COME Food Tours", site, telefone, RNAAT nem outra assinatura: a assinatura do Gmail é acrescentada automaticamente no envio.
- body_html: só o corpo em HTML simples (<p>, <br>, <ul>, <li>, <strong>). Sem <html>/<body>, sem citar a mensagem anterior.
- Preços: NUNCA escrevas valores tu próprio. Se há linhas de preço abaixo, coloca SEMPRE o marcador {{TABELA_PRECOS}} exatamente uma vez, num parágrafo próprio antes do fecho, onde a tabela com o preço proposto deve aparecer. Grupos abaixo do escalão mais pequeno são aceites, mas pagam o mínimo desse escalão (ex.: 1 pessoa num escalão 2-3 paga 2 pessoas): não é erro nem impedimento, e um preço já enviado para esse mínimo está correto. Restrições alimentares, alergias ou pedidos de menu não alteram o preço: não prometas "proposta personalizada" por causa disso — apresenta o preço da tabela. Se não há preços calculados para o serviço pedido (serviço à medida/sem tabela), diz que enviamos uma proposta personalizada em breve, ou pede o que falta para orçamentar (nº de pessoas, data).
- Disponibilidade: usa apenas a verificação abaixo (vendas da app, regras de negócio e calendário Google da COME). Se uma data pedida não está disponível, propõe UMA só data alternativa (nunca várias): a mais próxima da data pedida entre as marcadas [alternativa] e DISPONÍVEL na verificação; nunca proponhas uma data que não esteja na lista. Se o Bernardo está fora mas há outros guias livres, a data ESTÁ disponível (não mencionar o Bernardo ao cliente).${opts.calendarChecked ? "" : ` (Atenção: o calendário Google não foi verificado — ${opts.calendarProblem ?? "motivo desconhecido"} — não confirmes datas de forma definitiva.)`}
- Alterações às condições de uma reserva (ex.: a outra parte assegura o transporte, muda o nº de pessoas): confirma a decisão de forma clara e apresenta o novo preço na tabela {{TABELA_PRECOS}} (a linha de preço abaixo já reflete a alteração). Se a outra parte confirmou a reserva, confirma-a também do nosso lado.
- Informação em falta: se a reserva está confirmada ou a ser confirmada, pede de forma simpática e agrupada a informação em falta listada abaixo. Em missing_info_requested lista o que pediste.
- Responde às perguntas em aberto do cliente com a informação dos serviços e do guia; se não souberes, diz que confirmamos em breve (não inventes).
- Nunca incluas resumos internos da app (blocos tipo "ID: … Status: Pending Client: … Type: …"), estados internos, notas para a equipa ou nomes de campos. Para resumir uma reserva usa uma frase: data, nº de pessoas, serviço e horário.
- Lê a última mensagem do cliente até ao fim. Responde a TODAS as perguntas e a TODAS as datas/alternativas propostas (ex.: "se não for possível, pode ser a 7 de outubro?"). Nunca recuses sem propor uma alternativa (outra data, outro serviço, o Barro em vez da casa do chef).
- Cumprimenta pelo primeiro nome de quem assinou a última mensagem (não de outra pessoa da conversa; se a mensagem não está assinada, usa só "Olá,"/"Hello,").
- Com e sem chef: se as linhas de preço abaixo têm o mesmo serviço com e sem chef, o marcador {{TABELA_PRECOS}} dá duas tabelas, uma sem chef e outra com chef (põe o marcador uma só vez). Apresenta as duas opções de forma breve e pergunta qual preferem; não digas que o preço é só de uma delas nem dês isso como aviso.
- Repete a data, o nº de pessoas, o serviço (com ou sem chef) e o horário exatamente como pedidos e confirmados — não troques a data por outra reserva.
- Hora de fim: se a hora de fim (ou a duração) pedida pelo cliente for diferente da duração standard do serviço ou do horário que indicámos antes, pede SEMPRE uma resposta clara sobre a hora de término: diz qual é o nosso horário standard (início e fim) e pergunta explicitamente se o grupo precisa de terminar a outra hora. Nunca assumas nenhuma das duas horas.
- Horário: as tours são de manhã (11h00). Se pedirem tarde, propõe a manhã ou ajusta a hora de manhã (ex.: 10h30–14h30) para encaixar no programa do cliente; não aceites tours à tarde sem aprovação.
- Se o email diz "em anexo"/"attached", lembra-te de que esta app ainda não envia anexos: avisa em warnings.
- internal_note: nota curta em português para o administrador (o que verificar antes de enviar). Pode ser "".
- proposed_date: se o rascunho propõe uma data diferente da pedida/da venda (porque a pedida não está disponível), essa data em yyyy-mm-dd; senão "" A tabela {{TABELA_PRECOS}} passa automaticamente a mostrar a proposed_date: não avises que a linha de preço tem a data antiga.
- warnings: lista de alertas para o administrador (em português), por exemplo: data/nº de pessoas/serviço do rascunho diferente do pedido; variante com/sem chef ambígua ou contrária à regra da agência; pedido à tarde; pergunta do cliente que ficou sem resposta; texto refere um anexo. Lista vazia se não houver.

Segue o guia da empresa (acima).`,
    content: `## Objetivo
${opts.purpose ?? "Responder à última mensagem do cliente."}

## Resumo da conversa
${opts.summary}

## Venda associada
${opts.sale ? JSON.stringify(saleForPrompt(opts.sale), null, 1) : opts.newBooking ? `Pedido novo (ainda não é venda): ${JSON.stringify(opts.newBooking)}` : "(nenhuma)"}

## Verificação de disponibilidade
${avail || "(nenhuma data pedida)"}

## Preço proposto (calculado pela tabela de preços da app — vai na tabela {{TABELA_PRECOS}})
${opts.prices.length ? priceLinesText(opts.prices) : "(nenhum preço calculado)"}

## Informação em falta para o serviço
${opts.missingInfo.length ? opts.missingInfo.join(", ") : "(nada em falta)"}

## Perguntas em aberto do cliente
${opts.openQuestions.length ? opts.openQuestions.map((q) => `- ${q}`).join("\n") : "(nenhuma)"}

## Conversa
${threadForPrompt(opts.thread, opts.myEmail)}${opts.related ? `

## Outras conversas já associadas a esta venda (histórico da reserva)
${opts.related}` : ""}${opts.sameBookingNote ? `

## Esta reserva já existe na app
${opts.sameBookingNote}
A disponibilidade acima já não conta esta venda. Não avises que a data está ocupada por causa dela.` : ""}${opts.teamNotes ? `

## Notas da equipa sobre esta conversa (do COME AI — têm prioridade; segue-as no rascunho)
${opts.teamNotes}` : ""}`,
    schema: obj({ body_html: str, missing_info_requested: arr(str), internal_note: str, warnings: arr(str), proposed_date: str }),
  });
}

/** Swap {{TABELA_PRECOS}} for the computed table (or append it when the AI forgot). */
export function withPriceTable(html: string, prices: PricedLine[], language: string): string {
  const lang = language === "pt" ? "pt" : "en";
  // The same service with and without chef: one table for each option.
  const CHEF = /\s*\+\s*chef\s*$/i;
  const base = (n: string) => n.replace(CHEF, "").trim().toLowerCase();
  const paired = new Set(prices.filter((l) => CHEF.test(l.serviceName)).map((l) => base(l.serviceName))
    .filter((b) => prices.some((l) => !CHEF.test(l.serviceName) && base(l.serviceName) === b)));
  const table = paired.size
    ? [
        { title: lang === "pt" ? "Sem chef" : "Without chef", lines: prices.filter((l) => !(CHEF.test(l.serviceName) && paired.has(base(l.serviceName)))) },
        { title: lang === "pt" ? "Com chef" : "With chef", lines: prices.filter((l) => CHEF.test(l.serviceName) || !paired.has(base(l.serviceName))) },
      ].map((g) => `<p><strong>${g.title}</strong></p>\n${priceTableHtml(g.lines, lang)}`).join("\n")
    : priceTableHtml(prices, lang);
  if (!table) return html.replace(/<p>\s*\{\{TABELA_PRECOS\}\}\s*<\/p>/g, "").replace(/\{\{TABELA_PRECOS\}\}/g, "");
  if (html.includes("{{TABELA_PRECOS}}")) {
    return html.replace(/<p>\s*\{\{TABELA_PRECOS\}\}\s*<\/p>/, table).replace(/\{\{TABELA_PRECOS\}\}/, table).replace(/\{\{TABELA_PRECOS\}\}/g, "");
  }
  // No placeholder: put the table before the closing ("Kind regards", "Obrigado"…), not under the signature.
  const closing = /<p>\s*(kind regards|best regards|warm regards|regards|obrigad[oa]|cumprimentos|com os melhores cumprimentos|atenciosamente|saludos|un saludo)\b/i.exec(html);
  return closing ? `${html.slice(0, closing.index)}${table}\n${html.slice(closing.index)}` : `${html}\n${table}`;
}

function replyEnvelope(thread: GmailThread, myEmail: string): Pick<ReplyPayload, "to" | "cc" | "subject" | "in_reply_to" | "references"> {
  const last = thread.messages[thread.messages.length - 1];
  const isOurs = (m: GmailMessage) => m.fromEmail === myEmail || m.labelIds.includes("SENT");
  const lastExternal = [...thread.messages].reverse().find((m) => !isOurs(m));
  // Reply to the client; if only we have written so far (follow-up), write to whoever we wrote to.
  const to = lastExternal ? lastExternal.from : last.to;
  const toEmail = parseAddress(to).email;
  const others = lastExternal ? [lastExternal.to, lastExternal.cc] : [last.cc];
  const cc = [...new Set(
    others.join(",").split(",").map((s) => s.trim()).filter(Boolean)
      .filter((s) => {
        const e = parseAddress(s).email;
        return e && e !== myEmail && e !== toEmail;
      }),
  )].join(", ");
  return {
    to,
    cc,
    subject: thread.messages[0]?.subject || last.subject,
    in_reply_to: last.messageIdHeader,
    references: [last.references, last.messageIdHeader].filter(Boolean).join(" "),
  };
}

// ── Suggestions ───────────────────────────────────────────────────────────────

async function addSuggestion(s: {
  thread_id: string | null;
  sale_id?: string | null;
  kind: SuggestionKind;
  title: string;
  rationale?: string;
  payload: unknown;
  for_message_id?: string | null;
  source?: "inbox" | "chat";
}): Promise<string> {
  const { data, error } = await supabase.from("inbox_suggestions").insert({
    thread_id: s.thread_id,
    sale_id: s.sale_id ?? null,
    kind: s.kind,
    title: s.title,
    rationale: s.rationale ?? null,
    payload: s.payload,
    for_message_id: s.for_message_id ?? null,
    source: s.source ?? "inbox",
  }).select("id").single();
  if (error) throw new Error(`addSuggestion: ${error.message}`);
  return data.id as string;
}

export { addSuggestion };

function toFieldValue(field: SaleField, v: string | null): string | number | null {
  if (v === null || v.trim() === "") return null;
  if (field === "number_of_guests" || field.startsWith("children_")) {
    const n = parseInt(v, 10);
    return Number.isFinite(n) ? n : null;
  }
  if (field === "start_time" || field === "end_time") return v.slice(0, 5);
  return v.trim();
}

function sameValue(a: unknown, b: unknown): boolean {
  // Times come back from Postgres as HH:MM:SS; compare on HH:MM.
  const n = (x: unknown) =>
    x === null || x === undefined ? "" : String(x).trim().replace(/^(\d{2}:\d{2}):\d{2}$/, "$1").toLowerCase();
  return n(a) === n(b);
}

/** Invoice file type from the MIME type, or from the extension when the MIME type is generic. "" if not an invoice file. */
function invoiceMime(mimeType: string, filename: string): string {
  const m = mimeType.toLowerCase();
  if (/pdf|jpe?g|png|webp/.test(m)) return m;
  const ext = filename.toLowerCase().split(".").pop() ?? "";
  return ext === "pdf" ? "application/pdf"
    : ext === "jpg" || ext === "jpeg" ? "image/jpeg"
    : ext === "png" ? "image/png"
    : ext === "webp" ? "image/webp" : "";
}

/**
 * Attachments named as an invoice/receipt in a supplier's invoice email that the
 * model left out (e.g. a "fatura-recibo" described as proof of payment).
 */
function missedInvoiceFiles(thread: GmailThread, myEmail: string, picked: string[]): string[] {
  const have = new Set(picked.map((f) => f.trim().toLowerCase()));
  return thread.messages
    .filter((m) => m.fromEmail !== myEmail && !m.labelIds.includes("SENT"))
    .flatMap((m) => m.attachments.map((a) => a.filename))
    // No \b here: file names join words with "_" (Fatura_Recibo_001.pdf).
    .filter((f) => /fatura|factura|recibo|invoice|receipt/i.test(f) && !/pr[oó][-_ ]?forma|comprovativo|transfer[eê]ncia/i.test(f))
    .filter((f) => !have.has(f.trim().toLowerCase()));
}

async function invoiceSuggestions(opts: {
  token: string;
  thread: GmailThread;
  threadRowId: string;
  filenames: string[];
  saleId: string | null;
  /** Files picked by name, not by the model: skipped when the COME itself issued them. */
  byName?: string[];
}): Promise<number> {
  const byName = new Set((opts.byName ?? []).map((f) => f.trim().toLowerCase()));
  const wanted = new Set([...opts.filenames.map((f) => f.trim().toLowerCase()), ...byName]);
  const atts = opts.thread.messages
    .flatMap((m) => m.attachments)
    .filter((a) => wanted.has(a.filename.trim().toLowerCase()))
    // Some senders (e.g. accountants' billing software) send PDFs as
    // application/octet-stream: fall back to the file extension.
    .map((a) => ({ ...a, mimeType: invoiceMime(a.mimeType, a.filename) }))
    .filter((a) => a.mimeType && a.size < 10_000_000)
    .slice(0, 3);
  if (!atts.length) return 0;

  const { data: existing } = await supabase
    .from("inbox_suggestions")
    .select("payload")
    .eq("thread_id", opts.threadRowId)
    .eq("kind", "add_expense");
  const done = new Set((existing ?? []).map((e) => String((e.payload as AddExpensePayload).filename).toLowerCase()));
  const fornecedores = await getFornecedores();

  let n = 0;
  for (const a of atts) {
    if (done.has(a.filename.toLowerCase())) continue;
    const b64 = await getAttachment(opts.token, a.messageId, a.attachmentId);
    const mediaType = (a.mimeType.includes("pdf") ? "application/pdf"
      : a.mimeType.includes("png") ? "image/png"
      : a.mimeType.includes("webp") ? "image/webp" : "image/jpeg") as Parameters<typeof analyzeInvoice>[1];
    const data = await analyzeInvoice(b64, mediaType, fornecedores.map((f) => f.name));
    if (byName.has(a.filename.trim().toLowerCase()) && /come food tours/i.test(data.supplier ?? "")) continue;
    const ext = mediaType === "application/pdf" ? "pdf" : mediaType.split("/")[1];
    const blob = await put(`invoices/email-${Date.now()}.${ext}`, Buffer.from(b64, "base64"), { access: "public", addRandomSuffix: true, contentType: mediaType });
    const sender = opts.thread.messages.find((m) => m.id === a.messageId)?.fromEmail ?? "";
    const forn = findFornecedor(fornecedores, data.supplier, sender);
    const total = Number(data.totalCost) || 0;
    const invDate = /^\d{4}-\d{2}-\d{2}$/.test(data.date ?? "") ? data.date : null;

    // Same invoice already registered?
    let duplicateOf: string | null = null;
    if (data.invoiceId?.trim()) {
      const { data: dup } = await supabase.from("transactions").select("id").eq("id_fatura", data.invoiceId.trim()).limit(1);
      duplicateOf = dup?.[0]?.id ?? null;
    }

    // Do it the way this supplier's invoices were done before.
    let hist: (Awaited<ReturnType<typeof supplierHistory>> & { byAmount?: boolean }) | null =
      forn ? await supplierHistory(forn.id, total, invDate, data.invoiceId ?? "") : null;
    let histForn = forn;
    if (!hist || !hist.count) {
      // Not known by name: a recurring charge of the same amount tells how it's registered.
      const rec = await recurringByAmount(total);
      if (rec?.fornecedorId) {
        histForn = fornecedores.find((f) => f.id === rec.fornecedorId) ?? null;
        if (histForn) hist = { ...(await supplierHistory(histForn.id, total, invDate, data.invoiceId ?? "")), byAmount: true };
      }
    }
    let attachTo: string | null = null;
    if (hist?.match) {
      if (hist.match.fatura_url) duplicateOf ??= hist.match.id;  // already registered with its invoice
      else attachTo = hist.match.id;                            // expense exists (bank), invoice missing
    }
    if (duplicateOf && !attachTo) continue; // nothing to do: this invoice is already in the app

    const historyNote = hist && hist.count && histForn
      ? `${hist.byAmount ? `Mesmo valor que as despesas recorrentes de ${histForn.name}` : `Como nas ${hist.count} despesas anteriores de ${histForn.name}`}: ${[hist.paymentMethod, hist.status === "Paid" ? "marcada como paga" : hist.status, hist.account ? `conta ${hist.account}` : null, hist.socio ? `despesa de sócio (${hist.socio})` : null].filter(Boolean).join(", ")}.${hist.last ? ` Última: ${hist.last.data ?? "?"}, ${Math.abs(Number(hist.last.valor ?? 0)).toFixed(2)} €.` : ""}`
      : forn ? `Primeira despesa de ${forn.name} com fatura.` : "Fornecedor novo — confirme o nome.";

    const payload: AddExpensePayload = {
      supplier: hist?.byAmount ? (forn?.name ?? data.supplier ?? hist.name ?? "") : (hist?.name ?? forn?.name ?? data.supplier ?? ""),
      fornecedor_id: forn?.id ?? null,
      date: invDate,
      invoice_id: data.invoiceId ?? "",
      tax_free: Number(data.taxFree) || 0,
      iva6: Number(data.iva6) || 0,
      iva13: Number(data.iva13) || 0,
      iva23: Number(data.iva23) || 0,
      total,
      file_url: blob.url,
      filename: a.filename,
      sale_id: opts.saleId,
      payment_method: hist?.paymentMethod ?? "Transferência Bancária COME",
      status: hist?.status ?? "Pending Payment",
      duplicate_of: duplicateOf,
      who_paid: hist?.whoPaid ?? "Company",
      conta_pagamento: hist?.account ?? "COME",
      socio_pessoal: hist?.socio ?? null,
      attach_to_transaction_id: attachTo,
      history_note: historyNote,
    };
    await addSuggestion({
      thread_id: opts.threadRowId,
      sale_id: opts.saleId,
      kind: "add_expense",
      title: attachTo
        ? `Anexar fatura à despesa existente: ${payload.supplier} — ${payload.total.toFixed(2)} €`
        : `Adicionar despesa: ${payload.supplier || a.filename} — ${payload.total.toFixed(2)} €`,
      // The history note is shown in the card itself (payload.history_note).
      rationale: attachTo ? "A despesa já existe (do banco/cartão) sem fatura — a fatura é anexada a essa despesa." : `Fatura anexada (${a.filename}).`,
      payload,
      for_message_id: a.messageId,
    });
    n++;
  }
  return n;
}

// ── Analyse one thread ────────────────────────────────────────────────────────

export type AnalyzeResult = { suggestions: number; status: string; tasks: number };

/**
 * Creates, updates or closes the team tasks a conversation calls for. Tasks are
 * internal (nothing leaves the company), so they are applied straight away; the
 * key ties a task to its conversation so later emails update the same task.
 */
/** The team tasks this conversation already created (so a re-analysis keeps their keys). */
async function threadTasks(threadRowId: string): Promise<{ key: string; task_id: string; name: string; status: string; sale_id: string | null }[]> {
  const { data: links } = await supabase.from("inbox_tasks").select("key, task_id").eq("thread_id", threadRowId);
  if (!links?.length) return [];
  const { data: rows } = await supabase.from("tasks").select("id, name, status, sale_id").in("id", links.map((l) => l.task_id));
  type Row = { id: string; name: string | null; status: string | null; sale_id: string | null };
  const byId = new Map(((rows ?? []) as Row[]).map((r) => [r.id, r]));
  return links.flatMap((l) => {
    const t = byId.get(l.task_id as string);
    return t ? [{ key: l.key as string, task_id: t.id, name: t.name ?? "", status: t.status ?? "", sale_id: t.sale_id }] : [];
  });
}

/** Open team tasks of a conversation and of its sale (other conversations' tasks for the same booking included). */
async function openTasksFor(threadRowId: string | null, saleId: string | null) {
  const fromThread = threadRowId ? (await threadTasks(threadRowId)).filter((t) => t.status !== "Done") : [];
  const ids = new Set(fromThread.map((t) => t.task_id));
  const out = fromThread.map((t) => ({ id: t.task_id, name: t.name, description: "", sale_id: t.sale_id }));
  if (saleId) {
    const { data } = await supabase.from("tasks").select("id, name, task_description, status, sale_id").eq("sale_id", saleId).neq("status", "Done").limit(40);
    for (const r of (data ?? []) as { id: string; name: string | null; task_description: string | null; sale_id: string | null }[]) {
      if (!ids.has(r.id)) out.push({ id: r.id, name: r.name ?? "", description: r.task_description ?? "", sale_id: r.sale_id });
    }
  }
  return out;
}

/** A payload, short and readable, for the model (HTML stripped, long texts cut). */
function payloadForPrompt(payload: unknown): string {
  const clean = (v: unknown): unknown =>
    typeof v === "string" ? v.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 1200)
    : Array.isArray(v) ? v.slice(0, 20).map(clean)
    : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([k]) => !/url$|^file|attachment/i.test(k)).map(([k, x]) => [k, clean(x)]))
    : v;
  return JSON.stringify(clean(payload)).slice(0, 6000);
}

/**
 * An admin just approved something in the inbox (sent a reply, created or changed
 * a sale, registered an expense…): close the open tasks that this action did.
 * Returns the names of the tasks closed.
 */
export async function closeTasksDoneByAction(opts: {
  threadRowId: string | null;
  saleId: string | null;
  kind: string;
  title: string;
  payload: unknown;
}): Promise<string[]> {
  const open = await openTasksFor(opts.threadRowId, opts.saleId);
  if (!open.length) return [];
  let doneIds: string[];
  try {
    const r = await structured<{ done_task_ids: string[] }>({
      model: TASK_MODEL.inboxExtract,
      effort: "low",
      maxTokens: 2000,
      system: `Um administrador da COME Porto acabou de aprovar e executar uma ação na app. Diz quais das tarefas abertas ficam CONCLUÍDAS por esta ação.
Só marca uma tarefa se a ação faz exatamente o que a tarefa pede (ex.: despesa registada → "Registar despesa X"; despesa registada como paga (status Paid) → também "Pagar fatura X"; email enviado com o nome do guia → "Enviar nome do guia"; venda criada → "Criar reserva"; resposta com proposta enviada → "Enviar proposta"). Na dúvida, não marques. Devolve só ids da lista.`,
      content: `## Ação executada (${opts.kind})
${opts.title}
${payloadForPrompt(opts.payload)}

## Tarefas abertas (id | nome | descrição)
${open.map((t) => `${t.id} | ${t.name} | ${t.description.slice(0, 300)}`).join("\n")}`,
      schema: obj({ done_task_ids: arr(str) }),
    });
    doneIds = r.done_task_ids;
  } catch (e) {
    console.error("[inbox] task check failed:", e);
    // Fallback for expenses: register task, and pay task when it's paid.
    if (opts.kind !== "add_expense") return [];
    const paid = (opts.payload as { status?: string } | null)?.status === "Paid";
    const norm = (x: string) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    doneIds = open.filter((t) => {
      const text = norm(t.name);
      const isPay = /\bpag(ar|amento)/.test(text);
      return isPay ? paid : /regist|lanc|anex|despesa/.test(text);
    }).map((t) => t.id);
  }
  const byId = new Map(open.map((t) => [t.id, t]));
  const closed: string[] = [];
  for (const id of new Set(doneIds)) {
    const t = byId.get(id);
    if (!t) continue;
    try {
      await updateTaskStatus(t.sale_id, t.id, "Done", "Admin");
      closed.push(t.name);
    } catch (e) {
      console.error("[inbox] closing task failed:", id, e);
    }
  }
  return closed;
}

/**
 * Of the new tasks (by index), which repeat an open task the team already has in the
 * same place (the same booking, or the general tasks): another email about the same
 * thing (a second security alert, a reminder, a forwarded copy) must not add it again.
 * Returns index → id of the open task it repeats.
 */
async function findDuplicateTasks(saleId: string | null, fresh: AgentTask[]): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  if (!fresh.length) return out;
  const base = supabase.from("tasks").select("id, name, task_description").neq("status", "Done").is("parent_task_id", null);
  const { data } = await (saleId ? base.eq("sale_id", saleId) : base.is("sale_id", null)).order("created_at", { ascending: false }).limit(120);
  const open = ((data ?? []) as { id: string; name: string | null; task_description: string | null }[]).filter((t) => (t.name ?? "").trim());
  if (!open.length) return out;
  const norm = (x: string) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  // Same name: a duplicate, no question.
  const byName = new Map(open.map((t) => [norm(t.name ?? ""), t.id]));
  const rest: number[] = [];
  fresh.forEach((t, i) => {
    const same = byName.get(norm(t.name));
    if (same) out.set(i, same); else rest.push(i);
  });
  if (!rest.length) return out;
  try {
    const ids = new Set(open.map((t) => t.id));
    const r = await structured<{ duplicates: { new_index: number; existing_id: string }[] }>({
      model: TASK_MODEL.inboxExtract,
      effort: "low",
      maxTokens: 1500,
      system: `Uma tarefa nova chegou de um email. Diz quais das tarefas novas repetem uma tarefa que JÁ ESTÁ ABERTA (o mesmo trabalho sobre a mesma coisa, ainda que com outras palavras: ex. dois alertas de segurança da Google sobre a mesma app, dois avisos do mesmo limite, a mesma fatura ou despesa, o mesmo pedido de disponibilidade para o mesmo cliente). Não é repetida se for sobre outro cliente, fatura, data ou valor, ou se pedir um passo diferente. Na dúvida, não é repetida. Devolve só índices e ids das listas.`,
      content: `## Tarefas novas (índice | nome | descrição)
${rest.map((i) => `${i} | ${fresh[i].name} | ${fresh[i].description.slice(0, 300)}`).join("\n")}

## Tarefas abertas (id | nome | descrição)
${open.map((t) => `${t.id} | ${t.name} | ${(t.task_description ?? "").slice(0, 200)}`).join("\n")}`,
      schema: obj({ duplicates: arr(obj({ new_index: int, existing_id: str })) }),
    });
    for (const d of r.duplicates) {
      if (rest.includes(d.new_index) && ids.has(d.existing_id)) out.set(d.new_index, d.existing_id);
    }
  } catch (e) {
    console.error("[inbox] duplicate task check failed:", e);
  }
  return out;
}

async function syncAgentTasks(threadRowId: string, saleId: string | null, tasks: AgentTask[]): Promise<number> {
  if (!tasks.length) return 0;
  const { data: links } = await supabase.from("inbox_tasks").select("key, task_id").eq("thread_id", threadRowId);
  const byKey = new Map((links ?? []).map((l) => [l.key as string, l.task_id as string]));
  const batch = tasks.slice(0, 6);
  // Tasks this conversation has not created yet: do they repeat one the team already has?
  const freshIdx = batch.flatMap((t, i) => (!t.done && !byKey.has(t.key.trim().toLowerCase().slice(0, 60)) ? [i] : []));
  const dupOf = await findDuplicateTasks(saleId, freshIdx.map((i) => batch[i]))
    .then((m) => new Map([...m].map(([j, id]) => [freshIdx[j], id])))
    .catch(() => new Map<number, string>());
  let n = 0;
  for (const [i, t] of batch.entries()) {
    const key = t.key.trim().toLowerCase().slice(0, 60);
    const owner = (TASK_OWNERS as readonly string[]).includes(t.owner) ? t.owner : "Manel";
    const due = /^\d{4}-\d{2}-\d{2}$/.test(t.due_date) ? t.due_date : null;
    const dup = dupOf.get(i);
    if (dup) {
      // Tie this conversation to the task already open, so later emails update or close that one.
      await supabase.from("inbox_tasks").upsert({ thread_id: threadRowId, task_id: dup, key, updated_at: new Date().toISOString() }, { onConflict: "thread_id,key" });
      continue;
    }
    const existingId = byKey.get(key);
    const { data: existing } = existingId
      ? await supabase.from("tasks").select("id, sale_id, status").eq("id", existingId).maybeSingle()
      : { data: null };
    try {
      if (existing) {
        if (t.done) {
          if (existing.status !== "Done") { await updateTaskStatus(existing.sale_id, existing.id, "Done", "Admin"); n++; }
        } else if (existing.status !== "Done") {
          await supabase.from("tasks").update({ name: t.name, task_description: t.description || null, due_date: due, role: owner }).eq("id", existing.id);
          n++;
        }
        await supabase.from("inbox_tasks").update({ updated_at: new Date().toISOString() }).eq("thread_id", threadRowId).eq("key", key);
      } else if (!t.done) {
        const id = await createSaleTask(saleId, { name: t.name, description: t.description, role: owner, priority: null, dueDate: due });
        await supabase.from("inbox_tasks").upsert({ thread_id: threadRowId, task_id: id, key, updated_at: new Date().toISOString() }, { onConflict: "thread_id,key" });
        n++;
      }
    } catch (e) {
      console.error("[inbox] task sync failed:", key, e);
    }
  }
  return n;
}

/** New price line and invoiced amount for a sale after these changes (when they alter the price). */
async function priceAfterChanges(sale: SaleRow, changes: SaleChange[]): Promise<{ salePrice: PricedLine | null; earning: EarningChange | null }> {
  if (!changes.some((c) => PRICE_FIELDS.has(c.field))) return { salePrice: null, earning: null };
  const after = { ...sale, ...Object.fromEntries(changes.map((c) => [c.field, c.new])) };
  if (!after.service_id || !(Number(after.number_of_guests) > 0)) return { salePrice: null, earning: null };
  const [line] = await priceLines([{
    serviceId: String(after.service_id),
    guests: Number(after.number_of_guests),
    date: after.date ? String(after.date).slice(0, 10) : null,
    children: { children1018: Number(after.children_10_18) || 0, children39: Number(after.children_3_9) || 0, children02: Number(after.children_0_2) || 0 },
    transportVehicle: after.transport_vehicle ? String(after.transport_vehicle) : null,
  }]);
  if (!line) return { salePrice: null, earning: null };
  const { data: earn } = await supabase.from("transactions").select("id, valor, id_fatura")
    .eq("sale_id", sale.id).eq("type", "Earning").order("data").limit(1).maybeSingle();
  const oldTotal = Number(earn?.valor ?? 0);
  // Not once the invoice is issued: that needs a credit note, not an edit.
  const earning = earn && !earn.id_fatura && Math.abs(oldTotal - line.quote.totalInclVat) > 0.01
    ? { transaction_id: earn.id, old: Math.round(oldTotal * 100) / 100, new: line.quote.totalInclVat }
    : null;
  return { salePrice: line, earning };
}

function newSaleTitle(p: CreateSalePayload): string {
  return `Nova venda ${p.sale_code}: ${p.service_name} · ${p.date} · ${p.guests || "?"} pax · ${p.client_name}`;
}

export async function analyzeThread(opts: {
  token: string;
  calendarToken: string | null;
  calendarId: string;
  myEmail: string;
  thread: GmailThread;
  threadRowId: string;
  notifications?: { autoArchive: boolean; labelName: string };
}): Promise<AnalyzeResult> {
  const { thread, myEmail } = opts;
  const last = thread.messages[thread.messages.length - 1];
  const senders = [...new Set(thread.messages.map((m) => m.fromEmail).filter((e) => e && e !== myEmail))];

  const [guide, services, cands] = await Promise.all([
    guidePrompt(),
    servicesForPrompt(),
    candidateSales(thread.id, senders, agencyRefs(thread.messages.map((m) => `${m.subject}\n${m.body.slice(0, 3000)}`).join("\n"))),
  ]);
  const related = cands.linked.length ? await relatedThreadsText(opts.token, cands.linked, thread.id, myEmail) : "";
  const { data: notesRow } = await supabase.from("inbox_threads").select("team_notes").eq("id", opts.threadRowId).maybeSingle();
  const teamNotes = (notesRow?.team_notes as string | null) ?? "";
  const existingTasks = await threadTasks(opts.threadRowId);
  const images = await emailImages(opts.token, thread, myEmail);
  const extracted = await extract({ thread, myEmail, guide, services, cands, related, teamNotes, existingTasks, images });
  const lastFromUs = last.fromEmail === myEmail || last.labelIds.includes("SENT");
  // Our own message was the last one: nothing to answer, but the situation,
  // tasks and sale info still move on.
  const ex = lastFromUs ? { ...extracted, needs_reply: false, is_notification: false } : extracted;

  // Automatic notifications: archive the routine ones, highlight the important.
  if (opts.notifications?.autoArchive && ex.is_notification && !ex.invoice_attachments.length && !cands.linked.length && !thread.messages.some(isBillingMessage)) {
    const tasks = ex.important ? await syncAgentTasks(opts.threadRowId, null, ex.tasks) : 0;
    const status = await handleNotification({ token: opts.token, thread, threadRowId: opts.threadRowId, important: ex.important, summary: ex.summary, labelName: opts.notifications.labelName });
    return { suggestions: 0, status, tasks };
  }

  // Validate ids coming back from the model.
  const allSales = [...cands.linked, ...cands.clientSales];
  let sale: SaleRow | null = cands.linked[0] ?? null;
  if (ex.linked_sale_id) {
    sale = allSales.find((s) => s.id === ex.linked_sale_id) ?? null;
    if (!sale && cands.upcoming.some((s) => s.id === ex.linked_sale_id)) {
      const { data } = await supabase.from("sales").select(SALE_COLUMNS).eq("id", ex.linked_sale_id).maybeSingle();
      sale = (data as SaleRow | null) ?? null;
    }
  }
  const serviceIds = new Set(services.map((s) => s.id));
  const requests = ex.requests.map((r) => ({ ...r, service_id: r.service_id && serviceIds.has(r.service_id) ? r.service_id : null }));

  // Older pending suggestions for this thread no longer reflect the conversation.
  await supabase.from("inbox_suggestions").update({ status: "superseded" })
    .eq("thread_id", opts.threadRowId).eq("status", "pending").neq("kind", "add_expense");
  // Sale changes and new sales are proposed again below if still needed; a
  // reply only when the other side is waiting for us.

  let count = 0;

  // 1. Changes to the linked sale.
  let salePrice: PricedLine | null = null;
  let earning: EarningChange | null = null;
  // Proposed after the reply draft: a new date it offers goes into these changes.
  let saleChanges: SaleChange[] = [];
  let saleDateReason = "";
  if (sale) {
    const changes: SaleChange[] = [];
    for (const u of ex.sale_updates) {
      if (!(u.field in SALE_FIELDS)) continue;
      if (u.field === "service_id" && u.new_value && !serviceIds.has(u.new_value)) continue;
      // "none" removes the transport (the client takes care of it).
      // (An empty value for transport_vehicle means the same: there is no "clear" otherwise.)
      const clearTransport = u.field === "transport_vehicle" && /^(|none|nenhum|nenhuma|sem transporte|no transport|null|-)$/i.test((u.new_value ?? "").trim());
      if (clearTransport) {
        if (sale.transport_vehicle !== TRANSPORT_BY_DMC) changes.push({ field: u.field, label: SALE_FIELDS[u.field], old: sale.transport_vehicle ?? null, new: TRANSPORT_BY_DMC });
        continue;
      }
      const nv = toFieldValue(u.field, u.new_value);
      if (nv === null || sameValue(sale[u.field], nv)) continue;
      changes.push({ field: u.field, label: SALE_FIELDS[u.field], old: sale[u.field] ?? null, new: nv });
    }
    // Info the client shared that fills an empty field.
    for (const [k, v] of Object.entries(ex.booking_info) as [SaleField, string | null][]) {
      if (!v || changes.some((c) => c.field === k)) continue;
      if (blank(sale[k])) {
        changes.push({ field: k, label: SALE_FIELDS[k], old: sale[k] ?? null, new: v });
      } else if (k === "notes" && !String(sale.notes).toLowerCase().includes(v.toLowerCase())) {
        // New facts for the team go after the notes already there.
        changes.push({ field: k, label: SALE_FIELDS[k], old: sale.notes ?? null, new: `${String(sale.notes).trim()}\n${v}` });
      }
    }
    saleChanges = changes;
    ({ salePrice, earning } = await priceAfterChanges(sale, changes));
  }

  // 2. New sale(s) for a new booking request.
  let newBooking: CreateSalePayload | null = null;
  const newSales: { id: string; payload: CreateSalePayload }[] = [];
  if (!sale && ex.new_booking) {
    // Bookings made on the website (Calendly) belong to the client "Website";
    // the person who booked goes in "Nomes" and gives the sale its ID.
    const fromWebsite = thread.messages.some((m) => /calendly\.com$/i.test(m.fromEmail.split("@")[1] ?? "") || /calendly/i.test(m.from));
    const websiteClient = fromWebsite
      ? ((await supabase.from("clients").select("id, name, email").ilike("name", "website").limit(1)).data?.[0] ?? null)
      : null;
    const client = websiteClient ?? cands.clients[0] ?? null;
    const toCreate = requests.filter((r) => r.service_id && r.date).slice(0, 8);
    // The booking's ID is the agency reference; one request with several
    // services becomes REF_1, REF_2, REF_3…
    const baseRef = agencyRefs(thread.messages.map((m) => `${m.subject}\n${m.body.slice(0, 3000)}`).join("\n"))[0] ?? "";
    for (const [i, r] of toCreate.entries()) {
      const svc = services.find((s) => s.id === r.service_id)!;
      // Without an agency code the ID is the guest's name, as on the website: "Lynn_Hamilton".
      const person = (websiteClient ? ex.client.name : null) || firstGuest(ex.booking_info.names) || ex.client.name || (websiteClient ? "" : client?.name) || "";
      const fallbackName = person.normalize("NFC").trim().replace(/\s+/g, "_").replace(/[^\p{L}\p{N}_.-]/gu, "");
      const base = baseRef || fallbackName || `${svc.name.replace(/\s+/g, "_")}_${r.date}`;
      const saleCode = toCreate.length > 1 ? `${base}_${i + 1}` : base;
      const payload: CreateSalePayload = {
        service_id: svc.id,
        service_name: svc.name,
        date: r.date!,
        start_time: r.start_time,
        guests: r.guests ?? 0,
        children_10_18: r.children_10_18,
        children_3_9: r.children_3_9,
        children_0_2: r.children_0_2,
        transport_vehicle: r.transport_vehicle,
        client_id: client?.id ?? null,
        client_name: client?.name ?? ex.client.name ?? senders[0] ?? "",
        client_email: websiteClient ? (ex.client.email ?? "") : (client?.email ?? ex.client.email ?? senders[0] ?? ""),
        phone_number: ex.booking_info.phone_number ?? ex.client.phone ?? "",
        names: ex.booking_info.names ?? (websiteClient ? ex.client.name ?? "" : ""),
        dietary_restrictions: ex.booking_info.dietary_restrictions ?? "",
        mobility_restrictions: ex.booking_info.mobility_restrictions ?? "",
        emergency_contact: ex.booking_info.emergency_contact ?? "",
        meeting_point: ex.booking_info.meeting_point ?? "",
        notes: ex.booking_info.notes ?? "",
        status: "Pending",
        gmail_thread_id: thread.id,
        sale_code: saleCode,
      };
      newBooking ??= payload;
      const id = await addSuggestion({
        thread_id: opts.threadRowId,
        kind: "create_sale",
        title: newSaleTitle(payload),
        rationale: ex.summary,
        payload,
        for_message_id: last.id,
      });
      newSales.push({ id, payload });
      count++;
    }
  }

  // 3. Expenses from attached invoices.
  // Without a linked sale, an invoice email's files are the supplier's, not ours to a client.
  const missed = ex.category === "invoice" && !sale ? missedInvoiceFiles(thread, myEmail, ex.invoice_attachments) : [];
  let situation = ex.situation;
  if (ex.invoice_attachments.length || missed.length) {
    try {
      const added = await invoiceSuggestions({ token: opts.token, thread, threadRowId: opts.threadRowId, filenames: ex.invoice_attachments, byName: missed, saleId: sale?.id ?? null });
      count += added;
      // The model saw nothing to do here: the summary must match the suggestion.
      if (added && missed.length && situation.aguarda === "ninguém") {
        situation = { ...situation, aguarda: "nós", proximo_passo: "Aprovar a sugestão de despesa da fatura anexa." };
      }
    } catch (e) {
      // No credits: leave the whole email for later instead of losing its invoice.
      if (isOutOfCredits(e)) throw e;
      console.error("[inbox] invoice scan failed:", e);
    }
  }

  // 4. Reply draft with prices, availability and missing info.
  if (ex.needs_reply) {
    const serviceForAvail = requests[0]?.service_id ?? sale?.service_id ?? null;
    // The linked booking's own date counts too: a confirmation of an existing
    // booking often carries no new "request", but its date still has to be checked.
    const saleDate = sale?.date ? String(sale.date).slice(0, 10) : null;
    const asked = [...new Set([...requests.flatMap((r) => [r.date, ...r.alternative_dates]), saleDate].filter((d): d is string => !!d))].slice(0, 8);
    // Also check the days around each asked date, so an alternative we propose
    // (e.g. Saturday instead of a Sunday) has been checked too, never guessed.
    const dates = [...new Set([...asked, ...asked.flatMap((d) => nearbyDates(d, 3))])].slice(0, 30);
    const availability: Awaited<ReturnType<typeof getAvailability>> = dates.length
      ? await getAvailability({
          dates, serviceId: serviceForAvail, calendarToken: opts.calendarToken, calendarId: opts.calendarId,
          // The booking this email is about doesn't make its own date "unavailable".
          excludeSaleIds: [...new Set([sale?.id, ...cands.linked.map((s) => s.id)].filter((x): x is string => !!x))],
        })
      : { days: [], calendarChecked: false };
    // Chef or not unclear: quote both variants in the same table.
    const chefVariant = (id: string): string | null => {
      const name = services.find((s) => s.id === id)?.name;
      if (!name) return null;
      const base = name.replace(/\s*\+\s*chef\s*$/i, "").trim().toLowerCase();
      const withChef = base !== name.toLowerCase();
      return services.find((s) => s.id !== id && (withChef
        ? s.name.toLowerCase() === base
        : s.name.replace(/\s*\+\s*chef\s*$/i, "").trim().toLowerCase() === base && /\+\s*chef\s*$/i.test(s.name)))?.id ?? null;
    };
    const priced = requests.flatMap((r) => {
      const other = r.chef_unclear && r.service_id ? chefVariant(r.service_id) : null;
      if (!other) return [r];
      const isChef = /\+\s*chef\s*$/i.test(services.find((s) => s.id === r.service_id)?.name ?? "");
      return isChef ? [{ ...r, service_id: other }, r] : [r, { ...r, service_id: other }];
    });
    const prices = await priceLines(
      priced
        .filter((r) => r.service_id && (r.guests ?? sale?.number_of_guests))
        .map((r) => ({
          serviceId: r.service_id!,
          guests: r.guests ?? sale?.number_of_guests ?? 0,
          date: r.date,
          children: { children1018: r.children_10_18, children39: r.children_3_9, children02: r.children_0_2 },
          transportVehicle: r.transport_vehicle,
        })),
    );
    // The conditions of an existing booking changed (e.g. no transport): the reply carries its new price.
    if (salePrice && !prices.some((l) => l.serviceId === salePrice!.serviceId)) prices.push(salePrice);
    // What the client just sent (proposed below as sale changes) isn't asked for again.
    const saleAfter = sale ? { ...sale, ...Object.fromEntries(saleChanges.map((c) => [c.field, c.new])) } as SaleRow : null;
    const missingInfo = saleAfter ? missingClientInfo(saleAfter) : newBooking ? missingClientInfo({ ...newBooking, number_of_guests: newBooking.guests }) : [];
    const draft = await draftReply({
      thread, myEmail, guide: await guidePrompt(REPLY_GUIDE),
      summary: ex.summary,
      language: ex.language,
      sale: saleAfter,
      newBooking,
      availability: availability.days,
      calendarChecked: availability.calendarChecked,
      calendarProblem: calendarProblem(opts.calendarToken, availability),
      askedDates: asked,
      prices,
      missingInfo,
      openQuestions: ex.open_questions,
      related,
      teamNotes,
      sameBookingNote: [sale, ...cands.linked].filter((x, i, a): x is SaleRow => !!x && a.findIndex((y) => y?.id === x.id) === i).map(saleIdLine).join("\n") || undefined,
    });
    // The one alternative date the reply offers: the service moves to it.
    const proposed = /^\d{4}-\d{2}-\d{2}$/.test(draft.proposed_date) && availability.days.some((d) => d.date === draft.proposed_date && d.available)
      ? draft.proposed_date : null;
    // The price table shows the date we offer, not the unavailable one asked for.
    const unavailable = new Set(availability.days.filter((d) => !d.available).map((d) => d.date));
    if (proposed) {
      for (const l of prices) if (!l.date || unavailable.has(l.date) || prices.length === 1) l.date = proposed;
    }
    const payload: ReplyPayload = {
      gmail_thread_id: thread.id,
      ...replyEnvelope(thread, myEmail),
      body_html: withPriceTable(draft.body_html, prices, ex.language),
      language: ex.language,
      price_summary: priceLinesText(prices),
      missing_info: draft.missing_info_requested,
      warnings: [
        ...(dates.length && !availability.calendarChecked ? [`Calendário Google não verificado: ${calendarProblem(opts.calendarToken, availability)}`] : []),
        ...draft.warnings,
      ],
      internal_note: [draft.internal_note, availability.days.filter((d) => asked.includes(d.date) || d.available).map((d) => `${d.date}: ${d.available ? "disponível" : "indisponível"}${d.reasons.length ? ` (${d.reasons.join("; ")})` : ""}`).join(" · ")].filter(Boolean).join("\n"),
    };
    if (proposed && sale && !sameValue(sale.date, proposed)) {
      // The new date isn't agreed yet: the booking stays as it is (no "Confirmed").
      saleChanges = [...saleChanges.filter((c) => c.field !== "date" && !(c.field === "status" && c.new === "Confirmed")),
        { field: "date", label: SALE_FIELDS.date, old: sale.date ?? null, new: proposed }];
      ({ salePrice, earning } = await priceAfterChanges(sale, saleChanges));
      saleDateReason = `A resposta propõe ${proposed} porque a data pedida não está disponível.`;
    } else if (proposed && newSales.length === 1 && newSales[0].payload.date !== proposed) {
      const p = { ...newSales[0].payload, date: proposed };
      await supabase.from("inbox_suggestions").update({ payload: p, title: newSaleTitle(p) }).eq("id", newSales[0].id);
    }
    await addSuggestion({
      thread_id: opts.threadRowId,
      sale_id: sale?.id ?? null,
      kind: "reply",
      title: `Responder: ${payload.subject}`,
      rationale: ex.summary,
      payload,
      for_message_id: last.id,
    });
    count++;
  }

  // Changes to the linked sale (incl. a new date the reply proposes).
  if (sale && saleChanges.length) {
    const changes = saleChanges;
    const payload: UpdateSalePayload = { sale_id: sale.id, sale_label: saleLabel(sale), changes, gmail_thread_id: thread.id, earning };
    await addSuggestion({
      thread_id: opts.threadRowId,
      sale_id: sale.id,
      kind: "update_sale",
      title: `Atualizar ${saleLabel(sale)}: ${[...changes.map((c) => c.label), ...(earning ? ["Faturação"] : [])].join(", ")}`,
      rationale: [...ex.sale_updates.map((u) => u.reason), saleDateReason].filter(Boolean).join(" "),
      payload,
      for_message_id: last.id,
    });
    count++;
  }

  // New emails about an existing service go to that service's "Emails" section.
  if (sale) {
    try {
      await linkThreadToSale(sale.id, thread.id);
    } catch (e) {
      console.error("[inbox] link thread to sale failed:", e);
    }
  }

  // 5. Team tasks (created/updated straight away — internal only).
  const tasks = await syncAgentTasks(opts.threadRowId, sale?.id ?? null, ex.tasks);

  const status = count > 0 ? "awaiting_approval" : ex.needs_reply ? "needs_reply" : lastFromUs ? "replied" : "no_reply";
  await supabase.from("inbox_threads").update({
    category: ex.category,
    summary: ex.summary,
    language: ex.language,
    sale_id: sale?.id ?? null,
    client_id: sale?.client_id ?? cands.clients[0]?.id ?? null,
    analysis: ex,
    situation,
    last_from_us: lastFromUs,
    analyzed_message_id: last.id,
    analyzed_at: new Date().toISOString(),
    status,
    error: null,
    error_message_id: null,
    error_attempts: 0,
    updated_at: new Date().toISOString(),
  }).eq("id", opts.threadRowId);

  return { suggestions: count, status, tasks };
}

// ── Sync ──────────────────────────────────────────────────────────────────────

export type SyncResult = { checked: number; analyzed: number; suggestions: number; tasks: number; archived: number; followups: number; errors: string[]; remaining: number };

async function upsertThreadRow(thread: GmailThread, myEmail: string): Promise<{ id: string; analyzed_message_id: string | null; status: string; sale_id: string | null }> {
  const first = thread.messages[0];
  const last = thread.messages[thread.messages.length - 1];
  const lastExternal = [...thread.messages].reverse().find((m) => m.fromEmail !== myEmail) ?? first;
  const lastFromUs = last.fromEmail === myEmail || last.labelIds.includes("SENT");
  const base = {
    gmail_thread_id: thread.id,
    subject: first.subject || last.subject,
    from_name: lastExternal.fromName,
    from_email: lastExternal.fromEmail,
    snippet: last.snippet,
    last_message_id: last.id,
    last_message_at: new Date(last.date || Date.now()).toISOString(),
    last_from_us: lastFromUs,
    message_count: thread.messages.length,
    unread: thread.messages.some((m) => m.labelIds.includes("UNREAD")),
    updated_at: new Date().toISOString(),
  };
  const { data, error } = await supabase
    .from("inbox_threads")
    .upsert(base, { onConflict: "gmail_thread_id" })
    .select("id, analyzed_message_id, status, sale_id")
    .single();
  if (error) throw new Error(`upsertThreadRow: ${error.message}`);
  return data as { id: string; analyzed_message_id: string | null; status: string; sale_id: string | null };
}

// ── Automatic notifications ──────────────────────────────────────────────────

/** Senders that only ever send system notifications — handled without AI. */
const NOTIFICATION_SENDERS = /(@|\.)(vercel\.com|github\.com|githubusercontent\.com)$/i;
/** Words that make a notification worth a look. */
const IMPORTANT_WORDS = /\b(fail(ed|ure)?|error|erro|falh(ou|a)|crash|security|segurança|vulnerab\w*|alert|incident|outage|down|suspend\w*|billing|payment|pagamento|overdue|quota|limit|exceeded|expir\w*|action required)\b/i;

/** Receipts and invoices from these senders are expenses, not notifications. */
const BILLING_WORDS = /\b(receipt|recibo|invoice|fatura|factura|credit note|nota de cr[eé]dito)\b/i;

export function isBillingMessage(m: GmailMessage): boolean {
  return BILLING_WORDS.test(m.subject) || m.attachments.some((a) => /\.pdf$/i.test(a.filename) || a.mimeType === "application/pdf");
}

export function ruleNotification(thread: GmailThread): { important: boolean } | null {
  const last = thread.messages[thread.messages.length - 1];
  if (!thread.messages.every((m) => NOTIFICATION_SENDERS.test(m.fromEmail))) return null;
  // Receipts/invoices go through the full analysis, which proposes the expense.
  if (thread.messages.some(isBillingMessage)) return null;
  return { important: IMPORTANT_WORDS.test(`${last.subject} ${last.snippet}`) };
}

/**
 * Routine notifications are read and moved to the notifications label; the
 * important ones stay in the inbox, starred, and are flagged in the app.
 */
async function handleNotification(opts: { token: string; thread: GmailThread; threadRowId: string; important: boolean; summary: string; labelName: string }): Promise<string> {
  if (opts.important) {
    await highlightThread(opts.token, opts.thread.id);
  } else {
    const labelId = await ensureLabel(opts.token, opts.labelName);
    await archiveThread(opts.token, opts.thread.id, labelId);
  }
  const status = opts.important ? "attention" : "done";
  const last = opts.thread.messages[opts.thread.messages.length - 1];
  await supabase.from("inbox_suggestions").update({ status: "superseded" }).eq("thread_id", opts.threadRowId).eq("status", "pending");
  await supabase.from("inbox_threads").update({
    category: "notification",
    summary: opts.summary,
    status,
    analyzed_message_id: last.id,
    analyzed_at: new Date().toISOString(),
    error: null, error_message_id: null, error_attempts: 0,
    updated_at: new Date().toISOString(),
  }).eq("id", opts.threadRowId);
  return status;
}

/** The `n` days before and after `ymd` (not `ymd` itself). */
function nearbyDates(ymd: string, n: number): string[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return [];
  const base = Date.parse(`${ymd}T12:00:00Z`);
  const out: string[] = [];
  for (let i = -n; i <= n; i++) if (i) out.push(new Date(base + i * 86_400_000).toISOString().slice(0, 10));
  return out;
}

/** Why the Google Calendar wasn't read, in words the admin can act on. */
function calendarProblem(token: string | null, a: { calendarChecked: boolean; calendarError?: string }): string {
  if (a.calendarChecked) return "";
  if (!token) return "o Calendário não está autorizado — na Caixa de Entrada, carregar em \"Autorizar também o Calendário\"";
  return a.calendarError ? `erro ao ler o calendário: ${shortError(new Error(a.calendarError))}` : "erro desconhecido ao ler o calendário";
}

/** One readable line for an error (API errors arrive as long JSON). */
function shortError(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  const m = /"message"\s*:\s*"([^"]+)"/.exec(raw);
  return (m ? m[1] : raw).slice(0, 200);
}

/**
 * We answered in Gmail (not from the app): the reply suggestions drafted for the
 * client's earlier message are no longer needed. Suggestions drafted for our own
 * last message (e.g. "Pedir informação em falta") stay.
 */
async function markAnsweredOutsideApp(threadRowId: string, lastMessageId: string, lastAt: string | null): Promise<void> {
  await supabase.from("inbox_suggestions").update({ status: "superseded" })
    .eq("thread_id", threadRowId).eq("status", "pending").eq("kind", "reply").neq("for_message_id", lastMessageId);
  const { count } = await supabase.from("inbox_suggestions").select("id", { count: "exact", head: true })
    .eq("thread_id", threadRowId).eq("status", "pending");
  await supabase.from("inbox_threads").update({
    last_message_id: lastMessageId,
    ...(lastAt ? { last_message_at: lastAt } : {}),
    last_from_us: true,
    ...(count ? {} : { status: "replied" }),
    updated_at: new Date().toISOString(),
  }).eq("id", threadRowId);
}

const NO_CREDITS_MESSAGE = "Sem créditos na conta Claude API. Este email é analisado automaticamente quando houver créditos.";
/** Conversations in these states are looked at again on every run until analysed. */
const BACKLOG_STATUSES = ["needs_reply", "awaiting_approval", "replied"];

/** Keeps a conversation in the queue while there are no credits, with a clean slate of failed attempts. */
async function holdForCredits(gmailThreadId: string): Promise<void> {
  const { data: cur } = await supabase.from("inbox_threads").select("status").eq("gmail_thread_id", gmailThreadId).maybeSingle();
  if (!cur) return;
  await supabase.from("inbox_threads").update({
    error: NO_CREDITS_MESSAGE,
    error_message_id: null,
    error_attempts: 0,
    ...(BACKLOG_STATUSES.includes(cur.status as string) ? {} : { status: "needs_reply" }),
  }).eq("gmail_thread_id", gmailThreadId);
}

/**
 * Failed 3 times: wait for a new message or a manual "Reanalisar". Not when the
 * failures were only for lack of credits (counted as attempts until Dec 2026).
 */
function gaveUp(row: { error_attempts: number | null; error: string | null; status: string | null }): boolean {
  return (row.error_attempts ?? 0) >= 3 && !(row.status === "needs_reply" && isOutOfCreditsText(row.error));
}

/** Pull recent inbox threads, analyse new messages, propose follow-ups for missing info. */
export async function syncInbox(opts: { userId: string; maxAnalyses?: number; threadIds?: string[] }): Promise<SyncResult> {
  const result: SyncResult = { checked: 0, analyzed: 0, suggestions: 0, tasks: 0, archived: 0, followups: 0, errors: [], remaining: 0 };
  const tok = await getGoogleToken(opts.userId, [GMAIL_SCOPE]);
  if (tok.status !== "ok") throw new Error(tok.status === "no_scope" ? "Falta autorizar o Gmail." : "Sem ligação ao Google.");
  const cal = tok.scopes.includes(CALENDAR_SCOPE) ? tok.token : null;
  const { data: settings } = await supabase.from("inbox_settings").select("*").eq("id", 1).maybeSingle();
  const query = (settings?.gmail_query as string) || "in:inbox newer_than:30d";
  const calendarId = (settings?.calendar_id as string) || "primary";
  const notifications = {
    autoArchive: settings?.auto_archive_notifications !== false,
    labelName: (settings?.notifications_label as string) || "Notificações",
  };
  const profile = await getProfile(tok.token);
  const myEmail = profile.email;
  const max = opts.maxAnalyses ?? 5;

  // Which threads to look at: only what changed since the last run (Gmail
  // history — one cheap call), plus earlier ones still waiting for analysis.
  // A full listing only on the first run or when the history is too old.
  let ids: string[];
  let fullScan = false;
  if (opts.threadIds) {
    ids = opts.threadIds.map(toApiThreadId);
  } else {
    const since = settings?.last_history_id as string | null;
    const changed = since ? await listChangedThreadIds(tok.token, since) : null;
    if (changed === null) {
      ids = await listThreadIds(tok.token, query, 40);
      fullScan = true;
    } else {
      const { data: waiting } = await supabase
        .from("inbox_threads")
        .select("gmail_thread_id, analyzed_message_id, last_message_id, error_attempts, error, status, situation")
        .in("status", BACKLOG_STATUSES)
        // Rows registered without opening the thread have no date yet.
        .or(`last_message_at.gte.${new Date(Date.now() - 30 * 86400_000).toISOString()},last_message_at.is.null`)
        .order("last_message_at", { ascending: false })
        .limit(100);
      const backlog = (waiting ?? [])
        // Not yet analysed, or analysed before the "ponto de situação" existed.
        .filter((w) => (w.analyzed_message_id !== w.last_message_id || !w.situation) && !gaveUp(w))
        .map((w) => w.gmail_thread_id as string);
      ids = [...new Set([...changed, ...backlog])];
    }
  }

  // Unread in Gmail = pending in the app: one listing keeps the flag in step
  // (also when someone reads or marks unread directly in Gmail).
  if (!opts.threadIds) {
    try {
      const unreadIds = await listThreadIds(tok.token, "in:inbox is:unread -category:promotions -category:social", 100);
      const { data: flagged } = await supabase.from("inbox_threads").select("gmail_thread_id").eq("unread", true);
      const nowRead = (flagged ?? []).map((r) => r.gmail_thread_id as string).filter((g) => !unreadIds.includes(g));
      if (nowRead.length) await supabase.from("inbox_threads").update({ unread: false }).in("gmail_thread_id", nowRead);
      if (unreadIds.length) {
        await supabase.from("inbox_threads").update({ unread: true }).in("gmail_thread_id", unreadIds);
        // Unread conversations the app doesn't know yet are read now.
        const { data: known } = await supabase.from("inbox_threads").select("gmail_thread_id").in("gmail_thread_id", unreadIds);
        const knownSet = new Set((known ?? []).map((k) => k.gmail_thread_id as string));
        ids = [...new Set([...ids, ...unreadIds.filter((u) => !knownSet.has(u))])];
      }
    } catch (e) {
      if (isRateLimit(e)) throw e;
      console.error("[inbox] unread listing failed:", e);
    }
  }

  // Conversations with a reply waiting for approval: answered meanwhile in Gmail?
  // (Cheap metadata call; catches replies the history/backlog missed, also old threads.)
  if (!opts.threadIds) {
    try {
      const { data: pendingReplies } = await supabase
        .from("inbox_suggestions")
        .select("for_message_id, inbox_threads!inner(id, gmail_thread_id, last_message_id)")
        .eq("status", "pending").eq("kind", "reply")
        .limit(200);
      const seen = new Set<string>();
      for (const p of (pendingReplies ?? []) as unknown as { for_message_id: string | null; inbox_threads: { id: string; gmail_thread_id: string; last_message_id: string | null } }[]) {
        const t = p.inbox_threads;
        if (!t?.gmail_thread_id || seen.has(t.id) || ids.includes(t.gmail_thread_id)) continue;
        seen.add(t.id);
        if (seen.size > 60) break;
        const meta = await getThreadMeta(tok.token, toApiThreadId(t.gmail_thread_id));
        if (!meta.lastMessageId || meta.lastMessageId === p.for_message_id) continue;
        if (meta.lastLabelIds.includes("SENT")) await markAnsweredOutsideApp(t.id, meta.lastMessageId, meta.lastAt);
        else ids.push(t.gmail_thread_id); // the client wrote again: analyse it
      }
    } catch (e) {
      if (isRateLimit(e)) throw e;
      console.error("[inbox] pending-reply check failed:", e);
    }
  }

  let rateLimited = false;
  // No credits left: this run still lists new emails, without asking the AI again.
  let outOfCredits = false;
  for (const id of ids) {
    result.checked++;
    try {
      const { data: row } = await supabase.from("inbox_threads").select("id, subject, analyzed_message_id, last_message_id, status, error, error_message_id, error_attempts, situation, category").eq("gmail_thread_id", id).maybeSingle();
      let lastMessageId: string | null = null;
      let lastMeta: Awaited<ReturnType<typeof getThreadMeta>> | null = null;
      if (!opts.threadIds) {
        const meta = await getThreadMeta(tok.token, id);
        lastMeta = meta;
        lastMessageId = meta.lastMessageId;
        // From the history: only inbox conversations, not promotions/social.
        if (!fullScan && (!meta.labelIds.includes("INBOX") || meta.labelIds.some((l) => l === "CATEGORY_PROMOTIONS" || l === "CATEGORY_SOCIAL"))) continue;
        if (row) {
          // Nothing new since the last analysis: no AI. (Label changes — starring,
          // reading, archiving — also show up in Gmail's history.) Notifications
          // have no "ponto de situação", so they count as analysed on their own.
          const analysed = row.analyzed_message_id === meta.lastMessageId && (row.situation || row.category === "notification");
          if (analysed || (row.last_message_id === meta.lastMessageId && row.status === "done")) continue;
          if (row.error_message_id === meta.lastMessageId && gaveUp(row)) continue;
          // Already listed in the app and waiting for credits: no need to open it again.
          if (outOfCredits && row.subject !== null && row.last_message_id === meta.lastMessageId) {
            result.remaining++;
            continue;
          }
        }
      }
      // Over this run's limit: remember the conversation (so the next run picks
      // it up) without opening it — keeps well under Gmail's per-minute limit.
      if (result.analyzed >= max) {
        if (!row) await supabase.from("inbox_threads").upsert({ gmail_thread_id: id, status: "needs_reply", last_message_id: lastMessageId }, { onConflict: "gmail_thread_id", ignoreDuplicates: true });
        else if (lastMessageId && lastMessageId !== row.last_message_id) {
          // Record the new message now so the backlog finds it next run, even
          // when the conversation started more than 30 days ago.
          if (lastMeta?.lastLabelIds.includes("SENT")) await markAnsweredOutsideApp(row.id, lastMessageId, lastMeta.lastAt);
          else await supabase.from("inbox_threads").update({ last_message_id: lastMessageId, ...(lastMeta?.lastAt ? { last_message_at: lastMeta.lastAt } : {}) }).eq("id", row.id);
        }
        result.remaining++;
        continue;
      }
      const thread = await getThread(tok.token, id);
      if (!thread.messages.length) continue;
      const saved = await upsertThreadRow(thread, myEmail);
      const last = thread.messages[thread.messages.length - 1];
      // Not linked to a sale yet? Find it by the agency reference in the email.
      if (!saved.sale_id) {
        try {
          await autoLinkBySaleRef(saved.id, thread.id, thread.messages.map((m) => `${m.subject}\n${m.body.slice(0, 3000)}`).join("\n"));
        } catch (e) {
          console.error("[inbox] auto-link by reference failed:", e);
        }
      }
      const ourLast = last.fromEmail === myEmail || last.labelIds.includes("SENT");
      if (ourLast) {
        // We answered (in Gmail or from the app): the pending reply is no longer needed.
        await supabase.from("inbox_suggestions").update({ status: "superseded" }).eq("thread_id", saved.id).eq("status", "pending").eq("kind", "reply");
        await supabase.from("inbox_threads").update({ status: "replied", last_from_us: true }).eq("id", saved.id);
      }
      // Known system senders (Vercel, GitHub): no AI needed.
      const rule = notifications.autoArchive && !ourLast ? ruleNotification(thread) : null;
      if (rule) {
        await handleNotification({ token: tok.token, thread, threadRowId: saved.id, important: rule.important, summary: last.subject, labelName: notifications.labelName });
        result.archived += rule.important ? 0 : 1;
        continue;
      }
      if (outOfCredits) {
        await holdForCredits(id);
        result.remaining++;
        continue;
      }
      const r = await analyzeThread({ token: tok.token, calendarToken: cal, calendarId, myEmail, thread, threadRowId: saved.id, notifications });
      if (r.status === "done") result.archived++;
      result.analyzed++;
      result.suggestions += r.suggestions;
      result.tasks += r.tasks;
    } catch (e) {
      if (isRateLimit(e)) {
        // Stop here; the next run (2 minutes) carries on from the same point.
        rateLimited = true;
        result.errors.push(`gmail: ${shortError(e)}`);
        break;
      }
      if (isOutOfCredits(e)) {
        outOfCredits = true;
        result.errors.push(`${id}: ${NO_CREDITS_MESSAGE}`);
        await holdForCredits(id);
        continue;
      }
      const msg = shortError(e);
      result.errors.push(`${id}: ${msg}`);
      const { data: cur } = await supabase.from("inbox_threads").select("last_message_id, error_message_id, error_attempts").eq("gmail_thread_id", id).maybeSingle();
      const same = cur && cur.error_message_id === cur.last_message_id;
      await supabase.from("inbox_threads").update({
        error: msg.slice(0, 500),
        error_message_id: cur?.last_message_id ?? null,
        error_attempts: same ? (cur!.error_attempts ?? 0) + 1 : 1,
      }).eq("gmail_thread_id", id);
    }
  }

  if (!opts.threadIds && !outOfCredits) {
    try {
      result.followups = await proposeMissingInfoFollowups({ token: tok.token, myEmail, limit: 3 });
    } catch (e) {
      result.errors.push(`follow-ups: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  await supabase.from("inbox_settings").update({
    // Next run reads only what changed after this point (not after a cut-short run).
    ...(!opts.threadIds && !rateLimited ? { last_history_id: profile.historyId } : {}),
    last_synced_at: new Date().toISOString(),
    last_sync_error: result.errors.length
      ? `${result.errors.length} conversa(s) com erro: ${[...new Set(result.errors.map((e) => e.replace(/^[^:]+: /, "")))].slice(0, 2).join(" | ")}`
      : null,
    owner_email: myEmail,
  }).eq("id", 1);
  return result;
}

/**
 * Upcoming services (next 21 days) that still miss client info and have an
 * email thread: propose a follow-up email asking for it (once every 3 days).
 */
export async function proposeMissingInfoFollowups(opts: { token: string; myEmail: string; limit: number }): Promise<number> {
  const { data: sales } = await supabase
    .from("sales")
    .select(SALE_COLUMNS)
    .gte("date", today())
    .lte("date", addDays(today(), 21))
    .in("status", ["Confirmed", "Paid"])
    .not("thread_ids", "is", null)
    .order("date");
  let n = 0;
  const guide = await guidePrompt(REPLY_GUIDE);
  for (const sale of (sales ?? []) as SaleRow[]) {
    if (n >= opts.limit) break;
    const missing = missingClientInfo(sale);
    if (!missing.length) continue;
    const threadIds = String(sale.thread_ids ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    if (!threadIds.length) continue;
    const { data: recent } = await supabase
      .from("inbox_suggestions")
      .select("id")
      .eq("sale_id", sale.id)
      .eq("kind", "reply")
      .gte("created_at", new Date(Date.now() - 3 * 86400_000).toISOString())
      .limit(1);
    if (recent?.length) continue;

    const apiId = toApiThreadId(threadIds[threadIds.length - 1]);
    let thread: GmailThread;
    try {
      thread = await getThread(opts.token, apiId);
    } catch {
      continue;
    }
    if (!thread.messages.length) continue;
    const row = await upsertThreadRow(thread, opts.myEmail);
    await supabase.from("inbox_threads").update({ sale_id: sale.id }).eq("id", row.id);
    const { count: pending } = await supabase.from("inbox_suggestions").select("id", { count: "exact", head: true }).eq("thread_id", row.id).eq("status", "pending");
    if (pending) continue;

    const lang = /[ãçõéêáí]|obrigad|bom dia|olá/i.test(thread.messages.map((m: GmailMessage) => m.body).join(" ").slice(0, 3000)) ? "pt" : "en";
    const draft = await draftReply({
      thread, myEmail: opts.myEmail, guide,
      summary: `Serviço ${saleLabel(sale)} confirmado; falta informação do cliente.`,
      language: lang,
      sale,
      newBooking: null,
      availability: [],
      calendarChecked: true,
      prices: [],
      missingInfo: missing,
      openQuestions: [],
      purpose: `Pedir ao cliente, de forma simpática e curta, a informação em falta para o serviço de ${sale.date}: ${missing.join(", ")}. Não repetir perguntas já respondidas na conversa.`,
    });
    const payload: ReplyPayload = {
      gmail_thread_id: thread.id,
      ...replyEnvelope(thread, opts.myEmail),
      body_html: withPriceTable(draft.body_html, [], lang),
      language: lang,
      price_summary: "",
      missing_info: draft.missing_info_requested.length ? draft.missing_info_requested : missing,
      warnings: draft.warnings,
      internal_note: draft.internal_note,
    };
    await addSuggestion({
      thread_id: row.id,
      sale_id: sale.id,
      kind: "reply",
      title: `Pedir informação em falta: ${saleLabel(sale)}`,
      rationale: `Em falta: ${missing.join(", ")}`,
      payload,
      for_message_id: thread.messages[thread.messages.length - 1].id,
    });
    await supabase.from("inbox_threads").update({ status: "awaiting_approval" }).eq("id", row.id);
    n++;
  }
  return n;
}

