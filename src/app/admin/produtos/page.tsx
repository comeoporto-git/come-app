import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { getServiceCatalog } from "@/lib/notion";
import { groupByType, formatDuration } from "@/lib/serviceCatalogGrouping";
import Link from "next/link";

export default async function ProdutosServicosPage() {
  const session = await auth();
  if (!session) redirect("/login");
  const role = session.user.role;
  if (role !== "Admin" && role !== "Super Guide") redirect("/");

  const services = await getServiceCatalog();
  const groups = groupByType(services);

  return (
    <div className="min-h-screen text-ink">
      <main className="max-w-5xl px-4 md:px-8 py-8">
        <p className="text-sm text-ink-muted mb-6">Tipos de serviço com preços, passos, tarefas e restaurantes sugeridos.</p>

        <div className="space-y-6">
          {groups.map(([type, items]) => (
            <section key={type} className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
              <div className="px-5 py-4 border-b border-gray-50 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-ink">{type}</h2>
                <span className="text-xs text-gray-400">{items.length}</span>
              </div>
              <table className="w-full text-sm">
                <tbody className="divide-y divide-gray-50">
                  {items.map((s) => (
                    <tr key={s.id}>
                      <td className="p-0">
                        <Link
                          href={`/admin/produtos/${s.id}`}
                          className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-gray-50 transition-colors"
                        >
                          <span className="font-medium text-ink">
                            {s.name}
                            {s.availableUntil !== null && (
                              <span className="ml-2 text-[11px] font-semibold text-amber-700 bg-amber-50 rounded-full px-2 py-0.5">Até {s.availableUntil}</span>
                            )}
                          </span>
                          <span className="flex items-center gap-3 shrink-0">
                            <span className="text-xs text-gray-400">{formatDuration(s.durationMinutes)}</span>
                            <span className="text-gray-300">→</span>
                          </span>
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ))}
        </div>

        {services.length === 0 && (
          <div className="bg-white rounded-2xl border border-gray-100 shadow-sm px-5 py-8 text-center text-sm text-gray-400">
            Nenhum serviço configurado ainda.
          </div>
        )}
      </main>
    </div>
  );
}
