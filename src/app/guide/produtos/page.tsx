import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { getServiceCatalog } from "@/lib/notion";
import { groupByType, formatDuration } from "@/lib/serviceCatalogGrouping";
import Link from "next/link";
import Image from "next/image";

export default async function GuideProdutosPage() {
  const session = await auth();
  if (!session) redirect("/login");

  const services = await getServiceCatalog();
  const groups = groupByType(services);

  return (
    <div className="min-h-screen bg-paper text-ink">
      <header className="bg-sage sticky top-0 z-10">
        <div className="max-w-4xl mx-auto px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Link href="/guide" className="text-ink-muted hover:text-ink transition-colors text-lg leading-none">←</Link>
            <Link href="/">
              <Image
                src="https://comeoporto.com/wp-content/uploads/2023/08/cropped-COME-Porto-Food-Tours-Logo-Black-.png"
                alt="COME" width={72} height={28}
                className="object-contain invert"
              />
            </Link>
          </div>
          <span className="text-xs text-ink-muted font-medium uppercase tracking-widest">Produtos & Serviços</span>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 py-8">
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
                          href={`/guide/produtos/${s.id}`}
                          className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-gray-50 transition-colors"
                        >
                          <span className="font-medium text-ink">{s.name}</span>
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
