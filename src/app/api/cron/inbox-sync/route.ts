/**
 * Reads new emails and prepares replies, sales, expenses and tasks for the
 * team in /admin/inbox. Sends nothing to anyone.
 *
 * Called every 2 minutes by the database (pg_cron → inbox_sync_tick) with the
 * token in inbox_settings.cron_token, or manually with Bearer <CRON_SECRET>.
 * Answers at once and does the work in the background, one run at a time.
 * Then announces ready replies on the admins' phones, and closes the tasks
 * that the work done in the app has completed. Once a week, checks the company
 * guide for contradictions; once a day, whether a restaurant of an upcoming
 * service is closed on the day.
 */

import { NextResponse, after } from "next/server";
import { runInboxSync } from "@/lib/inboxSyncRunner";
import { completeTasksFromActivity } from "@/lib/taskAutoComplete";
import { notifyReadyReplies } from "@/lib/push";
import { checkGuideIfDue } from "@/lib/companyGuide";
import { checkRestaurantsIfDue } from "@/lib/restaurantAlerts";
import { supabase } from "@/lib/notion";
import { bearerMatches, isCronRequest } from "@/lib/cronAuth";

export const maxDuration = 300;

async function authorized(req: Request): Promise<boolean> {
  if (isCronRequest(req)) return true;
  const { data } = await supabase.from("inbox_settings").select("cron_token").eq("id", 1).maybeSingle();
  return bearerMatches(req.headers.get("authorization"), data?.cron_token);
}

export async function GET(req: Request) {
  if (!(await authorized(req))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  after(async () => {
    await runInboxSync({ maxAnalyses: 6 });
    // Phone notification when a reply is ready to send (daytime only).
    try {
      await notifyReadyReplies();
    } catch (e) {
      console.error("[push] notify run failed:", e);
    }
    // Tasks the work done in the app has completed (any screen, COME AI, inbox…).
    try {
      const r = await completeTasksFromActivity();
      if (r.closed.length) console.log("[tasks] auto-completed:", r.closed.join("; "));
    } catch (e) {
      console.error("[tasks] auto-complete run failed:", e);
    }
    // Once a day: restaurants closed (holidays…) on the day of an upcoming service.
    await checkRestaurantsIfDue();
    // Once a week: contradictions in the company guide, for a person to decide.
    await checkGuideIfDue();
  });
  return NextResponse.json({ started: true });
}
