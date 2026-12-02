import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import Link from "next/link";
import { getTeamMemberById, getTeamMembers } from "@/lib/notion";
import { getMemberPayments, ROLE_LABEL, type HonorariosLine, type DespesaLine, type PayTx } from "@/lib/teamPay";
import { euro } from "@/components/HonorariosPanel";
import { NO_HONORARIOS_ROLES } from "@/lib/constants";

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(`${iso}T00:00:00`).toLocaleDateString("pt-PT", { day: "numeric", month: "short", year: "numeric" });
}

const sum = (xs: number[]) => xs.reduce((s, n) => s + n, 0);

export default async function PagamentosPage({
  searchParams,
}: {
  searchParams: Promise<{ member?: string }>;
}) {
  const session = await auth();
  if (!session) redirect("/login");
  const role = session.user.role;
  const isAdmin = role === "Admin";
  const { member: memberParam } = await searchParams;

  // Team members see their own pay; Admin can open anyone's (?member=<team id>).
  const memberId = isAdmin && memberParam ? memberParam : (session.user.notionId ?? "");
  if (!isAdmin && NO_HONORARIOS_ROLES.includes(role)) redirect("/");

  const [member, data, team] = await Promise.all([
    memberId ? getTeamMemberById(memberId) : Promise.resolve(null),
    getMemberPayments(memberId),
    isAdmin ? getTeamMembers() : Promise.resolve([]),
  ]);

  const year = new Date().getFullYear();
  const paidThisYear = (t: PayTx) => (t.paidDate ?? t.date ?? "").startsWith(String(year));
  const totals = {
    toInvoice: sum(data.toInvoice.map((l) => l.expected ?? 0)),
    invoicedUnpaid: sum(data.invoicedUnpaid.map((l) => l.invoices.filter((t) => !t.paid).reduce((s, t) => s + t.amount, 0))),
    despesasUnpaid: sum(data.despesasUnpaid.map((d) => d.amount)),
    paidHonorarios: sum(data.paidHonorarios.map((t) => t.amount)),
    paidDespesas: sum(data.despesasPaid.map((d) => d.amount)),
    paidYear: sum([...data.paidHonorarios, ...data.despesasPaid].filter(paidThisYear).map((t) => t.amount)),
    upcoming: sum(data.upcoming.map((l) => l.expected ?? 0)),
  };

  return (
    <div className="min-h-screen bg-[#667470] text-[#32373c]">
      <header className="bg-[#7b8b87] sticky top-0 z-10">
        <div className="max-w-3xl mx-auto px-4 py-3 flex items-center gap-3">
          <Link href={isAdmin ? "/admin/honorarios" : "/guide"} className="text-white/60 hover:text-white text-lg leading-none">←</Link>
          <h1 className="text-sm font-semibold text-white flex-1">
            Pagamentos{isAdmin && member ? ` · ${member.name}` : ""}
          </h1>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 py-6 space-y-6">
        {isAdmin && (
          <form className="flex gap-2">
            <select
              name="member"
              defaultValue={memberId}
              className="flex-1 rounded-xl border border-white/20 bg-white px-3 py-2 text-sm"
              aria-label="Membro da equipa"
            >
              <option value="">— Escolher membro —</option>
              {team.filter((m) => !m.isCompany && !NO_HONORARIOS_ROLES.includes(m.role)).map((m) => (
                <option key={m.id} value={m.id}>{m.name}</option>
              ))}
            </select>
            <button className="bg-[#32373c] text-white text-xs font-semibold px-4 rounded-xl">Ver</button>
          </form>
        )}

        {/* Summary */}
        <section className="grid grid-cols-2 gap-3">
          <Kpi label="Faturas a adicionar" value={String(data.toInvoice.length)} sub={totals.toInvoice ? `≈ ${euro(totals.toInvoice)}` : undefined} tone={data.toInvoice.length ? "text-red-600" : "text-gray-800"} />
          <Kpi label="Honorários por receber" value={euro(totals.invoicedUnpaid)} sub={`${data.invoicedUnpaid.length} fatura(s)`} tone="text-amber-600" />
          <Kpi label="Despesas por reembolsar" value={euro(totals.despesasUnpaid)} sub={`${data.despesasUnpaid.length} despesa(s)`} tone="text-amber-600" />
          <Kpi label={`Recebido em ${year}`} value={euro(totals.paidYear)} sub={`Total: ${euro(totals.paidHonorarios + totals.paidDespesas)}`} tone="text-emerald-700" />
        </section>

        <Section
          title="Faturas de honorários a adicionar"
          hint="Serviços já realizados sem a tua fatura. Abre o serviço → Despesas → + → Fatura de Serviço."
          empty="Nenhuma fatura em falta 🎉"
          count={data.toInvoice.length}
        >
          {data.toInvoice.map((l) => <ServiceRow key={l.saleId} line={l} amount={l.expected} badge={{ text: "Em falta", cls: "bg-red-100 text-red-700" }} />)}
        </Section>

        <Section
          title="Honorários faturados por pagar"
          empty="Nenhuma fatura a aguardar pagamento."
          count={data.invoicedUnpaid.length}
          total={totals.invoicedUnpaid}
        >
          {data.invoicedUnpaid.map((l) => (
            <ServiceRow
              key={l.saleId}
              line={l}
              amount={l.invoices.filter((t) => !t.paid).reduce((s, t) => s + t.amount, 0)}
              detail={l.invoices.map((t) => t.invoiceId).filter(Boolean).join(", ") || undefined}
              badge={{ text: "Por pagar", cls: "bg-amber-100 text-amber-700" }}
            />
          ))}
        </Section>

        <Section
          title="Despesas por reembolsar"
          hint="Despesas que pagaste do teu bolso."
          empty="Nenhuma despesa por reembolsar."
          count={data.despesasUnpaid.length}
          total={totals.despesasUnpaid}
        >
          {data.despesasUnpaid.map((d) => <DespesaRow key={d.id} d={d} />)}
        </Section>

        <Section
          title="Próximos serviços"
          hint="O valor que vais receber por cada serviço."
          empty="Sem serviços agendados."
          count={data.upcoming.length}
          total={totals.upcoming}
        >
          {data.upcoming.map((l) => <ServiceRow key={l.saleId} line={l} amount={l.expected} />)}
        </Section>

        <Section
          title="Pago até agora"
          empty="Ainda sem pagamentos registados."
          count={data.paidHonorarios.length + data.despesasPaid.length}
          total={totals.paidHonorarios + totals.paidDespesas}
          defaultClosed
        >
          <li className="px-4 py-2 bg-gray-50 text-xs text-gray-500 flex justify-between">
            <span>Honorários {euro(totals.paidHonorarios)}</span>
            <span>Despesas {euro(totals.paidDespesas)}</span>
          </li>
          {[
            ...data.paidHonorarios.map((t) => ({ t, kind: "Honorários" })),
            ...data.despesasPaid.map((t) => ({ t, kind: "Despesa" })),
          ]
            .sort((a, b) => (b.t.paidDate ?? b.t.date ?? "").localeCompare(a.t.paidDate ?? a.t.date ?? ""))
            .map(({ t, kind }) => (
              <li key={t.id} className="px-4 py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-gray-800 truncate">
                    {t.saleId ? <Link href={`/guide/tours/${t.saleId}`} className="hover:underline">{t.label || "Serviço"}</Link> : (t.label || "—")}
                  </p>
                  <p className="text-xs text-gray-400">{kind} · pago {fmtDate(t.paidDate ?? t.date)}</p>
                </div>
                <span className="text-sm font-semibold text-emerald-700">{euro(t.amount)}</span>
              </li>
            ))}
        </Section>
      </main>
    </div>
  );
}

function Kpi({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone: string }) {
  return (
    <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4">
      <p className="text-xs text-gray-500 mb-1">{label}</p>
      <p className={`text-lg font-bold ${tone}`}>{value}</p>
      {sub && <p className="text-[11px] text-gray-400 mt-0.5">{sub}</p>}
    </div>
  );
}

function Section({
  title, hint, empty, count, total, defaultClosed, children,
}: {
  title: string; hint?: string; empty: string; count: number; total?: number; defaultClosed?: boolean; children: React.ReactNode;
}) {
  return (
    <details open={!defaultClosed} className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden group">
      <summary className="px-4 py-3 border-b border-gray-50 cursor-pointer list-none flex items-center justify-between gap-3">
        <span className="text-sm font-semibold text-gray-700">
          {title} <span className="text-gray-400 font-normal">({count})</span>
        </span>
        <span className="flex items-center gap-2">
          {total != null && total > 0 && <span className="text-sm font-semibold text-gray-700">{euro(total)}</span>}
          <span className="text-gray-300 group-open:rotate-90 transition-transform">›</span>
        </span>
      </summary>
      {hint && <p className="px-4 pt-2 text-xs text-gray-400">{hint}</p>}
      {count === 0 ? (
        <p className="px-4 py-4 text-sm text-gray-400">{empty}</p>
      ) : (
        <ul className="divide-y divide-gray-50">{children}</ul>
      )}
    </details>
  );
}

function ServiceRow({
  line, amount, detail, badge,
}: {
  line: HonorariosLine; amount: number | null; detail?: string; badge?: { text: string; cls: string };
}) {
  return (
    <li>
      <Link href={`/guide/tours/${line.saleId}`} className="px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-gray-50">
        <div className="min-w-0">
          <p className="text-sm font-medium text-gray-800 truncate">{line.saleRef || line.serviceName || "Serviço"}</p>
          <p className="text-xs text-gray-400 truncate">
            {fmtDate(line.date)} · {line.roles.map((r) => ROLE_LABEL[r]).join(", ")}
            {line.serviceName && line.saleRef ? ` · ${line.serviceName}` : ""}
            {detail ? ` · ${detail}` : ""}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {badge && <span className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${badge.cls}`}>{badge.text}</span>}
          <span className="text-sm font-semibold text-gray-800">{amount != null ? euro(amount) : "—"}</span>
        </div>
      </Link>
    </li>
  );
}

function DespesaRow({ d }: { d: DespesaLine }) {
  const content = (
    <>
      <div className="min-w-0">
        <p className="text-sm font-medium text-gray-800 truncate">{d.label || "Despesa"}</p>
        <p className="text-xs text-gray-400 truncate">
          {fmtDate(d.date)}{d.saleRef ? ` · ${d.saleRef}` : ""}{!d.hasInvoice ? " · falta fatura" : ""}
        </p>
      </div>
      <span className="text-sm font-semibold text-gray-800 shrink-0">{euro(d.amount)}</span>
    </>
  );
  return (
    <li>
      {d.saleId ? (
        <Link href={`/guide/tours/${d.saleId}`} className="px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-gray-50">{content}</Link>
      ) : (
        <div className="px-4 py-2.5 flex items-center justify-between gap-3">{content}</div>
      )}
    </li>
  );
}
