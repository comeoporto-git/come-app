import type { HonorariosLine, HonorariosStatus } from "@/lib/teamPay";
import { ROLE_LABEL } from "@/lib/teamPay";

export const HONORARIOS_STATUS: Record<HonorariosStatus, { label: string; className: string }> = {
  upcoming: { label: "Serviço por realizar", className: "bg-gray-100 text-gray-500" },
  missing:  { label: "Fatura em falta",      className: "bg-red-100 text-red-700" },
  invoiced: { label: "Fatura recebida · por pagar", className: "bg-amber-100 text-amber-700" },
  paid:     { label: "Pago",                 className: "bg-emerald-100 text-emerald-700" },
  none:     { label: "Sem honorários",       className: "bg-gray-100 text-gray-500" },
};

export function euro(n: number | null | undefined): string {
  if (n == null) return "—";
  return `€${n.toFixed(2).replace(/\.00$/, "")}`;
}

function statusOf(line: HonorariosLine) {
  if (line.status === "missing" && line.untracked) {
    return { label: "Anterior ao controlo de honorários", className: "bg-gray-100 text-gray-500" };
  }
  return HONORARIOS_STATUS[line.status];
}

/** Admin / Super Guide: every team member's pay and honorários invoice on one service. */
export function HonorariosPanel({ lines }: { lines: HonorariosLine[] }) {
  if (!lines.length) return null;
  const missing = lines.filter((l) => l.status === "missing" && !l.untracked).length;
  const total = lines.reduce((s, l) => s + (l.expected ?? 0), 0);
  return (
    <section className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
      <div className="px-4 py-3 border-b border-gray-50 flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-gray-700">
          Honorários da Equipa
          <span className="ml-2 text-gray-400 font-normal">{euro(total)}</span>
        </h2>
        {missing > 0 && (
          <span className="text-xs bg-red-500 text-white font-bold px-2.5 py-0.5 rounded-full">
            {missing} em falta
          </span>
        )}
      </div>
      <ul className="divide-y divide-gray-50">
        {lines.map((l) => {
          const st = statusOf(l);
          return (
            <li key={l.teamId} className="px-4 py-3 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-gray-800">{l.memberName}</p>
                <p className="text-xs text-gray-400">
                  {l.roles.length ? l.roles.map((r) => ROLE_LABEL[r]).join(", ") : "Já não está na equipa"}
                  {" · "}
                  {l.expected != null ? `${euro(l.expected)}${l.agreed ? "" : " (padrão)"}` : "sem valor definido"}
                </p>
                {l.invoices.length > 0 && (
                  <p className="text-xs text-gray-500 mt-0.5">
                    Faturado {euro(l.invoicedAmount)}
                    {l.invoices.some((t) => t.invoiceId) && ` · ${l.invoices.map((t) => t.invoiceId).filter(Boolean).join(", ")}`}
                  </p>
                )}
                {l.expected != null && l.invoices.length > 0 && Math.abs(l.invoicedAmount - l.expected) > 0.005 && !l.hasPlaceholder && (
                  <p className="text-xs text-amber-600 mt-0.5">Valor faturado difere do combinado</p>
                )}
              </div>
              <span className={`text-xs px-2 py-0.5 rounded-full font-medium shrink-0 ${st.className}`}>{st.label}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Team member: what they'll be paid on this service and where their invoice stands. */
export function MyPayCard({ line }: { line: HonorariosLine }) {
  const st = statusOf(line);
  return (
    <section className="bg-white rounded-2xl shadow-sm border border-gray-100 p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs text-gray-500 mb-1">O teu valor neste serviço</p>
          <p className="text-2xl font-bold text-emerald-700">{line.expected != null ? euro(line.expected) : "—"}</p>
          <p className="text-xs text-gray-400 mt-0.5">{line.roles.map((r) => ROLE_LABEL[r]).join(", ")}</p>
        </div>
        <span className={`text-xs px-2 py-0.5 rounded-full font-medium shrink-0 ${st.className}`}>{st.label}</span>
      </div>
      {line.status === "missing" && !line.untracked && (
        <p className="text-xs text-red-600 mt-3">
          Adiciona a tua fatura de honorários em <span className="font-semibold">Despesas → + → Fatura de Serviço</span>
          {line.expected != null && <> no valor de <span className="font-semibold">{euro(line.expected)}</span></>}.
        </p>
      )}
      {line.status === "invoiced" && (
        <p className="text-xs text-gray-500 mt-3">Fatura de {euro(line.invoicedAmount)} recebida — a aguardar pagamento.</p>
      )}
      {line.status === "paid" && (
        <p className="text-xs text-gray-500 mt-3">
          Pago {euro(line.invoicedAmount)}
          {line.invoices[0]?.paidDate && ` em ${new Date(`${line.invoices[0].paidDate}T00:00:00`).toLocaleDateString("pt-PT")}`}.
        </p>
      )}
    </section>
  );
}
