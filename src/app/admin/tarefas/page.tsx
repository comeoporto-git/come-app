import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { getTasksForSale, getPartnerServiceTasks } from "@/lib/notion";
import { GeneralTasksBoard } from "@/components/GeneralTasksBoard";
import { taskPartnerForName } from "@/lib/constants";

export default async function TarefasPage() {
  const session = await auth();
  if (!session || session.user.role !== "Admin") redirect("/");

  const [tasks, serviceTasks] = await Promise.all([
    // saleId null = general tasks: assigned to a partner, not tied to a booking.
    getTasksForSale(null, session.user.role),
    getPartnerServiceTasks(),
  ]);

  return (
    <div className="min-h-screen text-ink">
      <main className="max-w-3xl px-4 md:px-8 py-8 space-y-6">
        <GeneralTasksBoard
          tasks={tasks}
          serviceTasks={serviceTasks}
          defaultFilter={taskPartnerForName(session.user.name) ?? "Todos"}
        />
      </main>
    </div>
  );
}
