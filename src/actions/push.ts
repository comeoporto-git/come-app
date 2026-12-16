"use server";

import { auth } from "@/lib/auth";
import { supabase } from "@/lib/notion";
import { canGetNotifications, getVapidKeys, sendPush } from "@/lib/push";

/** Phone notifications for the inbox — admins only. */

/** Admins on the notifications list (inbox_settings.notify_emails) only. */
async function requireAdmin() {
  const session = await auth();
  if (!session || session.user.role !== "Admin") throw new Error("Unauthorized");
  if (!(await canGetNotifications(session.user.email))) throw new Error("Notificações não disponíveis para esta conta.");
  return session;
}

export async function getPushPublicKeyAction(): Promise<string> {
  await requireAdmin();
  return (await getVapidKeys()).publicKey;
}

type Sub = { endpoint: string; keys: { p256dh: string; auth: string } };

export async function savePushSubscriptionAction(sub: Sub, userAgent?: string): Promise<{ ok: true } | { error: string }> {
  const session = await requireAdmin();
  if (!sub?.endpoint?.startsWith("https://") || !sub.keys?.p256dh || !sub.keys?.auth) return { error: "Subscrição inválida." };
  const { error } = await supabase.from("push_subscriptions").upsert(
    {
      user_id: session.user.id,
      email: session.user.email?.toLowerCase() ?? null,
      endpoint: sub.endpoint,
      p256dh: sub.keys.p256dh,
      auth: sub.keys.auth,
      user_agent: userAgent?.slice(0, 300) ?? null,
    },
    { onConflict: "endpoint" },
  );
  if (error) return { error: error.message };
  return { ok: true };
}

export async function removePushSubscriptionAction(endpoint: string): Promise<void> {
  const session = await requireAdmin();
  await supabase.from("push_subscriptions").delete().eq("endpoint", endpoint).eq("user_id", session.user.id);
}

export async function sendTestPushAction(): Promise<{ sent: number }> {
  const session = await requireAdmin();
  const sent = await sendPush(
    { title: "COME · Notificações ativas", body: "Vais ser avisado quando houver uma resposta pronta a enviar.", url: "/admin/inbox", tag: "test" },
    [session.user.id],
  );
  return { sent };
}
