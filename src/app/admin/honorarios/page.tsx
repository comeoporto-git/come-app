import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import Link from "next/link";
import { getMissingHonorarios, HONORARIOS_TRACKING_START, ROLE_LABEL, type HonorariosLine } from "@/lib/teamPay";
import { euro } from "@/components/HonorariosPanel";

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(`${iso}T00:00:00`).toLocaleDateString("pt-PT", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}

export default async function HonorariosEmFaltaPage() {
  const session = await auth();
  if (!session || session.user.role !== "Admin") redirect("/");

  const missing = await getMissingHonorarios();

  // Group by service, most recent first.
  const bySale = new Map<string, HonorariosLine[]>();
  for (const l of missing) bySale.set(l.saleId, [...(bySale.get(l.saleId) ?? []), l]);
  const services = [...bySale.values()].sort((a, b) => (b[0].date ?? "").localeCompare(a[0].date ?? ""));

  // Who owes the most invoices.
  const byMember = new Map<string, { teamId: string; name: string; count: number; total: number }>();
  for (const l of missing) {
    const m = byMember.get(l.teamId) ?? { teamId: l.teamId, name: l.memberName, count: 0, total: 0 };
    m.count += 1;
    m.total += l.expected ?? 0;
    byMember.set(l.teamId, m);
  }
  const members = [...byMember.values()].sort((a, b) => b.count - a.count);
  const total = missing.reduce((s, l) => s + (l.expected ?? 0), 0);

  return (
    <div className="min-h-screen bg-[#667470] text-[#32373c]">
      <main className="max-w-4xl mx-auto px-4 py-8 space-y-6">
        <div className="flex items-center gap-3">
          <Link href="/admin/em-falta" className="text-white/60 hover:text-white text-lg leading-none">←</Link>
          <div>
            <h1 className="text-lg font-bold text-white">Honorários em Falta</h1>
            <p className="text-xs text-white/60">
              Serviços realizados desde {new Date(`${HONORARIOS_TRACKING_START}T00:00:00`).toLocaleDateString("pt-PT")} sem fatura de honorários da equipa
            </p>
          </div>
        </div>

        <section className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          <Kpi label="Faturas em falta" value={String(missing.length)} />
          <Kpi label="Serviços" value={String(services.length)} />
          <Kpi label="Valor estimado" value={euro(total)} />
        </section>

        {members.length > 0 && (
          <section className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
            <div className="px-4 py-3 border-b border-gray-50">
              <h2 className="text-sm font-semibold text-gray-700">Por membro da equipa</h2>
            </div>
            <div className="p-3 flex flex-wrap gap-2">
              {members.map((m) => (
                <Link
                  key={m.teamId}
                  href={`/guide/pagamentos?member=${m.teamId}`}
                  className="text-xs px-3 py-1.5 rounded-full border border-gray-200 hover:bg-gray-50"
                >
                  <span className="font-semibold text-gray-800">{m.name}</span>
                  <span className="text-gray-400"> · {m.count} · {euro(m.total)}</span>
                </Link>
              ))}
            </div>
          </section>
        )}

        {services.length === 0 ? (
          <p className="bg-white rounded-2xl p-6 text-center text-sm text-gray-400">Nenhuma fatura de honorários em falta 🎉</p>
        ) : (
          <ul className="space-y-3">
            {services.map((lines) => {
              const s = lines[0];
              return (
                <li key={s.saleId} className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
                  <Link href={`/guide/tours/${s.saleId}`} className="block px-4 py-3 border-b border-gray-50 hover:bg-gray-50">
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-gray-800 truncate">{s.saleRef || s.serviceName || "Serviço"}</p>
                        <p className="text-xs text-gray-400 truncate">
                          {fmtDate(s.date)}{s.serviceName && s.saleRef ? ` · ${s.serviceName}` : ""}{s.guests ? ` · ${s.guests} pax` : ""}
                        </p>
                      </div>
                      <span className="text-gray-300 text-lg shrink-0">→</span>
                    </div>
                  </Link>
                  <ul className="divide-y divide-gray-50">
                    {lines.map((l) => (
                      <li key={l.teamId} className="px-4 py-2.5 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm text-gray-800">{l.memberName}</p>
                          <p className="text-xs text-gray-400">
                            {l.roles.map((r) => ROLE_LABEL[r]).join(", ")}
                            {l.hasPlaceholder && " · honorário registado sem fatura"}
                          </p>
                        </div>
                        <span className="text-sm font-semibold text-gray-800 shrink-0">
                          {l.expected != null ? euro(l.expected) : <span className="text-xs text-amber-600 font-normal">sem valor</span>}
                        </span>
                      </li>
                    ))}
                  </ul>
                </li>
              );
            })}
          </ul>
        )}
      </main>
    </div>
  );
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4">
      <p className="text-xs text-gray-500 mb-1">{label}</p>
      <p className="text-lg font-bold text-[#32373c]">{value}</p>
    </div>
  );
}
