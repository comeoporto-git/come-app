import { auth } from "@/lib/auth";
import { redirect, notFound } from "next/navigation";
import { getServiceDetail } from "@/lib/notion";
import { ServiceCatalogDetail } from "@/components/ServiceCatalogDetail";
import Link from "next/link";

export default async function ProdutoDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session) redirect("/login");
  const role = session.user.role;
  if (role !== "Admin" && role !== "Super Guide") redirect("/");

  const { id } = await params;
  const service = await getServiceDetail(id);
  if (!service) notFound();

  return (
    <div className="min-h-screen text-ink">
      <main className="max-w-2xl px-4 md:px-8 py-8">
        <Link href="/admin/produtos" className="text-sm text-ink-muted hover:text-ink transition-colors">← Produtos & Serviços</Link>
        <h2 className="text-lg font-bold text-ink mt-2 mb-6">{service.name}</h2>
        <ServiceCatalogDetail service={service} canEdit={role === "Admin"} showAdminSections={role === "Admin"} navTopClass="top-12 md:top-0" />
      </main>
    </div>
  );
}
