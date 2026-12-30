"use client";

import Link from "next/link";
import EmailBody from "./EmailBody";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import {
  syncInboxAction, reanalyzeThreadAction, setThreadStatusAction, setThreadsStatusAction, linkThreadToSaleAction, saveInboxSettingsAction,
  requeueThreadAction, trashThreadAction,
} from "@/actions/inbox";
import { SuggestionCard } from "./SuggestionCard";
import { SwipeRow } from "./SwipeRow";

export type InboxThread = {
  id: string;
  gmailThreadId: string;
  subject: string;
  fromName: string;
  fromEmail: string;
  snippet: string;
  lastMessageAt: string | null;
  lastFromUs: boolean;
  status: string;
  category: string | null;
  summary: string | null;
  unread: boolean;
  situation: { estado?: string; combinado?: string; falta?: string; proximo_passo?: string; aguarda?: string } | null;
  error: string | null;
  pendingCount: number;
  sale: SaleChip | null;
};

/** A sale shown on a conversation; ref = the sale's ID (agency reference). */
export type SaleChip = { id: string; ref: string | null; date: string | null; label: string; status: string | null; guests: number | null };

const saleChipText = (s: SaleChip, long = false) =>
  [s.ref, fmtDay(s.date), s.label, long && s.guests ? `${s.guests} pax` : null, long ? s.status : null].filter(Boolean).join(" · ");

export type InboxSuggestion = {
  id: string;
  thread_id: string | null;
  sale_id: string | null;
  kind: string;
  title: string;
  rationale: string | null;
  payload: unknown;
  status: string;
  final_payload: unknown;
  feedback: string | null;
  error: string | null;
  source: string;
  created_at: string;
};

export type AgentTaskView = { id: string; name: string; status: string | null; dueDate: string | null; role: string | null };

export type ThreadMessage = { id: string; from: string; to: string; date: string; body: string; fromUs: boolean; attachments: string[] };
export type SaleOption = { id: string; label: string };

const CATEGORY: Record<string, string> = {
  booking_request: "Pedido de reserva",
  booking_change: "Alteração",
  question: "Pergunta",
  invoice: "Fatura",
  supplier: "Fornecedor",
  internal: "Interno",
  other: "Outro",
};

const STATUS: Record<string, { label: string; cls: string }> = {
  needs_reply: { label: "Por responder", cls: "border border-amber-300 text-amber-700" },
  awaiting_approval: { label: "Sugestões prontas", cls: "border border-blue-300 text-blue-700" },
  attention: { label: "Notificação importante", cls: "border border-red-300 text-red-700" },
  replied: { label: "Respondido", cls: "border border-emerald-300 text-emerald-700" },
  done: { label: "Tratado", cls: "border border-line text-ink-muted" },
  no_reply: { label: "Sem resposta necessária", cls: "border border-line text-ink-muted" },
};

/** Statuses that can be set by hand on several conversations at once. */
const BULK_STATUSES = ["done", "replied", "no_reply", "needs_reply", "attention"] as const;
type BulkStatus = (typeof BULK_STATUSES)[number];

function fmt(d: string | null): string {
  if (!d) return "";
  const date = new Date(d);
  const sameDay = date.toDateString() === new Date().toDateString();
  return date.toLocaleString("pt-PT", sameDay
    ? { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Lisbon" }
    : { day: "numeric", month: "short", timeZone: "Europe/Lisbon" });
}

function fmtDay(d: string | null): string {
  if (!d) return "";
  return new Date(`${d}T12:00:00Z`).toLocaleDateString("pt-PT", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

const WAITING = new Set(["needs_reply", "awaiting_approval"]);

/** Hours the client has been waiting for us, or null when we were the last to write. */
function waitingHours(t: InboxThread): number | null {
  if (!WAITING.has(t.status) || t.lastFromUs || !t.lastMessageAt) return null;
  return (Date.now() - new Date(t.lastMessageAt).getTime()) / 3_600_000;
}

function WaitingBadge({ hours }: { hours: number | null }) {
  if (hours === null || hours < 24) return null;
  const label = hours < 48 ? `${Math.floor(hours)}h sem resposta` : `${Math.floor(hours / 24)} dias sem resposta`;
  return <span className="text-[11px] px-2 py-0.5 rounded-full bg-red-600 text-white font-medium">{label}</span>;
}

function TourBadge({ sale }: { sale: InboxThread["sale"] }) {
  if (!sale) return <span className="text-[11px] px-1 py-0.5 text-gray-400">Sem serviço</span>;
  return (
    <span className="text-[11px] px-2 py-0.5 rounded-full border border-line text-ink truncate max-w-full">
      {saleChipText(sale)}
    </span>
  );
}

export function InboxClient(props: {
  threads: InboxThread[];
  filter: string;
  selected: InboxThread | null;
  suggestions: InboxSuggestion[];
  agentTasks: AgentTaskView[];
  /** Every sale this conversation belongs to (the associated one first). */
  linkedSales: SaleChip[];
  chatSuggestions: InboxSuggestion[];
  messages: ThreadMessage[];
  messagesError: string | null;
  saleOptions: SaleOption[];
  lastSyncedAt: string | null;
  lastSyncError: string | null;
  settings: { gmailQuery: string; calendarId: string; autoArchive: boolean; notificationsLabel: string };
  calendarConnected: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [query, setQuery] = useState(props.settings.gmailQuery);
  const [calendarId, setCalendarId] = useState(props.settings.calendarId);
  const [autoArchive, setAutoArchive] = useState(props.settings.autoArchive);
  const [notifLabel, setNotifLabel] = useState(props.settings.notificationsLabel);
  const [showHistory, setShowHistory] = useState(false);
  const sel = props.selected;
  // Rows swiped away disappear at once; the server catches up on refresh.
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const hide = (id: string) => setHidden((h) => new Set(h).add(id));
  // A fresh list from the server already reflects those changes: stop hiding,
  // so the conversations show up in the other tabs (or if they come back).
  const [seenThreads, setSeenThreads] = useState(props.threads);
  if (!pending && seenThreads !== props.threads) {
    setSeenThreads(props.threads);
    if (hidden.size) setHidden(new Set());
  }
  const isTreated = (status: string) => status === "done" || status === "replied" || status === "no_reply";

  // Selecting several conversations to change their status together.
  const [selecting, setSelecting] = useState(false);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const visible = props.threads.filter((t) => !hidden.has(t.id));
  // Only what is on screen counts: a conversation that left the list is never changed.
  const checkedIds = visible.filter((t) => checked.has(t.id)).map((t) => t.id);
  const allChecked = visible.length > 0 && checkedIds.length === visible.length;
  const stopSelecting = () => { setSelecting(false); setChecked(new Set()); };
  const toggle = (id: string) => setChecked((c) => {
    const n = new Set(c);
    if (!n.delete(id)) n.add(id);
    return n;
  });

  function bulkStatus(status: BulkStatus) {
    const ids = checkedIds;
    if (!ids.length) return;
    const leaves = props.filter === "pendentes" ? isTreated(status) : props.filter === "tratados" && !isTreated(status);
    if (leaves) setHidden((h) => new Set([...h, ...ids]));
    start(async () => {
      const r = await setThreadsStatusAction(ids, status);
      if (r.error) {
        setMsg(`Erro: ${r.error}`);
        setHidden((h) => new Set([...h].filter((id) => !ids.includes(id))));
      } else {
        setMsg(`${ids.length} ${ids.length === 1 ? "conversa marcada" : "conversas marcadas"} como "${STATUS[status].label}".`);
        stopSelecting();
      }
      router.refresh();
    });
  }

  function swipe(t: InboxThread, kind: "done" | "requeue" | "trash") {
    if (props.filter !== "todos" || kind === "trash") hide(t.id);
    start(async () => {
      const r = kind === "done" ? await setThreadStatusAction(t.id, "done")
        : kind === "requeue" ? await requeueThreadAction(t.id)
        : await trashThreadAction(t.id);
      setMsg(r.error ? `Erro: ${r.error}`
        : kind === "done" ? "Marcado como tratado e lido."
        : kind === "requeue" ? "De volta à fila — vai ser analisado outra vez."
        : "Movido para o lixo do Gmail.");
      if (r.error) setHidden((h) => { const n = new Set(h); n.delete(t.id); return n; });
      router.refresh();
    });
  }

  // New emails are read every 2 minutes in the background: refresh the list,
  // but never while someone is typing or editing a reply.
  useEffect(() => {
    const id = setInterval(() => {
      const a = document.activeElement as HTMLElement | null;
      const busy = a && (a.isContentEditable || a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.tagName === "SELECT");
      if (!busy && document.visibilityState === "visible") router.refresh();
    }, 60_000);
    return () => clearInterval(id);
  }, [router]);
  const qs = (t?: string) => `/admin/inbox?f=${props.filter}${t ? `&t=${t}` : ""}`;

  function sync() {
    setMsg("A ler emails e a preparar sugestões… (pode demorar 1-2 minutos)");
    start(async () => {
      const r = await syncInboxAction();
      if (!("result" in r)) setMsg(`Erro: ${r.error}`);
      else if (!r.result) setMsg("Os emails já estão a ser lidos em segundo plano — a página atualiza sozinha.");
      else {
        const x = r.result;
        setMsg(`${x.checked} conversas verificadas · ${x.analyzed} analisadas · ${x.suggestions} sugestões · ${x.tasks} tarefas${x.archived ? ` · ${x.archived} notificações arquivadas` : ""}${x.followups ? ` · ${x.followups} pedidos de info em falta` : ""}${x.errors.length ? ` · ${x.errors.length} com erro` : ""}${x.remaining ? ` — faltam ${x.remaining}, continuam a ser lidas automaticamente` : ""}`);
      }
      router.refresh();
    });
  }

  function run(fn: () => Promise<{ error?: string }>, okMsg?: string) {
    start(async () => {
      const r = await fn();
      setMsg(r.error ? `Erro: ${r.error}` : okMsg ?? null);
      router.refresh();
    });
  }

  const overdue = props.threads.filter((t) => (waitingHours(t) ?? 0) >= 24).length;
  const pendingSugg = props.suggestions.filter((s) => s.status === "pending" || s.status === "failed");
  const pastSugg = props.suggestions.filter((s) => s.status !== "pending" && s.status !== "failed");

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex bg-bone/70 rounded-lg p-0.5">
          {["pendentes", "todos", "tratados"].map((f) => (
            <Link key={f} href={`/admin/inbox?f=${f}`} onClick={stopSelecting} className={`text-[13px] px-3 py-1.5 rounded-md capitalize transition-colors ${props.filter === f ? "bg-white text-ink font-medium shadow-sm" : "text-ink-muted hover:text-ink"}`}>
              {f}
            </Link>
          ))}
        </div>
        <button onClick={sync} disabled={pending} className="text-[13px] font-medium bg-ink text-white px-4 py-[7px] rounded-lg hover:bg-ink/85 transition-colors disabled:opacity-50">
          {pending ? "A trabalhar…" : "Ler novos emails"}
        </button>
        <button onClick={() => setShowSettings((v) => !v)} className="text-[13px] text-ink-muted hover:text-ink px-2">Definições</button>
        <Link href="/admin/guia" className="text-[13px] text-ink-muted hover:text-ink px-2">Guia da empresa →</Link>
        <span className="text-[12px] text-ink-muted ml-auto">
          {props.lastSyncedAt ? `Última leitura: ${new Date(props.lastSyncedAt).toLocaleString("pt-PT", { timeZone: "Europe/Lisbon" })}` : "Ainda não sincronizado"}
          {!props.calendarConnected && " · Calendário não autorizado"}
        </span>
      </div>
      {overdue > 0 && (
        <p className="text-[13px] text-red-700 bg-red-50 border border-red-200 rounded-xl px-4 py-2.5">
          {overdue} {overdue === 1 ? "conversa está" : "conversas estão"}{" "}há mais de 24h sem resposta — responder hoje, nem que seja &quot;Estamos a verificar&quot;.
        </p>
      )}
      {msg && <p className="text-[13px] bg-white border border-line-soft rounded-xl px-4 py-2 break-words"><Linkified text={msg} /></p>}
      {props.lastSyncError && !msg && <p className="text-[12px] text-red-700 bg-red-50 border border-red-200 rounded-xl px-4 py-2 whitespace-pre-line break-words"><Linkified text={props.lastSyncError} /></p>}

      {showSettings && (
        <div className="bg-white border border-line-soft rounded-xl p-4 grid sm:grid-cols-[1fr_220px_auto] gap-3 items-end">
          <label className="flex flex-col gap-1 text-[12px] text-gray-500">
            Pesquisa Gmail (que emails ler)
            <input className="text-[13px] border border-black/15 rounded-lg px-2.5 py-1.5" value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1 text-[12px] text-gray-500">
            Calendário (id)
            <input className="text-[13px] border border-black/15 rounded-lg px-2.5 py-1.5" value={calendarId} onChange={(e) => setCalendarId(e.target.value)} />
          </label>
          <label className="flex items-center gap-2 text-[12px] text-gray-600 sm:col-span-2">
            <input type="checkbox" checked={autoArchive} onChange={(e) => setAutoArchive(e.target.checked)} />
            Arquivar notificações automáticas (Vercel, GitHub, newsletters…) na etiqueta
            <input className="text-[13px] border border-black/15 rounded-lg px-2 py-1 w-36" value={notifLabel} onChange={(e) => setNotifLabel(e.target.value)} />
            — as importantes ficam na caixa com estrela.
          </label>
          <button
            disabled={pending}
            onClick={() => run(() => saveInboxSettingsAction({ gmail_query: query, calendar_id: calendarId, auto_archive_notifications: autoArchive, notifications_label: notifLabel }), "Definições guardadas")}
            className="text-[13px] font-medium text-white bg-ink hover:bg-ink/85 rounded-lg px-4 py-1.5 transition-colors"
          >
            Guardar
          </button>
        </div>
      )}

      {/* AI Chat suggestions (not tied to an email) */}
      {props.chatSuggestions.length > 0 && (
        <div className="space-y-2">
          <p className="eyebrow">Sugestões do COME AI</p>
          <div className="grid gap-3 lg:grid-cols-2">
            {props.chatSuggestions.map((s) => <SuggestionCard key={s.id} s={s} saleOptions={props.saleOptions} />)}
          </div>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[380px_1fr] items-start">
        {/* Thread list */}
        <div className={`bg-white border border-line-soft rounded-2xl shadow-sm overflow-hidden ${sel ? "hidden lg:block" : ""}`}>
          <div className="px-4 py-3 border-b border-line-soft flex items-baseline justify-between">
            <p className="eyebrow">Conversas</p>
            <div className="flex items-baseline gap-3">
              {(selecting || visible.length > 0) && (
                <button type="button" onClick={() => (selecting ? stopSelecting() : setSelecting(true))} className="text-[12.5px] font-medium text-ink-muted hover:text-ink">
                  {selecting ? "Cancelar" : "Selecionar"}
                </button>
              )}
              <span className="text-[12px] text-ink-muted tabular-nums">{visible.length}</span>
            </div>
          </div>
          {selecting && (
            <div className="px-4 py-2.5 border-b border-line-soft bg-gray-50 flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-2 text-[12.5px] text-ink mr-auto cursor-pointer">
                <input
                  type="checkbox"
                  className="w-4 h-4 accent-ink"
                  checked={allChecked}
                  ref={(el) => { if (el) el.indeterminate = checkedIds.length > 0 && !allChecked; }}
                  onChange={() => setChecked(allChecked ? new Set() : new Set(visible.map((t) => t.id)))}
                />
                {checkedIds.length ? `${checkedIds.length} ${checkedIds.length === 1 ? "selecionada" : "selecionadas"}` : "Selecionar todas"}
              </label>
              <button
                type="button"
                disabled={pending || !checkedIds.length}
                onClick={() => bulkStatus("done")}
                className="text-[12.5px] font-medium bg-ink text-white hover:bg-ink/85 rounded-lg px-3 py-1.5 transition-colors disabled:opacity-40"
              >
                {pending ? "…" : "✓ Tratado"}
              </button>
              <select
                aria-label="Marcar as conversas selecionadas com outro estado"
                className="w-32 text-[12.5px] bg-white border border-line rounded-lg px-2 py-1.5 disabled:opacity-40"
                value=""
                disabled={pending || !checkedIds.length}
                onChange={(e) => bulkStatus(e.target.value as BulkStatus)}
              >
                <option value="" disabled>Outro estado…</option>
                {BULK_STATUSES.filter((s) => s !== "done").map((s) => <option key={s} value={s}>{STATUS[s].label}</option>)}
              </select>
            </div>
          )}
          {visible.length === 0 ? (
            <p className="p-6 text-sm text-gray-400">Nada por aqui. Carrega em &quot;Ler novos emails&quot;.</p>
          ) : (
            <>
            <p className="px-4 pt-2.5 pb-1.5 text-[11px] text-gray-400 border-b border-line-soft">
              {selecting
                ? "Toca nas conversas para as selecionar e escolhe o estado"
                : <>Arrasta uma conversa para a esquerda para ver as opções: {props.filter === "tratados" ? "voltar à fila" : "tratado"} ou eliminar</>}
            </p>
            <ul className="divide-y divide-line-soft max-h-[75vh] overflow-y-auto">
              {visible.map((t) => {
                const st = STATUS[t.status] ?? { label: t.status, cls: "border border-line text-ink-muted" };
                const row = (
                  <>
                  <div className="flex items-baseline gap-2">
                    {t.unread && <span className="w-1.5 h-1.5 rounded-full bg-brand shrink-0 self-center" title="Por ler no Gmail" />}
                    <p className={`text-[13.5px] truncate flex-1 ${t.unread ? "font-semibold text-ink" : "font-medium text-ink"}`}>{t.fromName || t.fromEmail}</p>
                    <span className="text-[11px] text-gray-400 shrink-0">{fmt(t.lastMessageAt)}</span>
                  </div>
                  <p className="text-[13px] text-ink truncate mt-0.5">{t.subject || "(sem assunto)"}</p>
                  <p className="text-[12px] text-gray-400 truncate">{t.situation?.estado || t.summary || t.snippet}</p>
                  <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                    <WaitingBadge hours={waitingHours(t)} />
                    {t.situation?.aguarda && t.situation.aguarda !== "ninguém" && (
                      <span className={`text-[11px] px-2 py-0.5 rounded-full ${t.situation.aguarda === "nós" ? "border border-orange-300 text-orange-700" : "border border-line text-ink-muted"}`}>
                        {t.situation.aguarda === "nós" ? "Bola do nosso lado" : "À espera do cliente"}
                      </span>
                    )}
                    <TourBadge sale={t.sale} />
                    <span className={`text-[11px] px-2 py-0.5 rounded-full ${st.cls}`}>{st.label}</span>
                    {t.pendingCount > 0 && <span className="text-[11px] px-2 py-0.5 rounded-full bg-brand text-white font-medium tabular-nums" title="Sugestões por aprovar">{t.pendingCount}</span>}
                    {t.error && <span className="text-[11px] px-2 py-0.5 rounded-full border border-red-300 text-red-600">erro</span>}
                  </div>
                  </>
                );
                if (selecting) {
                  return (
                    <li key={t.id}>
                      <label className={`flex items-start gap-3 px-4 py-3.5 cursor-pointer transition-colors ${checked.has(t.id) ? "bg-gray-50" : "hover:bg-gray-50"}`}>
                        <input type="checkbox" className="w-4 h-4 mt-0.5 shrink-0 accent-ink" checked={checked.has(t.id)} onChange={() => toggle(t.id)} />
                        <div className="min-w-0 flex-1">{row}</div>
                      </label>
                    </li>
                  );
                }
                return (
                  <li key={t.id}>
                    <SwipeRow
                      actions={[
                        // Waiting for the client (replied / no reply needed) can still be closed.
                        ...(t.status !== "done" ? [{ label: "✓ Tratado", className: "bg-emerald-600", run: () => swipe(t, "done") }] : []),
                        ...(isTreated(t.status) ? [{ label: "↺ Voltar à fila", className: "bg-blue-600", run: () => swipe(t, "requeue") }] : []),
                        { label: "Eliminar", className: "bg-red-600", run: () => swipe(t, "trash") },
                      ]}
                    >
                    <Link href={qs(t.id)} className={`relative block px-4 py-3.5 transition-colors ${sel?.id === t.id ? "bg-gray-50 before:absolute before:left-0 before:inset-y-2 before:w-[3px] before:rounded-full before:bg-brand" : "hover:bg-gray-50"}`}>
                      {row}
                    </Link>
                    </SwipeRow>
                  </li>
                );
              })}
            </ul>
            </>
          )}
        </div>

        {/* Thread detail */}
        {sel ? (
          <div className="space-y-3 min-w-0">
            <div className="bg-white border border-line-soft rounded-2xl shadow-sm p-5 space-y-4">
              <div className="flex items-start gap-3">
                <Link href={qs()} className="lg:hidden text-[13px] text-gray-400">←</Link>
                <div className="flex-1 min-w-0">
                  <h2 className="text-[19px] font-semibold tracking-[-0.015em] leading-snug text-ink break-words">{sel.subject || "(sem assunto)"}</h2>
                  <p className="text-[12.5px] text-ink-muted mt-1">{sel.fromName} &lt;{sel.fromEmail}&gt;{sel.category ? ` · ${CATEGORY[sel.category] ?? sel.category}` : ""}</p>
                </div>
                <a href={`https://mail.google.com/mail/u/0/#all/${sel.gmailThreadId}`} target="_blank" rel="noopener noreferrer" className="text-[12.5px] text-ink underline underline-offset-4 decoration-line hover:decoration-port hover:text-port shrink-0">
                  Gmail ↗
                </a>
              </div>
              {sel.situation ? <SituationBox s={sel.situation} /> : sel.summary && <p className="text-[13px] text-gray-600 bg-gray-50 rounded-xl px-3 py-2">{sel.summary}</p>}
              {sel.error && <p className="text-[12px] text-red-600 bg-red-50 rounded-xl px-3 py-2 break-words">{sel.error}</p>}
              {props.agentTasks.length > 0 && (
                <div className="bg-gray-50 rounded-xl px-3 py-2">
                  <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wide mb-1">Tarefas criadas por esta conversa</p>
                  <ul className="space-y-0.5">
                    {props.agentTasks.map((t) => (
                      <li key={t.id} className={`text-[13px] ${t.status === "Done" ? "line-through text-gray-400" : "text-gray-700"}`}>
                        {t.status === "Done" ? "✓" : "○"} {t.name}
                        <span className="text-[11px] text-gray-400">{t.role ? ` · ${t.role}` : ""}{t.dueDate ? ` · até ${fmtDay(t.dueDate)}` : ""}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[12px] text-gray-400">{props.linkedSales.length > 1 ? "Serviços:" : "Serviço:"}</span>
                {props.linkedSales.map((s) => (
                  <Link key={s.id} href={`/guide/tours/${s.id}`} className="text-[12px] font-medium text-ink border border-line px-2.5 py-0.5 rounded-full hover:border-ink">
                    {saleChipText(s, true)}
                  </Link>
                ))}
                <select
                  className="text-[12px] border border-black/10 rounded-lg px-2 py-1 max-w-[260px]"
                  value={sel.sale?.id ?? ""}
                  disabled={pending}
                  onChange={(e) => run(() => linkThreadToSaleAction(sel.id, e.target.value || null), "Associação guardada")}
                >
                  <option value="">{sel.sale ? "— Desassociar —" : "Associar a um serviço…"}</option>
                  {props.saleOptions.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                </select>
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                <button disabled={pending} onClick={() => run(() => reanalyzeThreadAction(sel.id), "Reanalisado")} className="text-[12.5px] font-medium bg-white border border-line hover:bg-gray-50 rounded-lg px-3 py-1.5 transition-colors disabled:opacity-40">
                  {pending ? "…" : "Reanalisar com AI"}
                </button>
                {sel.status !== "done" && (
                  <button disabled={pending} onClick={() => run(() => setThreadStatusAction(sel.id, "done"), "Marcado como tratado")} className="text-[12.5px] font-medium bg-white border border-line hover:bg-gray-50 rounded-lg px-3 py-1.5 transition-colors">
                    Marcar como tratado
                  </button>
                )}
                {isTreated(sel.status) && (
                  <button disabled={pending} onClick={() => run(() => requeueThreadAction(sel.id), "De volta à fila — vai ser analisado outra vez.")} className="text-[12.5px] font-medium bg-white border border-line hover:bg-gray-50 rounded-lg px-3 py-1.5 transition-colors">
                    Voltar à fila
                  </button>
                )}
                <button
                  disabled={pending}
                  onClick={() => { if (confirm("Mover esta conversa para o lixo do Gmail?")) run(() => trashThreadAction(sel.id), "Movido para o lixo do Gmail."); }}
                  className="text-[12.5px] font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-lg px-3 py-1.5 transition-colors"
                >
                  Eliminar
                </button>
              </div>
            </div>

            {pendingSugg.length > 0 ? (
              pendingSugg.map((s) => <SuggestionCard key={s.id} s={s} saleOptions={props.saleOptions} />)
            ) : (
              <p className="text-[13px] text-ink-muted px-1">Sem sugestões por aprovar nesta conversa.</p>
            )}

            {pastSugg.length > 0 && (
              <div>
                <button onClick={() => setShowHistory((v) => !v)} className="text-[12px] text-ink-muted hover:text-ink px-1">
                  {showHistory ? "Esconder" : "Ver"} sugestões anteriores ({pastSugg.length})
                </button>
                {showHistory && <div className="space-y-3 mt-2">{pastSugg.map((s) => <SuggestionCard key={s.id} s={s} saleOptions={props.saleOptions} />)}</div>}
              </div>
            )}

            {/* Conversation */}
            <div className="bg-white border border-line-soft rounded-2xl shadow-sm overflow-hidden">
              <div className="flex items-baseline justify-between px-5 py-3 border-b border-line-soft"><p className="eyebrow">Conversa</p><span className="text-[11.5px] text-ink-muted">Mais recente primeiro</span></div>
              {props.messagesError && <p className="px-4 py-3 text-[12px] text-red-600">{props.messagesError}</p>}
              <ul className="divide-y divide-line-soft">
                {[...props.messages]
                  .map((m, i) => ({ m, i, t: m.date ? Date.parse(m.date) : NaN }))
                  .sort((a, b) => (Number.isNaN(a.t) || Number.isNaN(b.t) ? b.i - a.i : b.t - a.t || b.i - a.i))
                  .map(({ m }) => (
                  <li key={m.id} className={`px-5 py-4 ${m.fromUs ? "bg-paper" : ""}`}>
                    <div className="flex items-baseline gap-2 text-[12px]">
                      <span className="font-semibold truncate flex-1">{m.fromUs ? "COME" : m.from}</span>
                      <span className="text-gray-400 shrink-0">{m.date ? new Date(m.date).toLocaleString("pt-PT", { timeZone: "Europe/Lisbon" }) : ""}</span>
                    </div>
                    <EmailBody body={m.body} />
                    {m.attachments.length > 0 && <p className="text-[11px] text-gray-400 mt-1">{m.attachments.join(", ")}</p>}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        ) : (
          <div className="hidden lg:flex border border-dashed border-line rounded-2xl p-12 text-ink-muted text-sm items-center justify-center min-h-[320px]">
            Escolhe uma conversa para ver as sugestões.
          </div>
        )}
      </div>
    </div>
  );
}

/** Shows text with any URL in it as a short clickable link (error messages carry setup links). */
function Linkified({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/\S+)/g);
  return (
    <>
      {parts.map((part, i) =>
        /^https?:\/\//.test(part) ? (
          <a key={i} href={part} target="_blank" rel="noreferrer" className="underline font-semibold">
            Abrir na Google Cloud
          </a>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
}

/** "Ponto de situação" of a conversation, rewritten by the agent on every new message. */
function SituationBox({ s }: { s: NonNullable<InboxThread["situation"]> }) {
  const rows: [string, string | undefined][] = [
    ["Estado", s.estado],
    ["Combinado", s.combinado],
    ["Falta", s.falta],
    ["Próximo passo", s.proximo_passo],
  ];
  const waiting = s.aguarda === "nós" ? "Bola do nosso lado" : s.aguarda === "cliente" ? "À espera do cliente" : "Tudo tratado";
  return (
    <div className="bg-sand-soft/40 rounded-xl px-4 py-3 space-y-1">
      <div className="flex items-center justify-between gap-2">
        <p className="eyebrow">Ponto de situação</p>
        <span className={`text-[11px] px-2 py-0.5 rounded-full ${s.aguarda === "nós" ? "bg-orange-100 text-orange-700" : s.aguarda === "cliente" ? "bg-gray-200 text-gray-600" : "bg-emerald-100 text-emerald-700"}`}>{waiting}</span>
      </div>
      {rows.filter(([, v]) => v && v.trim()).map(([k, v]) => (
        <p key={k} className="text-[13px] text-gray-700"><span className="text-gray-400">{k}:</span> {v}</p>
      ))}
    </div>
  );
}
