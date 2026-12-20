import { auth } from "@/lib/auth";
import { getAllUpcomingTours, getAllPastTours, getTeamMembers, getTaskCountsForSales } from "@/lib/notion";
import { redirect } from "next/navigation";
import { TourTabs } from "@/components/TourTabs";

function isToday(iso: string | null): boolean {
  return !!iso && new Date(iso).toDateString() === new Date().toDateString();
}

export default async function AdminToursPage() {
  const session = await auth();
  if (!session) redirect("/login");
  if (session.user.role !== "Admin" && session.user.role !== "Super Guide") redirect("/");

  const [tours, pastTours, teamMembers] = await Promise.all([
    getAllUpcomingTours(),
    getAllPastTours(),
    getTeamMembers(),
  ]);

  const teamMap = Object.fromEntries(teamMembers.map((m) => [m.id, m.name]));

  const todays   = tours.filter((t) => isToday(t.date));
  const upcoming = tours.filter((t) => !isToday(t.date));

  const taskCounts = await getTaskCountsForSales(
    [...tours, ...pastTours].map((t) => t.id),
    session.user.role,
  );

  return (
    <div className="min-h-screen text-ink">
      <main className="max-w-5xl px-4 md:px-8 py-8 space-y-8">

        {/* Agenda: past ↑ · today · future ↓ */}
        <section>
          <TourTabs
            today={todays}
            upcoming={upcoming}
            past={pastTours}
            teamMap={teamMap}
            showFilters={session.user.role === "Admin"}
            stickyTop="top-12 md:top-0"
            taskCounts={taskCounts}
            canManageTasks
          />
        </section>
      </main>
    </div>
  );
}
