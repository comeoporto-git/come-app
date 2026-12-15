/**
 * Closes team tasks that the work done in the app has completed.
 *
 * Every change to the tables where work happens (expenses, sales, team,
 * clients, CRM, quotes, posts…) is recorded in activity_log by a database
 * trigger, whoever made it: a screen of the app, the COME AI, the bank sync or
 * the inbox. About every 10 minutes this reads what changed and asks the AI which
 * open tasks those changes did; those are marked Done with a note saying why.
 */

import { supabase, updateTaskStatus } from "@/lib/notion";
import { structured, obj, arr, str, TASK_MODEL } from "@/lib/claude";

type LogRow = { id: number; at: string; tbl: string; row_id: string | null; op: string; sale_id: string | null; changes: Record<string, unknown> };
type OpenTask = { id: string; name: string | null; task_description: string | null; sale_id: string | null; role: string | null; created_at: string };

const MAX_ROWS = 150;
/** Changes are checked in batches: once the oldest unchecked one is this old. */
const BATCH_AFTER_MS = 10 * 60_000;

/** What each table holds, so the model reads the changes right. */
const TABLE_NAMES: Record<string, string> = {
  transactions: "despesa/receita",
  sales: "venda/serviço marcado",
  sale_team_members: "equipa de um serviço",
  sale_team_rates: "pagamento à equipa de um serviço",
  sale_registrations: "inscrição num serviço",
  clients: "cliente",
  crm_contacts: "contacto CRM",
  sales_activities: "atividade CRM (chamada, email, reunião)",
  sales_pipeline: "pipeline de vendas",
  crm_weekly_actions: "ação semanal CRM",
  event_quotes: "orçamento de evento",
  social_posts: "post de redes sociais",
  services: "serviço/produto",
  service_prices: "preço de serviço",
  service_price_tiers: "escalões de preço",
  service_costs: "custos de serviço",
  service_steps: "passos de serviço",
  restaurants: "restaurante",
  fornecedores: "fornecedor",
  team: "membro da equipa",
  company_guide: "guia da empresa",
};

async function saleLabels(ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const { data } = await supabase.from("sales").select("id, date, notion_id, services(name), clients(name)").in("id", ids);
  type Row = { id: string; date: string | null; notion_id: string | null; services: { name: string | null } | null; clients: { name: string | null } | null };
  return new Map(((data ?? []) as unknown as Row[]).map((s) => [s.id, [s.date, s.services?.name, s.clients?.name ?? s.notion_id].filter(Boolean).join(" · ")]));
}

async function fornecedorNames(rows: LogRow[]): Promise<Map<string, string>> {
  const ids = new Set<string>();
  for (const r of rows) {
    const v = r.changes.fornecedor_id;
    if (typeof v === "string") ids.add(v);
    if (Array.isArray(v)) v.forEach((x) => typeof x === "string" && ids.add(x));
  }
  if (!ids.size) return new Map();
  const { data } = await supabase.from("fornecedores").select("id, name").in("id", [...ids]);
  return new Map(((data ?? []) as { id: string; name: string }[]).map((f) => [f.id, f.name]));
}

/** Whether each changed transaction is an expense or a client invoice (earning): an UPDATE only logs the columns that changed. */
async function transactionTypes(rows: LogRow[]): Promise<Map<string, string>> {
  const ids = [...new Set(rows.filter((r) => r.tbl === "transactions" && r.row_id).map((r) => r.row_id as string))];
  if (!ids.length) return new Map();
  const { data } = await supabase.from("transactions").select("id, type").in("id", ids);
  return new Map(((data ?? []) as { id: string; type: string | null }[]).map((t) => [t.id, t.type ?? ""]));
}

function tableName(r: LogRow, txTypes: Map<string, string>): string {
  if (r.tbl === "transactions") {
    const type = txTypes.get(r.row_id ?? "") ?? (r.changes.type as string | undefined);
    if (type === "Earning") return "receita (fatura ao cliente)";
    if (type === "Expense") return "despesa";
  }
  return TABLE_NAMES[r.tbl] ?? r.tbl;
}

function activityLine(r: LogRow, sales: Map<string, string>, forn: Map<string, string>, txTypes: Map<string, string>): string {
  const changes = { ...r.changes };
  const f = changes.fornecedor_id;
  if (typeof f === "string" && forn.has(f)) changes.fornecedor = forn.get(f);
  if (Array.isArray(f)) changes.fornecedor = f.map((x) => (typeof x === "string" ? forn.get(x) ?? x : x));
  const what = r.op === "INSERT" ? "criado" : "alterado ([antes, depois])";
  const sale = r.sale_id ? ` | venda ${r.sale_id}${sales.get(r.sale_id) ? ` (${sales.get(r.sale_id)})` : ""}` : "";
  return `[${r.at.slice(0, 16).replace("T", " ")}] ${tableName(r, txTypes)} ${what}${sale}: ${JSON.stringify(changes).slice(0, 1500)}`;
}

function checkWithAi(todo: LogRow[], open: OpenTask[], sales: Map<string, string>, forn: Map<string, string>, txTypes: Map<string, string>) {
  return structured<{ done: { task_id: string; reason: string }[] }>({
    model: TASK_MODEL.inboxExtract,
    effort: "low",
    maxTokens: 4000,
    cachedSystem: `A equipa da COME Porto (food tours, cooking classes, eventos) trabalha numa app. Recebes as alterações feitas na app nos últimos minutos e a lista de tarefas abertas da equipa. Diz que tarefas ficaram CONCLUÍDAS por essas alterações.

Regras:
- Só marca uma tarefa se uma alteração faz exatamente o que a tarefa pede, para o mesmo cliente/fornecedor/venda. Exemplos: despesa do fornecedor X criada com fatura → "Registar despesa X" / "Lançar fatura X"; despesa com status Paid (ou alterada para Paid) → "Pagar fatura X"; guia/membro adicionado à equipa da venda Y → "Atribuir guia à venda Y"; venda criada para o cliente Z → "Criar reserva Z"; venda passa a Invoiced, ou receita da venda recebe fatura_url → "Emitir/Enviar fatura Y", "Faturar Y" (mesmo que o estado mude várias vezes pelo meio: conta o estado final); contacto ou cliente criado → "Adicionar contacto X"; preço do serviço alterado → "Atualizar preço de X"; post agendado/publicado → "Agendar/Publicar post X".
- Uma alteração parcial não conclui a tarefa (ex.: despesa criada mas por pagar não conclui "Pagar").
- Na dúvida, não marques. Mais vale deixar uma tarefa aberta do que fechar uma que não está feita.
- reason: frase curta em português que diz que alteração concluiu a tarefa.
- Devolve só task_id da lista. Lista vazia se nenhuma.`,
    system: `Hoje é ${new Date().toISOString().slice(0, 10)}.`,
    content: `## Alterações na app
${todo.map((r) => activityLine(r, sales, forn, txTypes)).join("\n")}

## Tarefas abertas (id | responsável | nome | descrição | venda)
${open.map((t) => `${t.id} | ${t.role ?? ""} | ${t.name ?? ""} | ${(t.task_description ?? "").slice(0, 250).replace(/\s+/g, " ")} | ${t.sale_id ? `${t.sale_id}${sales.get(t.sale_id) ? ` (${sales.get(t.sale_id)})` : ""}` : ""}`).join("\n")}`,
    schema: obj({ done: arr(obj({ task_id: str, reason: str })) }),
  });
}

/**
 * Open tasks these changes could have completed: the general ones (not tied to
 * a sale) and those tied to a sale, expense, post or pipeline entry that changed.
 */
async function relevantOpenTasks(todo: LogRow[]): Promise<OpenTask[]> {
  const ids = (tbls: string[]) => [...new Set(todo.filter((r) => tbls.includes(r.tbl) && r.row_id).map((r) => r.row_id as string))];
  const saleIds = [...new Set(todo.map((r) => r.sale_id).filter((x): x is string => !!x))];
  const txIds = ids(["transactions"]);
  const postIds = ids(["social_posts"]);
  const pipelineIds = [...new Set([
    ...ids(["sales_pipeline"]),
    ...todo.filter((r) => r.tbl === "sales_activities").map((r) => r.changes.sales_pipeline_id).filter((x): x is string => typeof x === "string"),
  ])];
  const cols = "id, name, task_description, sale_id, role, created_at";
  const queries = [
    supabase.from("tasks").select(cols).neq("status", "Done").is("sale_id", null).limit(150),
    saleIds.length ? supabase.from("tasks").select(cols).neq("status", "Done").in("sale_id", saleIds).limit(150) : null,
    txIds.length ? supabase.from("tasks").select(cols).neq("status", "Done").in("transaction_id", txIds).limit(50) : null,
    postIds.length ? supabase.from("tasks").select(cols).neq("status", "Done").in("social_media_id", postIds).limit(50) : null,
    pipelineIds.length ? supabase.from("tasks").select(cols).neq("status", "Done").in("sales_pipeline_id", pipelineIds).limit(50) : null,
  ].filter((q) => q !== null);
  const results = await Promise.all(queries);
  const byId = new Map<string, OpenTask>();
  for (const r of results) for (const t of (r.data ?? []) as OpenTask[]) byId.set(t.id, t);
  return [...byId.values()];
}

const norm = (x: string) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** "Faturar", "Emitir fatura X", "Enviar fatura final à Y"… but not a proforma, a payment or a supplier's invoice. */
function isIssueInvoiceTask(name: string | null): boolean {
  const t = norm(name ?? "");
  if (/pro-?forma|pagamento|pagar|recibo|comprovativ|confer|verific|recolher|fornecedor|despesa|lancar|registar/.test(t)) return false;
  return /\bfaturar\b/.test(t) || (/\b(emitir|enviar|fazer|passar|criar|mandar)\b/.test(t) && /\bfatura\b/.test(t));
}

/**
 * Sales invoiced in this batch: their status became Invoiced, or their earning
 * got its invoice file. Kept only if the sale is still Invoiced or Paid now.
 */
async function invoicedSales(todo: LogRow[], txTypes: Map<string, string>): Promise<Set<string>> {
  const ids = new Set<string>();
  for (const r of todo) {
    if (!r.sale_id) continue;
    const st = r.changes.status;
    if (r.tbl === "sales" && (r.op === "INSERT" ? st === "Invoiced" : Array.isArray(st) && st[1] === "Invoiced")) ids.add(r.sale_id);
    const f = r.changes.fatura_url;
    if (r.tbl === "transactions" && txTypes.get(r.row_id ?? "") === "Earning" && (r.op === "INSERT" ? !!f : Array.isArray(f) && !f[0] && !!f[1])) ids.add(r.sale_id);
  }
  if (!ids.size) return ids;
  const { data } = await supabase.from("sales").select("id, status").in("id", [...ids]);
  return new Set(((data ?? []) as { id: string; status: string | null }[]).filter((s) => s.status === "Invoiced" || s.status === "Paid").map((s) => s.id));
}

/**
 * Reads the activity not yet checked and closes the tasks it completed.
 * Cheap when nothing changed (one query, no AI call). Changes are batched:
 * the check runs once the oldest unchecked change is 10 minutes old.
 */
export async function completeTasksFromActivity(): Promise<{ checked: number; closed: string[] }> {
  // Wait until changes have piled up for a while: one AI call for many changes.
  const { data: oldest } = await supabase
    .from("activity_log").select("at").is("checked_at", null).order("id", { ascending: true }).limit(1).maybeSingle();
  if (!oldest || Date.now() - new Date(oldest.at as string).getTime() < BATCH_AFTER_MS) return { checked: 0, closed: [] };

  const { data: logData } = await supabase
    .from("activity_log")
    .select("id, at, tbl, row_id, op, sale_id, changes")
    .is("checked_at", null)
    .order("id", { ascending: true })
    .limit(MAX_ROWS);
  const rows = (logData ?? []) as LogRow[];
  if (!rows.length) return { checked: 0, closed: [] };

  // Claim the rows first, so an overlapping run doesn't check them twice.
  const ids = rows.map((r) => r.id);
  const { data: claimed } = await supabase
    .from("activity_log")
    .update({ checked_at: new Date().toISOString() })
    .in("id", ids)
    .is("checked_at", null)
    .select("id");
  const mine = new Set(((claimed ?? []) as { id: number }[]).map((c) => c.id));
  const todo = rows.filter((r) => mine.has(r.id));
  if (!todo.length) return { checked: 0, closed: [] };

  const open = await relevantOpenTasks(todo);
  if (!open.length) return { checked: todo.length, closed: [] };

  const saleIds = [...new Set([...todo.map((r) => r.sale_id), ...open.map((t) => t.sale_id)].filter((x): x is string => !!x))];
  const txTypes = await transactionTypes(todo);
  const [sales, forn, invoiced] = await Promise.all([saleLabels(saleIds), fornecedorNames(todo), invoicedSales(todo, txTypes)]);

  // A sale invoiced in the app closes its "issue/send the invoice" tasks without
  // asking the AI: this is certain, and the AI sometimes hesitated on it.
  const sure = open
    .filter((t) => t.sale_id && invoiced.has(t.sale_id) && isIssueInvoiceTask(t.name))
    .map((t) => ({ task_id: t.id, reason: "a venda foi faturada na app (fatura ao cliente registada)." }));
  const rest = open.filter((t) => !sure.some((d) => d.task_id === t.id));

  let result: { done: { task_id: string; reason: string }[] } = { done: [] };
  try {
    if (rest.length) result = await checkWithAi(todo, rest, sales, forn, txTypes);
  } catch (e) {
    // Put the rows back so the next run checks them.
    await supabase.from("activity_log").update({ checked_at: null }).in("id", todo.map((r) => r.id));
    throw e;
  }

  const byId = new Map(open.map((t) => [t.id, t]));
  const closed: string[] = [];
  for (const d of [...sure, ...result.done]) {
    const t = byId.get(d.task_id);
    if (!t) continue;
    try {
      await updateTaskStatus(t.sale_id, t.id, "Done", "Admin");
      const note = `✓ Concluída automaticamente: ${d.reason}`;
      await supabase.from("tasks").update({ task_description: t.task_description ? `${t.task_description}\n\n${note}` : note }).eq("id", t.id);
      byId.delete(t.id);
      closed.push(t.name ?? t.id);
    } catch (e) {
      console.error("[tasks] auto-complete failed:", t.id, e);
    }
  }

  // Keep the log small: checked rows are only needed for a while.
  await supabase.from("activity_log").delete().lt("at", new Date(Date.now() - 30 * 86400_000).toISOString());
  return { checked: todo.length, closed };
}
