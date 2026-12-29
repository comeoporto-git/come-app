import { auth } from "@/lib/auth";
import {
  getTourById,
  getMemberTransactionsForTour,
  getExpensesAndEarningsForTour,
  getFornecedores,
  getTeamMembers,
  getServiceTypesList,
  getClientsList,
  getTasksForSale,
  getServiceSteps,
  getServiceRestaurants,
  getRegistrationsForSale,
  getSplitSummaries,
  deleteSale,
} from "@/lib/notion";
import type { Fornecedor, TeamSlotRole, Transaction } from "@/lib/notion";
import { categoriaBadgeClass } from "@/lib/fornecedor-categories";
import { custoPorCategoria, somarPor, type CustoParte } from "@/lib/despesaCategorias";
import { getOpenStatusForDate, isRowClosed, formatDayHours } from "@/lib/restaurantOpenStatus";
import { getGoogleStatusForDay, lisbonToday } from "@/lib/googlePlaces";
import { ClosedRestaurantsBanner } from "@/components/ClosedRestaurantsBanner";
import { WEEKDAY_LABELS, EVENT_SERVICE_TYPE } from "@/lib/constants";
import { redirect, notFound } from "next/navigation";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { closeTourAction } from "@/actions/transactions";
import { ExpenseList } from "@/components/ExpenseList";
import { AddExpenseButton } from "@/components/AddExpenseButton";
import { TeamPicker } from "@/components/TeamPicker";
import type { ServicePerson } from "@/components/WhoPaidPicker";
import { ServiceInfoEditor } from "@/components/ServiceInfoEditor";
import { ServiceInfoView } from "@/components/ServiceInfoView";
import { MapsLink } from "@/components/MapsLink";
import { DeleteSaleButton } from "@/components/DeleteSaleButton";
import { EarningList } from "@/components/EarningList";
import { TourTaskList } from "@/components/TourTaskList";
import { EventRegistrations } from "@/components/EventRegistrations";
import { SaleEmails } from "@/components/SaleEmails";
import { getTransportOptions } from "@/lib/pricingData";
import { getSaleEmails } from "@/lib/integration";
import { getQuoteList, getSaleMenuQuote } from "@/lib/eventQuotesData";
import { AFTER, BEFORE, buildServiceSheet } from "@/lib/serviceSheet";
import { SaleMenu, ServiceSheet } from "@/components/quotes/SaleMenu";
import { SaleQuotes } from "@/components/quotes/SaleQuotes";
import { getHonorariosForSale, getAgreedRatesForSale, getDefaultRatesForService } from "@/lib/teamPay";
import { HonorariosPanel, MyPayCard, HONORARIOS_STATUS, euro } from "@/components/HonorariosPanel";
import { requireRole } from "@/lib/authz";
import { isMemberOnSale } from "@/lib/notion";
import { ServiceSections, type SectionGroup, type SectionRow } from "@/components/ServiceSections";

function formatDate(iso: string | null, startTime: string | null): string {
  if (!iso) return "—";
  const datePart = new Date(`${iso}T00:00:00`).toLocaleDateString("pt-PT", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  return startTime ? `${datePart} às ${startTime}` : datePart;
}

// Buckets expense transactions by their fornecedor's category, falling back
// to the team role (Guia/Chef/Motorista/Logistics/Decorador) of whoever on the
// service the transaction belongs to — primary slots and extra team members alike,
// so every chef's / guide's honorários land in their role's bucket.
function computeCategoryBreakdown(
  transactions: Transaction[],
  fornecedores: Fornecedor[],
  roster: ServicePerson[],
): { label: string; total: number; subs: { label: string; total: number }[] }[] {
  const categoriaById = new Map(fornecedores.map((f) => [f.id, f.categoria]));
  // Primary slots come first in the roster, so a person's main role wins.
  const roleByTeamId = new Map<string, string>();
  const roleByName = new Map<string, string>();
  for (const p of roster) {
    const label = EXPENSE_ROLE_LABEL[p.role];
    if (!roleByTeamId.has(p.teamId)) roleByTeamId.set(p.teamId, label);
    const name = p.name.trim().toLowerCase();
    if (name && name !== "—" && !roleByName.has(name)) roleByName.set(name, label);
  }

  const parts: CustoParte[] = [];
  for (const t of transactions) {
    const amount = Math.abs(t.totalCost);
    if (amount === 0) continue;

    const categoria = t.fornecedorId ? categoriaById.get(t.fornecedorId) : null;
    const teamLabel = (t.memberTeamId ? roleByTeamId.get(t.memberTeamId) : undefined)
      ?? roleByName.get(t.supplier.trim().toLowerCase());
    // A fatura com compras de vários tipos (ex.: peixe + vassoura) conta em cada categoria.
    parts.push(...custoPorCategoria(amount, t, categoria, categoria || teamLabel || "Outros"));
  }

  return somarPor(parts, (p) => p.label, (p) => p.amount).map((c) => ({
    ...c,
    subs: somarPor(parts.filter((p) => p.label === c.label), (p) => p.sub, (p) => p.amount),
  }));
}

/** Joins the parts that are set with " · ". */
function join(...parts: (string | number | null | undefined | false)[]): string {
  return parts.filter((p) => p || p === 0).join(" · ");
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "sáb, 14 dez · 10:00–14:00" for the essentials card. */
function heroDate(iso: string | null, start: string | null, end: string | null): string {
  const day = iso
    ? new Date(`${iso}T00:00:00`).toLocaleDateString("pt-PT", { weekday: "short", day: "numeric", month: "short" }).replace(/\./g, "")
    : "Sem data";
  return join(day, start && (end ? `${start}–${end}` : start));
}

const TEAM_SLOT_ROLES: ReadonlyArray<TeamSlotRole> = ["Guide", "Chef", "Driver", "Logistics", "Decorador"];

const EXTRA_ROLE_LABEL: Record<TeamSlotRole, string> = {
  Guide: "Guia", Chef: "Chef", Driver: "Driver", Logistics: "Logistics", Decorador: "Decorador",
};
const EXPENSE_ROLE_LABEL: Record<TeamSlotRole, string> = {
  Guide: "Guia", Chef: "Chef", Driver: "Motorista", Logistics: "Logistics", Decorador: "Decorador",
};

// ── Shell (renders immediately, only needs auth cookie) ───────────────────────

const ALLOWED_ROLES: ReadonlyArray<string> = ["Guide", "Super Guide", "Admin", "Chef", "Driver", "Logistics", "Decorador"];

export default async function TourDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session) redirect("/login");
  if (!ALLOWED_ROLES.includes(session.user.role)) redirect("/unauthorized");

  const { id } = await params;
  const role = session.user.role;
  const email = session.user.email ?? "";
  const memberId = session.user.notionId ?? "";
  const backHref = role === "Admin" ? "/admin/servicos" : "/guide/services";
  // Admins get the fixed mobile admin bar (h-12) from the guide layout, so the
  // sticky header has to sit below it on small screens.
  const headerTop = role === "Admin" ? "top-12 md:top-0" : "top-0";

  return (
    <div className="min-h-screen bg-gray-50 pb-24">
      <Suspense fallback={<PageSkeleton backHref={backHref} headerTop={headerTop} />}>
        <TourPageContent id={id} role={role} email={email} memberId={memberId} backHref={backHref} headerTop={headerTop} />
      </Suspense>
    </div>
  );
}

// ── Skeleton shown while Notion data loads ────────────────────────────────────

function PageSkeleton({ backHref, headerTop }: { backHref: string; headerTop: string }) {
  return (
    <>
      <header className={`bg-white border-b border-gray-100 sticky ${headerTop} z-20`}>
        <div className="max-w-6xl mx-auto px-4 py-3 flex items-center gap-3">
          <Link href={backHref} className="text-gray-400 hover:text-gray-700">←</Link>
          <div className="flex-1 min-w-0 space-y-1.5">
            <div className="h-4 w-36 bg-gray-100 rounded animate-pulse" />
            <div className="h-3 w-48 bg-gray-100 rounded animate-pulse" />
          </div>
        </div>
      </header>
      <main className="max-w-6xl mx-auto px-4 py-5">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="space-y-5">
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 h-48 animate-pulse" />
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 h-28 animate-pulse" />
          </div>
          <div className="space-y-5">
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 h-32 animate-pulse" />
          </div>
        </div>
      </main>
    </>
  );
}

// ── Full page content (async — fetches all Notion data) ───────────────────────

async function TourPageContent({
  id,
  role,
  email,
  memberId,
  backHref,
  headerTop,
}: {
  id: string;
  role: string;
  email: string;
  memberId: string;
  backHref: string;
  headerTop: string;
}) {
  // Membros da equipa (Guide/Chef/Driver/Logistics) só veem as transações que
  // registaram ou pagaram, seja qual for a função no serviço ou o pago_por.
  const isTeamMember = TEAM_SLOT_ROLES.includes(role as TeamSlotRole);
  const canEditTeam = role === "Super Guide" || role === "Admin";
  const canSeeFinancials = role === "Super Guide" || role === "Admin";

  const [tour, txResult, fornecedores, teamMembers, emails, servicesList, clientsList, tasks, transportOptions] = await Promise.all([
    getTourById(id),
    isTeamMember
      ? getMemberTransactionsForTour(id, memberId).then((t) => ({ expenses: t, earnings: [] as Transaction[] }))
      : getExpensesAndEarningsForTour(id),
    getFornecedores(),
    getTeamMembers(),
    canSeeFinancials ? getSaleEmails(id) : Promise.resolve([]),
    canEditTeam ? getServiceTypesList() : Promise.resolve([]),
    canEditTeam ? getClientsList()      : Promise.resolve([]),
    getTasksForSale(id, role),
    canEditTeam ? getTransportOptions() : Promise.resolve([]),
  ]);
  const transportVehicles = [...new Set(transportOptions.map((o) => o.vehicle))];
  // Team members only open the services they're on (the ones listed for them).
  if (isTeamMember && !(await isMemberOnSale(memberId, id))) notFound();

  const transactions = canSeeFinancials ? txResult.expenses : txResult.expenses;
  const earnings     = canSeeFinancials ? txResult.earnings : [];
  if (!tour) notFound();

  // The role this person fills on THIS service decides which expense form they get
  // (e.g. a Guide booked as a second Chef logs "Pelo Chef" / "Chef Fee"). Falls back
  // to their account role when they aren't assigned, and never changes Admin/Super Guide.
  const me = TEAM_SLOT_ROLES.includes(role as TeamSlotRole)
    ? (teamMembers.find((m) => m.email === email) ?? null)
    : null;
  const myServiceRoles: TeamSlotRole[] = me ? [
    ...(tour.guideId === me.id ? ["Guide" as const] : []),
    ...(tour.chefId === me.id ? ["Chef" as const] : []),
    ...(tour.driverId === me.id ? ["Driver" as const] : []),
    ...(tour.logisticsId === me.id ? ["Logistics" as const] : []),
    ...(tour.decoradorId === me.id ? ["Decorador" as const] : []),
    ...tour.extraTeam.filter((m) => m.teamId === me.id).map((m) => m.role),
  ] : [];
  const expenseRole = myServiceRoles.length === 0 || myServiceRoles.includes(role as TeamSlotRole)
    ? role
    : myServiceRoles[0];
  const myName = me?.name;
  const memberNames = Object.fromEntries(teamMembers.map((m) => [m.id, m.name]));
  // Everyone on the service by role, primary slot first — feeds "Quem pagou?" for Admin/Super Guide.
  const roster: ServicePerson[] = [
    ...([
      [tour.guideId, tour.guideName, "Guide"],
      [tour.chefId, tour.chefName, "Chef"],
      [tour.driverId, tour.driverName, "Driver"],
      [tour.logisticsId, tour.logisticsName, "Logistics"],
      [tour.decoradorId, tour.decoradorName, "Decorador"],
    ] as [string | null, string, TeamSlotRole][])
      .filter(([teamId]) => !!teamId)
      .map(([teamId, name, role]) => ({ teamId: teamId!, name: name || memberNames[teamId!] || "—", role })),
    ...tour.extraTeam.map((m) => ({ teamId: m.teamId, name: m.name || memberNames[m.teamId] || "—", role: m.role })),
  ];
  const extraTeamForExpenses = tour.extraTeam
    .filter((m) => m.name)
    .map((m) => ({ name: m.name, role: EXPENSE_ROLE_LABEL[m.role] }));

  const steps = tour.service ? await getServiceSteps(tour.service) : [];
  const restaurants = tour.service ? await getServiceRestaurants(tour.service) : [];
  // Event registrations are Admin only.
  const showRegistrations = role === "Admin" && tour.serviceType === EVENT_SERVICE_TYPE;
  const registrations = showRegistrations ? await getRegistrationsForSale(id) : [];
  // Quotes (orçamentos) for event services — Admin only, several per event.
  const showQuotes = role === "Admin" && tour.serviceType === EVENT_SERVICE_TYPE;
  const [saleQuotes, quoteTemplates] = showQuotes
    ? await Promise.all([getQuoteList({ saleId: id }), getQuoteList({ templatesOnly: true })])
    : [[], []];
  // Menu and service sheet come from the event's quote. The team only gets the sheet
  // (no prices), and only once the quote is accepted.
  const menuQuote = tour.serviceType === EVENT_SERVICE_TYPE ? await getSaleMenuQuote(id, !showQuotes) : null;
  const sheet = menuQuote ? buildServiceSheet(menuQuote, menuQuote.lines) : [];
  const moments = sheet.filter((s) => s.key !== BEFORE && s.key !== AFTER);
  const tourDate = tour.date ? new Date(`${tour.date}T12:00:00`) : null;
  // Google's live hours win over the weekly schedule: they include holidays and closures.
  const googleStatus = tour.date
    ? await getGoogleStatusForDay(restaurants.map((r) => r.id), tour.date.slice(0, 10))
    : new Map<string, { closed: boolean; label: string }>();

  // Pay per team member: Admin/Super Guide see everyone (and set it in the team
  // editor); a team member sees their own value and invoice status.
  const [honorarios, defaultRates, agreedRates] = await Promise.all([
    canSeeFinancials || me ? getHonorariosForSale(id) : Promise.resolve([]),
    canEditTeam ? getDefaultRatesForService(tour.service || null, tour.date, tour.numGuests) : Promise.resolve(undefined),
    canEditTeam ? getAgreedRatesForSale(id) : Promise.resolve({} as Record<string, number>),
  ]);
  const agreedByMember = Object.fromEntries(
    Object.entries(agreedRates).map(([k, v]) => [k.split("|").slice(1).join("|"), v]),
  );
  const myPay = me ? honorarios.find((l) => l.teamId === me.id) : undefined;
  // Invoices split across services: the other parts, for the label on each expense.
  const splits = await getSplitSummaries(transactions.map((t) => t.splitGroupId));

  const totalSpent = transactions.reduce((s, t) => s + t.totalCost, 0); // negative values
  const faturacao  = earnings.reduce((s, t) => s + t.totalCost, 0);
  const lucro      = faturacao + totalSpent; // totalSpent is negative, so this subtracts
  const margem     = faturacao > 0 ? (lucro / faturacao) * 100 : null;
  const isClosed   = tour.expensesClosed;

  const categoryBreakdown = role === "Admin"
    ? computeCategoryBreakdown(transactions, fornecedores, roster)
    : [];
  const maxCategoryTotal = Math.max(0, ...categoryBreakdown.map((c) => c.total));

  // The quick "+ Adicionar despesa" button (header / bottom of the phone screen).
  const expenseButtonProps = {
    tourId: id,
    fornecedores,
    userRole: expenseRole,
    chefName: myName,
    guideName: myName,
    driverName: myName,
    logisticsName: myName,
    decoradorName: myName,
    roster,
    tourTeam: [
      tour.guideName ? { name: tour.guideName, role: "Guia" } : null,
      tour.chefName  ? { name: tour.chefName,  role: "Chef" } : null,
      tour.driverName ? { name: tour.driverName, role: "Motorista" } : null,
      tour.logisticsName ? { name: tour.logisticsName, role: "Logistics" } : null,
      tour.decoradorName ? { name: tour.decoradorName, role: "Decorador" } : null,
      ...extraTeamForExpenses
    ].filter(Boolean) as { name: string; role: string }[],
  };


  // ── Index: one row per section with its key fact ──────────────────────────
  const today = new Date().toISOString().slice(0, 10);
  const topTasks = tasks.filter((t) => !t.parentId);
  const openTasks = topTasks.filter((t) => t.status !== "Done");
  const overdueTasks = openTasks.filter((t) => t.dueDate && t.dueDate < today);
  const emailThreads = new Set(emails.map((e) => e.threadId)).size || tour.threadIds.length;
  // A restaurant without a filled-in schedule is unknown, not closed, so it raises no warning.
  const dayStatus = tourDate
    ? restaurants
        .filter((r) => googleStatus.has(r.id) || r.hours.some((h) => !isRowClosed(h)))
        .map((r) => ({ id: r.id, name: r.name, live: googleStatus.has(r.id), ...(googleStatus.get(r.id) ?? getOpenStatusForDate(r.hours, tourDate)) }))
    : [];
  const closedOnDay = dayStatus.filter((r) => r.closed);
  const openOnDay = dayStatus.filter((r) => !r.closed);
  const showClosedWarning = closedOnDay.length > 0 && !!tour.date && tour.date.slice(0, 10) >= lisbonToday();
  const unpaidRegistrations = registrations.filter((r) => r.paymentStatus !== "Feito").length;
  const honorariosMissing = honorarios.filter((l) => l.status === "missing" && !l.untracked).length;
  const biggestExpense = transactions.reduce<Transaction | null>(
    (big, t) => (!big || Math.abs(t.totalCost) > Math.abs(big.totalCost) ? t : big),
    null,
  );
  const showEmails = canSeeFinancials && tour.threadIds.length > 0;
  const showHonorarios = canSeeFinancials && honorarios.length > 0;

  const operacao: SectionRow[] = [
    {
      id: "equipa",
      label: "Equipa",
      summary: roster.length
        ? roster.map((p) => `${p.name.split(" ")[0]} (${EXPENSE_ROLE_LABEL[p.role].toLowerCase()})`).join(" · ")
        : "Ninguém atribuído",
      value: roster.length ? String(roster.length) : undefined,
      tone: roster.length ? "default" : "bad",
    },
    {
      id: "tarefas",
      label: "Tarefas",
      summary: overdueTasks.length
        ? `${overdueTasks.length} em atraso: ${overdueTasks[0].name}`
        : openTasks.length
          ? `Próxima: ${openTasks[0].name}`
          : topTasks.length ? "Tudo feito" : "Sem tarefas",
      value: topTasks.length ? `${topTasks.length - openTasks.length}/${topTasks.length}` : undefined,
      tone: overdueTasks.length ? "bad" : topTasks.length && !openTasks.length ? "good" : "default",
    },
    ...(showQuotes ? [{
      id: "orcamentos",
      label: "Orçamentos",
      summary: saleQuotes[0]?.name ?? "Nenhum orçamento",
      value: saleQuotes.length ? String(saleQuotes.length) : undefined,
    }] : []),
    ...(showQuotes ? [{
      id: "menu",
      label: "Menu",
      summary: moments.length ? moments.map((m) => m.title).join(" → ") : "Sem momentos definidos",
      value: moments.length ? String(moments.length) : undefined,
    }] : []),
    ...(sheet.length ? [{
      id: "folha-servico",
      label: "Folha de serviço",
      summary: menuQuote?.status === "Aceite" ? "Passos da equipa em cada momento" : "Rascunho: a equipa ainda não vê",
    }] : []),
    ...(showRegistrations ? [{
      id: "inscricoes",
      label: "Inscrições",
      summary: unpaidRegistrations ? `${unpaidRegistrations} por pagar` : registrations.length ? "Todas pagas" : "Sem inscrições",
      value: `${registrations.length}${tour.numGuests ? `/${tour.numGuests}` : ""}`,
      tone: unpaidRegistrations ? "bad" as const : "default" as const,
    }] : []),
    {
      id: "passos",
      label: "Passos do serviço",
      summary: steps.length ? steps.map((st) => st.title).join(" → ") : "Sem passos definidos",
      value: steps.length ? String(steps.length) : undefined,
    },
    {
      id: "restaurantes",
      label: "Restaurantes",
      summary: !restaurants.length ? "Sem restaurantes sugeridos"
        : closedOnDay.length ? `Fechado no dia: ${closedOnDay.map((r) => r.name.trim()).join(", ")}`
        : dayStatus.length ? `${openOnDay.length} aberto${openOnDay.length === 1 ? "" : "s"} no dia`
        : restaurants.map((r) => r.name).join(" · "),
      value: restaurants.length ? String(restaurants.length) : undefined,
      tone: showClosedWarning ? "bad" : "default",
    },
  ];

  const dinheiro: SectionRow[] = [
    {
      id: "despesas",
      label: "Despesas",
      summary: join(
        isClosed && "Fechado",
        transactions.length ? plural(transactions.length, "despesa", "despesas") : "Ainda sem despesas",
        biggestExpense && `maior: ${biggestExpense.supplier || "—"} €${Math.abs(biggestExpense.totalCost).toFixed(2)}`,
      ),
      value: transactions.length ? `€${Math.abs(totalSpent).toFixed(2)}` : undefined,
    },
    ...(canSeeFinancials ? [{
      id: "financas",
      label: "Finanças",
      summary: join(`Faturação €${faturacao.toFixed(2)}`, margem !== null && `margem ${margem.toFixed(1)}%`),
      value: `€${lucro.toFixed(2)}`,
      tone: lucro < 0 ? "bad" as const : faturacao > 0 ? "good" as const : "default" as const,
    }] : []),
    ...(showHonorarios ? [{
      id: "honorarios",
      label: "Honorários",
      summary: honorariosMissing
        ? `${plural(honorariosMissing, "fatura", "faturas")} em falta`
        : join(...honorarios.map((l) => `${l.memberName.split(" ")[0]}: ${HONORARIOS_STATUS[l.status].label.toLowerCase()}`)),
      value: euro(honorarios.reduce((sum, l) => sum + (l.expected ?? 0), 0)),
      tone: honorariosMissing ? "bad" as const : "default" as const,
    }] : []),
    ...(myPay ? [{
      id: "meu-pagamento",
      label: "O meu pagamento",
      summary: HONORARIOS_STATUS[myPay.status].label,
      value: euro(myPay.expected),
      tone: myPay.status === "paid" ? "good" as const : myPay.status === "missing" ? "bad" as const : "default" as const,
    }] : []),
  ];

  const groups: SectionGroup[] = [
    { label: "Operação", rows: operacao },
    { label: "Dinheiro", rows: dinheiro },
    ...(showEmails ? [{
      label: "Comunicação",
      rows: [{ id: "emails", label: "Emails", summary: emails[0]?.subject || "Sem emails carregados", value: String(emailThreads) }],
    }] : []),
  ];

  const sections: Record<string, ReactNode> = {
    equipa: (
      <>
            {/* Team */}
            <section id="equipa" className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
              <div className="px-4 py-3 border-b border-gray-50">
                <h2 className="text-sm font-semibold text-gray-700">Equipa</h2>
              </div>
              <div className="px-4 py-3">
                {canEditTeam ? (
                  <TeamPicker
                    tourId={id}
                    guideId={tour.guideId}
                    guideName={tour.guideName}
                    guidePhone={teamMembers.find(m => m.id === tour.guideId)?.phone}
                    chefId={tour.chefId}
                    chefName={tour.chefName}
                    chefPhone={teamMembers.find(m => m.id === tour.chefId)?.phone}
                    driverId={tour.driverId}
                    driverName={tour.driverName}
                    driverPhone={teamMembers.find(m => m.id === tour.driverId)?.phone}
                    logisticsId={tour.logisticsId}
                    logisticsName={tour.logisticsName}
                    logisticsPhone={teamMembers.find(m => m.id === tour.logisticsId)?.phone}
                    decoradorId={tour.decoradorId}
                    decoradorName={tour.decoradorName}
                    decoradorPhone={teamMembers.find(m => m.id === tour.decoradorId)?.phone}
                    extraTeam={tour.extraTeam}
                    teamMembers={teamMembers}
                    defaultRates={defaultRates}
                    agreedRates={agreedByMember}
                  />
                ) : (
                  <div className="space-y-3">
                    <TeamMemberField
                      label="Guia"
                      name={tour.guideName || "—"}
                      phone={teamMembers.find(m => m.id === tour.guideId)?.phone}
                    />
                    <TeamMemberField
                      label="Chef"
                      name={tour.chefName || "—"}
                      phone={teamMembers.find(m => m.id === tour.chefId)?.phone}
                    />
                    <TeamMemberField
                      label="Driver"
                      name={tour.driverName || "—"}
                      phone={teamMembers.find(m => m.id === tour.driverId)?.phone}
                    />
                    <TeamMemberField
                      label="Logistics"
                      name={tour.logisticsName || "—"}
                      phone={teamMembers.find(m => m.id === tour.logisticsId)?.phone}
                    />
                    <TeamMemberField
                      label="Decorador"
                      name={tour.decoradorName || "—"}
                      phone={teamMembers.find(m => m.id === tour.decoradorId)?.phone}
                    />
                    {tour.extraTeam.map((m) => (
                      <TeamMemberField
                        key={`${m.role}-${m.teamId}`}
                        label={EXTRA_ROLE_LABEL[m.role]}
                        name={m.name || "—"}
                        phone={teamMembers.find(t => t.id === m.teamId)?.phone}
                      />
                    ))}
                  </div>
                )}
              </div>
            </section>
      </>
    ),
    tarefas: (
      <>
            {/* Tasks */}
            <div id="tarefas"><TourTaskList tourId={id} tasks={tasks} canManage={canEditTeam} /></div>
      </>
    ),
    ...(showQuotes ? { orcamentos: (
      <>
            {/* Quotes — event services only, Admin only */}
            {showQuotes && (
              <div id="orcamentos"><SaleQuotes
                saleId={id}
                serviceId={tour.service || null}
                quotes={saleQuotes}
                templates={quoteTemplates.map((t) => ({ id: t.id, name: t.name, serviceId: t.serviceId, pricePerPax: t.totals.pricePerPax }))}
              /></div>
            )}
      </>
    ) } : {}),
    ...(showQuotes ? { menu: (
      <SaleMenu
        saleId={id}
        quote={menuQuote ? { id: menuQuote.id, name: menuQuote.name, status: menuQuote.status } : null}
        sections={sheet}
      />
    ) } : {}),
    ...(sheet.length ? { "folha-servico": (
      <ServiceSheet
        heading={[
          join(tour.serviceName, heroDate(tour.date, tour.startTime, tour.endTime), `${menuQuote!.guests} pax`),
          tour.meetingPoint,
          tour.dietaryRestrictions && `Restrições: ${tour.dietaryRestrictions}`,
        ].filter((h): h is string => !!h)}
        sections={sheet}
        draft={showQuotes ? menuQuote!.status !== "Aceite" : undefined}
        bookedGuests={showQuotes && tour.numGuests && tour.numGuests !== menuQuote!.guests ? tour.numGuests : undefined}
      />
    ) } : {}),
    ...(showRegistrations ? { inscricoes: (
      <>
            {/* Registrations — event services only, Admin only */}
            {showRegistrations && (
              <div id="inscricoes"><EventRegistrations
                tourId={id}
                saleRef={tour.saleId}
                registrations={registrations}
                numGuests={tour.numGuests}
              /></div>
            )}
      </>
    ) } : {}),
    passos: (
      <>
            {steps.length === 0 && <CatalogEmpty title="Passos do Serviço" what="passos" serviceId={tour.service} canEdit={role === "Admin"} />}
            {/* Steps — from the service catalog, visible to everyone */}
            {steps.length > 0 && (
              <section id="passos" className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
                <div className="px-4 py-3 border-b border-gray-50">
                  <h2 className="text-sm font-semibold text-gray-700">Passos do Serviço</h2>
                </div>
                <ol className="divide-y divide-gray-50">
                  {steps.map((step, i) => (
                    <li key={step.id} className="px-4 py-3 flex items-start gap-3">
                      <span className="w-6 h-6 rounded-full bg-brand/10 text-brand text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">{i + 1}</span>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-gray-800">{step.title}</p>
                        {step.description && <p className="text-sm text-gray-500 mt-0.5 whitespace-pre-line">{step.description}</p>}
                      </div>
                    </li>
                  ))}
                </ol>
              </section>
            )}
      </>
    ),
    restaurantes: (
      <>
            {restaurants.length === 0 && <CatalogEmpty title="Restaurantes Sugeridos" what="restaurantes" serviceId={tour.service} canEdit={role === "Admin"} />}
            {/* Suggested restaurants — from the service catalog, visible to everyone */}
            {restaurants.length > 0 && (
              <section id="restaurantes" className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
                <div className="px-4 py-3 border-b border-gray-50">
                  <h2 className="text-sm font-semibold text-gray-700">Restaurantes Sugeridos</h2>
                </div>
                <ul className="divide-y divide-gray-50">
                  {restaurants.map((r) => {
                    const google = googleStatus.get(r.id);
                    const status = google ?? (tourDate ? getOpenStatusForDate(r.hours, tourDate) : null);
                    return (
                      <li key={r.id} className={`px-4 py-3 ${status?.closed ? "bg-red-50" : ""}`}>
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-semibold text-gray-800">{r.name}</p>
                            {r.address && <p className="text-xs text-gray-400 mt-0.5">{r.address}</p>}
                          </div>
                          {status && (
                            <span className={`text-xs px-2 py-0.5 rounded-full font-semibold shrink-0 ${status.closed ? "bg-red-100 text-red-700" : "bg-emerald-100 text-emerald-700"}`}>
                              {status.closed ? "Fechado" : "Aberto"}
                            </span>
                          )}
                        </div>
                        {status && <p className="text-xs text-gray-400 mt-1">{status.label} — dia do tour{google ? " · Google Maps" : ""}</p>}
                        <div className="flex flex-wrap gap-1 mt-2">
                          {WEEKDAY_LABELS.map((label, i) => {
                            const row = r.hours.find((h) => h.dayOfWeek === i);
                            const closed = isRowClosed(row);
                            const isTourDay = tourDate?.getDay() === i;
                            return (
                              <span
                                key={i}
                                title={closed ? `${label}: fechado` : `${label}: ${formatDayHours(row)}`}
                                className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${closed ? "bg-gray-50 text-gray-300" : "bg-emerald-50 text-emerald-700"} ${isTourDay ? "ring-2 ring-brand" : ""}`}
                              >
                                {label.slice(0, 3)}
                              </span>
                            );
                          })}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
      </>
    ),
    despesas: (
      <>
            {/* Expenses */}
            <section id="despesas">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-semibold text-gray-700">
                  Despesas
                  <span className="ml-2 text-gray-400 font-normal">
                    €{totalSpent.toFixed(2)}
                  </span>
                </h2>
              </div>
              <ExpenseList transactions={transactions} tourId={id} isClosed={isClosed} fornecedores={fornecedores} guideName={tour.guideName} chefName={tour.chefName} driverName={tour.driverName} logisticsName={tour.logisticsName} decoradorName={tour.decoradorName} memberNames={memberNames} extraTeam={extraTeamForExpenses} roster={roster} userRole={role} splits={splits} />
            </section>
            {/* Close Tour — only admins */}
            {!isClosed && role === "Admin" && (
              <form
                action={async () => {
                  "use server";
                  await closeTourAction(id);
                }}
              >
                <button
                  type="submit"
                  className="w-full bg-ink text-white font-semibold py-3.5 rounded-2xl text-sm hover:bg-port transition-colors active:scale-[0.98] tracking-wide"
                >
                  Fechar Serviço e Despesas
                </button>
              </form>
            )}
      </>
    ),
    ...(canSeeFinancials ? { financas: (
      <>
            {/* Finance: KPIs, cost categories, honorários, earnings */}
            <div id="financas" className="space-y-5">
              {/* Financial KPIs — Super Guide / Admin only */}
              {canSeeFinancials && (
                <section className="grid grid-cols-2 gap-3">
                  <KpiCard label="Faturação" value={`€${faturacao.toFixed(2)}`} color="text-emerald-600" />
                  <KpiCard label="Custos"    value={`€${totalSpent.toFixed(2)}`} color="text-red-500" />
                  <KpiCard
                    label="Lucro"
                    value={`€${lucro.toFixed(2)}`}
                    color={lucro >= 0 ? "text-emerald-600" : "text-red-500"}
                  />
                  <KpiCard
                    label="Margem de Lucro"
                    value={margem !== null ? `${margem.toFixed(1)}%` : "—"}
                    color={margem !== null && margem >= 0 ? "text-emerald-600" : "text-red-500"}
                  />
                </section>
              )}

              {/* Custos por Categoria — Admin only */}
              {role === "Admin" && categoryBreakdown.length > 0 && (
                <section className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
                  <div className="px-4 py-3 border-b border-gray-50">
                    <h2 className="text-sm font-semibold text-gray-700">Custos por Categoria</h2>
                  </div>
                  <ul className="divide-y divide-gray-50">
                    {categoryBreakdown.map(({ label, total, subs }) => (
                      <li key={label} className="px-4 py-2.5">
                        <details className="group">
                        <summary className={`list-none [&::-webkit-details-marker]:hidden ${subs.length ? "cursor-pointer" : "pointer-events-none"}`}>
                        <div className="flex items-center justify-between gap-3 mb-1.5">
                          <span
                            className={`text-xs px-2 py-0.5 rounded-full font-medium ${categoriaBadgeClass(label)}`}
                          >
                            {label}
                            {subs.length > 0 && <span className="ml-1 opacity-60 group-open:hidden">▸</span>}
                            {subs.length > 0 && <span className="ml-1 opacity-60 hidden group-open:inline">▾</span>}
                          </span>
                          <span className="text-sm font-semibold text-gray-800">
                            €{total.toFixed(2)}
                            {totalSpent !== 0 && (
                              <span className="text-xs font-normal text-gray-400 ml-1">
                                {((total / Math.abs(totalSpent)) * 100).toFixed(0)}%
                              </span>
                            )}
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-gray-100 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-brand"
                            style={{ width: `${maxCategoryTotal > 0 ? (total / maxCategoryTotal) * 100 : 0}%` }}
                          />
                        </div>
                        </summary>
                        {subs.length > 0 && (
                          <ul className="mt-2 ml-2 pl-3 border-l border-gray-100 space-y-1">
                            {subs.map((sub) => (
                              <li key={sub.label} className="flex items-center justify-between gap-3 text-xs">
                                <span className="text-gray-600">{sub.label}</span>
                                <span className="tabular-nums text-gray-700">
                                  €{sub.total.toFixed(2)}
                                  <span className="text-gray-400 ml-1">{total > 0 ? ((sub.total / total) * 100).toFixed(0) : 0}%</span>
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                        </details>
                      </li>
                    ))}
                  </ul>
                </section>
              )}


              {/* Earning transactions — Super Guide / Admin only */}
              {canSeeFinancials && (
                <EarningList
                  earnings={earnings}
                  tourId={id}
                  isAdmin={role === "Admin"}
                  tourDate={tour.date}
                  tourReference={tour.saleId}
                />
              )}
            </div>
      </>
    ) } : {}),
    ...(showHonorarios ? { honorarios: <HonorariosPanel lines={honorarios} /> } : {}),
    ...(myPay ? { "meu-pagamento": (
      <>
            {/* Team member's own pay for this service */}
            {myPay && <div id="meu-pagamento"><MyPayCard line={myPay} /></div>}
      </>
    ) } : {}),
    ...(showEmails ? { emails: (
      <>
            {/* Emails — Super Guide / Admin only */}
            {canSeeFinancials && <div id="emails"><SaleEmails emails={emails} threadIds={tour.threadIds} /></div>}
      </>
    ) } : {}),
  };

  // Service info: always on the main view, right under the essentials card.
  const infoCard = (
    <section className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
      {canEditTeam ? (
        <ServiceInfoEditor
          tourId={id}
          status={tour.status}
          serviceType={tour.serviceType}
          serviceName={tour.serviceName}
          serviceId={tour.service}
          clientName={tour.clientName}
          clientId={tour.client}
          numGuests={tour.numGuests}
          names={tour.names}
          phoneNumber={tour.phoneNumber}
          notes={tour.notes}
          meetingPoint={tour.meetingPoint}
          dietaryRestrictions={tour.dietaryRestrictions}
          mobilityRestrictions={tour.mobilityRestrictions}
          emergencyContact={tour.emergencyContact}
          notionId={tour.saleId}
          date={tour.date}
          requestDate={tour.requestDate}
          startTime={tour.startTime}
          endTime={tour.endTime}
          services={servicesList}
          clients={clientsList}
          transportVehicle={tour.transportVehicle}
          children={tour.children}
          transportVehicles={transportVehicles}
        />
      ) : (
        <>
          <div className="px-4 py-3 border-b border-gray-50">
            <h2 className="text-sm font-semibold text-gray-700">Informação do Serviço</h2>
          </div>
          <ServiceInfoView
            status={tour.status}
            serviceType={tour.serviceType}
            serviceName={tour.serviceName}
            numGuests={tour.numGuests}
            names={tour.names}
            phoneNumber={tour.phoneNumber}
            meetingPoint={tour.meetingPoint}
            notes={tour.notes}
            dietaryRestrictions={tour.dietaryRestrictions}
            mobilityRestrictions={tour.mobilityRestrictions}
          />
        </>
      )}
    </section>
  );

  const indexFooter = role === "Admin" ? (
    <>
      {/* Delete Sale — only admins */}
      {role === "Admin" && (
        <DeleteSaleButton
          action={async () => {
            "use server";
            await requireRole(["Admin"]);
            await deleteSale(id);
            redirect("/admin/servicos");
          }}
        />
      )}
    </>
  ) : null;

  // ── Essentials card: what everyone needs before opening anything ───────────
  const hero = (
    <section className="bg-brand text-white rounded-3xl p-5 shadow-sm">
      <p className="text-sm text-white/80 truncate">{join(tour.serviceName, canEditTeam && tour.clientName) || tour.saleId}</p>
      <p className="mt-1 text-2xl font-bold tracking-tight first-letter:uppercase">{heroDate(tour.date, tour.startTime, tour.endTime)}</p>
      <p className="mt-1 text-[15px]">
        {join(tour.numGuests ? `${tour.numGuests} pax` : null, tour.meetingPoint) || "—"}
      </p>
      {(tour.phoneNumber || tour.meetingPoint) && (
        <div className="mt-3 grid grid-cols-2 gap-2">
          {tour.phoneNumber && (
            <a
              href={`tel:${tour.phoneNumber}`}
              className="h-11 flex items-center justify-center rounded-xl bg-white text-ink text-sm font-semibold hover:bg-gray-100 transition-colors"
            >
              Ligar ao cliente
            </a>
          )}
          {tour.meetingPoint && (
            <MapsLink
              location={tour.meetingPoint}
              className="h-11 flex items-center justify-center rounded-xl bg-white/15 text-white text-sm font-semibold hover:bg-white/25 transition-colors"
            >
              Mapa
            </MapsLink>
          )}
        </div>
      )}
    </section>
  );

  return (
    <>
      {/* Header */}
      <header className={`bg-white border-b border-gray-100 sticky ${headerTop} z-20`}>
        <div className="max-w-6xl mx-auto px-4 py-3 flex items-center gap-3">
          <Link href={backHref} className="text-gray-400 hover:text-gray-700">←</Link>
          <div className="flex-1 min-w-0">
            <h1 className="text-base font-semibold text-gray-900 truncate">{tour.saleId}</h1>
            <p className="text-xs text-gray-500">{formatDate(tour.date, tour.startTime)}</p>
          </div>
          {isClosed ? (
            <span className="text-xs bg-gray-100 text-gray-500 px-2 py-1 rounded-full font-medium">
              Fechado
            </span>
          ) : (
            <AddExpenseButton {...expenseButtonProps} variant="page" avoidCorner={role === "Admin"} />
          )}
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 py-5">
        {showClosedWarning && <ClosedRestaurantsBanner closed={closedOnDay} open={openOnDay} />}
        <ServiceSections hero={hero} info={infoCard} footer={indexFooter} groups={groups} sections={sections} defaultWide="despesas" />
      </main>
    </>
  );
}

// ── Sub-components ────────────────────────────────────────────────────────────

/** Steps / restaurants come from the service catalog; say so when it has none. */
function CatalogEmpty({ title, what, serviceId, canEdit }: { title: string; what: "passos" | "restaurantes"; serviceId: string | null; canEdit: boolean }) {
  return (
    <section className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
      <div className="px-4 py-3 border-b border-gray-50">
        <h2 className="text-sm font-semibold text-gray-700">{title}</h2>
      </div>
      <div className="px-4 py-5 space-y-3">
        <p className="text-sm text-gray-500">
          {serviceId
            ? `Este serviço ainda não tem ${what === "passos" ? "passos definidos" : "restaurantes sugeridos"} no catálogo.`
            : "Esta venda não tem um serviço do catálogo associado."}
        </p>
        {canEdit && serviceId && (
          <Link
            href={`/admin/produtos/${serviceId}#${what}`}
            className="inline-flex text-sm font-semibold text-white bg-brand hover:bg-brand-hover px-4 py-2 rounded-xl transition-colors"
          >
            {what === "passos" ? "Adicionar passos no catálogo" : "Adicionar restaurantes no catálogo"}
          </Link>
        )}
      </div>
    </section>
  );
}

function KpiCard({ label, value, color }: { label: string; value: string; color: string }) {
  return (
    <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4">
      <p className="text-xs text-gray-500 mb-1">{label}</p>
      <p className={`text-lg font-bold ${color}`}>{value}</p>
    </div>
  );
}

function TeamMemberField({
  label,
  name,
  phone,
}: {
  label: string;
  name: string;
  phone?: string;
}) {
  return (
    <div>
      <p className="text-xs text-gray-500 mb-1">{label}</p>
      <div className="flex items-center gap-2">
        <p className="text-sm text-gray-800 font-medium flex-1">{name}</p>
        {phone && (
          <a
            href={`tel:${phone}`}
            className="text-brand hover:text-ink transition-colors p-1 flex-shrink-0"
            aria-label={`Call ${name}`}
            title={`Call ${name}`}
          >
            <svg
              className="w-5 h-5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"></path>
            </svg>
          </a>
        )}
      </div>
    </div>
  );
}
