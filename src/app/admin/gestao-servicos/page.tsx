import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { getServicesWithMissingInfo, getPendingServices, getServicesWithMissingStaff } from "@/lib/notion";
import type { TourWithMissingStaff } from "@/lib/notion";
import Link from "next/link";

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("pt-PT", {
    weekday: "short", day: "numeric", month: "short",
    timeZone: "Europe/Lisbon",
  });
}

function formatDateTime(tour: { date: string | null; startTime: string | null; endTime: string | null }): string {
  const d = formatDate(tour.date);
  if (!tour.startTime) return d;
  return `${d} ${tour.startTime}${tour.endTime ? ` - ${tour.endTime}` : ""}`;
}

function roleColor(role: string): string {
  const r = role.toLowerCase();
  if (r.includes("guia") || r.includes("guide")) return "bg-brand/10 text-brand border-brand/20";
  if (r.includes("chef"))                         return "bg-red-50 text-red-600 border-red-100";
  if (r.includes("driver") || r.includes("condutor")) return "bg-slate-100 text-slate-600 border-slate-200";
  return "bg-gray-50 text-gray-600 border-gray-100";
}

function statusColor(status: string): string {
  if (status === "Confirmed") return "bg-emerald-100 text-emerald-700";
  if (status === "Pending")   return "bg-amber-100 text-amber-600";
  if (status === "Cancelled") return "bg-red-100 text-red-700";
  return "bg-gray-100 text-gray-500";
}

export default async function GestaoToursPage() {
  const session = await auth();
  if (!session) redirect("/login");
  const role = session.user.role;
  if (role !== "Admin" && role !== "Super Guide") redirect("/");

  const [incompleteServices, pendingServices, missingStaffServices] = await Promise.all([
    getServicesWithMissingInfo({ includeEmergencyContact: role === "Admin" || role === "Super Guide" }),
    getPendingServices(),
    getServicesWithMissingStaff(),
  ]);

  return (
    <div className="min-h-screen text-ink">
      <main className="max-w-6xl px-4 md:px-8 py-8">
        <div>
          {/* Right: Alert sections */}
          <div className="space-y-6">
        {/* Equipa em Falta */}
        <section className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-gray-50 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-ink">Equipa em Falta</h2>
              <p className="text-xs text-gray-400 mt-0.5">Próximos 30 dias · funções por atribuir</p>
            </div>
            {missingStaffServices.length > 0 && (
              <span className="text-xs bg-orange-500 text-white font-bold px-2.5 py-1 rounded-full">
                {missingStaffServices.length}
              </span>
            )}
          </div>
          {missingStaffServices.length === 0 ? (
            <div className="px-5 py-6 text-center text-sm text-gray-400">Toda a equipa atribuída para os próximos 30 dias</div>
          ) : (
            <ul className="divide-y divide-gray-50">
              {missingStaffServices.map((t: TourWithMissingStaff) => (
                <li key={t.id} className="px-5 py-3">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Link href={`/guide/tours/${t.id}`} className="text-sm font-semibold text-ink hover:underline">
                      {t.saleId}
                    </Link>
                    {t.serviceName && <span className="text-xs text-gray-400">{t.serviceName}</span>}
                    {t.clientName && t.client && (
                      <Link href={`/admin/crm/accounts/${t.client}`} className="text-xs font-medium text-ink hover:underline">
                        {t.clientName}
                      </Link>
                    )}
                    {t.status && (
                      <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${statusColor(t.status)}`}>
                        {t.status}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-gray-400 mt-0.5">{formatDateTime(t)}</p>
                  <div className="flex flex-wrap gap-1 mt-1.5">
                    {t.missingRoles.map((role) => (
                      <span key={role} className={`text-xs border px-1.5 py-0.5 rounded-md font-medium ${roleColor(role)}`}>
                        {role}
                      </span>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
        {/* Serviços Incompletos */}
        <section className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-gray-50 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-ink">Serviços Incompletos</h2>
              <p className="text-xs text-gray-400 mt-0.5">Próximos 30 dias · campos em falta</p>
            </div>
            {incompleteServices.length > 0 && (
              <span className="text-xs bg-red-500 text-white font-bold px-2.5 py-1 rounded-full">
                {incompleteServices.length}
              </span>
            )}
          </div>
          {incompleteServices.length === 0 ? (
            <div className="px-5 py-6 text-center text-sm text-gray-400">Tudo em ordem para os próximos 30 dias</div>
          ) : (
            <ul className="divide-y divide-gray-50">
              {incompleteServices.map((t) => {
                const missing = t.missingFields;
                return (
                  <li key={t.id} className="px-5 py-3">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Link href={`/guide/tours/${t.id}`} className="text-sm font-semibold text-ink hover:underline">
                        {t.saleId}
                      </Link>
                      {t.serviceName && <span className="text-xs text-gray-400">{t.serviceName}</span>}
                      {t.clientName && t.client && (
                      <Link href={`/admin/crm/accounts/${t.client}`} className="text-xs font-medium text-ink hover:underline">
                        {t.clientName}
                      </Link>
                    )}
                    </div>
                    <p className="text-xs text-gray-400 mt-0.5">{formatDateTime(t)}</p>
                    <div className="flex flex-wrap gap-1 mt-1.5">
                      {missing.map((f) => (
                        <span key={f} className="text-xs bg-red-50 text-red-600 border border-red-100 px-1.5 py-0.5 rounded-md font-medium">{f}</span>
                      ))}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Serviços Pendentes */}
        <section className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-gray-50 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-ink">Serviços Pendentes</h2>
              <p className="text-xs text-gray-400 mt-0.5">Próximos 30 dias · estado Pending</p>
            </div>
            {pendingServices.length > 0 && (
              <span className="text-xs bg-yellow-500 text-white font-bold px-2.5 py-1 rounded-full">
                {pendingServices.length}
              </span>
            )}
          </div>
          {pendingServices.length === 0 ? (
            <div className="px-5 py-6 text-center text-sm text-gray-400">Sem serviços pendentes nos próximos 15 dias</div>
          ) : (
            <ul className="divide-y divide-gray-50">
              {pendingServices.map((t) => (
                <li key={t.id} className="px-5 py-3">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Link href={`/guide/tours/${t.id}`} className="text-sm font-semibold text-ink hover:underline">
                      {t.saleId}
                    </Link>
                    {t.serviceName && <span className="text-xs text-gray-400">{t.serviceName}</span>}
                    <span className="text-xs bg-yellow-100 text-yellow-700 px-2 py-0.5 rounded-full font-medium">Pending</span>
                  </div>
                  <p className="text-xs text-gray-400 mt-0.5">{formatDateTime(t)}</p>
                  {t.numGuests > 0 && <p className="text-xs text-gray-400">{t.numGuests} pax</p>}
                </li>
              ))}
            </ul>
          )}
        </section>
          </div>

        </div>
      </main>
    </div>
  );
}
