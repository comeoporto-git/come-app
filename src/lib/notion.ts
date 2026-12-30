/**
 * Data access layer — Supabase implementation.
 * Exports are identical to the previous Notion-based version so every
 * import throughout the app continues to work without changes.
 */

import { createClient } from "@supabase/supabase-js";
import { assertBlobFileUrl } from "@/lib/fileUrl";
import { parseDespesaCategorias, type DespesaCategorias } from "@/lib/despesaCategorias";
import { unstable_cache } from "next/cache";
import { getMissingStaffRoles } from "@/lib/tourTeam";
import {
  COST_COLUMNS,
  TIER_COLUMNS,
  mapCost,
  mapTeamPayment,
  mapTier,
  quote,
  TEAM_PAYMENT_COLUMNS,
  tierLabel,
  type PriceTier,
  type PriceTierRow,
  type ServiceCost,
  type ServiceCostRow,
  type TeamPayment,
  type TeamPaymentRow,
  type TransportOption,
  type Children,
} from "@/lib/pricing";
import {
  PARTNERS, PARTNER_SPLIT_DATE, PARTNER_PAYMENT_METHODS, partnerPaymentByMethod,
  FEE_PAYMENT_METHODS, isMemberFeeMethod,
  REGISTRATION_TICKET_TYPES, REGISTRATION_PAYMENT_STATUSES, REGISTRATION_INVOICE_STATUSES,
  PRIVILEGED_TASK_ROLES, TASK_PARTNER_OPTIONS,
} from "@/lib/constants";

export const supabase = createClient(
  process.env.SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

// ── Types ─────────────────────────────────────────────────────────────────────

export type TeamMember = {
  id: string;
  name: string;
  email: string;
  phone: string;
  nif: string;
  iban: string;
  role: "Admin" | "Guide" | "Super Guide" | "Accountant" | "Chef" | "Driver" | "Logistics" | "Decorador";
  /** A company booked in a role (e.g. a transport company as Driver): sends normal
   *  invoices, never honorários, so it has no per-service pay. */
  isCompany: boolean;
};

export type Tour = {
  id: string;
  saleId: string;
  service: string;
  serviceName: string;
  serviceType: string;
  type: string;
  date: string | null;
  /** Data do Pedido: day the request was received (earliest linked email). */
  requestDate: string | null;
  client: string;
  clientName: string;
  numGuests: number;
  names: string;
  phoneNumber: string;
  notes: string;
  meetingPoint: string;
  dietaryRestrictions: string;
  mobilityRestrictions: string;
  /** Only shown to Admin / Super Guide. */
  emergencyContact: string;
  status: string;
  guideId: string | null;
  guideName: string;
  chefId: string | null;
  chefName: string;
  driverId: string | null;
  driverName: string;
  logisticsId: string | null;
  logisticsName: string;
  decoradorId: string | null;
  decoradorName: string;
  /** Extra people beyond the one primary slot per role (e.g. a second chef). */
  extraTeam: ExtraTeamMember[];
  teamId: string | null;
  expensesClosed: boolean;
  serviceEquipa: string[];
  threadIds: string[];
  startTime: string | null;
  endTime: string | null;
  expectedRevenue?: number;
  /** Transport add-on vehicle (Carro / Van / Mini Bus), if booked. */
  transportVehicle: string | null;
  /** How many of numGuests are children, by age band (they pay 75% / 50% / free). */
  children: Children;
};

export type TeamSlotRole = "Guide" | "Chef" | "Driver" | "Logistics" | "Decorador";

export type ExtraTeamMember = { teamId: string; name: string; role: TeamSlotRole };

export type TourWithMissingStaff = Tour & { missingRoles: string[] };

export type FinalisedSale = Tour & {
  /** Price per person excl. VAT for the sale's year and tier. */
  pricePerPax: number;
  /** Tier the group falls in, e.g. "4-6". */
  priceTierLabel: string;
  /** People charged (at least the tier's minimum, e.g. Capucine 1-2 = 2). */
  chargedPax: number;
  /** pricePerPax × chargedPax, excl. VAT. */
  serviceTotal: number;
  /** Transport add-on, excl. VAT. */
  transportTotal: number;
};

export type { Children };

export type Transaction = {
  id: string;
  supplier: string;
  fornecedorId: string | null;
  date: string | null;
  invoiceId: string;
  taxFree: number;
  iva6: number;
  iva13: number;
  iva23: number;
  /** IVA cobrado por outro país (ex.: Espanha). Não é dedutível em Portugal, fica fora de iva6/13/23. */
  ivaForeign?: number;
  /** Taxa do IVA estrangeiro em % (ex.: 10); null quando a fatura tem várias taxas. */
  ivaForeignRate?: number | null;
  /** País do IVA estrangeiro, ISO de 2 letras (ex.: "ES"); null = Portugal. */
  ivaCountry?: string | null;
  totalCost: number;
  whoPaid: string;
  paymentMethod: string;
  status: string;
  accountantVerified: boolean;
  tourId: string | null;
  tourName?: string;
  bankReference: string;
  invoiceImageUrl?: string;
  precisaDeFatura?: "Sim" | "Não" | "Sim tratado" | "AI Scan Falhou" | "";
  transferenciaFeita?: boolean;
  comprovantivoUrl?: string;
  transferDate?: string;
  paidByName?: string;
  payeeIban?: string;
  contaPagamento?: string;
  txType?: "Earning" | "Expense";
  socioPessoal?: string | null;
  socioTransferenciaFeita?: boolean;
  /** Team member who paid a "Pelo …" expense or issued a "… Fee" invoice — set when they log it themselves. */
  paidByTeamId?: string | null;
  /** Membro da equipa que registou a transação — definido sempre no servidor a partir da sessão. */
  createdByTeamId?: string | null;
  /** Membro da equipa a quem a transação pertence (team_id) — p.ex. o destinatário de Honorários. */
  memberTeamId?: string | null;
  /** Set when this is one part of an invoice split across several services. */
  splitGroupId?: string | null;
  /** Bank matching only: this row stands for a whole split invoice of N parts (totalCost = invoice total). */
  splitPartCount?: number;
  /** Divisão da despesa por categoria de gasto (lida da fatura); null = usa a categoria do fornecedor. */
  despesaCategorias?: DespesaCategorias | null;
};

export type Fornecedor = {
  id: string;
  name: string;
  email?: string | null;
  contact?: string | null;
  iban?: string | null;
  contribuinte?: string | null;
  categoria?: string | null;
};

// ── Row mappers ───────────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapTeamRow(row: any): TeamMember {
  return {
    id:    row.id,
    name:  row.name    ?? "",
    email: row.email   ?? "",
    phone: row.contact ?? "",
    nif:   row.numero_contribuinte ?? "",
    iban:  row.iban    ?? "",
    role:  (row.role ?? "Guide") as TeamMember["role"],
    isCompany: row.is_company === true,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapSaleRow(row: any): Tour {
  return {
    id:            row.id,
    saleId:        row.notion_id    ?? "",
    service:       row.service_id   ?? "",
    serviceName:   row.services?.name ?? "",
    serviceType:   row.services?.type ?? "",
    type:          row.type          ?? "",
    date:          row.date ? String(row.date).split("T")[0] : null,
    requestDate:   row.request_date ? String(row.request_date).split("T")[0] : null,
    client:        row.client_id     ?? "",
    clientName:    row.clients?.name ?? "",
    numGuests:     row.number_of_guests ?? 0,
    names:         row.names         ?? "",
    phoneNumber:   row.phone_number  ?? "",
    notes:         row.notes         ?? "",
    meetingPoint:  row.meeting_point ?? "",
    dietaryRestrictions:  row.dietary_restrictions  ?? "",
    mobilityRestrictions: row.mobility_restrictions ?? "",
    emergencyContact:     row.emergency_contact     ?? "",
    status:        row.status        ?? "",
    guideId:       row.guide_id      ?? null,
    guideName:     row.guide?.name   ?? "",
    chefId:        row.chef_id       ?? null,
    chefName:      row.chef?.name    ?? "",
    driverId:      row.driver_id     ?? null,
    driverName:    row.driver?.name  ?? "",
    logisticsId:   row.logistics_id  ?? null,
    logisticsName: row.logistics?.name ?? "",
    decoradorId:   row.decorador_id  ?? null,
    decoradorName: row.decorador?.name ?? "",
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    extraTeam: ((row.sale_team_members ?? []) as any[])
      .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
      .map((m) => ({ teamId: m.team_id, name: m.member?.name ?? "", role: m.role as TeamSlotRole })),
    teamId:        row.guide_id      ?? null,
    expensesClosed: row.expenses_closed === "Closed",
    serviceEquipa: row.services?.equipa ?? [],
    threadIds: row.thread_ids
      ? String(row.thread_ids).split(",").map((s: string) => s.trim()).filter(Boolean)
      : [],
    startTime: row.start_time ? String(row.start_time).slice(0, 5) : null,
    endTime:   row.end_time   ? String(row.end_time).slice(0, 5)   : null,
    transportVehicle: row.transport_vehicle ?? null,
    children: {
      children1018: row.children_10_18 ?? 0,
      children39:   row.children_3_9   ?? 0,
      children02:   row.children_0_2   ?? 0,
    },
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapTransactionRow(row: any): Transaction {
  return {
    id:                 row.id,
    supplier:           row.notion_id     ?? "",
    fornecedorId:       row.fornecedor_id ?? null,
    date:               row.data ? String(row.data).split("T")[0] : null,
    invoiceId:          row.id_fatura     ?? "",
    taxFree:            row.valor_sem_iva ?? 0,
    iva6:               row.iva_6         ?? 0,
    iva13:              row.iva_13        ?? 0,
    iva23:              row.iva_23        ?? 0,
    ivaForeign:         Number(row.iva_estrangeiro ?? 0),
    ivaForeignRate:     row.iva_estrangeiro_taxa != null ? Number(row.iva_estrangeiro_taxa) : null,
    ivaCountry:         row.iva_pais      ?? null,
    totalCost:          row.valor         ?? 0,
    whoPaid:            row.pago_por      ?? "",
    paymentMethod:      row.metodo_pagamento ?? "",
    status:             row.status        ?? "",
    accountantVerified: row.validado_contabilidade ?? false,
    tourId:             row.sale_id       ?? null,
    tourName:           row.sales?.notion_id ?? "",
    bankReference:      row.id_banco      ?? "",
    invoiceImageUrl:    row.fatura_url    ?? undefined,
    precisaDeFatura:    (row.precisa_fatura ?? "") as Transaction["precisaDeFatura"],
    transferenciaFeita: row.transferencia_feita ?? false,
    comprovantivoUrl:   row.comprovativo_url    ?? undefined,
    transferDate:       row.data_transferencia ? String(row.data_transferencia).split("T")[0] : undefined,
    contaPagamento:     row.conta_pagamento     ?? undefined,
    txType:             (row.type as "Earning" | "Expense" | undefined) ?? undefined,
    socioPessoal:            row.socio_pessoal ?? null,
    socioTransferenciaFeita: row.socio_transferencia_feita ?? false,
    paidByTeamId:            row.paid_by_team_id ?? null,
    createdByTeamId:         row.created_by_team_id ?? null,
    memberTeamId:            row.team_id ?? null,
    splitGroupId:            row.split_group_id ?? null,
    despesaCategorias:       parseDespesaCategorias(row.despesa_categorias),
  };
}

// Reusable SELECT fragments
const SALE_SELECT = `
  *,
  clients(name),
  services(name, type, equipa),
  guide:team!sales_guide_id_fkey(name),
  chef:team!sales_chef_id_fkey(name),
  driver:team!sales_driver_id_fkey(name),
  logistics:team!sales_logistics_id_fkey(name),
  decorador:team!sales_decorador_id_fkey(name),
  sale_team_members(team_id, role, created_at, member:team(name))
`.trim();

const TX_SELECT = `*, type, sales!transactions_sale_id_fkey(notion_id, guide_id, chef_id, driver_id)`;

// ── Helpers ───────────────────────────────────────────────────────────────────

function today0(): string {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.toISOString().split("T")[0];
}

function in30Days(): string {
  return new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().split("T")[0];
}

// ── Team ──────────────────────────────────────────────────────────────────────

export const getTeamMembers = unstable_cache(
  async (): Promise<TeamMember[]> => {
    try {
      const { data } = await supabase.from("team").select("*").order("name");
      return (data ?? []).map(mapTeamRow).filter((m) => m.name);
    } catch { return []; }
  },
  ["team-members"],
  { revalidate: 300, tags: ["team-members"] },
);

// Honorários store the member by name (notion_id); this resolves it to their team id.
export async function findTeamMemberIdByName(name: string): Promise<string | null> {
  const key = name.trim().toLowerCase();
  if (!key) return null;
  const members = await getTeamMembers();
  return members.find((m) => m.name.trim().toLowerCase() === key)?.id ?? null;
}

export const getTeamMemberByEmail = unstable_cache(
  async (email: string): Promise<TeamMember | null> => {
    const { data } = await supabase.from("team").select("*").eq("email", email).maybeSingle();
    return data ? mapTeamRow(data) : null;
  },
  ["team-member-by-email"],
  { revalidate: 300, tags: ["team-members"] },
);

export async function getTeamMemberById(id: string): Promise<TeamMember | null> {
  try {
    const { data } = await supabase.from("team").select("*").eq("id", id).maybeSingle();
    return data ? mapTeamRow(data) : null;
  } catch { return null; }
}

export async function updateTeamMemberProfile(
  memberId: string,
  data: { name: string; phone: string; nif: string; iban: string },
): Promise<void> {
  await supabase.from("team").update({
    name:                data.name         || null,
    contact:             data.phone        || null,
    numero_contribuinte: data.nif          || null,
    iban:                data.iban         || null,
  }).eq("id", memberId);
}

export async function setTeamMemberCompany(memberId: string, isCompany: boolean): Promise<void> {
  const { error } = await supabase.from("team").update({ is_company: isCompany }).eq("id", memberId);
  if (error) throw new Error(`setTeamMemberCompany: ${error.message}`);
}

export async function updateTeamMemberRole(
  memberId: string,
  role: TeamMember["role"],
): Promise<void> {
  await supabase.from("team").update({ role }).eq("id", memberId);
}

export async function adminUpdateTeamMemberContact(
  memberId: string,
  data: { name: string; email: string; phone: string; iban: string },
): Promise<void> {
  await supabase.from("team").update({
    name:    data.name,
    email:   data.email || null,
    contact: data.phone || null,
    iban:    data.iban  || null,
  }).eq("id", memberId);
}

export async function createTeamMember(
  data: { name: string; email: string; phone: string; iban: string; role: TeamMember["role"] },
): Promise<void> {
  await supabase.from("team").insert({
    name:    data.name,
    email:   data.email  || null,
    contact: data.phone  || null,
    iban:    data.iban   || null,
    role:    data.role,
  });
}

// ── Services ──────────────────────────────────────────────────────────────────

export async function createService(data: {
  name: string;
  type?: string;
  equipa?: string[];
  processo?: string;
}): Promise<void> {
  const { error } = await supabase.from("services").insert({
    id:       crypto.randomUUID(),
    name:     data.name,
    type:     data.type           || null,
    equipa:   data.equipa?.length ? data.equipa : null,
    processo: data.processo       || null,
  });
  if (error) throw new Error(`createService: ${error.message}`);
}

export async function getServiceTypesList(): Promise<{ id: string; name: string; transportHours: number | null; availableUntil: number | null }[]> {
  const { data } = await supabase.from("services").select("id, name, transport_hours, available_until").order("name");
  return (data ?? []).map((r) => ({ id: r.id, name: r.name, transportHours: r.transport_hours ?? null, availableUntil: r.available_until ?? null }));
}

// ── Service catalog (product settings: pricing, steps, tasks, restaurants) ────

export type ServiceCatalogItem = {
  id: string;
  name: string;
  type: string;
  durationMinutes: number | null;
  /** Last year the service is offered; null = still offered. */
  availableUntil: number | null;
};

export async function getServiceCatalog(): Promise<ServiceCatalogItem[]> {
  const { data } = await supabase
    .from("services")
    .select("id, name, type, duration_minutes, available_until")
    .order("name");
  return (data ?? []).map((r) => ({
    id: r.id,
    name: r.name,
    type: r.type ?? "",
    durationMinutes: r.duration_minutes,
    availableUntil: r.available_until ?? null,
  }));
}

export type ServiceStep = { id: string; sortOrder: number; title: string; description: string };
export type ServiceTask = { id: string; sortOrder: number; name: string; description: string; role: string | null };

export type RestaurantHour = {
  dayOfWeek: number; // 0 = Sunday .. 6 = Saturday
  openTime: string | null;
  closeTime: string | null;
  openTime2: string | null;
  closeTime2: string | null;
  closed: boolean;
};

export type ServiceRestaurant = {
  id: string;
  name: string;
  address: string;
  phone: string;
  notes: string;
  googleUrl: string;
  serviceNotes: string;
  hours: RestaurantHour[];
};

export type ServicePriceYear = {
  id: string;
  year: number;
  pax_2_3: number | null;
  pax_4_6: number | null;
  pax_7_plus: number | null;
  valor_chef_2_3: number | null;
  valor_chef_4_6: number | null;
  valor_chef_7_10: number | null;
  valor_copa: number | null;
  valor_driver: number | null;
};

export type ServiceDetail = {
  id: string;
  name: string;
  type: string;
  description: string;
  durationMinutes: number | null;
  equipa: string[];
  processo: string;
  prices: ServicePriceYear[]; // sorted by year, descending — team payments per year
  /** Price per person by group size and year (excl. VAT). */
  tiers: PriceTier[];
  /** Estimated costs per year (incl. VAT). */
  costs: ServiceCost[];
  /** What each team member is paid per service, by year and group size. */
  teamPayments: TeamPayment[];
  /** Hours used to price the transport add-on, if the service offers it. */
  transportHours: number | null;
  /** Last year the service is offered; null = still offered. */
  availableUntil: number | null;
  steps: ServiceStep[];
  tasks: ServiceTask[];
  restaurants: ServiceRestaurant[];
};

type RestaurantHourRow = { day_of_week: number; open_time: string | null; close_time: string | null; open_time_2: string | null; close_time_2: string | null; closed: boolean };
type RestaurantRow = { id: string; name: string; address: string | null; phone: string | null; notes: string | null; google_url: string | null; restaurant_hours: RestaurantHourRow[] };

/** Lightweight fetch of just a service's steps — for showing on a booking's page. */
export async function getServiceSteps(serviceId: string): Promise<ServiceStep[]> {
  const { data } = await supabase
    .from("service_steps")
    .select("id, sort_order, title, description")
    .eq("service_id", serviceId)
    .order("sort_order");
  return (data ?? []).map((s) => ({ id: s.id, sortOrder: s.sort_order, title: s.title, description: s.description ?? "" }));
}

/** Lightweight fetch of just a service's suggested restaurants — for showing on a booking's page. */
export async function getServiceRestaurants(serviceId: string): Promise<ServiceRestaurant[]> {
  const { data: links } = await supabase
    .from("service_restaurants")
    .select("sort_order, notes, restaurants(id, name, address, phone, notes, google_url, restaurant_hours(day_of_week, open_time, close_time, open_time_2, close_time_2, closed))")
    .eq("service_id", serviceId)
    .order("sort_order");

  return ((links ?? []) as unknown as { sort_order: number; notes: string | null; restaurants: RestaurantRow | null }[])
    .filter((l) => l.restaurants)
    .map((l) => {
      const r = l.restaurants as RestaurantRow;
      return {
        id: r.id,
        name: r.name,
        address: r.address ?? "",
        phone: r.phone ?? "",
        notes: r.notes ?? "",
        googleUrl: r.google_url ?? "",
        serviceNotes: l.notes ?? "",
        hours: (r.restaurant_hours ?? [])
          .map((h) => ({ dayOfWeek: h.day_of_week, openTime: h.open_time, closeTime: h.close_time, openTime2: h.open_time_2, closeTime2: h.close_time_2, closed: h.closed }))
          .sort((a, b) => a.dayOfWeek - b.dayOfWeek),
      };
    });
}

export async function getServiceDetail(id: string): Promise<ServiceDetail | null> {
  const [{ data: service }, { data: prices }, { data: steps }, { data: tasks }, { data: links }, { data: tiers }, { data: costs }, { data: teamPayments }] = await Promise.all([
    supabase.from("services").select("*").eq("id", id).single(),
    supabase
      .from("service_prices")
      .select("id, year, pax_2_3, pax_4_6, pax_7_plus, valor_chef_2_3, valor_chef_4_6, valor_chef_7_10, valor_copa, valor_driver")
      .eq("service_id", id)
      .order("year", { ascending: false }),
    supabase.from("service_steps").select("id, sort_order, title, description").eq("service_id", id).order("sort_order"),
    supabase.from("service_tasks").select("id, sort_order, name, description, role").eq("service_id", id).order("sort_order"),
    supabase
      .from("service_restaurants")
      .select("sort_order, notes, restaurants(id, name, address, phone, notes, google_url, restaurant_hours(day_of_week, open_time, close_time, open_time_2, close_time_2, closed))")
      .eq("service_id", id)
      .order("sort_order"),
    supabase.from("service_price_tiers").select(TIER_COLUMNS).eq("service_id", id).order("year", { ascending: false }).order("min_pax"),
    supabase.from("service_costs").select(COST_COLUMNS).eq("service_id", id).order("year", { ascending: false }).order("sort_order"),
    supabase.from("service_team_payments").select(TEAM_PAYMENT_COLUMNS).eq("service_id", id).order("year", { ascending: false }).order("sort_order"),
  ]);
  if (!service) return null;

  return {
    id: service.id,
    name: service.name,
    type: service.type ?? "",
    description: service.description ?? "",
    durationMinutes: service.duration_minutes,
    equipa: service.equipa ?? [],
    processo: service.processo ?? "",
    prices: prices ?? [],
    tiers: ((tiers ?? []) as PriceTierRow[]).map(mapTier),
    costs: ((costs ?? []) as ServiceCostRow[]).map(mapCost),
    teamPayments: ((teamPayments ?? []) as TeamPaymentRow[]).map(mapTeamPayment),
    transportHours: service.transport_hours ?? null,
    availableUntil: service.available_until ?? null,
    steps: (steps ?? []).map((s) => ({ id: s.id, sortOrder: s.sort_order, title: s.title, description: s.description ?? "" })),
    tasks: (tasks ?? []).map((t) => ({ id: t.id, sortOrder: t.sort_order, name: t.name, description: t.description ?? "", role: t.role })),
    restaurants: ((links ?? []) as unknown as { sort_order: number; notes: string | null; restaurants: RestaurantRow | null }[])
      .filter((l) => l.restaurants)
      .map((l) => {
        const r = l.restaurants as RestaurantRow;
        return {
          id: r.id,
          name: r.name,
          address: r.address ?? "",
          phone: r.phone ?? "",
          notes: r.notes ?? "",
          googleUrl: r.google_url ?? "",
          serviceNotes: l.notes ?? "",
          hours: (r.restaurant_hours ?? [])
            .map((h) => ({ dayOfWeek: h.day_of_week, openTime: h.open_time, closeTime: h.close_time, openTime2: h.open_time_2, closeTime2: h.close_time_2, closed: h.closed }))
            .sort((a, b) => a.dayOfWeek - b.dayOfWeek),
        };
      }),
  };
}

// ── Sale tasks (operational checklist for a specific booking) ─────────────────
//
// The same functions also serve the general tasks — tasks for the partners
// (António, Manel, Bernardo) that aren't tied to any booking — when called
// with saleId = null.

export type SaleTask = {
  id: string;
  name: string;
  description: string;
  status: string | null;
  priority: string | null;
  categoria: string[];
  dueDate: string | null;
  fileUrl: string | null;
  role: string | null;
  teamMemberId: string | null;
  teamMemberName: string | null;
  /** Set on subtasks: the id of the task they belong to (one level deep). */
  parentId: string | null;
};

const TASK_STATUS_OPTIONS = ["To do", "Done"] as const;

const TASK_COLUMNS = "id, sale_id, name, task_description, status, priority, categoria, due_date, file_url, role, team_member_id, parent_task_id, team(name)";
type TaskRow = {
  id: string; name: string; task_description: string | null; status: string | null; priority: string | null;
  categoria: string[] | null; due_date: string | null; file_url: string | null; role: string | null;
  team_member_id: string | null; parent_task_id: string | null; team: { name: string } | null;
};

function mapTaskRow(t: TaskRow): SaleTask {
  return {
    id: t.id,
    name: t.name,
    description: t.task_description ?? "",
    // Only two states: anything not done (incl. the old "In Progress") is to do.
    status: t.status === "Done" ? "Done" : "To do",
    priority: t.priority,
    categoria: t.categoria ?? [],
    dueDate: t.due_date,
    fileUrl: t.file_url,
    role: t.role,
    teamMemberId: t.team_member_id,
    teamMemberName: t.team?.name ?? null,
    parentId: t.parent_task_id,
  };
}

const TASK_SCOPE_COLUMNS = "sale_id, sales_pipeline_id, transaction_id, social_media_id, role, parent_task_id";
type TaskScopeRow = {
  sale_id: string | null; sales_pipeline_id: string | null; transaction_id: string | null;
  social_media_id: string | null; role: string | null; parent_task_id: string | null;
};

/**
 * Whether a task is one of the booking's tasks or — saleId null — a general
 * task: assigned to a partner and linked to nothing (no sale, pipeline deal,
 * transaction or social post). Older role-less tasks are neither.
 */
function taskInScope(row: TaskScopeRow, saleId: string | null): boolean {
  if (saleId) return row.sale_id === saleId;
  return row.sale_id === null && row.sales_pipeline_id === null && row.transaction_id === null
    && row.social_media_id === null && (TASK_PARTNER_OPTIONS as readonly string[]).includes(row.role ?? "");
}

async function getScopedTask(taskId: string, saleId: string | null): Promise<TaskScopeRow | null> {
  const { data } = await supabase.from("tasks").select(TASK_SCOPE_COLUMNS).eq("id", taskId).maybeSingle();
  const row = data as TaskScopeRow | null;
  return row && taskInScope(row, saleId) ? row : null;
}

/** General tasks must stay assigned to a partner, or they'd drop off the page. */
function assertGeneralTaskRole(saleId: string | null, role: string | null, fn: string) {
  if (!saleId && !(TASK_PARTNER_OPTIONS as readonly string[]).includes(role ?? "")) {
    throw new Error(`${fn}: general tasks must be assigned to António, Manel or Bernardo`);
  }
}

/**
 * Tasks for a booking. Only tasks created through the role-assignment
 * feature (role IS NOT NULL) are shown — this excludes the older freeform
 * tasks (e.g. "Definir Chef", "Adicionar Despesas") that predate it and
 * were never meant to show up here. Admin/Super Guide see everything;
 * every other role sees everything except tasks assigned to the Admin or
 * Super Guide role. Subtasks come back in the same flat list (with
 * `parentId` set) and are hidden whenever their parent is.
 */
export async function getTasksForSale(saleId: string | null, viewerRole: string): Promise<SaleTask[]> {
  const base = supabase.from("tasks").select(TASK_COLUMNS);
  const scoped = saleId
    ? base.eq("sale_id", saleId).not("role", "is", null)
    : base.is("sale_id", null).is("sales_pipeline_id", null).is("transaction_id", null).is("social_media_id", null)
        .in("role", [...TASK_PARTNER_OPTIONS]);
  const { data } = await scoped
    .order("sort_order", { ascending: true, nullsFirst: false })
    .order("due_date", { ascending: true, nullsFirst: false })
    .order("created_at", { ascending: true });

  const rows = (data ?? []) as unknown as TaskRow[];

  const canSeePrivileged = viewerRole === "Admin" || viewerRole === "Super Guide";
  const visible = rows.filter((t) => canSeePrivileged || !PRIVILEGED_TASK_ROLES.includes(t.role ?? ""));
  const visibleParentIds = new Set(visible.filter((t) => !t.parent_task_id).map((t) => t.id));

  return visible
    .filter((t) => !t.parent_task_id || visibleParentIds.has(t.parent_task_id))
    .map(mapTaskRow);
}

export type PartnerServiceTasks = {
  saleId: string;
  /** The booking's display name, as on the service cards. */
  label: string;
  serviceName: string;
  date: string | null;
  /** The booking's partner-assigned tasks and their subtasks. */
  tasks: SaleTask[];
};

/**
 * Booking tasks assigned to a partner that are still open, grouped by
 * booking in date order (cancelled bookings skipped) — for showing on
 * /admin/tarefas next to the general tasks. Each group carries the
 * booking's partner tasks (open or not) and their subtasks.
 */
export async function getPartnerServiceTasks(): Promise<PartnerServiceTasks[]> {
  const partners = [...TASK_PARTNER_OPTIONS];
  const { data: open } = await supabase
    .from("tasks")
    .select("sale_id")
    .in("role", partners)
    .not("sale_id", "is", null)
    .is("parent_task_id", null)
    .or("status.is.null,status.neq.Done");
  const saleIds = [...new Set(((open ?? []) as { sale_id: string }[]).map((t) => t.sale_id))];
  if (!saleIds.length) return [];

  const [{ data: sales }, { data: taskRows }] = await Promise.all([
    supabase.from("sales").select(SALE_SELECT).in("id", saleIds),
    supabase.from("tasks").select(TASK_COLUMNS).in("sale_id", saleIds)
      .order("sort_order", { ascending: true, nullsFirst: false })
      .order("due_date", { ascending: true, nullsFirst: false })
      .order("created_at", { ascending: true }),
  ]);
  const rows = (taskRows ?? []) as unknown as (TaskRow & { sale_id: string })[];
  const partnerTaskIds = new Set(rows.filter((t) => !t.parent_task_id && partners.includes(t.role as typeof partners[number])).map((t) => t.id));

  return (sales ?? [])
    .map(mapSaleRow)
    .filter((tour) => tour.status !== "Cancelled")
    .sort((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999"))
    .map((tour) => ({
      saleId: tour.id,
      label: tour.saleId,
      serviceName: tour.serviceName,
      date: tour.date,
      tasks: rows
        .filter((t) => t.sale_id === tour.id && partnerTaskIds.has(t.parent_task_id ?? t.id))
        .map(mapTaskRow),
    }));
}

export type TaskCount = { done: number; total: number };

/** Bulk done/total task counts per sale — for showing a "2/6" badge on a list of service cards without fetching full task details. Subtasks aren't counted. */
export async function getTaskCountsForSales(saleIds: string[], viewerRole: string): Promise<Record<string, TaskCount>> {
  const counts: Record<string, TaskCount> = {};
  if (!saleIds.length) return counts;

  const canSeePrivileged = viewerRole === "Admin" || viewerRole === "Super Guide";
  const CHUNK = 150;
  try {
    for (let i = 0; i < saleIds.length; i += CHUNK) {
      const chunk = saleIds.slice(i, i + CHUNK);
      const { data } = await supabase
        .from("tasks")
        .select("sale_id, status, role")
        .in("sale_id", chunk)
        .not("role", "is", null)
        .is("parent_task_id", null);

      for (const row of (data ?? []) as { sale_id: string; status: string | null; role: string | null }[]) {
        if (!canSeePrivileged && PRIVILEGED_TASK_ROLES.includes(row.role ?? "")) continue;
        const c = counts[row.sale_id] ?? { done: 0, total: 0 };
        c.total += 1;
        if (row.status === "Done") c.done += 1;
        counts[row.sale_id] = c;
      }
    }
    return counts;
  } catch { return counts; }
}

export async function updateTaskStatus(saleId: string | null, taskId: string, status: string, viewerRole: string): Promise<void> {
  if (!TASK_STATUS_OPTIONS.includes(status as typeof TASK_STATUS_OPTIONS[number])) {
    throw new Error(`updateTaskStatus: invalid status "${status}"`);
  }
  const task = await getScopedTask(taskId, saleId);
  if (!task) throw new Error("updateTaskStatus: task not found for this sale");
  const canSeePrivileged = viewerRole === "Admin" || viewerRole === "Super Guide";
  if (!canSeePrivileged && PRIVILEGED_TASK_ROLES.includes(task.role ?? "")) {
    throw new Error("updateTaskStatus: forbidden");
  }

  // A task marked done moves to the end of its group (the top-level tasks,
  // or its parent's subtasks): one below the group's current last task.
  let sortOrder: number | undefined;
  if (status === "Done") {
    const siblings = supabase.from("tasks").select("sort_order").not("sort_order", "is", null).neq("id", taskId);
    const { data: last } = await (
      task.parent_task_id ? siblings.eq("parent_task_id", task.parent_task_id)
      : saleId ? siblings.eq("sale_id", saleId).is("parent_task_id", null)
      : siblings.is("sale_id", null).in("role", [...TASK_PARTNER_OPTIONS]).is("parent_task_id", null)
    )
      .order("sort_order", { ascending: false })
      .limit(1)
      .maybeSingle();
    sortOrder = (last?.sort_order ?? -1) + 1;
  }

  const { error } = await supabase.from("tasks").update({ status, ...(sortOrder !== undefined && { sort_order: sortOrder }) }).eq("id", taskId);
  if (error) throw new Error(`updateTaskStatus: ${error.message}`);
}

export async function createSaleTask(saleId: string | null, data: {
  name: string;
  description: string;
  role: string | null;
  priority: string | null;
  dueDate: string | null;
  /** Creates a subtask of this task. */
  parentId?: string | null;
}): Promise<string> {
  assertGeneralTaskRole(saleId, data.role, "createSaleTask");
  const parentId = data.parentId || null;
  if (parentId) {
    const parent = await getScopedTask(parentId, saleId);
    if (!parent) throw new Error("createSaleTask: parent task not found for this sale");
    if (parent.parent_task_id) throw new Error("createSaleTask: subtasks can't have subtasks");
  }
  const id = crypto.randomUUID();
  // Subtasks are ordered within their parent and a new one goes last;
  // top-level tasks are ordered within the sale (general tasks: among each
  // other) and a new one goes first.
  const edgeQuery = supabase.from("tasks").select("sort_order");
  const { data: edge } = await (
    parentId ? edgeQuery.eq("parent_task_id", parentId)
    : saleId ? edgeQuery.eq("sale_id", saleId).is("parent_task_id", null)
    : edgeQuery.is("sale_id", null).in("role", [...TASK_PARTNER_OPTIONS]).is("parent_task_id", null)
  )
    .not("sort_order", "is", null)
    .order("sort_order", { ascending: !parentId })
    .limit(1)
    .maybeSingle();
  const sortOrder = parentId ? (edge?.sort_order ?? -1) + 1 : (edge?.sort_order ?? 1) - 1;
  const { error } = await supabase.from("tasks").insert({
    id,
    sale_id:          saleId,
    parent_task_id:   parentId,
    sort_order:       sortOrder,
    name:             data.name,
    task_description: data.description || null,
    role:             data.role || null,
    priority:         data.priority || null,
    due_date:         data.dueDate || null,
    status:           "To do",
  });
  if (error) throw new Error(`createSaleTask: ${error.message}`);
  return id;
}

export async function updateSaleTask(saleId: string | null, taskId: string, data: {
  name: string;
  description: string;
  role: string | null;
  priority: string | null;
  dueDate: string | null;
}): Promise<void> {
  assertGeneralTaskRole(saleId, data.role, "updateSaleTask");
  const task = await getScopedTask(taskId, saleId);
  if (!task) throw new Error("updateSaleTask: task not found for this sale");

  const { error } = await supabase.from("tasks").update({
    name:             data.name,
    task_description: data.description || null,
    role:             data.role || null,
    priority:         data.priority || null,
    due_date:         data.dueDate || null,
  }).eq("id", taskId);
  if (error) throw new Error(`updateSaleTask: ${error.message}`);
}

/** Deletes a task; its subtasks go with it (ON DELETE CASCADE). */
export async function deleteSaleTask(saleId: string | null, taskId: string): Promise<void> {
  if (!(await getScopedTask(taskId, saleId))) throw new Error("deleteSaleTask: task not found for this sale");
  const { error } = await supabase.from("tasks").delete().eq("id", taskId);
  if (error) throw new Error(`deleteSaleTask: ${error.message}`);
}

/**
 * Persists the order of one group of a booking's tasks: its top-level tasks,
 * or one task's subtasks. Every id must belong to the sale and share a parent.
 */
export async function reorderSaleTasks(saleId: string | null, orderedIds: string[]): Promise<void> {
  if (!orderedIds.length) return;
  const { data, error: readError } = await supabase.from("tasks").select(`id, ${TASK_SCOPE_COLUMNS}`).in("id", orderedIds);
  if (readError) throw new Error(`reorderSaleTasks: ${readError.message}`);
  const owned = ((data ?? []) as unknown as (TaskScopeRow & { id: string })[]).filter((t) => taskInScope(t, saleId));
  if (owned.length !== new Set(orderedIds).size) throw new Error("reorderSaleTasks: task not found for this sale");
  if (new Set(owned.map((t) => t.parent_task_id)).size > 1) throw new Error("reorderSaleTasks: tasks don't share a parent");

  const results = await Promise.all(
    orderedIds.map((id, index) => supabase.from("tasks").update({ sort_order: index }).eq("id", id)),
  );
  const failed = results.find((r) => r.error);
  if (failed?.error) throw new Error(`reorderSaleTasks: ${failed.error.message}`);
}

// ── Sale registrations (participants of an event service) ─────────────────────

export type SaleRegistration = {
  id: string;
  name: string;
  ticketType: typeof REGISTRATION_TICKET_TYPES[number];
  paymentStatus: typeof REGISTRATION_PAYMENT_STATUSES[number];
  paymentMethod: string;
  paymentDate: string | null;
  invoiceStatus: typeof REGISTRATION_INVOICE_STATUSES[number];
  dietaryRestrictions: string;
  email: string;
  phone: string;
  notes: string;
};

export type SaleRegistrationInput = Omit<SaleRegistration, "id">;

type SaleRegistrationRow = {
  id: string; name: string; ticket_type: string; payment_status: string; payment_method: string | null;
  payment_date: string | null; invoice_status: string; dietary_restrictions: string | null;
  email: string | null; phone: string | null; notes: string | null;
};

function registrationToRow(data: SaleRegistrationInput) {
  if (!REGISTRATION_TICKET_TYPES.includes(data.ticketType)) throw new Error(`Tipo inválido: "${data.ticketType}"`);
  if (!REGISTRATION_PAYMENT_STATUSES.includes(data.paymentStatus)) throw new Error(`Pagamento inválido: "${data.paymentStatus}"`);
  if (!REGISTRATION_INVOICE_STATUSES.includes(data.invoiceStatus)) throw new Error(`Fatura inválida: "${data.invoiceStatus}"`);
  return {
    name:                 data.name,
    ticket_type:          data.ticketType,
    payment_status:       data.paymentStatus,
    payment_method:       data.paymentMethod || null,
    payment_date:         data.paymentDate || null,
    invoice_status:       data.invoiceStatus,
    dietary_restrictions: data.dietaryRestrictions || null,
    email:                data.email || null,
    phone:                data.phone || null,
    notes:                data.notes || null,
  };
}

export async function getRegistrationsForSale(saleId: string): Promise<SaleRegistration[]> {
  const { data, error } = await supabase
    .from("sale_registrations")
    .select("id, name, ticket_type, payment_status, payment_method, payment_date, invoice_status, dietary_restrictions, email, phone, notes")
    .eq("sale_id", saleId)
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });
  if (error) throw new Error(`getRegistrationsForSale: ${error.message}`);

  return ((data ?? []) as SaleRegistrationRow[]).map((r) => ({
    id: r.id,
    name: r.name,
    ticketType: r.ticket_type as SaleRegistration["ticketType"],
    paymentStatus: r.payment_status as SaleRegistration["paymentStatus"],
    paymentMethod: r.payment_method ?? "",
    paymentDate: r.payment_date,
    invoiceStatus: r.invoice_status as SaleRegistration["invoiceStatus"],
    dietaryRestrictions: r.dietary_restrictions ?? "",
    email: r.email ?? "",
    phone: r.phone ?? "",
    notes: r.notes ?? "",
  }));
}

/** Appends registrations to the end of the sale's list, keeping the given order. Returns the new ids in the same order. */
export async function createSaleRegistrations(saleId: string, items: SaleRegistrationInput[]): Promise<string[]> {
  if (!items.length) return [];
  const { data: last } = await supabase
    .from("sale_registrations")
    .select("sort_order")
    .eq("sale_id", saleId)
    .order("sort_order", { ascending: false })
    .limit(1)
    .maybeSingle();
  const start = (last?.sort_order ?? -1) + 1;

  const rows = items.map((item, i) => ({
    id: crypto.randomUUID(),
    sale_id: saleId,
    sort_order: start + i,
    ...registrationToRow(item),
  }));
  const { error } = await supabase.from("sale_registrations").insert(rows);
  if (error) throw new Error(`createSaleRegistrations: ${error.message}`);
  return rows.map((r) => r.id);
}

export async function updateSaleRegistration(saleId: string, registrationId: string, data: SaleRegistrationInput): Promise<void> {
  const { data: updated, error } = await supabase
    .from("sale_registrations")
    .update(registrationToRow(data))
    .eq("id", registrationId)
    .eq("sale_id", saleId)
    .select("id");
  if (error) throw new Error(`updateSaleRegistration: ${error.message}`);
  if (!updated?.length) throw new Error("updateSaleRegistration: registration not found for this sale");
}

export async function deleteSaleRegistration(saleId: string, registrationId: string): Promise<void> {
  const { error } = await supabase.from("sale_registrations").delete().eq("id", registrationId).eq("sale_id", saleId);
  if (error) throw new Error(`deleteSaleRegistration: ${error.message}`);
}

export async function updateServiceCore(id: string, data: {
  name: string;
  type: string;
  description: string;
  durationMinutes: number | null;
  equipa: string[];
}): Promise<void> {
  const { error } = await supabase.from("services").update({
    name:             data.name,
    type:             data.type            || null,
    description:      data.description     || null,
    duration_minutes: data.durationMinutes,
    equipa:           data.equipa.length ? data.equipa : null,
  }).eq("id", id);
  if (error) throw new Error(`updateServiceCore: ${error.message}`);
}

export async function upsertServicePriceYear(serviceId: string, year: number, data: {
  pax_2_3?: number | null;
  pax_4_6?: number | null;
  pax_7_plus?: number | null;
  valor_chef_2_3: number | null;
  valor_chef_4_6: number | null;
  valor_chef_7_10: number | null;
  valor_copa: number | null;
  valor_driver: number | null;
}): Promise<void> {
  // Prices per person now live in service_price_tiers; this row keeps the team
  // payments. The old pax_* columns are only written when given.
  const { error } = await supabase.from("service_prices").upsert({
    service_id:      serviceId,
    year,
    ...(data.pax_2_3    !== undefined ? { pax_2_3:    data.pax_2_3 }    : {}),
    ...(data.pax_4_6    !== undefined ? { pax_4_6:    data.pax_4_6 }    : {}),
    ...(data.pax_7_plus !== undefined ? { pax_7_plus: data.pax_7_plus } : {}),
    valor_chef_2_3:  data.valor_chef_2_3,
    valor_chef_4_6:  data.valor_chef_4_6,
    valor_chef_7_10: data.valor_chef_7_10,
    valor_copa:      data.valor_copa,
    valor_driver:    data.valor_driver,
  }, { onConflict: "service_id,year" });
  if (error) throw new Error(`upsertServicePriceYear: ${error.message}`);
}

export async function deleteServicePriceYear(priceId: string): Promise<void> {
  const { error } = await supabase.from("service_prices").delete().eq("id", priceId);
  if (error) throw new Error(`deleteServicePriceYear: ${error.message}`);
}

export async function addServiceStep(serviceId: string, title: string, description: string): Promise<void> {
  const { count } = await supabase.from("service_steps").select("id", { count: "exact", head: true }).eq("service_id", serviceId);
  const { error } = await supabase.from("service_steps").insert({
    service_id: serviceId,
    sort_order: count ?? 0,
    title,
    description: description || null,
  });
  if (error) throw new Error(`addServiceStep: ${error.message}`);
}

export async function updateServiceStep(id: string, title: string, description: string): Promise<void> {
  const { error } = await supabase.from("service_steps").update({ title, description: description || null }).eq("id", id);
  if (error) throw new Error(`updateServiceStep: ${error.message}`);
}

export async function deleteServiceStep(id: string): Promise<void> {
  const { error } = await supabase.from("service_steps").delete().eq("id", id);
  if (error) throw new Error(`deleteServiceStep: ${error.message}`);
}

export async function reorderServiceSteps(orderedIds: string[]): Promise<void> {
  const results = await Promise.all(
    orderedIds.map((id, index) => supabase.from("service_steps").update({ sort_order: index }).eq("id", id)),
  );
  const failed = results.find((r) => r.error);
  if (failed?.error) throw new Error(`reorderServiceSteps: ${failed.error.message}`);
}

/** Adds a newly-created service task template to every upcoming, non-cancelled booking of that service. */
async function propagateServiceTaskToSales(serviceId: string, task: { name: string; description: string; role: string | null }): Promise<void> {
  const { data: sales } = await supabase
    .from("sales")
    .select("id")
    .eq("service_id", serviceId)
    .neq("status", "Cancelled")
    .gte("date", today0());
  if (!sales || sales.length === 0) return;

  const { error } = await supabase.from("tasks").insert(
    sales.map((s) => ({
      id:                crypto.randomUUID(),
      sale_id:           s.id,
      name:              task.name,
      task_description:  task.description || null,
      role:              task.role,
      status:            "To do",
    })),
  );
  if (error) throw new Error(`propagateServiceTaskToSales: ${error.message}`);
}

export async function addServiceTask(serviceId: string, name: string, description: string, role: string | null): Promise<void> {
  const { count } = await supabase.from("service_tasks").select("id", { count: "exact", head: true }).eq("service_id", serviceId);
  const { error } = await supabase.from("service_tasks").insert({
    service_id: serviceId,
    sort_order: count ?? 0,
    name,
    description: description || null,
    role: role || null,
  });
  if (error) throw new Error(`addServiceTask: ${error.message}`);

  await propagateServiceTaskToSales(serviceId, { name, description, role });
}

export async function updateServiceTask(id: string, name: string, description: string, role: string | null): Promise<void> {
  const { error } = await supabase.from("service_tasks").update({ name, description: description || null, role: role || null }).eq("id", id);
  if (error) throw new Error(`updateServiceTask: ${error.message}`);
}

export async function deleteServiceTask(id: string): Promise<void> {
  const { error } = await supabase.from("service_tasks").delete().eq("id", id);
  if (error) throw new Error(`deleteServiceTask: ${error.message}`);
}

export async function reorderServiceTasks(orderedIds: string[]): Promise<void> {
  const results = await Promise.all(
    orderedIds.map((id, index) => supabase.from("service_tasks").update({ sort_order: index }).eq("id", id)),
  );
  const failed = results.find((r) => r.error);
  if (failed?.error) throw new Error(`reorderServiceTasks: ${failed.error.message}`);
}

export async function getRestaurantsList(): Promise<{ id: string; name: string }[]> {
  const { data } = await supabase.from("restaurants").select("id, name").order("name");
  return data ?? [];
}

export type RestaurantHourInput = {
  dayOfWeek: number;
  openTime: string | null;
  closeTime: string | null;
  openTime2: string | null;
  closeTime2: string | null;
  closed: boolean;
};

export async function createRestaurant(data: {
  name: string;
  address: string;
  phone: string;
  notes: string;
  googleUrl?: string;
  hours: RestaurantHourInput[];
}): Promise<string> {
  const { data: row, error } = await supabase.from("restaurants").insert({
    name:       data.name,
    address:    data.address   || null,
    phone:      data.phone     || null,
    notes:      data.notes     || null,
    google_url: data.googleUrl || null,
  }).select("id").single();
  if (error) throw new Error(`createRestaurant: ${error.message}`);

  if (data.hours.length) {
    const { error: hoursError } = await supabase.from("restaurant_hours").insert(
      data.hours.map((h) => ({
        restaurant_id: row.id,
        day_of_week:   h.dayOfWeek,
        open_time:     h.closed ? null : h.openTime,
        close_time:    h.closed ? null : h.closeTime,
        open_time_2:   h.closed ? null : h.openTime2,
        close_time_2:  h.closed ? null : h.closeTime2,
        closed:        h.closed,
      })),
    );
    if (hoursError) throw new Error(`createRestaurant hours: ${hoursError.message}`);
  }
  return row.id;
}

export async function updateRestaurantHours(restaurantId: string, hours: RestaurantHourInput[]): Promise<void> {
  const { error } = await supabase.from("restaurant_hours").upsert(
    hours.map((h) => ({
      restaurant_id: restaurantId,
      day_of_week:   h.dayOfWeek,
      open_time:     h.closed ? null : h.openTime,
      close_time:    h.closed ? null : h.closeTime,
      open_time_2:   h.closed ? null : h.openTime2,
      close_time_2:  h.closed ? null : h.closeTime2,
      closed:        h.closed,
    })),
    { onConflict: "restaurant_id,day_of_week" },
  );
  if (error) throw new Error(`updateRestaurantHours: ${error.message}`);
}

export async function updateRestaurantDetails(
  restaurantId: string,
  data: { name: string; address: string; phone: string; notes: string; googleUrl: string },
): Promise<void> {
  const { error } = await supabase.from("restaurants").update({
    name:       data.name,
    address:    data.address   || null,
    phone:      data.phone     || null,
    notes:      data.notes     || null,
    google_url: data.googleUrl || null,
  }).eq("id", restaurantId);
  if (error) throw new Error(`updateRestaurantDetails: ${error.message}`);
}

export async function linkServiceRestaurant(serviceId: string, restaurantId: string, notes?: string): Promise<void> {
  const { count } = await supabase.from("service_restaurants").select("service_id", { count: "exact", head: true }).eq("service_id", serviceId);
  const { error } = await supabase.from("service_restaurants").insert({
    service_id:    serviceId,
    restaurant_id: restaurantId,
    sort_order:    count ?? 0,
    notes:         notes || null,
  });
  if (error) throw new Error(`linkServiceRestaurant: ${error.message}`);
}

export async function unlinkServiceRestaurant(serviceId: string, restaurantId: string): Promise<void> {
  const { error } = await supabase.from("service_restaurants")
    .delete().eq("service_id", serviceId).eq("restaurant_id", restaurantId);
  if (error) throw new Error(`unlinkServiceRestaurant: ${error.message}`);
}

export async function reorderServiceRestaurants(serviceId: string, orderedRestaurantIds: string[]): Promise<void> {
  const results = await Promise.all(
    orderedRestaurantIds.map((restaurantId, index) =>
      supabase.from("service_restaurants").update({ sort_order: index }).eq("service_id", serviceId).eq("restaurant_id", restaurantId),
    ),
  );
  const failed = results.find((r) => r.error);
  if (failed?.error) throw new Error(`reorderServiceRestaurants: ${failed.error.message}`);
}

export async function getClientsList(): Promise<{ id: string; name: string }[]> {
  const { data } = await supabase.from("clients").select("id, name").order("name");
  return (data ?? []).map((r) => ({ id: r.id, name: r.name }));
}

export async function createNewClient(name: string): Promise<string> {
  const { data, error } = await supabase.from("clients")
    .insert({ name: name.trim() })
    .select("id").single();
  if (error) throw new Error(`createNewClient: ${error.message}`);
  return data.id;
}

export async function createSale(data: {
  serviceId: string;
  date: string;
  status?: string;
  notionId?: string;
  clientId?: string;
  guideId?: string;
  chefId?: string;
  numGuests?: number | null;
  meetingPoint?: string;
  notes?: string;
  phoneNumber?: string;
  names?: string;
  startTime?: string;
  endTime?: string;
  /** Transport add-on vehicle; billed by the earning trigger. */
  transportVehicle?: string;
  /** Children among numGuests; billed by the earning trigger. */
  children?: Children;
}): Promise<void> {
  const saleId = crypto.randomUUID();
  const { error: saleError } = await supabase.from("sales").insert({
    id:               saleId,
    service_id:       data.serviceId,
    date:             data.date,
    status:           data.status       || "Pending",
    notion_id:        data.notionId     || null,
    client_id:        data.clientId     || null,
    guide_id:         data.guideId      || null,
    chef_id:          data.chefId       || null,
    number_of_guests: data.numGuests    ?? null,
    meeting_point:    data.meetingPoint || null,
    notes:            data.notes        || null,
    phone_number:     data.phoneNumber  || null,
    names:            data.names        || null,
    start_time:       data.startTime    || null,
    end_time:         data.endTime      || null,
    transport_vehicle: data.transportVehicle || null,
    children_10_18:   data.children?.children1018 ?? 0,
    children_3_9:     data.children?.children39   ?? 0,
    children_0_2:     data.children?.children02   ?? 0,
  });
  if (saleError) throw new Error(`createSale: ${saleError.message}`);
  // Default tasks are copied from the service's templates by the
  // trigger_sales_copy_service_tasks DB trigger, so every insert path
  // (including the Notion sync) gets them.
}

export async function deleteSale(id: string): Promise<void> {
  // A part of a split invoice gives its amount back to another part, so the
  // invoice still adds up on the services that remain.
  const { data: parts, error: partsError } = await supabase.from("transactions")
    .select("id").eq("sale_id", id).not("split_group_id", "is", null);
  if (!partsError) for (const p of parts ?? []) await removeSplitPart(p.id);

  // Delete transactions first (no cascade defined in schema)
  const { error: txError } = await supabase.from("transactions").delete().eq("sale_id", id);
  if (txError) throw new Error(`deleteSale transactions: ${txError.message}`);

  const { error } = await supabase.from("sales").delete().eq("id", id);
  if (error) throw new Error(`deleteSale: ${error.message}`);
}

// ── Tours (Sales table) ───────────────────────────────────────────────────────

export type IncompleteService = Tour & { missingFields: string[] };

/**
 * Labels for the sale fields that are still empty. The emergency contact is
 * only visible to Admin and Super Guide, so it is checked only when the
 * caller says the viewer may see it.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getSaleMissingFields(row: any, tour: Tour, includeEmergencyContact: boolean): string[] {
  const isBlank = (v: unknown) => !v || !String(v).trim();
  const missing: string[] = [];
  if (!tour.clientName)  missing.push("Cliente");
  if (!tour.numGuests)   missing.push("Nº Pax");
  if (!tour.names)       missing.push("Nomes");
  if (!tour.phoneNumber) missing.push("Contacto");
  if (!tour.notes)       missing.push("Notas");
  if (isBlank(row.dietary_restrictions))  missing.push("Alimentares");
  if (isBlank(row.mobility_restrictions)) missing.push("Mobilidade");
  if (includeEmergencyContact && isBlank(row.emergency_contact)) missing.push("Emergência");
  return missing;
}

export async function getServicesWithMissingInfo(
  { includeEmergencyContact = false }: { includeEmergencyContact?: boolean } = {},
): Promise<IncompleteService[]> {
  const { data } = await supabase.from("sales")
    .select(SALE_SELECT)
    .gte("date", today0())
    .lt("date", in30Days())
    .order("date");
  return (data ?? [])
    .map((row) => {
      const tour = mapSaleRow(row);
      return { ...tour, missingFields: getSaleMissingFields(row, tour, includeEmergencyContact) };
    })
    .filter((t) => t.status !== "Cancelled" && t.missingFields.length > 0);
}

export async function getPendingServices(): Promise<Tour[]> {
  try {
    const { data } = await supabase.from("sales")
      .select(SALE_SELECT)
      .gte("date", today0())
      .lt("date", in30Days())
      .eq("status", "Pending")
      .order("date");
    return (data ?? []).map(mapSaleRow);
  } catch { return []; }
}

export async function getServicesWithMissingStaff(): Promise<TourWithMissingStaff[]> {
  try {
    const { data } = await supabase.from("sales")
      .select(SALE_SELECT)
      .gte("date", today0())
      .lt("date", in30Days())
      .order("date");
    return (data ?? [])
      .map(mapSaleRow)
      .filter((t) => t.status !== "Cancelled")
      .filter((t) => t.serviceEquipa.length > 0)
      .map((t) => ({ ...t, missingRoles: getMissingStaffRoles(t) }))
      .filter((t) => t.missingRoles.length > 0);
  } catch { return []; }
}

// Sales where the member was added as an extra team member (sale_team_members).
async function getExtraSaleIdsForMember(memberId: string): Promise<string[]> {
  const { data } = await supabase.from("sale_team_members").select("sale_id").eq("team_id", memberId);
  return Array.from(new Set((data ?? []).map((r) => r.sale_id as string)));
}

function personSlotFilter(memberId: string, extraSaleIds: string[]): string {
  const slots = [`guide_id.eq.${memberId}`, `chef_id.eq.${memberId}`, `driver_id.eq.${memberId}`, `logistics_id.eq.${memberId}`, `decorador_id.eq.${memberId}`];
  if (extraSaleIds.length > 0) slots.push(`id.in.(${extraSaleIds.join(",")})`);
  return slots.join(",");
}

/** True when the member is on this sale in any role slot or as extra team — the
 *  same rule as getToursForPerson, which lists the services a team member sees. */
export async function isMemberOnSale(memberId: string | null | undefined, saleId: string | null | undefined): Promise<boolean> {
  // Both go into PostgREST filter strings: keep them to id characters.
  if (!memberId || !saleId || !/^[A-Za-z0-9-]+$/.test(memberId) || !/^[A-Za-z0-9-]+$/.test(saleId)) return false;
  const extraSaleIds = (await getExtraSaleIdsForMember(memberId)).filter((id) => /^[A-Za-z0-9-]+$/.test(id));
  const { data } = await supabase.from("sales").select("id").eq("id", saleId)
    .or(personSlotFilter(memberId, extraSaleIds)).maybeSingle();
  return !!data;
}

// Any tour where the person is assigned in ANY role slot (guide, chef, driver,
// logistics, decorador) — a team member's `role` field only picks their default dashboard
// view, it doesn't limit which slots they can be booked into on a given sale.
export async function getToursForPerson(email: string): Promise<Tour[]> {
  const member = await getTeamMemberByEmail(email);
  if (!member) return [];
  const extraSaleIds = await getExtraSaleIdsForMember(member.id);
  const { data } = await supabase.from("sales")
    .select(SALE_SELECT)
    .or(personSlotFilter(member.id, extraSaleIds))
    .gte("date", today0())
    .or("expenses_closed.is.null,expenses_closed.neq.Closed")
    .order("date");
  return (data ?? []).map(mapSaleRow);
}

export async function getPastToursForPerson(email: string): Promise<Tour[]> {
  const member = await getTeamMemberByEmail(email);
  if (!member) return [];
  const extraSaleIds = await getExtraSaleIdsForMember(member.id);
  const { data } = await supabase.from("sales")
    .select(SALE_SELECT)
    .or(personSlotFilter(member.id, extraSaleIds))
    .lt("date", today0())
    .order("date", { ascending: false })
    .limit(30);
  return (data ?? []).map(mapSaleRow);
}

export async function getAllUpcomingTours(): Promise<Tour[]> {
  const { data } = await supabase.from("sales")
    .select(SALE_SELECT)
    .gte("date", today0())
    .order("date");
  return (data ?? []).map(mapSaleRow);
}

export async function getAllPastTours(): Promise<Tour[]> {
  const { data } = await supabase.from("sales")
    .select(SALE_SELECT)
    .lt("date", today0())
    .order("date", { ascending: false });
  return (data ?? []).map(mapSaleRow);
}

export async function getTourById(id: string): Promise<Tour | null> {
  try {
    const { data } = await supabase.from("sales").select(SALE_SELECT).eq("id", id).maybeSingle();
    return data ? mapSaleRow(data) : null;
  } catch { return null; }
}

export async function closeTour(tourId: string): Promise<void> {
  await supabase.from("sales").update({ expenses_closed: "Closed" }).eq("id", tourId);
}

export async function updateSaleStatus(saleId: string, status: string): Promise<void> {
  await supabase.from("sales").update({ status }).eq("id", saleId);
}

export async function updateTourServiceInfo(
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
    /** Data do Pedido; "" clears it. */
    requestDate?: string | null;
    startTime?: string | null;
    endTime?: string | null;
    /** Transport add-on; the sales trigger adjusts the earning (IN-) for the change. */
    transportVehicle?: string | null;
    /** Children among numGuests; the sales trigger adjusts the earning for the change. */
    children?: Children;
  },
): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const updates: Record<string, any> = {
    number_of_guests: data.numGuests    ?? null,
    names:            data.names        || null,
    phone_number:     data.phoneNumber  || null,
    notes:            data.notes        || null,
    meeting_point:    data.meetingPoint || null,
  };
  if (data.dietaryRestrictions  !== undefined) updates.dietary_restrictions  = data.dietaryRestrictions.trim()  || null;
  if (data.mobilityRestrictions !== undefined) updates.mobility_restrictions = data.mobilityRestrictions.trim() || null;
  if (data.emergencyContact     !== undefined) updates.emergency_contact     = data.emergencyContact.trim()     || null;
  if (data.status    !== undefined) updates.status      = data.status    || null;
  if (data.type      !== undefined) updates.type        = data.type      || null;
  if (data.notionId  !== undefined) updates.notion_id   = data.notionId  || null;
  if (data.serviceId !== undefined) updates.service_id  = data.serviceId || null;
  if (data.clientId  !== undefined) updates.client_id   = data.clientId  || null;
  if (data.date      !== undefined) updates.date        = data.date      || null;
  if (data.requestDate !== undefined) updates.request_date = data.requestDate || null;
  if (data.startTime !== undefined) updates.start_time  = data.startTime || null;
  if (data.endTime   !== undefined) updates.end_time    = data.endTime   || null;
  if (data.transportVehicle !== undefined) updates.transport_vehicle = data.transportVehicle || null;
  if (data.children !== undefined) {
    updates.children_10_18 = data.children.children1018;
    updates.children_3_9   = data.children.children39;
    updates.children_0_2   = data.children.children02;
  }

  const { error } = await supabase.from("sales").update(updates).eq("id", tourId);
  if (error) throw new Error(`updateTourServiceInfo: ${error.message}`);
}

export async function updateTourTeam(
  tourId: string,
  guideId: string | null,
  chefId: string | null,
  driverId: string | null,
  logisticsId: string | null,
  decoradorId: string | null,
  extraTeam: { teamId: string; role: TeamSlotRole }[] = [],
): Promise<void> {
  const { error } = await supabase.from("sales").update({
    guide_id:     guideId      ?? null,
    chef_id:      chefId       ?? null,
    driver_id:    driverId     ?? null,
    logistics_id: logisticsId  ?? null,
    decorador_id: decoradorId  ?? null,
  }).eq("id", tourId);
  if (error) throw new Error(`updateTourTeam: ${error.message}`);

  // Replace the extra members wholesale — the editor always submits the full list.
  const { error: delError } = await supabase.from("sale_team_members").delete().eq("sale_id", tourId);
  if (delError) throw new Error(`updateTourTeam (extras): ${delError.message}`);
  const unique = new Map<string, { sale_id: string; team_id: string; role: TeamSlotRole }>();
  for (const m of extraTeam) {
    if (m.teamId) unique.set(`${m.teamId}|${m.role}`, { sale_id: tourId, team_id: m.teamId, role: m.role });
  }
  const rows = Array.from(unique.values());
  if (rows.length > 0) {
    const { error: insError } = await supabase.from("sale_team_members").insert(rows);
    if (insError) throw new Error(`updateTourTeam (extras): ${insError.message}`);
  }
}

const SALE_SELECT_WITH_PRICES = `
  *,
  clients(name),
  services(name, type, equipa, transport_hours, service_price_tiers(year, min_pax, max_pax, price_per_pax, min_charged_pax)),
  guide:team!sales_guide_id_fkey(name),
  chef:team!sales_chef_id_fkey(name),
  driver:team!sales_driver_id_fkey(name),
  logistics:team!sales_logistics_id_fkey(name),
  decorador:team!sales_decorador_id_fkey(name),
  sale_team_members(team_id, role, created_at, member:team(name))
`.trim();

type SaleServicePricing = { transport_hours?: number | null; service_price_tiers?: PriceTierRow[] };

async function fetchTransportOptions(): Promise<TransportOption[]> {
  const { data } = await supabase.from("transport_options").select("id, vehicle, hours, price, sort_order");
  return (data ?? []).map((r) => ({ id: r.id, vehicle: r.vehicle, hours: r.hours, price: r.price === null ? null : Number(r.price), sortOrder: r.sort_order }));
}

/** Same rules as the sale_pricing() SQL function that creates the sale's earning. */
function salePricing(svc: SaleServicePricing, tour: Tour, transport: TransportOption[]) {
  const q = quote({
    tiers: (svc.service_price_tiers ?? []).map(mapTier),
    date: tour.date,
    guests: tour.numGuests,
    transportVehicle: tour.transportVehicle,
    transportHours: svc.transport_hours ?? null,
    transportOptions: transport,
    children: tour.children,
  });
  return {
    pricePerPax: q.pricePerPax,
    priceTierLabel: q.tier ? tierLabel(q.tier) : "",
    chargedPax: q.chargedPax,
    serviceTotal: q.serviceTotal,
    transportTotal: q.transportTotal,
  };
}

export async function getFinalisedSales(): Promise<FinalisedSale[]> {
  const { data } = await supabase.from("sales")
    .select(SALE_SELECT_WITH_PRICES)
    .eq("status", "Finalised")
    .order("date", { ascending: false });
  const transport = await fetchTransportOptions();

  return (data ?? []).map((row) => {
    const tour = mapSaleRow(row);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const svc  = (row as any).services ?? {};
    return { ...tour, ...salePricing(svc, tour, transport) };
  });
}

export async function getInvoicedSales(): Promise<FinalisedSale[]> {
  const { data } = await supabase.from("sales")
    .select(SALE_SELECT_WITH_PRICES)
    .eq("status", "Invoiced")
    .order("date", { ascending: false });
  const transport = await fetchTransportOptions();

  return (data ?? []).map((row) => {
    const tour = mapSaleRow(row);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const svc  = (row as any).services ?? {};
    return { ...tour, ...salePricing(svc, tour, transport) };
  });
}

export async function getFinalisedSalesCount(): Promise<number> {
  try {
    const { count } = await supabase.from("sales")
      .select("id", { count: "exact", head: true })
      .eq("status", "Finalised");
    return count ?? 0;
  } catch { return 0; }
}

export async function getAnalyticsTours(): Promise<Tour[]> {
  try {
    const all: Tour[] = [];
    const transport = await fetchTransportOptions();
    let from = 0;
    const PAGE = 1000;
    while (true) {
      const { data } = await supabase.from("sales")
        .select(SALE_SELECT_WITH_PRICES)
        .order("date", { ascending: false })
        .range(from, from + PAGE - 1);
      if (!data?.length) break;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      all.push(...data.map((row: any) => {
        const tour = mapSaleRow(row);
        const svc  = row.services ?? {};
        const { serviceTotal, transportTotal } = salePricing(svc, tour, transport);
        return { ...tour, expectedRevenue: serviceTotal + transportTotal };
      }));
      if (data.length < PAGE) break;
      from += PAGE;
    }
    return all;
  } catch { return []; }
}

// ── Transactions ──────────────────────────────────────────────────────────────

async function getRawTransactionsForTour(tourId: string): Promise<Transaction[]> {
  try {
    const { data } = await supabase.from("transactions")
      .select(TX_SELECT)
      .eq("sale_id", tourId)
      .or("status.is.null,status.neq.Archived")
      .order("data", { ascending: false });
    return (data ?? []).map(mapTransactionRow);
  } catch { return []; }
}

export async function getTransactionsForTour(tourId: string): Promise<Transaction[]> {
  return (await getRawTransactionsForTour(tourId)).filter((t) => !t.supplier.startsWith("IN -"));
}

export async function getEarningsForTour(tourId: string): Promise<Transaction[]> {
  return (await getRawTransactionsForTour(tourId)).filter((t) => t.supplier.startsWith("IN -"));
}

export async function getExpensesAndEarningsForTour(
  tourId: string,
): Promise<{ expenses: Transaction[]; earnings: Transaction[] }> {
  const all = await getRawTransactionsForTour(tourId);
  return {
    expenses: all.filter((t) => !t.supplier.startsWith("IN -")),
    earnings: all.filter((t) =>  t.supplier.startsWith("IN -")),
  };
}

// Despesas/Honorários que um membro da equipa vê num serviço. Só se estiver no
// serviço (chef_id, guide_id, driver_id, logistics_id ou equipa extra) e, dentro
// dele, só as transações que registou, pagou ou que lhe estão atribuídas.
// Não filtra por pago_por nem pela função no serviço: pago_por é só um rótulo.
export async function getMemberTransactionsForTour(tourId: string, memberId: string): Promise<Transaction[]> {
  if (!memberId) return [];
  try {
    const extraSaleIds = await getExtraSaleIdsForMember(memberId);
    const { data: sale } = await supabase.from("sales")
      .select("id")
      .eq("id", tourId)
      .or(personSlotFilter(memberId, extraSaleIds))
      .maybeSingle();
    if (!sale) return [];
    const { data } = await supabase.from("transactions")
      .select(TX_SELECT)
      .eq("sale_id", tourId)
      .or(`created_by_team_id.eq.${memberId},paid_by_team_id.eq.${memberId},team_id.eq.${memberId}`)
      .or("status.is.null,status.neq.Archived")
      .order("data", { ascending: false });
    return (data ?? []).map(mapTransactionRow).filter((t) => !t.supplier.startsWith("IN -"));
  } catch { return []; }
}

export async function getEarningsForSales(saleIds: string[]): Promise<Record<string, Transaction>> {
  if (!saleIds.length) return {};
  try {
    const { data } = await supabase.from("transactions")
      .select(TX_SELECT)
      .in("sale_id", saleIds)
      .like("notion_id", "IN -%");
    const result: Record<string, Transaction> = {};
    for (const row of data ?? []) {
      const t = mapTransactionRow(row);
      if (t.tourId) result[t.tourId] = t;
    }
    return result;
  } catch { return {}; }
}

export async function getTransactionsForMatching(): Promise<Transaction[]> {
  const { data } = await supabase.from("transactions")
    .select(TX_SELECT)
    .eq("metodo_pagamento", "Cartão COME")
    .neq("status", "Archived")
    .limit(100);
  return collapseSplitParts((data ?? []).map(mapTransactionRow).filter((t) => !t.supplier.startsWith("IN -")));
}

export async function getAccountantTransactions(): Promise<Transaction[]> {
  const { data } = await supabase.from("transactions")
    .select(TX_SELECT)
    .neq("status", "Archived")
    .order("data", { ascending: false })
    .limit(100);
  // The accountant works with invoices: a split invoice is one line with its total.
  return collapseSplitParts((data ?? []).map(mapTransactionRow).filter((t) => !t.supplier.startsWith("IN -")));
}

export async function getAllTransactionsAdmin(from: string, to: string): Promise<Transaction[]> {
  const { data } = await supabase.from("transactions")
    .select(TX_SELECT)
    .neq("status", "Archived")
    .gte("data", from)
    .lte("data", to)
    .order("data", { ascending: false });
  if (!data?.length) return [];

  const resolvePaidByName = await buildPaidByNameResolver();
  return data.map((row) => {
    const t = mapTransactionRow(row);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const paidByName = resolvePaidByName(t, (row as any).sales as SaleRef);
    return paidByName ? { ...t, paidByName } : t;
  });
}

type SaleRef = { chef_id?: string | null; driver_id?: string | null; guide_id?: string | null } | null;

/** Builds a resolver that maps a transaction's `whoPaid` field to the name of the
 *  person the money was actually paid/transferred to — a team member (resolved via
 *  the sale's guide/chef/driver), "Empresa" for company-paid rows, or the free-text
 *  legacy value resolved against the team roster where unambiguous. */
async function buildPaidByNameResolver(): Promise<
  (tx: Transaction, sale: SaleRef) => string | undefined
> {
  const { data: teamRows } = await supabase.from("team").select("id, name");
  const memberById = Object.fromEntries((teamRows ?? []).map((m) => [m.id, m.name]));

  const memberByFullName  = new Map<string, string>();
  const memberByFirstName = new Map<string, string>();
  const firstNameCounts   = new Map<string, number>();
  for (const m of teamRows ?? []) {
    const lower = m.name.toLowerCase();
    memberByFullName.set(lower, m.name);
    const first = lower.split(" ")[0];
    firstNameCounts.set(first, (firstNameCounts.get(first) ?? 0) + 1);
    memberByFirstName.set(first, m.name);
  }

  return (tx: Transaction, sale: SaleRef) => {
    let paidByName: string | undefined;
    if (tx.paidByTeamId) paidByName = memberById[tx.paidByTeamId];
    if (!paidByName && sale) {
      const memberId = tx.whoPaid === "Chef"   ? sale.chef_id
                     : tx.whoPaid === "Driver" ? sale.driver_id
                     : tx.whoPaid === "Guide"  ? sale.guide_id
                     : null;
      paidByName = memberId ? memberById[memberId] : undefined;
    }
    if (!paidByName) {
      if (tx.whoPaid === "Company" || tx.whoPaid === "COME") paidByName = "Empresa";
      else if (tx.whoPaid && !["Guide", "Chef", "Driver"].includes(tx.whoPaid)) {
        const lower = tx.whoPaid.toLowerCase().trim();
        const first = lower.split(" ")[0];
        paidByName = memberByFullName.get(lower)
          ?? (firstNameCounts.get(first) === 1 ? memberByFirstName.get(first) : undefined)
          ?? tx.whoPaid;
      }
    }
    return paidByName;
  };
}

export async function getTransactionsNeedingInvoice(): Promise<Transaction[]> {
  const { data } = await supabase.from("transactions")
    .select(TX_SELECT)
    .or("precisa_fatura.eq.Sim,status.eq.Pending Payment,status.eq.Pending Receipt")
    .order("data", { ascending: false })
    .limit(100);
  return collapseSplitParts((data ?? [])
    .map(mapTransactionRow)
    .filter((t) =>
      t.precisaDeFatura !== "Não" &&
      (t.precisaDeFatura === "Sim" ||
        (!t.supplier.startsWith("IN -") &&
          (t.status === "Pending Payment" || t.status === "Pending Receipt") &&
          !t.invoiceId && !t.invoiceImageUrl))
    ));
}

export async function getAiScanFailedTransactions(): Promise<Transaction[]> {
  try {
    const { data } = await supabase.from("transactions")
      .select(TX_SELECT)
      .eq("precisa_fatura", "AI Scan Falhou")
      .order("data", { ascending: false })
      .limit(100);
    return collapseSplitParts((data ?? []).map(mapTransactionRow));
  } catch { return []; }
}

export async function getPeloGuiaTransactionsForMatching(): Promise<Transaction[]> {
  try {
    const { data } = await supabase.from("transactions")
      .select(TX_SELECT)
      .eq("metodo_pagamento", "Pelo Guia")
      .eq("status", "Paid")
      .order("data", { ascending: false })
      .limit(200);
    return collapseSplitParts((data ?? []).map(mapTransactionRow).filter((t) => !t.bankReference));
  } catch { return []; }
}

export async function getMatchedTransactionMap(): Promise<Record<string, Transaction[]>> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rows: any[] = [];
    let from = 0;
    const PAGE = 100;
    while (true) {
      const { data } = await supabase.from("transactions")
        .select(TX_SELECT)
        .not("id_banco", "is", null)
        .neq("id_banco", "")
        .order("data", { ascending: false })
        .order("id",   { ascending: true })
        .range(from, from + PAGE - 1);
      if (!data?.length) break;
      rows.push(...data);
      if (data.length < PAGE) break;
      from += PAGE;
    }
    if (!rows.length) return {};

    // Note: "Honorários" (fee paid to a guide/chef/driver) is always pago_por=Company —
    // the company pays the fee, so it resolves to "Empresa" like any other Company row.
    const resolvePaidByName = await buildPaidByNameResolver();

    const linked: Transaction[] = [];
    for (const row of rows) {
      const tx = mapTransactionRow(row);
      if (!tx.bankReference || tx.status === "Unmatched Bank Entry") continue;
      linked.push({ ...tx, paidByName: resolvePaidByName(tx, row.sales as SaleRef) });
    }
    // A split invoice paid by one bank movement is one entry with its total.
    const map: Record<string, Transaction[]> = {};
    for (const tx of await collapseSplitParts(linked)) {
      (map[tx.bankReference] ??= []).push(tx);
    }
    return map;
  } catch (err) {
    console.error("[getMatchedTransactionMap] failed:", err);
    return {};
  }
}

/** The fields the reconciliation ledger shows; the rest is not sent to the browser. */
export type LedgerTransaction = Pick<Transaction,
  "id" | "supplier" | "date" | "invoiceId" | "taxFree" | "iva6" | "iva13" | "iva23" |
  "ivaForeign" | "ivaForeignRate" | "ivaCountry" | "totalCost" | "paymentMethod" |
  "tourId" | "tourName" | "invoiceImageUrl" | "paidByName" | "splitPartCount">;

function toLedgerTransaction(t: Transaction): LedgerTransaction {
  return {
    id: t.id, supplier: t.supplier, date: t.date, invoiceId: t.invoiceId,
    taxFree: t.taxFree, iva6: t.iva6, iva13: t.iva13, iva23: t.iva23,
    ivaForeign: t.ivaForeign, ivaForeignRate: t.ivaForeignRate, ivaCountry: t.ivaCountry,
    totalCost: t.totalCost, paymentMethod: t.paymentMethod,
    tourId: t.tourId, tourName: t.tourName, invoiceImageUrl: t.invoiceImageUrl,
    paidByName: t.paidByName, splitPartCount: t.splitPartCount,
  };
}

/**
 * Read-only data for the reconciliation page: what getMatchedTransactionMap and
 * getLinkableTransactions return, from one read whose pages load in parallel.
 * Throws when any page fails: a partial list would show linked movements as
 * unlinked and invite linking them twice.
 */
export async function getReconciliationTransactions(): Promise<{
  matchedMap: Record<string, LedgerTransaction[]>;
  expenses: LedgerTransaction[];
  earnings: LedgerTransaction[];
}> {
  const PAGE = 500;
  const readPage = async (from: number) => {
    const { data, count, error } = await supabase.from("transactions")
      .select(TX_SELECT, from === 0 ? { count: "exact" } : undefined)
      .order("data", { ascending: false })
      .order("id",   { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`transactions: ${error.message}`);
    return { data: data ?? [], count: count ?? 0 };
  };

  const [first, resolvePaidByName] = await Promise.all([readPage(0), buildPaidByNameResolver()]);
  const offsets: number[] = [];
  for (let from = PAGE; from < first.count; from += PAGE) offsets.push(from);
  const rest = await Promise.all(offsets.map(readPage));

  const linked: Transaction[] = [];
  const openExpenses: Transaction[] = [];
  const earnings: Transaction[] = [];
  const seen = new Set<string>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const row of [first, ...rest].flatMap((p) => p.data) as any[]) {
    // A row inserted between two page reads can appear in both.
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    const t = mapTransactionRow(row);
    if (t.status === "Unmatched Bank Entry") continue;
    if (t.bankReference) linked.push({ ...t, paidByName: resolvePaidByName(t, row.sales as SaleRef) });
    else if (t.status === "Cancelled") continue;
    else if (t.supplier.startsWith("IN -")) earnings.push(t);
    else openExpenses.push(t);
  }

  const [matched, expenses] = await Promise.all([collapseSplitParts(linked), collapseSplitParts(openExpenses)]);
  const matchedMap: Record<string, LedgerTransaction[]> = {};
  for (const t of matched) (matchedMap[t.bankReference] ??= []).push(toLedgerTransaction(t));
  return {
    matchedMap,
    expenses: expenses.map(toLedgerTransaction),
    earnings: earnings.map(toLedgerTransaction),
  };
}

export async function getUnmatchedBankTransactions(): Promise<Transaction[]> {
  try {
    const { data } = await supabase.from("transactions")
      .select(TX_SELECT)
      .eq("status", "Unmatched Bank Entry")
      .order("data", { ascending: false })
      .limit(100);
    return (data ?? []).map(mapTransactionRow);
  } catch { return []; }
}

export async function getFlaggedTransactions(): Promise<Transaction[]> {
  try {
    const { data } = await supabase.from("transactions")
      .select(TX_SELECT)
      .in("status", ["Flag: Missing Bank Entry", "Flag: Missing Reimbursement"])
      .order("data", { ascending: false })
      .limit(100);
    return collapseSplitParts((data ?? []).map(mapTransactionRow));
  } catch { return []; }
}

async function fetchAllLinkable(): Promise<{ expenses: Transaction[]; earnings: Transaction[] }> {
  const expenses: Transaction[] = [];
  const earnings: Transaction[] = [];
  const EXCLUDED = new Set(["Unmatched Bank Entry", "Cancelled"]);
  try {
    let from = 0;
    const PAGE = 100;
    while (true) {
      const { data } = await supabase.from("transactions")
        .select(TX_SELECT)
        .or("id_banco.is.null,id_banco.eq.")
        .order("data", { ascending: false })
        .order("id",   { ascending: true })
        .range(from, from + PAGE - 1);
      if (!data?.length) break;
      for (const row of data) {
        const t = mapTransactionRow(row);
        if (EXCLUDED.has(t.status)) continue;
        if (t.supplier.startsWith("IN -")) earnings.push(t);
        else expenses.push(t);
      }
      if (data.length < PAGE) break;
      from += PAGE;
    }
  } catch (err) { console.error("[fetchAllLinkable] failed:", err); }
  return { expenses, earnings };
}

export async function getLinkableEarnings(): Promise<Transaction[]> {
  return (await fetchAllLinkable()).earnings;
}

export async function getLinkableExpenses(): Promise<Transaction[]> {
  return collapseSplitParts((await fetchAllLinkable()).expenses);
}

export async function getLinkableTransactions(): Promise<{ expenses: Transaction[]; earnings: Transaction[] }> {
  const all = await fetchAllLinkable();
  return { ...all, expenses: await collapseSplitParts(all.expenses) };
}

export async function getTransactionsTreated(): Promise<Transaction[]> {
  const { data } = await supabase.from("transactions")
    .select(TX_SELECT)
    .eq("precisa_fatura", "Sim tratado")
    .order("data", { ascending: false })
    .limit(100);
  return collapseSplitParts((data ?? []).map(mapTransactionRow));
}

export async function getAnalyticsTransactions(): Promise<Transaction[]> {
  try {
    const all: Transaction[] = [];
    let from = 0;
    const PAGE = 1000;
    while (true) {
      const { data } = await supabase.from("transactions")
        .select(TX_SELECT)
        .or("status.is.null,status.neq.Archived")
        .order("data", { ascending: false })
        .range(from, from + PAGE - 1);
      if (!data?.length) break;
      all.push(...data.map(mapTransactionRow));
      if (data.length < PAGE) break;
      from += PAGE;
    }
    return all;
  } catch { return []; }
}

export async function getGuideExpenses(): Promise<Transaction[]> {
  try {
    const { data } = await supabase.from("transactions")
      .select(`*, sales!transactions_sale_id_fkey(notion_id, guide_id, chef_id, driver_id, logistics_id, decorador_id)`)
      .eq("transferencia_feita", false)
      .neq("status", "Archived")
      .or("type.is.null,type.neq.Earning")
      .or("notion_id.is.null,notion_id.not.ilike.OUT - %")
      .or([
        "metodo_pagamento.eq.Pelo Guia",
        "metodo_pagamento.eq.Pelo Chef",
        "metodo_pagamento.eq.Pelo Driver",
        "metodo_pagamento.eq.Pelo Logistics",
        "metodo_pagamento.eq.Pelo Decorador",
        ...PARTNER_PAYMENT_METHODS.map((p) => `metodo_pagamento.eq.${p.method}`),
        "metodo_pagamento.eq.Honorários",
        ...FEE_PAYMENT_METHODS.map((m) => `metodo_pagamento.eq.${m}`),
        "status.eq.Pending Payment",
      ].join(","))
      .order("data", { ascending: false });

    if (!data?.length) return [];

    const { data: teamRows } = await supabase.from("team").select("id, name, iban");
    const memberById = Object.fromEntries((teamRows ?? []).map((m) => [m.id, m]));
    // Name lookups ignore accents and case: "António Antunes" must find "Antonio Antunes".
    const nameKey = (n: string) => n.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
    const ibanByName = Object.fromEntries((teamRows ?? []).map((m) => [nameKey(m.name), m.iban ?? ""]));

    const { data: fornecedorRows } = await supabase.from("fornecedores").select("id, name, iban");
    const fornecedorById = Object.fromEntries((fornecedorRows ?? []).map((f) => [f.id, f]));
    const ibanByFornecedorName = Object.fromEntries((fornecedorRows ?? []).map((f) => [nameKey(f.name), f.iban ?? ""]));

    // One row per invoice: a split invoice is paid (and transferred) once, for its total.
    return collapseSplitParts(data.map((row) => {
      const t = mapTransactionRow(row);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const sale = (row as any).sales;
      const tourName = sale?.notion_id ?? "";

      if (isMemberFeeMethod(t.paymentMethod) || (t.status === "Pending Payment" && t.whoPaid === "Company")) {
        // Honorários / "… Fee": pay the team member it belongs to, not whatever name was typed.
        const owedMemberId = isMemberFeeMethod(t.paymentMethod) ? (t.memberTeamId ?? t.paidByTeamId) : null;
        const owedMember = owedMemberId ? memberById[owedMemberId] : undefined;
        if (owedMember) {
          return { ...t, tourName, paidByName: owedMember.name, payeeIban: owedMember.iban ?? "" };
        }
        const fornecedor = t.fornecedorId ? fornecedorById[t.fornecedorId] : undefined;
        const payeeIban = fornecedor?.iban
          || ibanByFornecedorName[nameKey(t.supplier)]
          || ibanByName[nameKey(t.supplier)]
          || "";
        return { ...t, tourName, paidByName: t.supplier, payeeIban };
      }
      const partner = partnerPaymentByMethod(t.paymentMethod);
      if (partner) {
        return { ...t, tourName, paidByName: partner.name, payeeIban: ibanByName[nameKey(partner.name)] ?? "" };
      }
      if (!sale && !t.paidByTeamId) return { ...t, tourName };
      // The person who logged it wins over the sale's role slot, which can't tell
      // apart two chefs (or drivers, …) on the same service.
      const memberId = t.paidByTeamId
                     ?? (t.paymentMethod === "Pelo Chef"      ? sale.chef_id
                       : t.paymentMethod === "Pelo Driver"    ? sale.driver_id
                       : t.paymentMethod === "Pelo Logistics" ? sale.logistics_id
                       : t.paymentMethod === "Pelo Decorador" ? sale.decorador_id
                       : sale.guide_id);
      const member = memberId ? memberById[memberId] : undefined;
      return { ...t, tourName, paidByName: member?.name ?? "", payeeIban: member?.iban ?? "" };
    }));
  } catch { return []; }
}

// createdByTeamId vem sempre da sessão do servidor, nunca de `data` (cliente).
export async function createTransaction(
  data: Omit<Transaction, "id" | "accountantVerified" | "createdByTeamId">,
  createdByTeamId: string | null,
): Promise<string> {
  if (data.invoiceImageUrl) assertBlobFileUrl(data.invoiceImageUrl);
  const { data: row, error } = await supabase.from("transactions").insert({
    notion_id:        data.supplier       || "Despesa",
    fornecedor_id:    data.fornecedorId   ?? null,
    data:             data.date           ?? null,
    id_fatura:        data.invoiceId      || null,
    valor_sem_iva:    data.taxFree,
    iva_6:            data.iva6,
    iva_13:           data.iva13,
    iva_23:           data.iva23,
    iva_estrangeiro:      data.ivaForeign ?? 0,
    iva_estrangeiro_taxa: data.ivaForeign ? (data.ivaForeignRate ?? null) : null,
    iva_pais:             data.ivaForeign ? (data.ivaCountry || null) : null,
    valor:            data.supplier?.startsWith("IN -") ? Math.abs(data.totalCost) : -(Math.abs(data.totalCost)),
    pago_por:         data.whoPaid        || null,
    metodo_pagamento: data.paymentMethod  || null,
    status:           data.status         || null,
    type:             data.supplier?.startsWith("IN -") ? "Earning" : "Expense",
    conta_pagamento:  data.contaPagamento || "COME",
    sale_id:          data.tourId         ?? null,
    fatura_url:       data.invoiceImageUrl ?? null,
    id_banco:         data.bankReference  || null,
    precisa_fatura:   data.precisaDeFatura || null,
    socio_pessoal:    data.socioPessoal   ?? null,
    paid_by_team_id:  data.paidByTeamId   ?? null,
    team_id:          data.memberTeamId   ?? null,
    created_by_team_id: createdByTeamId  || null,
  }).select("id").single();
  if (error) throw new Error(`createTransaction: ${error.message}`);
  return row.id;
}

export async function updateTransaction(
  pageId: string,
  data: Partial<Omit<Transaction, "id">>
): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const updates: Record<string, any> = {};
  if (data.supplier          !== undefined) updates.notion_id           = data.supplier;
  if (data.fornecedorId      !== undefined) updates.fornecedor_id       = data.fornecedorId ?? null;
  if (data.date              !== undefined) updates.data                = data.date ?? null;
  if (data.invoiceId         !== undefined) updates.id_fatura           = data.invoiceId;
  if (data.taxFree           !== undefined) updates.valor_sem_iva       = data.taxFree;
  if (data.iva6              !== undefined) updates.iva_6               = data.iva6;
  if (data.iva13             !== undefined) updates.iva_13              = data.iva13;
  if (data.iva23             !== undefined) updates.iva_23              = data.iva23;
  if (data.ivaForeign        !== undefined) updates.iva_estrangeiro     = data.ivaForeign;
  if (data.ivaForeignRate    !== undefined) updates.iva_estrangeiro_taxa = data.ivaForeignRate ?? null;
  if (data.ivaCountry        !== undefined) updates.iva_pais            = data.ivaCountry || null;
  if (data.totalCost         !== undefined) {
    const isEarning = data.supplier !== undefined && data.supplier.startsWith("IN -");
    updates.valor = isEarning ? Math.abs(data.totalCost) : -(Math.abs(data.totalCost));
  }
  if (data.whoPaid           !== undefined) updates.pago_por            = data.whoPaid;
  if (data.paymentMethod     !== undefined) updates.metodo_pagamento    = data.paymentMethod;
  if (data.status            !== undefined) updates.status              = data.status;
  if (data.accountantVerified !== undefined) updates.validado_contabilidade = data.accountantVerified;
  if (data.tourId            !== undefined) updates.sale_id             = data.tourId ?? null;
  if (data.bankReference     !== undefined) updates.id_banco            = data.bankReference;
  if (data.invoiceImageUrl)                 updates.fatura_url          = data.invoiceImageUrl;
  if (data.precisaDeFatura   !== undefined) updates.precisa_fatura      = data.precisaDeFatura || null;
  if (data.contaPagamento    !== undefined) updates.conta_pagamento     = data.contaPagamento || null;
  if (data.socioPessoal      !== undefined) updates.socio_pessoal       = data.socioPessoal || null;
  if (data.paidByTeamId      !== undefined) updates.paid_by_team_id     = data.paidByTeamId || null;
  if (data.memberTeamId      !== undefined) updates.team_id             = data.memberTeamId || null;
  await updateTransactionRow(pageId, updates);
}

// ── Split invoices ────────────────────────────────────────────────────────────
// One invoice split across services is stored as one transaction per service
// ("part"), all sharing split_group_id. Amounts and the service are per part;
// every other field describes the invoice itself and is kept the same on all parts.

const PER_PART_COLUMNS = new Set(["valor", "valor_sem_iva", "iva_6", "iva_13", "iva_23", "iva_estrangeiro", "sale_id"]);

/** The split group of a transaction, or null (also when the column doesn't exist yet). */
async function splitGroupOf(id: string): Promise<string | null> {
  const { data, error } = await supabase.from("transactions").select("split_group_id").eq("id", id).maybeSingle();
  if (error) return null;
  return (data?.split_group_id as string | null) ?? null;
}

export async function isSplitPart(id: string): Promise<boolean> {
  return !!(await splitGroupOf(id));
}

/** Ids of every part of the invoice this transaction belongs to (just itself when not split). */
export async function splitPartIds(id: string): Promise<string[]> {
  const group = await splitGroupOf(id);
  if (!group) return [id];
  const { data } = await supabase.from("transactions").select("id").eq("split_group_id", group);
  const ids = (data ?? []).map((r) => r.id as string);
  return ids.includes(id) ? ids : [id, ...ids];
}

/** Updates one transaction; invoice-level fields also go to the other parts of a split invoice.
 *  Returns the error message, if any (logged, not thrown, as updates always were). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function updateTransactionRow(id: string, updates: Record<string, any>): Promise<string | null> {
  if (!Object.keys(updates).length) return null;
  // File URLs are fetched server-side later: only the app's own blob store.
  if (updates.fatura_url != null) assertBlobFileUrl(updates.fatura_url);
  if (updates.comprovativo_url != null) assertBlobFileUrl(updates.comprovativo_url);
  const { error } = await supabase.from("transactions").update(updates).eq("id", id);
  if (error) { console.error("[updateTransaction]", id, error.message); return error.message; }
  const shared = Object.fromEntries(Object.entries(updates).filter(([k]) => !PER_PART_COLUMNS.has(k)));
  if (!Object.keys(shared).length) return null;
  const group = await splitGroupOf(id);
  if (!group) return null;
  const { error: groupError } = await supabase.from("transactions").update(shared).eq("split_group_id", group).neq("id", id);
  if (groupError) { console.error("[updateTransaction] parts", group, groupError.message); return groupError.message; }
  return null;
}

export type SplitPart = { id: string; saleId: string | null; saleRef: string; amount: number };
export type SplitSummary = {
  groupId: string;
  total: number;
  /** The whole invoice's VAT breakdown (sum of the parts). */
  vat: { taxFree: number; iva6: number; iva13: number; iva23: number; ivaForeign: number };
  parts: SplitPart[];
};

/** Every part of the given split groups, with the service each sits on. */
export async function getSplitSummaries(groupIds: (string | null | undefined)[]): Promise<Record<string, SplitSummary>> {
  const ids = [...new Set(groupIds.filter((g): g is string => !!g))];
  if (!ids.length) return {};
  const { data, error } = await supabase.from("transactions")
    .select("id, split_group_id, sale_id, valor, valor_sem_iva, iva_6, iva_13, iva_23, iva_estrangeiro, sales!transactions_sale_id_fkey(notion_id, date)")
    .in("split_group_id", ids);
  if (error) return {};
  const out: Record<string, SplitSummary> = {};
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const r of (data ?? []) as any[]) {
    const g = (out[r.split_group_id] ??= {
      groupId: r.split_group_id, total: 0, vat: { taxFree: 0, iva6: 0, iva13: 0, iva23: 0, ivaForeign: 0 }, parts: [],
    });
    const amount = Math.abs(Number(r.valor ?? 0));
    const add = (a: number, b: unknown) => Math.round((a + Number(b ?? 0)) * 100) / 100;
    g.total = add(g.total, amount);
    g.vat = {
      taxFree: add(g.vat.taxFree, r.valor_sem_iva), iva6: add(g.vat.iva6, r.iva_6),
      iva13: add(g.vat.iva13, r.iva_13), iva23: add(g.vat.iva23, r.iva_23),
      ivaForeign: add(g.vat.ivaForeign, r.iva_estrangeiro),
    };
    g.parts.push({ id: r.id, saleId: r.sale_id ?? null, saleRef: r.sales?.notion_id ?? "", amount });
  }
  return out;
}

/**
 * For bank matching and linking, a split invoice is one payment: keeps one part per
 * split group with the invoice's total amount. Linking that part links every part
 * (bankReference and status are shared across parts).
 */
export async function collapseSplitParts(list: Transaction[]): Promise<Transaction[]> {
  const groups = await getSplitSummaries(list.map((t) => t.splitGroupId));
  const seen = new Set<string>();
  const out: Transaction[] = [];
  for (const t of list) {
    const g = t.splitGroupId ? groups[t.splitGroupId] : undefined;
    if (!g) { out.push(t); continue; }
    if (seen.has(g.groupId)) continue;
    seen.add(g.groupId);
    out.push({ ...t, ...g.vat, totalCost: Math.sign(t.totalCost || -1) * g.total, splitPartCount: g.parts.length });
  }
  return out;
}

export type SplitInput = { saleId: string; amount: number };

/**
 * Splits an expense (despesa or honorários) across services: the original row keeps
 * the part for its own service (or the first one) and a copy is created for every
 * other service. Amounts must add up to the original; VAT is shared proportionally,
 * with rounding left on the last part. Splitting a part again splits just that part.
 */
export async function splitTransaction(id: string, parts: SplitInput[]): Promise<void> {
  const { data: row, error } = await supabase.from("transactions").select("*").eq("id", id).maybeSingle();
  if (error || !row) throw new Error("Despesa não encontrada");
  if (row.type === "Earning" || String(row.notion_id ?? "").startsWith("IN -")) {
    throw new Error("Só despesas e honorários podem ser divididos");
  }
  const cents = (n: number) => Math.round(n * 100);
  const total = Math.abs(Number(row.valor ?? 0));
  if (parts.length < 2) throw new Error("Escolhe pelo menos dois serviços");
  if (new Set(parts.map((p) => p.saleId)).size !== parts.length) throw new Error("Cada serviço só pode aparecer uma vez");
  if (parts.some((p) => !p.saleId || !(p.amount > 0))) throw new Error("Cada parte precisa de um serviço e de um valor");
  if (cents(parts.reduce((s, p) => s + p.amount, 0)) !== cents(total)) {
    throw new Error(`As partes têm de somar €${total.toFixed(2)}`);
  }

  // Two parts of one invoice can't sit on the same service.
  if (row.split_group_id) {
    const { data: siblings } = await supabase.from("transactions")
      .select("sale_id").eq("split_group_id", row.split_group_id).neq("id", id);
    const taken = new Set((siblings ?? []).map((r) => r.sale_id));
    if (parts.some((p) => taken.has(p.saleId))) throw new Error("Um dos serviços já tem outra parte desta fatura");
  }

  // The original row stays on its own service if it's one of the parts.
  const ordered = [...parts].sort((a, b) => Number(b.saleId === row.sale_id) - Number(a.saleId === row.sale_id));
  const sign = Number(row.valor ?? 0) < 0 ? -1 : 1;
  const shareCols = ["valor_sem_iva", "iva_6", "iva_13", "iva_23", "iva_estrangeiro"] as const;
  const remaining: Record<string, number> = Object.fromEntries(shareCols.map((c) => [c, cents(Number(row[c] ?? 0))]));
  type PartAmounts = { saleId: string; valor: number; valor_sem_iva: number; iva_6: number; iva_13: number; iva_23: number; iva_estrangeiro: number };
  const amounts: PartAmounts[] = ordered.map((p, i) => {
    const isLast = i === ordered.length - 1;
    const shares = {} as Record<(typeof shareCols)[number], number>;
    for (const c of shareCols) {
      const full = cents(Number(row[c] ?? 0));
      const share = isLast ? remaining[c] : Math.round(full * p.amount / total);
      remaining[c] -= share;
      shares[c] = share / 100;
    }
    return { saleId: p.saleId, valor: sign * Math.abs(p.amount), ...shares };
  });

  const groupId = row.split_group_id ?? row.id;
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { id: _id, created_at: _createdAt, ...invoiceFields } = row;
  const copies = amounts.slice(1).map((a) => ({
    ...invoiceFields,
    sale_id: a.saleId,
    valor: a.valor, valor_sem_iva: a.valor_sem_iva, iva_6: a.iva_6, iva_13: a.iva_13, iva_23: a.iva_23, iva_estrangeiro: a.iva_estrangeiro,
    split_group_id: groupId,
  }));
  const { data: inserted, error: insError } = await supabase.from("transactions").insert(copies).select("id");
  if (insError) throw new Error(`Não foi possível dividir: ${insError.message}`);

  const first = amounts[0];
  const { error: updError } = await supabase.from("transactions").update({
    sale_id: first.saleId,
    valor: first.valor, valor_sem_iva: first.valor_sem_iva, iva_6: first.iva_6, iva_13: first.iva_13, iva_23: first.iva_23, iva_estrangeiro: first.iva_estrangeiro,
    split_group_id: groupId,
  }).eq("id", id);
  if (updError) {
    // Undo the copies so the invoice isn't counted twice.
    await supabase.from("transactions").delete().in("id", (inserted ?? []).map((r) => r.id));
    throw new Error(`Não foi possível dividir: ${updError.message}`);
  }
}

/**
 * Removes one part of a split invoice and gives its amount (and VAT) back to another
 * part, so the parts still add up to the invoice. With a single part left, it stops
 * being a split.
 */
export async function removeSplitPart(id: string, giveToId?: string): Promise<void> {
  const group = await splitGroupOf(id);
  if (!group) throw new Error("Esta despesa não está dividida");
  const { data: rows } = await supabase.from("transactions")
    .select("id, valor, valor_sem_iva, iva_6, iva_13, iva_23, iva_estrangeiro")
    .eq("split_group_id", group);
  const part = (rows ?? []).find((r) => r.id === id);
  const others = (rows ?? []).filter((r) => r.id !== id);
  const target = others.find((r) => r.id === giveToId) ?? others[0];
  if (!part || !target) throw new Error("Parte não encontrada");
  const add = (a: unknown, b: unknown) => Math.round((Number(a ?? 0) + Number(b ?? 0)) * 100) / 100;
  const { error } = await supabase.from("transactions").update({
    valor: add(target.valor, part.valor),
    valor_sem_iva: add(target.valor_sem_iva, part.valor_sem_iva),
    iva_6: add(target.iva_6, part.iva_6),
    iva_13: add(target.iva_13, part.iva_13),
    iva_23: add(target.iva_23, part.iva_23),
    iva_estrangeiro: add(target.iva_estrangeiro, part.iva_estrangeiro),
    ...(others.length === 1 ? { split_group_id: null } : {}),
  }).eq("id", target.id);
  if (error) throw new Error(`removeSplitPart: ${error.message}`);
  await supabase.from("transactions").delete().eq("id", id);
}

export type PartnerBalance = {
  name: string;
  earnings: number;
  expenses: number;
  balance: number;
};

export async function getPartnerBalances(): Promise<{ before: PartnerBalance[]; after: PartnerBalance[] }> {
  const { data } = await supabase
    .from("transactions")
    .select("conta_pagamento, type, valor, data")
    .in("conta_pagamento", PARTNERS as unknown as string[])
    .or("status.is.null,status.neq.Archived");

  const empty = (): Record<string, PartnerBalance> =>
    Object.fromEntries(PARTNERS.map((name) => [name, { name, earnings: 0, expenses: 0, balance: 0 }]));

  const before = empty();
  const after = empty();

  for (const row of data ?? []) {
    const name = row.conta_pagamento as string | null;
    if (!name || !(name in before)) continue;
    const bucket = row.data && row.data < PARTNER_SPLIT_DATE ? before : after;
    const valor = Number(row.valor) || 0;
    if (row.type === "Earning") bucket[name].earnings += valor;
    else if (row.type === "Expense") bucket[name].expenses += Math.abs(valor);
    bucket[name].balance += valor;
  }

  return {
    before: PARTNERS.map((n) => before[n]),
    after: PARTNERS.map((n) => after[n]),
  };
}

export async function getSocioPersonalExpenses(): Promise<Transaction[]> {
  const { data } = await supabase
    .from("transactions")
    .select(TX_SELECT)
    .not("socio_pessoal", "is", null)
    .or("status.is.null,status.neq.Archived")
    .order("data", { ascending: false });
  return (data ?? []).map(mapTransactionRow);
}

export async function verifyTransaction(pageId: string, verified: boolean): Promise<void> {
  await updateTransactionRow(pageId, { validado_contabilidade: verified });
}

/** Deletes a transaction — every part of it when it's a split invoice. */
export async function archiveTransaction(pageId: string): Promise<void> {
  await supabase.from("transactions").delete().in("id", await splitPartIds(pageId));
}

export async function markTransferenciaFeita(pageId: string): Promise<void> {
  await updateTransactionRow(pageId, { transferencia_feita: true, status: "Paid" });
}

export async function setSocioTransferenciaFeita(pageId: string, done: boolean): Promise<void> {
  await updateTransactionRow(pageId, { socio_transferencia_feita: done });
}

export async function setComprovativoUrl(pageId: string, url: string, transferDate?: string): Promise<void> {
  const updates: { comprovativo_url: string; data_transferencia?: string } = { comprovativo_url: url };
  if (transferDate) updates.data_transferencia = transferDate;
  await updateTransactionRow(pageId, updates);
}

// ── Fornecedores ──────────────────────────────────────────────────────────────

/** Uncached — for the Fornecedores list, which must show new suppliers immediately. */
export async function getFornecedoresFresh(): Promise<Fornecedor[]> {
  const { data } = await supabase
    .from("fornecedores")
    .select("id, name, iban, categoria, email, contact, contribuinte")
    .order("name");
  return (data ?? []).filter((f) => f.name);
}

export const getFornecedores = unstable_cache(
  getFornecedoresFresh,
  ["fornecedores"],
  { revalidate: 300, tags: ["fornecedores"] },
);

/** Categorias criadas na app (tabela fornecedor_categorias). Vazio se a tabela ainda não existir. */
export async function getCustomFornecedorCategorias(): Promise<string[]> {
  const { data, error } = await supabase.from("fornecedor_categorias").select("name").is("parent", null).order("name");
  if (error) return [];
  return (data ?? []).map((r) => r.name as string).filter(Boolean);
}

/** Subcategorias criadas (pela IA ou na app) dentro de uma categoria, ex.: Produto. */
export async function getCustomSubcategorias(parent: string): Promise<string[]> {
  const { data, error } = await supabase.from("fornecedor_categorias").select("name").eq("parent", parent).order("name");
  if (error) return [];
  return (data ?? []).map((r) => r.name as string).filter(Boolean);
}

export async function createSubcategoria(name: string, parent: string): Promise<void> {
  const { error } = await supabase
    .from("fornecedor_categorias")
    .upsert({ name, parent }, { onConflict: "name", ignoreDuplicates: true });
  if (error) throw new Error(error.message);
}

export async function createFornecedorCategoria(name: string): Promise<void> {
  const { error } = await supabase
    .from("fornecedor_categorias")
    .upsert({ name }, { onConflict: "name", ignoreDuplicates: true });
  if (error) throw new Error(error.message);
}

export async function getTransactionsByFornecedor(fornecedorId: string): Promise<Transaction[]> {
  const { data } = await supabase
    .from("transactions")
    .select(TX_SELECT)
    .eq("fornecedor_id", fornecedorId)
    .order("data", { ascending: false });
  return (data ?? []).map(mapTransactionRow);
}

export async function getTotalDespesas(): Promise<number> {
  const { data } = await supabase
    .from("transactions")
    .select("valor")
    .eq("type", "Expense");
  return (data ?? []).reduce((sum, row) => sum + Math.abs(row.valor ?? 0), 0);
}

export async function getFornecedorStats(): Promise<Map<string, { count: number; total: number }>> {
  const { data } = await supabase
    .from("transactions")
    .select("fornecedor_id, valor, split_group_id")
    .not("fornecedor_id", "is", null);
  const map = new Map<string, { count: number; total: number }>();
  // count = invoices: the parts of a split invoice count once.
  const counted = new Set<string>();
  for (const row of data ?? []) {
    const id = row.fornecedor_id as string;
    const prev = map.get(id) ?? { count: 0, total: 0 };
    const group = row.split_group_id as string | null | undefined;
    const isNew = !group || !counted.has(group);
    if (group) counted.add(group);
    map.set(id, { count: prev.count + (isNew ? 1 : 0), total: prev.total + (row.valor ?? 0) });
  }
  return map;
}

export async function createFornecedor(name: string): Promise<Fornecedor> {
  const { data, error } = await supabase.from("fornecedores")
    .insert({ name: name.trim() })
    .select("id, name")
    .single();
  if (error) throw new Error(`createFornecedor: ${error.message}`);
  return data;
}

/** Finds a fornecedor by name (case-insensitive), creating it when none exists. */
export async function findOrCreateFornecedor(name: string): Promise<{ fornecedor: Fornecedor; created: boolean }> {
  const trimmed = name.trim();
  const pattern = trimmed.replace(/[\\%_]/g, (c) => `\\${c}`);
  const { data: existing } = await supabase
    .from("fornecedores")
    .select("id, name")
    .ilike("name", pattern)
    .limit(1)
    .maybeSingle();
  if (existing) return { fornecedor: existing, created: false };
  return { fornecedor: await createFornecedor(trimmed), created: true };
}

export async function getFornecedorById(id: string): Promise<Fornecedor | null> {
  const { data } = await supabase
    .from("fornecedores")
    .select("id, name, email, contact, iban, contribuinte, categoria")
    .eq("id", id)
    .maybeSingle();
  return data;
}

export async function updateFornecedor(
  id: string,
  data: { name?: string; email?: string; contact?: string; iban?: string; contribuinte?: string; categoria?: string },
): Promise<void> {
  // Only touch the fields that were passed: changing just the categoria
  // (e.g. from the list) must not wipe email, contact, IBAN or NIF. A field
  // passed as empty/undefined is cleared.
  const updates: Record<string, string | null> = {};
  const name = data.name?.trim();
  if (name) updates.name = name;
  for (const k of ["email", "contact", "iban", "contribuinte", "categoria"] as const) {
    if (k in data) updates[k] = data[k]?.trim() || null;
  }
  if (Object.keys(updates).length === 0) return;
  const { error } = await supabase.from("fornecedores").update(updates).eq("id", id);
  if (error) throw new Error(`updateFornecedor: ${error.message}`);
}

export async function setFornecedoresCategoria(ids: string[], categoria: string | null): Promise<void> {
  if (ids.length === 0) return;
  const { error } = await supabase.from("fornecedores").update({ categoria }).in("id", ids);
  if (error) throw new Error(`setFornecedoresCategoria: ${error.message}`);
}

// ── Utilities ─────────────────────────────────────────────────────────────────

export async function resolvePageTitles(ids: string[]): Promise<Record<string, string>> {
  if (!ids.length) return {};
  const map: Record<string, string> = {};
  await Promise.all(
    (["team", "clients", "services", "fornecedores"] as const).map(async (table) => {
      const { data } = await supabase.from(table).select("id, name").in("id", ids);
      for (const row of data ?? []) map[row.id] = row.name;
    })
  );
  return map;
}

// ── CRM Types ─────────────────────────────────────────────────────────────────

export type CRMAccount = {
  id: string;
  name: string;
  pessoa: string | null;
  email: string | null;
  phone_number: string | null;
  website: string | null;
  stage: string;
  category: string | null;
  phone: string | null;
  nif: string | null;
  nome_fiscal: string | null;
  morada_fiscal: string | null;
  revenue?: number;
  company_size: string | null;
  country: string | null;
  industry: string | null;
  linkedin_url: string | null;
  notes: string | null;
  last_contacted_at: string | null;
  assigned_to: string | null;
  assigned_name: string | null;
  enriched_at: string | null;
  enrichment_data: Record<string, unknown> | null;
  created_at: string;
  contacts?: CRMContact[];
};

export type CRMContact = {
  id: string;
  account_id: string;
  name: string;
  email: string | null;
  phone: string | null;
  country: string | null;
  linkedin_url: string | null;
  role: string | null;
  is_primary: boolean;
  created_at: string;
};

export type CRMActivity = {
  id: string;
  activitie: string;
  description: string | null;
  thread_link: string | null;
  date: string | null;
  scheduled_at: string | null;
  type: string;
  status: string;
  sales_pipeline_id: string;
  contact_id: string | null;
  contact_name: string | null;
  assigned_to: string | null;
  assigned_name: string | null;
  created_at: string;
};

export type CRMWeeklyAction = {
  id: string;
  week_of: string;
  account_id: string;
  account_name: string;
  contact_id: string | null;
  contact_name: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  action_type: string;
  subject: string | null;
  suggested_script: string | null;
  priority: number;
  status: string;
  created_at: string;
};

// ── CRM Data Functions ────────────────────────────────────────────────────────

export async function getCRMAccounts(stage?: string): Promise<CRMAccount[]> {
  let query = supabase
    .from("sales_pipeline")
    .select(`*, team:assigned_to(name)`)
    .order("created_at", { ascending: false });
  if (stage) query = query.eq("stage", stage);
  const { data, error } = await query;
  if (error) throw new Error(`getCRMAccounts: ${error.message}`);
  return (data ?? []).map((row) => ({
    ...row,
    assigned_name: (row.team as { name: string } | null)?.name ?? null,
  }));
}

export async function getCRMAccountById(id: string): Promise<CRMAccount | null> {
  const { data, error } = await supabase
    .from("sales_pipeline")
    .select(`*, team:assigned_to(name)`)
    .eq("id", id)
    .single();
  if (error) return null;
  const contacts = await getCRMContacts(id);
  return {
    ...data,
    assigned_name: (data.team as { name: string } | null)?.name ?? null,
    contacts,
  };
}

export async function getCRMContacts(accountId: string): Promise<CRMContact[]> {
  const { data, error } = await supabase
    .from("crm_contacts")
    .select("*")
    .eq("account_id", accountId)
    .order("is_primary", { ascending: false })
    .order("created_at");
  if (error) throw new Error(`getCRMContacts: ${error.message}`);
  return data ?? [];
}

export async function getAllCRMContacts(): Promise<(CRMContact & { account_name: string })[]> {
  const { data, error } = await supabase
    .from("crm_contacts")
    .select(`*, sales_pipeline:account_id(name)`)
    .order("name");
  if (error) throw new Error(`getAllCRMContacts: ${error.message}`);
  return (data ?? []).map((row) => ({
    ...row,
    account_name: (row.sales_pipeline as { name: string } | null)?.name ?? "",
  }));
}

export async function getCRMActivities(accountId: string): Promise<CRMActivity[]> {
  const { data, error } = await supabase
    .from("sales_activities")
    .select(`*, crm_contacts:contact_id(name), team:assigned_to(name)`)
    .eq("sales_pipeline_id", accountId)
    .order("created_at", { ascending: false });
  if (error) throw new Error(`getCRMActivities: ${error.message}`);
  return (data ?? []).map((row) => ({
    ...row,
    contact_name: (row.crm_contacts as { name: string } | null)?.name ?? null,
    assigned_name: (row.team as { name: string } | null)?.name ?? null,
  }));
}

export async function getWeeklyActions(weekOf: string): Promise<CRMWeeklyAction[]> {
  const { data, error } = await supabase
    .from("crm_weekly_actions")
    .select(`*, sales_pipeline:account_id(name), crm_contacts:contact_id(name, email, phone)`)
    .eq("week_of", weekOf)
    .order("priority");
  if (error) throw new Error(`getWeeklyActions: ${error.message}`);
  return (data ?? []).map((row) => ({
    ...row,
    account_name: (row.sales_pipeline as { name: string } | null)?.name ?? "",
    contact_name: (row.crm_contacts as { name: string } | null)?.name ?? null,
    contact_email: (row.crm_contacts as { email: string } | null)?.email ?? null,
    contact_phone: (row.crm_contacts as { phone: string } | null)?.phone ?? null,
  }));
}

// ── CRM Client Sales ─────────────────────────────────────────────────────────

export type ClientSale = {
  id: string;
  date: string | null;
  status: string;
  number_of_guests: number | null;
  names: string | null;
  service_name: string | null;
  service_type: string | null;
};

export async function getClientSales(clientId: string): Promise<ClientSale[]> {
  const { data, error } = await supabase
    .from("sales")
    .select("id, date, status, number_of_guests, names, services(name, type)")
    .eq("client_id", clientId)
    .order("date", { ascending: false });
  if (error) throw new Error(`getClientSales: ${error.message}`);
  return (data ?? []).map((row) => {
    const svc = (Array.isArray(row.services) ? row.services[0] : row.services) as { name: string; type: string } | null;
    return {
      id: row.id,
      date: row.date,
      status: row.status ?? "Unknown",
      number_of_guests: row.number_of_guests,
      names: row.names,
      service_name: svc?.name ?? null,
      service_type: svc?.type ?? null,
    };
  });
}

// ── CRM Analytics ────────────────────────────────────────────────────────────

export type CRMAccountStats = {
  totalBookings: number;
  totalPax: number;
  avgGroupSize: number;
  totalRevenue: number;
  firstBooking: string | null;
  lastBooking: string | null;
  topServices: Array<{ name: string; count: number }>;
  byMonth: Array<{ month: string; bookings: number; pax: number; revenue: number }>;
};

export type CRMTopClient = {
  id: string;
  name: string;
  category: string | null;
  bookings: number;
  totalPax: number;
  revenue: number;
};

export async function getCRMAccountStats(accountId: string): Promise<CRMAccountStats> {
  const [bookingRows, revenueRows, serviceRows, monthRows] = await Promise.all([
    // Totals
    supabase.from("sales").select("number_of_guests, date").eq("client_id", accountId)
      .neq("status", "Cancelled").not("date", "is", null),
    // Revenue (positive transactions linked to this client's sales)
    supabase.rpc("get_client_revenue", { p_client_id: accountId }).maybeSingle(),
    // Top services
    supabase.from("sales").select("services(name)").eq("client_id", accountId)
      .neq("status", "Cancelled").not("service_id", "is", null),
    // Monthly breakdown via raw query is tricky via Supabase client — fetch all sales and group in JS
    supabase.from("sales").select("date, number_of_guests, id").eq("client_id", accountId)
      .neq("status", "Cancelled").not("date", "is", null).order("date"),
  ]);

  const sales = bookingRows.data ?? [];
  const totalBookings = sales.length;
  const totalPax = sales.reduce((sum, s) => sum + (s.number_of_guests ?? 0), 0);
  const avgGroupSize = totalBookings > 0 ? Math.round(totalPax / totalBookings) : 0;
  const dates = sales.map((s) => s.date as string).filter(Boolean).sort();
  const firstBooking = dates[0] ?? null;
  const lastBooking = dates[dates.length - 1] ?? null;

  // Revenue: query transactions directly
  const { data: txData } = await supabase
    .from("transactions")
    .select("valor, sale_id")
    .gt("valor", 0)
    .not("sale_id", "is", null);

  // Get sale IDs for this client
  const saleIds = new Set((monthRows.data ?? []).map((s) => s.id as string));
  const totalRevenue = (txData ?? [])
    .filter((t) => saleIds.has(t.sale_id))
    .reduce((sum, t) => sum + (t.valor ?? 0), 0);

  // Per-month revenue
  const monthRevenueMap: Record<string, number> = {};
  for (const tx of (txData ?? [])) {
    if (!saleIds.has(tx.sale_id)) continue;
    // Find the sale date for this transaction
    const sale = (monthRows.data ?? []).find((s) => s.id === tx.sale_id);
    if (!sale?.date) continue;
    const month = (sale.date as string).slice(0, 7);
    monthRevenueMap[month] = (monthRevenueMap[month] ?? 0) + (tx.valor ?? 0);
  }

  // Group by month
  const monthMap: Record<string, { bookings: number; pax: number }> = {};
  for (const s of monthRows.data ?? []) {
    const month = (s.date as string).slice(0, 7);
    if (!monthMap[month]) monthMap[month] = { bookings: 0, pax: 0 };
    monthMap[month].bookings++;
    monthMap[month].pax += s.number_of_guests ?? 0;
  }
  const byMonth = Object.entries(monthMap)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, v]) => ({ month, ...v, revenue: monthRevenueMap[month] ?? 0 }));

  // Top services
  const serviceCount: Record<string, number> = {};
  for (const s of (serviceRows.data ?? [])) {
    const svc = s.services as unknown;
    const name = Array.isArray(svc)
      ? (svc[0] as { name: string } | undefined)?.name
      : (svc as { name: string } | null)?.name;
    if (name) serviceCount[name] = (serviceCount[name] ?? 0) + 1;
  }
  const topServices = Object.entries(serviceCount)
    .sort(([, a], [, b]) => b - a)
    .slice(0, 4)
    .map(([name, count]) => ({ name, count }));

  void revenueRows; // unused RPC fallback

  return { totalBookings, totalPax, avgGroupSize, totalRevenue, firstBooking, lastBooking, topServices, byMonth };
}

export async function getCRMTopClients(limit = 10): Promise<CRMTopClient[]> {
  // Get all client-stage accounts with their sales counts
  const { data: accounts } = await supabase
    .from("sales_pipeline")
    .select("id, name, category")
    .order("name");

  if (!accounts?.length) return [];

  // Fetch sales summary for all client accounts in bulk
  const { data: salesData } = await supabase
    .from("sales")
    .select("client_id, number_of_guests, id")
    .neq("status", "Cancelled")
    .not("client_id", "is", null);

  const { data: txData } = await supabase
    .from("transactions")
    .select("valor, sale_id")
    .gt("valor", 0)
    .not("sale_id", "is", null);

  const saleRevenueMap: Record<string, number> = {};
  for (const tx of txData ?? []) {
    saleRevenueMap[tx.sale_id] = (saleRevenueMap[tx.sale_id] ?? 0) + (tx.valor ?? 0);
  }

  const result: CRMTopClient[] = accounts.map((acc) => {
    const accSales = (salesData ?? []).filter((s) => s.client_id === acc.id);
    const bookings = accSales.length;
    const totalPax = accSales.reduce((sum, s) => sum + (s.number_of_guests ?? 0), 0);
    const revenue = accSales.reduce((sum, s) => sum + (saleRevenueMap[s.id] ?? 0), 0);
    return { id: acc.id, name: acc.name, category: acc.category, bookings, totalPax, revenue };
  }).filter((a) => a.bookings > 0)
    .sort((a, b) => b.bookings - a.bookings)
    .slice(0, limit);

  return result;
}

export async function getLatestWeeklyActionsWeek(): Promise<string | null> {
  const { data } = await supabase
    .from("crm_weekly_actions")
    .select("week_of")
    .order("week_of", { ascending: false })
    .limit(1)
    .single();
  return data?.week_of ?? null;
}

// ── Dashboard helpers ─────────────────────────────────────────────────────────

export type DashboardMonthlyStats = {
  serviceCount: number;
  totalPax: number;
  revenue: number;
  lastMonthRevenue: number;
  lastMonthServiceCount: number;
  /** Same calendar month, previous year */
  lastYearRevenue: number;
  lastYearServiceCount: number;
  lastYearPax: number;
};

export async function getDashboardMonthlyStats(): Promise<DashboardMonthlyStats> {
  const now = new Date();
  const yr = now.getFullYear();
  const mo = now.getMonth() + 1;
  const thisMonthStart = `${yr}-${String(mo).padStart(2, "0")}-01`;
  const prevMo = mo === 1 ? 12 : mo - 1;
  const prevYr = mo === 1 ? yr - 1 : yr;
  const lastMonthStart = `${prevYr}-${String(prevMo).padStart(2, "0")}-01`;
  const nextMo = mo === 12 ? 1 : mo + 1;
  const nextYr = mo === 12 ? yr + 1 : yr;
  const nextMonthStart = `${nextYr}-${String(nextMo).padStart(2, "0")}-01`;
  const lyMonthStart = `${yr - 1}-${String(mo).padStart(2, "0")}-01`;
  const lyNextMonthStart = `${mo === 12 ? yr : yr - 1}-${String(nextMo).padStart(2, "0")}-01`;

  // Revenue is attributed to the month of the *service* (sales.date), not the
  // date the invoice transaction was recorded — otherwise payments for last
  // month's services inflate this month's figure and don't match the service count.
  const SALES_WITH_TX =
    "number_of_guests, transactions!transactions_sale_id_fkey(valor, notion_id)";

  const [salesThis, salesLast, salesLY] = await Promise.all([
    supabase.from("sales").select(SALES_WITH_TX)
      .gte("date", thisMonthStart).lt("date", nextMonthStart)
      .neq("status", "Cancelled"),
    supabase.from("sales").select(SALES_WITH_TX)
      .gte("date", lastMonthStart).lt("date", thisMonthStart)
      .neq("status", "Cancelled"),
    supabase.from("sales").select(SALES_WITH_TX)
      .gte("date", lyMonthStart).lt("date", lyNextMonthStart)
      .neq("status", "Cancelled"),
  ]);

  type SaleRow = {
    number_of_guests: number | null;
    transactions: { valor: number | string | null; notion_id: string | null }[] | null;
  };

  const revenueOf = (rows: SaleRow[] | null) =>
    (rows ?? []).reduce(
      (sum, sale) =>
        sum +
        (sale.transactions ?? [])
          .filter((t) => (t.notion_id ?? "").startsWith("IN -") && Number(t.valor) > 0)
          .reduce((s, t) => s + Number(t.valor), 0),
      0,
    );
  const paxOf = (rows: SaleRow[] | null) =>
    (rows ?? []).reduce((s, r) => s + (r.number_of_guests ?? 0), 0);

  const thisRows = salesThis.data as SaleRow[] | null;
  const lastRows = salesLast.data as SaleRow[] | null;
  const lyRows = salesLY.data as SaleRow[] | null;

  return {
    serviceCount: thisRows?.length ?? 0,
    totalPax: paxOf(thisRows),
    revenue: revenueOf(thisRows),
    lastMonthRevenue: revenueOf(lastRows),
    lastMonthServiceCount: lastRows?.length ?? 0,
    lastYearRevenue: revenueOf(lyRows),
    lastYearServiceCount: lyRows?.length ?? 0,
    lastYearPax: paxOf(lyRows),
  };
}

export type StaleProspect = {
  id: string;
  name: string;
  stage: string;
  last_contacted_at: string | null;
  category: string | null;
};

export async function getStaleProspects(daysThreshold = 30): Promise<StaleProspect[]> {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - daysThreshold);
  const { data } = await supabase
    .from("sales_pipeline")
    .select("id, name, stage, last_contacted_at, category")
    .not("stage", "in", '("Client","Lost")')
    .or(`last_contacted_at.is.null,last_contacted_at.lt.${cutoff.toISOString()}`)
    .order("last_contacted_at", { ascending: true, nullsFirst: true })
    .limit(8);
  return (data ?? []) as StaleProspect[];
}

export type CRMMonthlyActivity = {
  emailCount: number;
  callCount: number;
  totalActivities: number;
  newContacts: number;
  newProspects: number;
};

export async function getCRMMonthlyActivity(): Promise<CRMMonthlyActivity> {
  const now = new Date();
  const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;

  const [activities, contacts, prospects] = await Promise.all([
    supabase.from("sales_activities").select("type").gte("created_at", monthStart),
    supabase.from("crm_contacts").select("id", { count: "exact", head: true }).gte("created_at", monthStart),
    supabase.from("sales_pipeline").select("id", { count: "exact", head: true }).gte("created_at", monthStart),
  ]);

  const acts = activities.data ?? [];
  return {
    emailCount: acts.filter((a) => a.type === "email").length,
    callCount: acts.filter((a) => a.type === "call").length,
    totalActivities: acts.length,
    newContacts: contacts.count ?? 0,
    newProspects: prospects.count ?? 0,
  };
}

// ── Duplicate invoice lookup ──────────────────────────────────────────────────

export type DuplicateInvoiceMatch = {
  id: string;
  supplier: string;
  date: string | null;
  invoiceId: string;
  totalCost: number;
  tourId: string | null;
  tourName: string;
};

const normalizeInvoiceId = (s: string) => s.replace(/\s+/g, "").toUpperCase();
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const sameAmount = (a: number, b: number) => Math.abs(Math.abs(a) - Math.abs(b)) < 0.005;

/**
 * Finds transactions that look like the same fatura already in the system.
 * Earnings are COME's own invoice series, so the number alone identifies them.
 * Expense numbers only repeat per supplier, so an expense also needs the same
 * supplier or the same total; without a number it falls back to supplier + date + total.
 */
export async function findDuplicateInvoices(params: {
  kind: "Expense" | "Earning";
  invoiceId: string;
  supplier?: string;
  date?: string | null;
  totalCost?: number;
  excludeId?: string;
}): Promise<DuplicateInvoiceMatch[]> {
  const { kind, supplier = "", date, totalCost = 0, excludeId } = params;
  const invoiceId = normalizeInvoiceId(params.invoiceId ?? "");
  const select = "id, notion_id, data, id_fatura, valor, sale_id, split_group_id, sales!transactions_sale_id_fkey(notion_id)";

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let rows: any[] = [];
  if (invoiceId) {
    // Match ignoring case and whitespace ("FT 2024/1" == "ft2024/1")
    const pattern = "^\\s*" + [...invoiceId]
      .map((c) => c.replace(/[\\^$.*+?()[\]{}|\-]/g, "\\$&"))
      .join("\\s*") + "\\s*$";
    const { data } = await supabase.from("transactions")
      .select(select)
      .eq("type", kind)
      .filter("id_fatura", "imatch", pattern)
      .limit(20);
    rows = (data ?? []).filter((r) =>
      kind === "Earning" || !supplier.trim() ||
      sameName(r.notion_id ?? "", supplier) || (totalCost !== 0 && sameAmount(r.valor ?? 0, totalCost)));
  } else if (kind === "Expense" && supplier.trim() && date && totalCost !== 0) {
    const { data } = await supabase.from("transactions")
      .select(select)
      .eq("type", kind)
      .eq("data", date)
      .ilike("notion_id", supplier.trim().replace(/[\\%_]/g, "\\$&"))
      .limit(20);
    rows = (data ?? []).filter((r) => sameAmount(r.valor ?? 0, totalCost));
  }

  // Other parts of the same split invoice aren't duplicates of it; and a real
  // duplicate that was split shows once.
  const excluded = new Set(excludeId ? await splitPartIds(excludeId) : []);
  const seenGroups = new Set<string>();
  return rows
    .filter((r) => r.id !== excludeId && !excluded.has(r.id))
    .filter((r) => {
      if (!r.split_group_id) return true;
      if (seenGroups.has(r.split_group_id)) return false;
      seenGroups.add(r.split_group_id);
      return true;
    })
    .slice(0, 5)
    .map((r) => ({
      id:        r.id,
      supplier:  r.notion_id ?? "",
      date:      r.data ? String(r.data).split("T")[0] : null,
      invoiceId: r.id_fatura ?? "",
      totalCost: Math.abs(r.valor ?? 0),
      tourId:    r.sale_id ?? null,
      tourName:  r.sales?.notion_id ?? "",
    }));
}
