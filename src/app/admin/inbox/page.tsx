import { auth, signIn } from "@/lib/auth";
import { redirect } from "next/navigation";
import { supabase } from "@/lib/notion";
import { getGoogleToken, GMAIL_SCOPE, CALENDAR_SCOPE, INBOX_SCOPES } from "@/lib/google-token";
import { getThread, type GmailMessage } from "@/lib/gmail";
import { rememberAppUrl } from "@/lib/inboxSyncRunner";
import { InboxClient, type InboxThread, type InboxSuggestion, type SaleOption, type ThreadMessage, type AgentTaskView, type SaleChip } from "@/components/inbox/InboxClient";
import { toAddonThreadId } from "@/lib/inboxAgent";
import { PushToggle } from "@/components/inbox/PushToggle";
import { canGetNotifications } from "@/lib/push";

export const dynamic = "force-dynamic";
// Syncing reads emails and asks the AI for drafts — give server actions room.
export const maxDuration = 300;

async function connectGmail() {
  "use server";
  // Incremental consent: Gmail (read, send after approval) + Calendar (read-only).
  // prompt=consent returns a refresh token so the cron job can sync later.
  await signIn(
    "google",
    { redirectTo: "/admin/inbox" },
    { prompt: "consent", access_type: "offline", include_granted_scopes: "true", scope: INBOX_SCOPES },
  );
}

const FILTERS = ["pendentes", "todos", "tratados"] as const;

const SALE_CHIP_COLUMNS = "id, date, notion_id, status, number_of_guests, services(name), clients(name)";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toChip(s: any): SaleChip {
  return {
    id: s.id,
    ref: s.notion_id ?? null,
    date: s.date,
    label: [s.services?.name, s.clients?.name].filter(Boolean).join(" · "),
    status: s.status,
    guests: s.number_of_guests,
  };
}
type Filter = (typeof FILTERS)[number];

export default async function InboxPage({ searchParams }: { searchParams: Promise<{ t?: string; f?: string; ligacao?: string }> }) {
  const session = await auth();
  if (!session || session.user.role !== "Admin") redirect("/");
  // Opening the page is enough for the 2-minute background reading to start.
  await rememberAppUrl().catch(() => {});
  const { t, f, ligacao } = await searchParams;
  const filter: Filter = (FILTERS as readonly string[]).includes(f ?? "") ? (f as Filter) : "pendentes";

  const { data: settings } = await supabase.from("inbox_settings").select("*").eq("id", 1).maybeSingle();
  const showPush = await canGetNotifications(session.user.email);
  const mine = await getGoogleToken(session.user.id, [GMAIL_SCOPE]);
  const ownerId = mine.status === "ok" ? session.user.id : (settings?.owner_user_id as string | null);
  const tok = ownerId ? await getGoogleToken(ownerId, [GMAIL_SCOPE]) : mine;
  const connected = tok.status === "ok";
  const calendarConnected = tok.status === "ok" && tok.scopes.includes(CALENDAR_SCOPE);
  // The last automatic sync failed for lack of Gmail access (e.g. the stored
  // token lost its Gmail scope): offer to connect again even if this page's
  // own token check passes.
  // Checked now against the account the automatic sync uses, so an old error
  // from before a reconnect is not shown once access is back.
  const ownerUserId = (settings?.owner_user_id as string | null) ?? null;
  const ownerOk = ownerUserId
    ? ownerUserId === session.user.id && mine.status === "ok"
      ? true
      : (await getGoogleToken(ownerUserId, [GMAIL_SCOPE])).status === "ok"
    : connected;
  const storedSyncError = (settings?.last_sync_error as string | null) ?? null;
  const isAuthError = /autorizar o Gmail|Sem ligação ao Google/.test(storedSyncError ?? "");
  const syncNeedsAuth = isAuthError && !ownerOk;
  const lastSyncError = isAuthError && ownerOk ? null : storedSyncError;

  let q = supabase
    .from("inbox_threads")
    .select("*, sale:sales(id, date, notion_id, status, number_of_guests, services(name), clients(name))")
    // Rows registered but not read yet (no subject) wait for the next reading.
    .not("subject", "is", null)
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .limit(100);
  // Pending = needs something from us, or still unread in Gmail.
  // Treated ones (done) never show here, even if still unread in Gmail.
  if (filter === "pendentes") q = q.or("status.in.(attention,needs_reply,awaiting_approval),and(unread.eq.true,status.in.(replied,no_reply))");
  if (filter === "tratados") q = q.in("status", ["replied", "done", "no_reply"]);
  if (filter === "todos") q = q.neq("status", "deleted");
  const [{ data: threads }, { data: pending }, { data: chatSuggestions }, { data: sales }] = await Promise.all([
    q,
    supabase.from("inbox_suggestions").select("thread_id").eq("status", "pending"),
    supabase.from("inbox_suggestions").select("*").is("thread_id", null).in("status", ["pending", "failed"]).order("created_at", { ascending: false }),
    supabase
      .from("sales")
      .select("id, date, notion_id, services(name), clients(name)")
      .gte("date", new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10))
      .neq("status", "Cancelled")
      .order("date")
      .limit(300),
  ]);

  const pendingByThread: Record<string, number> = {};
  for (const p of pending ?? []) if (p.thread_id) pendingByThread[p.thread_id] = (pendingByThread[p.thread_id] ?? 0) + 1;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mapThread = (r: any): InboxThread => ({
    id: r.id,
    gmailThreadId: r.gmail_thread_id,
    subject: r.subject ?? "",
    fromName: r.from_name ?? "",
    fromEmail: r.from_email ?? "",
    snippet: r.snippet ?? "",
    lastMessageAt: r.last_message_at,
    lastFromUs: r.last_from_us,
    status: r.status,
    category: r.category,
    summary: r.summary,
    situation: r.situation ?? null,
    unread: !!r.unread,
    error: r.error,
    pendingCount: pendingByThread[r.id] ?? 0,
    sale: r.sale ? toChip(r.sale) : null,
  });

  const list = (threads ?? []).map(mapThread);
  let selected: InboxThread | null = null;
  let suggestions: InboxSuggestion[] = [];
  let agentTasks: AgentTaskView[] = [];
  let linkedSales: SaleChip[] = [];
  let messages: ThreadMessage[] = [];
  let messagesError: string | null = null;
  if (t) {
    const { data: row } = await supabase
      .from("inbox_threads")
      .select("*, sale:sales(id, date, notion_id, status, number_of_guests, services(name), clients(name))")
      .eq("id", t)
      .maybeSingle();
    if (row) {
      selected = mapThread(row);
      // Every sale whose emails include this conversation (as the Gmail add-on shows them).
      const gid = String(row.gmail_thread_id);
      const { data: others } = await supabase
        .from("sales")
        .select(SALE_CHIP_COLUMNS)
        .or(`thread_ids.ilike.%${toAddonThreadId(gid)}%,thread_ids.ilike.%${gid}%`)
        .neq("status", "Cancelled")
        .order("date");
      linkedSales = [
        ...(selected.sale ? [selected.sale] : []),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        ...((others ?? []) as any[]).filter((s) => s.id !== selected?.sale?.id).map(toChip),
      ];
      const { data: sugg } = await supabase.from("inbox_suggestions").select("*").eq("thread_id", t).order("created_at", { ascending: false });
      suggestions = (sugg ?? []) as InboxSuggestion[];
      const { data: links } = await supabase.from("inbox_tasks").select("task_id").eq("thread_id", t);
      const taskIds = (links ?? []).map((l) => l.task_id as string);
      if (taskIds.length) {
        const { data: tk } = await supabase.from("tasks").select("id, name, status, due_date, role").in("id", taskIds);
        agentTasks = (tk ?? []).map((x) => ({ id: x.id, name: x.name, status: x.status, dueDate: x.due_date, role: x.role }));
      }
      if (tok.status === "ok") {
        try {
          const thread = await getThread(tok.token, row.gmail_thread_id);
          const me = (settings?.owner_email as string | null) ?? "";
          messages = thread.messages.map((m: GmailMessage) => ({
            id: m.id,
            from: m.from,
            to: m.to,
            date: m.date,
            body: m.body,
            fromUs: m.fromEmail === me || m.labelIds.includes("SENT"),
            attachments: m.attachments.map((a) => a.filename),
          }));
        } catch (e) {
          messagesError = e instanceof Error ? e.message : String(e);
        }
      }
    }
  }

  const saleOptions: SaleOption[] = (sales ?? []).map((s) => ({
    id: s.id,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    label: [s.notion_id, s.date, (s as any).services?.name, (s as any).clients?.name].filter(Boolean).join(" · "),
  }));

  return (
    <div className="min-h-screen text-ink">
      <main className="max-w-7xl px-4 md:px-8 py-6">
        <div className="flex flex-wrap items-end justify-end gap-3 empty:hidden mb-4">
          <div className="flex flex-wrap items-start gap-2">
          {connected && showPush ? <PushToggle /> : null}
          {!connected || !calendarConnected || syncNeedsAuth ? (
            <form action={connectGmail}>
              <button type="submit" className="text-sm font-semibold bg-white text-ink px-4 py-2 rounded-lg border border-line hover:bg-gray-50">
                {syncNeedsAuth && connected && calendarConnected ? "Voltar a ligar o Gmail" : connected ? "Autorizar também o Calendário" : "Ligar Gmail e Calendário"}
              </button>
            </form>
          ) : null}
          </div>
        </div>

        {ligacao === "sem_gmail" || ligacao === "erro" || (!connected && tok.status !== "no_token") ? (
          <div className="bg-red-50 border border-red-200 rounded-2xl p-4 text-sm text-red-700 space-y-1 max-w-xl mb-4">
            {ligacao === "sem_gmail" || tok.status === "no_scope" ? (
              <>
                <p className="font-semibold">A conta Google foi ligada, mas sem autorização para o Gmail.</p>
                <p>
                  Na janela da Google, <strong>marca as caixas</strong> &quot;Ler, compor e enviar emails…&quot; e &quot;Ver os eventos do
                  calendário&quot; antes de clicar em Continuar. Depois volta a clicar em &quot;Ligar Gmail e Calendário&quot;.
                </p>
              </>
            ) : (
              <p>
                Não foi possível guardar a ligação à Google{tok.status === "error" ? `: ${tok.message}` : ""}. Tenta novamente.
              </p>
            )}
          </div>
        ) : null}

        {!connected ? (
          <div className="bg-white rounded-2xl p-6 text-sm text-gray-600 space-y-2 max-w-xl">
            <p className="font-semibold text-ink">Liga a conta Google da COME</p>
            <p>
              A app vai pedir acesso ao Gmail (ler emails e enviar respostas <strong>só depois de aprovadas</strong>) e ao Calendário (só leitura,
              para ver os dias &quot;OUT&quot; do Bernardo e outros eventos).
            </p>
            <p className="text-xs text-gray-400">
              Se aparecer &quot;Gmail API has not been used&quot;, ativa a Gmail API e a Google Calendar API no Google Cloud Console do projeto.
            </p>
          </div>
        ) : (
          <InboxClient
            threads={list}
            filter={filter}
            selected={selected}
            suggestions={suggestions}
            agentTasks={agentTasks}
            linkedSales={linkedSales}
            chatSuggestions={(chatSuggestions ?? []) as InboxSuggestion[]}
            messages={messages}
            messagesError={messagesError}
            saleOptions={saleOptions}
            lastSyncedAt={(settings?.last_synced_at as string | null) ?? null}
            lastSyncError={lastSyncError}
            settings={{
              gmailQuery: (settings?.gmail_query as string) ?? "",
              calendarId: (settings?.calendar_id as string) ?? "primary",
              autoArchive: settings?.auto_archive_notifications !== false,
              notificationsLabel: (settings?.notifications_label as string) ?? "Notificações",
            }}
            calendarConnected={calendarConnected}
          />
        )}
      </main>
    </div>
  );
}
