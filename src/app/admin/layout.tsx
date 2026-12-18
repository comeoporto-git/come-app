import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { AdminSidebar } from "@/components/admin/AdminSidebar";
import { getFornecedores } from "@/lib/notion";
import { AiChat } from "@/components/AiChat";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  if (!session) redirect("/login");
  if (session.user.role !== "Admin" && session.user.role !== "Accountant") redirect("/");

  const fornecedores = await getFornecedores();

  const isAccountant = session.user.role === "Accountant";

  return (
    <div className="flex min-h-screen overflow-x-clip">
      {!isAccountant && (
        <AdminSidebar
          userName={session.user.name ?? ""}
          userEmail={session.user.email ?? ""}
          userImage={session.user.image ?? null}
          fornecedores={fornecedores}
        />
      )}
      <div className={`flex-1 min-w-0 ${!isAccountant ? "md:ml-[220px] pt-12 md:pt-0" : ""} min-h-screen bg-paper text-ink`}>
        {!isAccountant && <AdminPageHeader />}
        {children}
      </div>
      {!isAccountant && <AiChat />}
    </div>
  );
}
