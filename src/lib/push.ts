import * as webpush from "web-push";
import { supabase } from "@/lib/notion";

/**
 * Phone notifications (Web Push) for the people in inbox_settings.notify_emails
 * who turned them on in Caixa de Entrada. The key pair lives in inbox_settings and is created on
 * first use, so nothing has to be configured in Vercel.
 */

const SUBJECT = "mailto:comeoporto@gmail.com";
const TZ = "Europe/Lisbon";

type Keys = { publicKey: string; privateKey: string };

let cached: Keys | null = null;

export async function getVapidKeys(): Promise<Keys> {
  if (cached) return cached;
  const { data } = await supabase.from("inbox_settings").select("vapid_public_key, vapid_private_key").eq("id", 1).maybeSingle();
  if (data?.vapid_public_key && data?.vapid_private_key) {
    cached = { publicKey: data.vapid_public_key as string, privateKey: data.vapid_private_key as string };
    return cached;
  }
  const fresh = webpush.generateVAPIDKeys();
  // Only fill in if still empty, so two first runs can't end up with different keys.
  await supabase
    .from("inbox_settings")
    .update({ vapid_public_key: fresh.publicKey, vapid_private_key: fresh.privateKey })
    .eq("id", 1)
    .is("vapid_public_key", null);
  const { data: again } = await supabase.from("inbox_settings").select("vapid_public_key, vapid_private_key").eq("id", 1).maybeSingle();
  cached = { publicKey: again!.vapid_public_key as string, privateKey: again!.vapid_private_key as string };
  return cached;
}

/** Login emails allowed to get notifications (inbox_settings.notify_emails). */
export async function getNotifyEmails(): Promise<string[]> {
  const { data } = await supabase.from("inbox_settings").select("notify_emails").eq("id", 1).maybeSingle();
  return ((data?.notify_emails as string[] | null) ?? []).map((e) => e.toLowerCase());
}

export async function canGetNotifications(email: string | null | undefined): Promise<boolean> {
  return !!email && (await getNotifyEmails()).includes(email.toLowerCase());
}

export type PushMessage = { title: string; body: string; url: string; tag?: string };

/** Sends to every subscribed device. Drops devices the browser says are gone. Returns how many got it. */
export async function sendPush(msg: PushMessage, userIds?: string[]): Promise<number> {
  const allowed = await getNotifyEmails();
  if (!allowed.length) return 0;
  let q = supabase.from("push_subscriptions").select("id, endpoint, p256dh, auth, email");
  if (userIds?.length) q = q.in("user_id", userIds);
  const { data: all } = await q;
  // Only devices of people on the list, even if someone subscribed before being removed.
  const subs = (all ?? []).filter((s) => allowed.includes(String(s.email ?? "").toLowerCase()));
  if (!subs.length) return 0;

  const keys = await getVapidKeys();
  const payload = JSON.stringify(msg);
  let sent = 0;
  await Promise.all(
    subs.map(async (s) => {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint as string, keys: { p256dh: s.p256dh as string, auth: s.auth as string } },
          payload,
          { vapidDetails: { subject: SUBJECT, publicKey: keys.publicKey, privateKey: keys.privateKey }, TTL: 6 * 3600, urgency: "normal" },
        );
        sent++;
        await supabase.from("push_subscriptions").update({ last_used_at: new Date().toISOString() }).eq("id", s.id);
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) {
          await supabase.from("push_subscriptions").delete().eq("id", s.id);
        } else {
          console.error("[push] send failed:", code, e instanceof Error ? e.message : e);
        }
      }
    }),
  );
  return sent;
}

function lisbonHour(d = new Date()): number {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", hourCycle: "h23" }).format(d));
}

/**
 * Announces reply suggestions that are ready and not announced yet.
 * Outside the daytime window (default 8:00–22:00 Lisbon) it waits, and the
 * replies still pending in the morning go out together.
 */
export async function notifyReadyReplies(): Promise<number> {
  const { data: settings } = await supabase
    .from("inbox_settings")
    .select("notify_from_hour, notify_until_hour")
    .eq("id", 1)
    .maybeSingle();
  const from = (settings?.notify_from_hour as number | null) ?? 8;
  const until = (settings?.notify_until_hour as number | null) ?? 22;
  const h = lisbonHour();
  if (h < from || h >= until) return 0;

  const { data: ready } = await supabase
    .from("inbox_suggestions")
    .select("id, thread_id, thread:inbox_threads(id, subject, from_name, from_email)")
    .eq("kind", "reply")
    .eq("status", "pending")
    .is("notified_at", null)
    .order("created_at");

  // Replies superseded or decided meanwhile don't need announcing; mark them too.
  await supabase
    .from("inbox_suggestions")
    .update({ notified_at: new Date().toISOString() })
    .is("notified_at", null)
    .neq("status", "pending");

  if (!ready?.length) return 0;

  // One notification per conversation.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const threads = new Map<string, any>();
  for (const r of ready) if (r.thread_id && !threads.has(r.thread_id as string)) threads.set(r.thread_id as string, r.thread);

  let msg: PushMessage | null = null;
  if (threads.size === 1) {
    const [[id, t]] = [...threads.entries()];
    const who = t?.from_name || t?.from_email || "Cliente";
    msg = {
      title: `Resposta pronta · ${who}`,
      body: t?.subject ? `${t.subject} — toca para rever e enviar.` : "Toca para rever e enviar.",
      url: `/admin/inbox?t=${id}`,
      tag: `reply-${id}`,
    };
  } else if (threads.size > 1) {
    const names = [...threads.values()].map((t) => t?.from_name || t?.from_email).filter(Boolean).slice(0, 3).join(", ");
    msg = {
      title: `${threads.size} respostas prontas`,
      body: names ? `${names}${threads.size > 3 ? "…" : ""} — toca para rever e enviar.` : "Toca para rever e enviar.",
      url: "/admin/inbox",
      tag: "replies",
    };
  }

  const sent = msg ? await sendPush(msg) : 0;
  await supabase
    .from("inbox_suggestions")
    .update({ notified_at: new Date().toISOString() })
    .in("id", ready.map((r) => r.id as string));
  return sent;
}
