import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { getTeamMembers } from "@/lib/notion";
import { UserManagement } from "@/components/UserManagement";

export default async function AdminUsersPage() {
  const session = await auth();
  if (!session || session.user.role !== "Admin") redirect("/");

  const teamMembers = await getTeamMembers();

  return (
    <div className="min-h-screen text-ink">
      <main className="max-w-4xl px-4 md:px-8 py-8">
        <div className="flex flex-col gap-4">
        <section className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-gray-50">
            <h2 className="text-sm font-semibold text-ink">Equipa</h2>
            <p className="text-xs text-gray-400 mt-0.5">
              {teamMembers.length} membros
            </p>
          </div>
          {teamMembers.length === 0 ? (
            <div className="px-5 py-8 text-center text-gray-400 text-sm">
              Sem membros registados
            </div>
          ) : (
            <UserManagement members={teamMembers} />
          )}
        </section>
        </div>
      </main>

    </div>
  );
}
