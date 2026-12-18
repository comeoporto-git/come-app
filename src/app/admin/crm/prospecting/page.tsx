import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { ProspectingClient } from "@/components/crm/ProspectingClient";

export default async function ProspectingPage() {
  const session = await auth();
  if (!session || session.user.role !== "Admin") redirect("/");

  return (
    <div className="min-h-screen text-ink">
      <main className="max-w-3xl px-4 md:px-8 py-6">
        <ProspectingClient />
      </main>
    </div>
  );
}
