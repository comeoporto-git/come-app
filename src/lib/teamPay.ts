/**
 * What each team member (Guide, Chef, Driver, …) is paid per service, and where
 * their honorários invoices and out-of-pocket despesas stand.
 *
 * - Rate: from service_team_payments (role + group-size range per year), using
 *   the year with rates closest to the service date — like sale_pricing().
 * - Honorários: "Honorários" (logged by Admin) or "… Fee" (logged by the member)
 *   transactions on the service that belong to the member (team_id / paid_by_team_id).
 *   Without an invoice (id_fatura / fatura_url) the invoice is still missing;
 *   with one it waits for payment until transferencia_feita.
 * - Despesas: "Pelo …" expenses the member paid out of pocket, reimbursed once
 *   transferencia_feita.
 */

import { supabase } from "@/lib/notion";
import type { TeamSlotRole } from "@/lib/notion";
import { mapTeamPayment, TEAM_PAYMENT_COLUMNS, type TeamPayment, type TeamPaymentRow } from "@/lib/pricing";
import { isMemberFeeMethod, NO_HONORARIOS_ROLES, TEAM_PAYMENT_METHOD_ROLE } from "@/lib/constants";

/** Services before this date aren't expected to have honorários in the app
 *  (they were settled before invoices were tracked here). */
export const HONORARIOS_TRACKING_START = "2026-08-01";

const NO_HONORARIOS = new Set(NO_HONORARIOS_ROLES);

export const SLOT_ROLES: TeamSlotRole[] = ["Guide", "Chef", "Driver", "Logistics", "Decorador"];
const SLOT_COLUMN: Record<TeamSlotRole, string> = {
  Guide: "guide_id", Chef: "chef_id", Driver: "driver_id", Logistics: "logistics_id", Decorador: "decorador_id",
};

export const ROLE_LABEL: Record<TeamSlotRole, string> = {
  Guide: "Guia", Chef: "Chef", Driver: "Driver", Logistics: "Logistics", Decorador: "Decorador",
};

// Rate lines are free text ("Chef", "Driver", "Guia"…); these are the names each slot answers to.
const RATE_ROLE_NAMES: Record<TeamSlotRole, string[]> = {
  Guide: ["guia", "guide"],
  Chef: ["chef"],
  Driver: ["driver", "motorista", "condutor"],
  Logistics: ["logistics", "logística", "logistica"],
  Decorador: ["decorador", "decoradora", "decoração", "decoracao"],
};

const SALE_COLUMNS = `
  id, notion_id, date, status, number_of_guests, service_id,
  guide_id, chef_id, driver_id, logistics_id, decorador_id,
  services(name),
  sale_team_members(team_id, role, created_at)
`.trim();

const TX_COLUMNS = "id, notion_id, sale_id, data, valor, metodo_pagamento, status, id_fatura, fatura_url, transferencia_feita, data_transferencia, team_id, paid_by_team_id, pago_por";

export type HonorariosStatus =
  /** Service hasn't happened yet. */
  | "upcoming"
  /** Service done, no honorários invoice yet. */
  | "missing"
  /** Invoice received, COME hasn't paid it yet. */
  | "invoiced"
  /** Paid. */
  | "paid"
  /** Agreed at €0 on the service ("A pagar €0"): nothing to invoice. */
  | "none";

export type PayTx = {
  id: string;
  saleId: string | null;
  label: string;
  date: string | null;
  amount: number;
  paymentMethod: string;
  invoiceId: string;
  hasInvoice: boolean;
  paid: boolean;
  paidDate: string | null;
};

export type HonorariosLine = {
  saleId: string;
  saleRef: string;
  serviceName: string;
  date: string | null;
  guests: number;
  teamId: string;
  memberName: string;
  roles: TeamSlotRole[];
  /** Agreed rate for this service (or the service's default rate); null when neither is set. */
  expected: number | null;
  /** True when `expected` was agreed on the service itself, not taken from the default rates. */
  agreed: boolean;
  status: HonorariosStatus;
  /** Before HONORARIOS_TRACKING_START with nothing logged — not counted as missing.
   *  A honorário logged and still waiting for its invoice always counts. */
  untracked: boolean;
  /** Honorários already logged for this member on this service. */
  invoices: PayTx[];
  /** An Admin-created honorários line exists but still has no invoice attached. */
  hasPlaceholder: boolean;
  invoicedAmount: number;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SaleRow = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type TxRow = any;

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Everyone on a sale, in role order; extra members after the primary slot. */
function assignments(sale: SaleRow): { teamId: string; role: TeamSlotRole; idx: number }[] {
  const out: { teamId: string; role: TeamSlotRole; idx: number }[] = [];
  const extras = [...(sale.sale_team_members ?? [])]
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  for (const role of SLOT_ROLES) {
    let idx = 0;
    const primary = sale[SLOT_COLUMN[role]] as string | null;
    if (primary) out.push({ teamId: primary, role, idx: idx++ });
    for (const m of extras) {
      if (m.role !== role || m.team_id === primary) continue;
      out.push({ teamId: m.team_id, role, idx: idx++ });
    }
  }
  return out;
}

function rateRoleMatches(role: TeamSlotRole, rateRole: string): boolean {
  return RATE_ROLE_NAMES[role].includes(rateRole.trim().toLowerCase());
}

/** Rate for the `idx`-th person in `role` (a second chef can have its own line). */
export function rateFor(
  payments: TeamPayment[],
  date: string | null,
  guests: number,
  role: TeamSlotRole,
  idx: number,
): number | null {
  const roleLines = payments.filter((p) => rateRoleMatches(role, p.role));
  if (!roleLines.length) return null;
  const target = date ? Number(date.slice(0, 4)) : new Date().getFullYear();
  const years = [...new Set(roleLines.map((p) => p.year))]
    .sort((a, b) => Math.abs(a - target) - Math.abs(b - target) || a - b);
  const lines = roleLines
    .filter((p) => p.year === years[0])
    .filter((p) => (p.tierMin == null || guests >= p.tierMin) && (p.tierMax == null || guests <= p.tierMax))
    .sort((a, b) => a.sortOrder - b.sortOrder);
  if (!lines.length) return null;
  return (lines[idx] ?? lines[0]).amount;
}

function mapPayTx(r: TxRow): PayTx {
  return {
    id: r.id,
    saleId: r.sale_id ?? null,
    label: r.notion_id ?? "",
    date: r.data ? String(r.data).slice(0, 10) : null,
    amount: Math.abs(Number(r.valor ?? 0)),
    paymentMethod: r.metodo_pagamento ?? "",
    invoiceId: r.id_fatura ?? "",
    hasInvoice: !!(r.id_fatura || r.fatura_url),
    paid: !!r.transferencia_feita,
    paidDate: r.data_transferencia ? String(r.data_transferencia).slice(0, 10) : null,
  };
}

async function fetchPayments(serviceIds: string[]): Promise<Map<string, TeamPayment[]>> {
  const map = new Map<string, TeamPayment[]>();
  if (!serviceIds.length) return map;
  const { data } = await supabase.from("service_team_payments")
    .select(`service_id, ${TEAM_PAYMENT_COLUMNS}`)
    .in("service_id", serviceIds);
  for (const row of (data ?? []) as (TeamPaymentRow & { service_id: string })[]) {
    const list = map.get(row.service_id) ?? [];
    list.push(mapTeamPayment(row));
    map.set(row.service_id, list);
  }
  return map;
}

async function fetchHonorariosTxs(saleIds: string[]): Promise<TxRow[]> {
  const rows: TxRow[] = [];
  for (let i = 0; i < saleIds.length; i += 200) {
    const { data } = await supabase.from("transactions")
      .select(TX_COLUMNS)
      .in("sale_id", saleIds.slice(i, i + 200))
      .or("status.is.null,status.neq.Archived");
    rows.push(...(data ?? []).filter((r: TxRow) => isMemberFeeMethod(r.metodo_pagamento)));
  }
  return rows;
}

/** Rates agreed per service when the team was set — `${saleId}|${teamId}|${role}` → amount.
 *  Tolerates the table not existing yet (falls back to default rates). */
async function fetchAgreedRates(saleIds: string[]): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  for (let i = 0; i < saleIds.length; i += 200) {
    const { data, error } = await supabase.from("sale_team_rates")
      .select("sale_id, team_id, role, amount")
      .in("sale_id", saleIds.slice(i, i + 200));
    if (error) { console.error("[fetchAgreedRates]", error.message); return map; }
    for (const r of data ?? []) map.set(`${r.sale_id}|${r.team_id}|${r.role}`, Number(r.amount));
  }
  return map;
}

export async function getAgreedRatesForSale(saleId: string): Promise<Record<string, number>> {
  return Object.fromEntries(await fetchAgreedRates([saleId]));
}

/** Default rate per role from Produtos & Serviços, for the 1st, 2nd, … person in that role. */
export async function getDefaultRatesForService(
  serviceId: string | null,
  date: string | null,
  guests: number,
): Promise<Record<TeamSlotRole, (number | null)[]>> {
  const payments = serviceId ? (await fetchPayments([serviceId])).get(serviceId) ?? [] : [];
  return Object.fromEntries(
    SLOT_ROLES.map((role) => [role, [0, 1, 2, 3, 4, 5].map((idx) => rateFor(payments, date, guests, role, idx))]),
  ) as Record<TeamSlotRole, (number | null)[]>;
}

type TeamInfo = { name: string; role: string | null; isCompany: boolean };

// select("*") rather than naming is_company, so this still works before that column exists.
async function fetchTeam(): Promise<Map<string, TeamInfo>> {
  const { data } = await supabase.from("team").select("*");
  return new Map((data ?? []).map((m) => [m.id as string, {
    name: (m.name as string) ?? "",
    role: (m.role as string) ?? null,
    isCompany: m.is_company === true,
  }]));
}

/** Partners and companies aren't paid honorários per service. */
function noHonorarios(m: TeamInfo | undefined): boolean {
  return !!m && (m.isCompany || (!!m.role && NO_HONORARIOS.has(m.role)));
}

/** One line per (service, team member) — the member's roles on it are combined. */
async function buildLines(sales: SaleRow[], onlyMemberId?: string): Promise<HonorariosLine[]> {
  const live = sales.filter((s) => s.status !== "Cancelled" && s.status !== "Canceled");
  if (!live.length) return [];
  const [payments, txs, team, agreedRates] = await Promise.all([
    fetchPayments([...new Set(live.map((s) => s.service_id).filter(Boolean))] as string[]),
    fetchHonorariosTxs(live.map((s) => s.id)),
    fetchTeam(),
    fetchAgreedRates(live.map((s) => s.id)),
  ]);
  const today = todayIso();

  const txsBySaleMember = new Map<string, PayTx[]>();
  for (const r of txs) {
    const owner = r.team_id ?? r.paid_by_team_id;
    if (!owner) continue;
    const key = `${r.sale_id}|${owner}`;
    const list = txsBySaleMember.get(key) ?? [];
    list.push(mapPayTx(r));
    txsBySaleMember.set(key, list);
  }

  const lines: HonorariosLine[] = [];
  for (const sale of live) {
    const date = sale.date ? String(sale.date).slice(0, 10) : null;
    const guests = Number(sale.number_of_guests ?? 0);
    const salePayments = payments.get(sale.service_id) ?? [];
    const byMember = new Map<string, { roles: TeamSlotRole[]; expected: number | null; agreed: boolean; allZero: boolean }>();
    for (const a of assignments(sale)) {
      if (onlyMemberId && a.teamId !== onlyMemberId) continue;
      if (noHonorarios(team.get(a.teamId))) continue;
      const agreed = agreedRates.get(`${sale.id}|${a.teamId}|${a.role}`);
      const rate = agreed ?? rateFor(salePayments, date, guests, a.role, a.idx);
      const entry = byMember.get(a.teamId) ?? { roles: [], expected: null, agreed: false, allZero: true };
      if (entry.roles.includes(a.role)) continue;
      entry.roles.push(a.role);
      if (rate != null) entry.expected = (entry.expected ?? 0) + rate;
      if (agreed != null) entry.agreed = true;
      if (agreed !== 0) entry.allZero = false;
      byMember.set(a.teamId, entry);
    }
    // Honorários logged for someone no longer on the team still count (e.g. paid
    // totals) — they just have no role or rate on the service.
    for (const key of txsBySaleMember.keys()) {
      const [saleId, teamId] = key.split("|");
      if (saleId !== sale.id || byMember.has(teamId)) continue;
      if (onlyMemberId && teamId !== onlyMemberId) continue;
      if (noHonorarios(team.get(teamId))) continue;
      byMember.set(teamId, { roles: [], expected: null, agreed: false, allZero: false });
    }

    for (const [teamId, { roles, expected, agreed, allZero }] of byMember) {
      const invoices = txsBySaleMember.get(`${sale.id}|${teamId}`) ?? [];
      const unpaid = invoices.filter((t) => !t.paid);
      const hasPlaceholder = unpaid.some((t) => !t.hasInvoice);
      const status: HonorariosStatus =
        invoices.length === 0 && allZero ? "none"
        : invoices.length > 0 && unpaid.length === 0 ? "paid"
        : hasPlaceholder ? (date && date >= today ? "upcoming" : "missing")
        : unpaid.length > 0 ? "invoiced"
        : date && date >= today ? "upcoming"
        : "missing";
      lines.push({
        saleId: sale.id,
        saleRef: sale.notion_id ?? "",
        serviceName: sale.services?.name ?? "",
        date,
        guests,
        teamId,
        memberName: team.get(teamId)?.name ?? "—",
        roles,
        expected,
        agreed,
        status,
        untracked: !!date && date < HONORARIOS_TRACKING_START && status === "missing" && !hasPlaceholder,
        invoices,
        hasPlaceholder,
        invoicedAmount: invoices.reduce((s, t) => s + t.amount, 0),
      });
    }
  }
  return lines;
}

// ── Entry points ─────────────────────────────────────────────────────────────

/** Every team member's honorários on one service (service page). */
export async function getHonorariosForSale(saleId: string): Promise<HonorariosLine[]> {
  try {
    const { data } = await supabase.from("sales").select(SALE_COLUMNS).eq("id", saleId);
    return await buildLines(data ?? []);
  } catch (err) {
    console.error("[getHonorariosForSale] failed:", err);
    return [];
  }
}

/** Done services (since tracking started) where someone's honorários invoice is missing. */
export async function getMissingHonorarios(): Promise<HonorariosLine[]> {
  try {
    const rows: SaleRow[] = [];
    const PAGE = 500;
    for (let from = 0; ; from += PAGE) {
      const { data } = await supabase.from("sales")
        .select(SALE_COLUMNS)
        .gte("date", HONORARIOS_TRACKING_START)
        .lt("date", todayIso())
        .order("date", { ascending: false })
        .range(from, from + PAGE - 1);
      rows.push(...(data ?? []));
      if (!data || data.length < PAGE) break;
    }
    // Older services still count when a honorário was logged for them and its
    // invoice hasn't arrived.
    const { data: open } = await supabase.from("transactions")
      .select("sale_id, metodo_pagamento, id_fatura, fatura_url, sales!transactions_sale_id_fkey(date)")
      .eq("transferencia_feita", false)
      .not("sale_id", "is", null)
      .or("status.is.null,status.neq.Archived");
    const known = new Set(rows.map((r) => r.id as string));
    const olderIds = [...new Set((open ?? [])
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .filter((t: any) => isMemberFeeMethod(t.metodo_pagamento) && !t.id_fatura && !t.fatura_url
        && t.sales?.date && String(t.sales.date) < HONORARIOS_TRACKING_START)
      .map((t) => t.sale_id as string))].filter((id) => !known.has(id));
    if (olderIds.length) {
      const { data } = await supabase.from("sales").select(SALE_COLUMNS).in("id", olderIds);
      rows.push(...(data ?? []));
    }
    const lines = await buildLines(rows);
    return lines.filter((l) => l.status === "missing" && !l.untracked);
  } catch (err) {
    console.error("[getMissingHonorarios] failed:", err);
    return [];
  }
}

export async function countMissingHonorarios(): Promise<number> {
  return (await getMissingHonorarios()).length;
}

export type DespesaLine = PayTx & { saleRef: string };

export type MemberPayments = {
  /** Upcoming services with the rate the member will be paid. */
  upcoming: HonorariosLine[];
  /** Done services still without the member's honorários invoice. */
  toInvoice: HonorariosLine[];
  /** Honorários invoices added but not yet paid. */
  invoicedUnpaid: HonorariosLine[];
  /** Honorários already paid. */
  paidHonorarios: PayTx[];
  /** Out-of-pocket despesas not yet reimbursed. */
  despesasUnpaid: DespesaLine[];
  /** Out-of-pocket despesas already reimbursed. */
  despesasPaid: DespesaLine[];
  /** Honorários lines by service — used for rate badges on service cards. */
  bySale: Record<string, HonorariosLine>;
};

async function getMemberSales(memberId: string): Promise<SaleRow[]> {
  // Services they're on (any slot or as an extra member), plus any service with
  // honorários in their name.
  const [{ data: extra }, { data: fees }] = await Promise.all([
    supabase.from("sale_team_members").select("sale_id").eq("team_id", memberId),
    supabase.from("transactions").select("sale_id, metodo_pagamento")
      .or(`team_id.eq.${memberId},paid_by_team_id.eq.${memberId}`)
      .not("sale_id", "is", null),
  ]);
  const extraIds = [...new Set([
    ...(extra ?? []).map((r) => r.sale_id as string),
    ...(fees ?? []).filter((r) => isMemberFeeMethod(r.metodo_pagamento)).map((r) => r.sale_id as string),
  ])];
  const slots = SLOT_ROLES.map((r) => `${SLOT_COLUMN[r]}.eq.${memberId}`);
  if (extraIds.length) slots.push(`id.in.(${extraIds.join(",")})`);
  const { data } = await supabase.from("sales")
    .select(SALE_COLUMNS)
    .or(slots.join(","))
    .order("date", { ascending: false });
  return data ?? [];
}

/** A member's own pay: rates, honorários invoices and despesas reimbursements. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function getMemberPayments(memberId: string): Promise<MemberPayments> {
  const empty: MemberPayments = {
    upcoming: [], toInvoice: [], invoicedUnpaid: [], paidHonorarios: [], despesasUnpaid: [], despesasPaid: [], bySale: {},
  };
  // The id goes into PostgREST filter strings — only ever a team uuid.
  if (!memberId || !UUID_RE.test(memberId)) return empty;
  try {
    const sales = await getMemberSales(memberId);
    const lines = await buildLines(sales, memberId);
    const refBySale = new Map(sales.map((s) => [s.id as string, (s.notion_id as string) ?? ""]));

    // Despesas they paid themselves: logged by them (paid_by_team_id), or older
    // ones resolved through the sale's slot for the "Pelo …" role.
    const peloMethods = Object.keys(TEAM_PAYMENT_METHOD_ROLE);
    const saleIds = sales.map((s) => s.id as string);
    const despesaRows: TxRow[] = [];
    const { data: own } = await supabase.from("transactions")
      .select(TX_COLUMNS)
      .eq("paid_by_team_id", memberId)
      .in("metodo_pagamento", peloMethods)
      .or("status.is.null,status.neq.Archived");
    despesaRows.push(...(own ?? []));
    for (let i = 0; i < saleIds.length; i += 200) {
      const { data } = await supabase.from("transactions")
        .select(TX_COLUMNS)
        .in("sale_id", saleIds.slice(i, i + 200))
        .is("paid_by_team_id", null)
        .in("metodo_pagamento", peloMethods)
        .or("status.is.null,status.neq.Archived");
      const saleById = new Map(sales.map((s) => [s.id as string, s]));
      despesaRows.push(...(data ?? []).filter((r: TxRow) => {
        const sale = saleById.get(r.sale_id);
        const role = TEAM_PAYMENT_METHOD_ROLE[r.metodo_pagamento];
        return !!sale && !!role && sale[SLOT_COLUMN[role]] === memberId;
      }));
    }
    const seen = new Set<string>();
    const despesas: DespesaLine[] = [];
    for (const r of despesaRows) {
      if (seen.has(r.id)) continue;
      seen.add(r.id);
      despesas.push({ ...mapPayTx(r), saleRef: refBySale.get(r.sale_id) ?? "" });
    }
    despesas.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));

    const paidHonorarios = lines
      .flatMap((l) => l.invoices.filter((t) => t.paid).map((t) => ({ ...t, label: l.saleRef || t.label })))
      .sort((a, b) => (b.paidDate ?? b.date ?? "").localeCompare(a.paidDate ?? a.date ?? ""));

    return {
      upcoming: lines.filter((l) => l.status === "upcoming").sort((a, b) => (a.date ?? "").localeCompare(b.date ?? "")),
      toInvoice: lines.filter((l) => l.status === "missing" && !l.untracked),
      invoicedUnpaid: lines.filter((l) => l.status === "invoiced"),
      paidHonorarios,
      despesasUnpaid: despesas.filter((d) => !d.paid),
      despesasPaid: despesas.filter((d) => d.paid),
      bySale: Object.fromEntries(lines.map((l) => [l.saleId, l])),
    };
  } catch (err) {
    console.error("[getMemberPayments] failed:", err);
    return empty;
  }
}

export type AgreedRateInput = { teamId: string; role: TeamSlotRole; amount: number | null };

/** Replaces a service's agreed rates — the team editor always sends the full list.
 *  A null amount means "no agreed value" (the default rate applies). */
export async function saveSaleTeamRates(saleId: string, rates: AgreedRateInput[]): Promise<void> {
  const unique = new Map<string, { sale_id: string; team_id: string; role: TeamSlotRole; amount: number }>();
  for (const r of rates) {
    if (!r.teamId || r.amount == null || !Number.isFinite(r.amount) || r.amount < 0) continue;
    unique.set(`${r.teamId}|${r.role}`, { sale_id: saleId, team_id: r.teamId, role: r.role, amount: r.amount });
  }
  const { error: delError } = await supabase.from("sale_team_rates").delete().eq("sale_id", saleId);
  if (delError) throw new Error(`Valores da equipa não guardados (${delError.message}) — falta aplicar a migração sale_team_rates?`);
  const rows = Array.from(unique.values());
  if (rows.length) {
    const { error } = await supabase.from("sale_team_rates").insert(rows);
    if (error) throw new Error(`Valores da equipa não guardados: ${error.message}`);
  }
}
