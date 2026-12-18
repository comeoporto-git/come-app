import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { getPricedServices, getTransportOptions } from "@/lib/pricingData";
import { PriceCalculator } from "@/components/pricing/PriceCalculator";

export default async function CalculadoraPage() {
  const session = await auth();
  if (!session) redirect("/login");
  if (session.user.role !== "Admin") redirect("/");

  const [services, transport] = await Promise.all([getPricedServices(), getTransportOptions()]);

  return (
    <div className="min-h-screen text-ink">
      <main className="max-w-5xl px-4 md:px-8 py-8">
        <div className="flex items-start justify-between gap-3 flex-wrap mb-6">
          <p className="text-sm text-ink-muted">Escolhe o serviço e o número de pessoas. Copia a tabela para colar num email.</p>
        </div>
        <PriceCalculator
          services={services.map((s) => ({ id: s.id, name: s.name, type: s.type, transportHours: s.transportHours, availableUntil: s.availableUntil, tiers: s.tiers }))}
          transport={transport}
        />
      </main>
    </div>
  );
}
