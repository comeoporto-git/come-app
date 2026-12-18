import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { supabase } from "@/lib/notion";
import { PostCalendar, type CalendarPost } from "@/components/social/PostCalendar";

export default async function SocialCalendarPage() {
  const session = await auth();
  if (!session || session.user.role !== "Admin") redirect("/");

  const [{ data: scheduled }, { data: unscheduled }] = await Promise.all([
    supabase
      .from("social_posts")
      .select("id, caption, category, scheduled_for, photo:social_photos(blob_url, filename)")
      .eq("status", "scheduled")
      .not("scheduled_for", "is", null)
      .order("scheduled_for", { ascending: true }),
    supabase
      .from("social_posts")
      .select("id, caption, category, scheduled_for, photo:social_photos(blob_url, filename)")
      .eq("status", "approved")
      .order("updated_at", { ascending: true }),
  ]);

  return (
    <div className="min-h-screen text-ink">
      <main className="max-w-4xl px-4 md:px-8 py-6 space-y-5">
        <div>
          <p className="text-ink-muted text-sm">
            Publicações agendadas. Arrasta as aprovadas por agendar para um dia, ou arrasta uma publicação já agendada
            para outro dia para a reagendar.
          </p>
        </div>
        <PostCalendar
          scheduledPosts={(scheduled ?? []) as unknown as CalendarPost[]}
          unscheduledPosts={(unscheduled ?? []) as unknown as CalendarPost[]}
        />
      </main>
    </div>
  );
}
