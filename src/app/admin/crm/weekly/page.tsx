import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { getWeeklyActions, getLatestWeeklyActionsWeek } from "@/lib/notion";
import { WeeklyActionsClient } from "@/components/crm/WeeklyActionsClient";

function getMondayOfThisWeek(): string {
  const now = new Date();
  const day = now.getDay();
  const diff = (day === 0 ? -6 : 1 - day);
  const monday = new Date(now);
  monday.setDate(now.getDate() + diff);
  return monday.toISOString().split("T")[0];
}

export default async function WeeklyActionsPage() {
  const session = await auth();
  if (!session || session.user.role !== "Admin") redirect("/");

  const thisMonday = getMondayOfThisWeek();
  const latestWeek = await getLatestWeeklyActionsWeek();
  const weekOf = latestWeek ?? thisMonday;

  const actions = await getWeeklyActions(weekOf);

  return (
    <div className="min-h-screen text-ink">
      <main className="max-w-3xl px-4 md:px-8 py-6">
        <WeeklyActionsClient actions={actions} weekOf={weekOf} />
      </main>
    </div>
  );
}
