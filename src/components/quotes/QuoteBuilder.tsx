"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  createQuoteAction,
  createServiceFromTemplateAction,
  deleteQuoteAction,
  saveQuoteAction,
} from "@/actions/eventQuotes";
import {
  DRINKS_CATEGORY,
  QUOTE_CATEGORIES,
  QUOTE_STATUSES,
  cheapestByCompareKey,
  eur,
  itemIcon,
  lineCost,
  lineUnits,
  pct,
  quoteTotals,
  type Quote,
  type QuoteLine,
  type QuoteStatus,
  type SupplierItem,
} from "@/lib/eventQuotes";
import type { ClientOption, EventSaleOption, EventService } from "@/lib/eventQuotesData";
import { CatalogPicker } from "./CatalogPicker";
import { MenuBuilder } from "./MenuBuilder";
import { NumberCell, cell } from "./NumberCell";
import { ServiceSheetEditor } from "./ServiceSheetEditor";
import { DragHandle, Sortable } from "./useDragReorder";

type Fornecedor = { id: string; name: string };
type Draft = Omit<Quote, "lines" | "createdAt" | "updatedAt">;
type Line = QuoteLine & { key: string };

const field =
  "w-full border border-gray-200 rounded-xl px-3 py-2 text-sm text-ink bg-white focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/15 transition";

/** One-click starter lines that aren't rentals from a supplier. */
const QUICK_LINES: { category: string; description: string; qtyMode: "per_pax" | "fixed"; quantity: number; unitCost: number }[] = [
  { category: "Comida", description: "Food cost", qtyMode: "per_pax", quantity: 1, unitCost: 15 },
  { category: "Bebidas", description: "Vinhos e bebidas", qtyMode: "per_pax", quantity: 1, unitCost: 15 },
  { category: "Equipa", description: "Chef", qtyMode: "fixed", quantity: 1, unitCost: 300 },
  { category: "Equipa", description: "Staff de sala", qtyMode: "fixed", quantity: 3, unitCost: 100 },
  { category: "Equipa", description: "Copa", qtyMode: "fixed", quantity: 1, unitCost: 80 },
  { category: "Equipa", description: "Logística / montagem", qtyMode: "fixed", quantity: 2, unitCost: 100 },
  { category: "Equipa", description: "Alimentação staff", qtyMode: "fixed", quantity: 1, unitCost: 60 },
  { category: "Espaço", description: "Aluguer do espaço", qtyMode: "fixed", quantity: 1, unitCost: 0 },
  { category: "Decoração", description: "Decoração (flores, velas…)", qtyMode: "per_pax", quantity: 1, unitCost: 5 },
  { category: "Transporte", description: "Transporte de material", qtyMode: "fixed", quantity: 1, unitCost: 120 },
];

let keySeq = 0;
const newKey = () => `l${++keySeq}`;
const toLines = (ls: QuoteLine[]): Line[] => ls.map((l) => ({ ...l, key: newKey() }));

export function QuoteBuilder({
  quote,
  items,
  services,
  clients,
  sales,
  fornecedores,
}: {
  quote: Quote;
  items: SupplierItem[];
  services: EventService[];
  clients: ClientOption[];
  sales: EventSaleOption[];
  fornecedores: Fornecedor[];
}) {
  const router = useRouter();
  const { lines: initialLines, createdAt: _c, updatedAt: _u, ...initialDraft } = quote;
  void _c; void _u;
  const [draft, setDraft] = useState<Draft>(initialDraft);
  const [lines, setLines] = useState<Line[]>(() => toLines(initialLines));
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  /** Bumped on every edit, so a save that finishes after newer edits doesn't mark them saved. */
  const revRef = useRef(0);
  const inFlight = useRef(false);
  const queued = useRef(false);
  const markDirty = () => {
    revRef.current += 1;
    setDirty(true);
  };
  const [busy, startBusy] = useTransition();
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [pickerFor, setPickerFor] = useState<string | null>(null);
  const [serviceDialog, setServiceDialog] = useState(false);

  const totals = useMemo(() => quoteTotals(draft, lines), [draft, lines]);
  const itemsById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const cheapest = useMemo(() => cheapestByCompareKey(items), [items]);
  const sortedFornecedores = useMemo(() => [...fornecedores].sort((a, b) => a.name.localeCompare(b.name, "pt")), [fornecedores]);
  const fornecedorName = useCallback((id: string | null) => fornecedores.find((f) => f.id === id)?.name ?? null, [fornecedores]);

  const update = <K extends keyof Draft>(k: K, v: Draft[K]) => {
    setDraft((d) => ({ ...d, [k]: v }));
    markDirty();
  };
  const updateLine = (key: string, patch: Partial<QuoteLine>) => {
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
    markDirty();
  };
  const removeLine = (key: string) => {
    setLines((ls) => ls.filter((l) => l.key !== key));
    markDirty();
  };
  const addLines = (newOnes: QuoteLine[]) => {
    setLines((ls) => [...ls, ...toLines(newOnes)]);
    markDirty();
  };
  /** Puts a section's lines in the given order, keeping their slots among the other lines. */
  const reorderLines = (keys: string[]) => {
    setLines((ls) => {
      const set = new Set(keys);
      const byKey = new Map(ls.map((l) => [l.key, l]));
      const ordered = keys.map((k) => byKey.get(k)!).filter(Boolean);
      let i = 0;
      return ls.map((l) => (set.has(l.key) && i < ordered.length ? ordered[i++] : l));
    });
    markDirty();
  };

  const saveRef = useRef<() => Promise<void>>(async () => {});
  /** Saves the whole quote. Edits made while a save is running are saved right after it. */
  const save = useCallback(async () => {
    if (inFlight.current) {
      queued.current = true;
      return;
    }
    if (!draft.name.trim()) return; // wait until it has a name again
    inFlight.current = true;
    setSaving(true);
    const rev = revRef.current;
    const { id, ...header } = draft;
    try {
      const res = await saveQuoteAction(id, header, lines.map(({ key: _k, ...l }) => { void _k; return l; }));
      if (res.error !== undefined) setMessage({ kind: "error", text: res.error });
      else {
        setMessage((m) => (m?.kind === "error" ? null : m));
        if (revRef.current === rev) setDirty(false);
      }
    } catch {
      setMessage({ kind: "error", text: "Sem ligação — não foi possível guardar" });
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
    if (queued.current) {
      queued.current = false;
      saveRef.current();
    }
  }, [draft, lines]);

  // Ctrl/Cmd+S saves; warn before leaving with unsaved changes.
  useEffect(() => { saveRef.current = save; }, [save]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        saveRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  // Autosave: a moment after the last change.
  useEffect(() => {
    if (!dirty) return;
    const t = setTimeout(() => saveRef.current(), 800);
    return () => clearTimeout(t);
  }, [dirty, draft, lines]);
  // Leaving the tab or the page: save now instead of waiting.
  useEffect(() => {
    if (!dirty) return;
    const flush = () => document.visibilityState === "hidden" && saveRef.current();
    document.addEventListener("visibilitychange", flush);
    return () => document.removeEventListener("visibilitychange", flush);
  }, [dirty]);
  useEffect(() => {
    if (!dirty) return;
    const onUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, [dirty]);
  useEffect(() => {
    if (message?.kind !== "ok") return;
    const t = setTimeout(() => setMessage(null), 2000);
    return () => clearTimeout(t);
  }, [message]);

  function copyAs(asTemplate: boolean) {
    startBusy(async () => {
      if (dirty) await save(); // the copy is made from the saved version
      const res = await createQuoteAction({ fromId: draft.id, asTemplate, name: asTemplate ? `Template · ${draft.name}` : undefined });
      if (res.error !== undefined) setMessage({ kind: "error", text: res.error });
      else router.push(`/admin/orcamentos/${res.id}`);
    });
  }

  function remove() {
    if (!confirm(`Apagar "${draft.name}"? Esta ação não pode ser desfeita.`)) return;
    startBusy(async () => {
      const res = await deleteQuoteAction(draft.id);
      if (res.error !== undefined) setMessage({ kind: "error", text: res.error });
      else router.push("/admin/orcamentos");
    });
  }

  const grouped = useMemo(() => {
    const cats = [...QUOTE_CATEGORIES, ...new Set(lines.map((l) => l.category).filter((c) => !QUOTE_CATEGORIES.includes(c as never)))];
    return cats.map((c) => ({ category: c, lines: lines.filter((l) => l.category === c && !l.course) }));
  }, [lines]);

  const supplierOrders = useMemo(() => {
    const m = new Map<string, { name: string; rows: { description: string; units: number; unitCost: number }[] }>();
    for (const l of lines) {
      if (!l.fornecedorId) continue;
      const name = fornecedorName(l.fornecedorId) ?? "Fornecedor";
      const e = m.get(l.fornecedorId) ?? { name, rows: [] };
      const same = e.rows.find((r) => r.description === l.description && r.unitCost === l.unitCost);
      if (same) same.units += lineUnits(l, totals.guests);
      else e.rows.push({ description: l.description, units: lineUnits(l, totals.guests), unitCost: l.unitCost });
      m.set(l.fornecedorId, e);
    }
    return [...m.values()];
  }, [lines, totals.guests, fornecedorName]);

  const linkedService = services.find((s) => s.id === draft.serviceId) ?? null;
  const clientName = clients.find((c) => c.id === draft.clientId)?.name ?? "";

  return (
    <div className="space-y-4">
      {/* ── Top bar ─────────────────────────────────────────────────── */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-4">
          <Link href="/admin/orcamentos" className="text-sm text-ink-muted hover:text-ink transition-colors">← Orçamentos</Link>
          {draft.saleId && (
            <Link href={`/guide/tours/${draft.saleId}`} className="text-sm text-ink-muted hover:text-ink transition-colors">Ver serviço →</Link>
          )}
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {message && (
            <span className={`text-xs px-3 py-1.5 rounded-full ${message.kind === "ok" ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}>{message.text}</span>
          )}
          <ActionsMenu
            isTemplate={draft.isTemplate}
            hasService={!!draft.serviceId}
            disabled={busy}
            onDuplicate={() => copyAs(false)}
            onSaveAsTemplate={() => copyAs(true)}
            onSaveAsService={() => setServiceDialog(true)}
            onDelete={remove}
          />
          <span className="text-xs text-ink min-w-[7rem] text-right tabular-nums" role="status" aria-live="polite">
            {saving ? "A guardar…" : dirty ? (message?.kind === "error" ? "" : "Alterações por guardar…") : "✓ Guardado automaticamente"}
          </span>
          {dirty && !saving && message?.kind === "error" && (
            <button
              type="button"
              onClick={() => save()}
              className="bg-white border border-line text-ink text-sm font-semibold px-4 py-2 rounded-xl hover:bg-gray-50"
              title="Ctrl/⌘ + S"
            >
              Tentar de novo
            </button>
          )}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_360px] items-start">
        <div className="space-y-4 min-w-0">
          {/* ── Event details ───────────────────────────────────────── */}
          <section className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5 space-y-4">
            <div className="flex items-start gap-3 flex-wrap">
              <input
                value={draft.name}
                onChange={(e) => update("name", e.target.value)}
                className="flex-1 min-w-[220px] text-xl font-bold bg-transparent border-b-2 border-transparent hover:border-gray-100 focus:border-brand focus:outline-none py-1"
                placeholder="Nome do orçamento"
                aria-label="Nome do orçamento"
              />
              {draft.isTemplate ? (
                <span className="text-xs font-semibold px-3 py-1.5 rounded-full bg-violet-50 text-violet-700">Template</span>
              ) : (
                <div className="flex rounded-xl bg-gray-100 p-1 text-xs font-medium" role="radiogroup" aria-label="Estado">
                  {QUOTE_STATUSES.map((s) => (
                    <button
                      key={s}
                      type="button"
                      role="radio"
                      aria-checked={draft.status === s}
                      onClick={() => update("status", s as QuoteStatus)}
                      className={`px-2.5 py-1 rounded-lg transition ${draft.status === s ? "bg-white shadow-sm text-ink" : "text-gray-500 hover:text-gray-700"}`}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Serviço de evento">
                <select value={draft.serviceId ?? ""} onChange={(e) => update("serviceId", e.target.value || null)} className={field}>
                  <option value="">— Nenhum —</option>
                  {services.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </Field>
              {!draft.isTemplate && (
                <>
                  <Field label="Cliente">
                    <ClientInput clients={clients} value={clientName} onChange={(id) => update("clientId", id)} />
                  </Field>
                  <Field label="Data do evento">
                    <input type="date" value={draft.eventDate ?? ""} onChange={(e) => update("eventDate", e.target.value || null)} className={field} />
                  </Field>
                </>
              )}
              <Field label="Local">
                <input value={draft.location ?? ""} onChange={(e) => update("location", e.target.value || null)} className={field} placeholder="ex.: Casa da Eira, Maia" />
              </Field>
              <Field label="Nº de pessoas">
                <Stepper value={draft.guests} onChange={(v) => update("guests", v)} />
              </Field>
              {!draft.isTemplate && (
                <Field label="Reserva (venda)">
                  <select
                    value={draft.saleId ?? ""}
                    onChange={(e) => {
                      const id = e.target.value || null;
                      update("saleId", id);
                      const s = sales.find((x) => x.id === id);
                      if (s?.date && !draft.eventDate) update("eventDate", s.date);
                      if (s?.guests && s.guests !== draft.guests && confirm(`A reserva tem ${s.guests} pessoas. Usar esse número?`)) update("guests", s.guests);
                    }}
                    className={field}
                  >
                    <option value="">— Não ligada —</option>
                    {draft.saleId && !sales.some((s) => s.id === draft.saleId) && <option value={draft.saleId}>Serviço ligado</option>}
                    {sales.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                  </select>
                </Field>
              )}
            </div>
            {linkedService && draft.isTemplate && (
              <p className="text-xs text-gray-500 bg-gray-50 rounded-xl px-3 py-2">
                Template do serviço <strong>{linkedService.name}</strong>: &quot;Novo orçamento&quot; nesse serviço copia estas linhas.
              </p>
            )}
          </section>

          {/* ── Menu: courses and the material each one needs ─────────── */}
          <MenuBuilder
            courses={draft.courses}
            plan={draft.menuPlan}
            lines={lines}
            items={items}
            guests={totals.guests}
            onCourses={(cs) => update("courses", cs)}
            onPlan={(fn) => { setDraft((d) => ({ ...d, menuPlan: fn(d.menuPlan) })); markDirty(); }}
            onAddLines={addLines}
            onUpdateLine={updateLine}
            onRemoveLine={removeLine}
            onReplaceLines={(fn) => { setLines((ls) => fn(ls)); markDirty(); }}
          />

          {/* ── Service sheet: the team's steps, from the menu ───────── */}
          {draft.courses.length > 0 && (
            <ServiceSheetEditor
              draft={draft}
              lines={lines}
              onSteps={(key, value) => {
                setDraft((d) => {
                  const steps = { ...d.menuPlan.steps };
                  if (value) steps[key] = value;
                  else delete steps[key];
                  return { ...d, menuPlan: { ...d.menuPlan, steps } };
                });
                markDirty();
              }}
            />
          )}

          {/* ── Lines by category ───────────────────────────────────── */}
          {lines.length === 0 && (
            <section className="bg-white rounded-2xl border border-dashed border-gray-200 p-6 text-center">
              <p className="text-sm font-medium">Outros custos</p>
              <p className="text-xs text-gray-400 mt-1">Além do material do menu: equipa, comida, bebidas, espaço, mesas, transporte…</p>
              <div className="flex flex-wrap gap-2 justify-center mt-4">
                <button type="button" onClick={() => setPickerFor("Material")} className="text-sm font-semibold bg-ink text-white rounded-xl px-4 py-2 hover:bg-port">
                  + Material do catálogo
                </button>
                <button
                  type="button"
                  onClick={() => addLines(QUICK_LINES.filter((q) => ["Food cost", "Vinhos e bebidas", "Chef", "Staff de sala"].includes(q.description)).map(quickToLine))}
                  className="text-sm font-medium bg-gray-100 rounded-xl px-4 py-2 hover:bg-gray-200"
                >
                  + Base: comida, bebida e equipa
                </button>
              </div>
            </section>
          )}

          {grouped.map(({ category, lines: catLines }) => {
            const catTotal = catLines.reduce((s, l) => s + lineCost(l, totals.guests), 0);
            if (!catLines.length) return null;
            return (
              <section key={category} className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
                <header className="flex items-center justify-between px-4 py-3 border-b border-gray-50">
                  <h3 className="text-sm font-semibold">{category}</h3>
                  <p className="text-xs text-gray-500 tabular-nums">
                    {eur(catTotal)} <span className="text-gray-300">·</span> {eur(totals.guests ? catTotal / totals.guests : 0)}/pax
                  </p>
                </header>
                <div className="hidden md:grid grid-cols-[minmax(0,1fr)_118px_76px_56px_88px_92px_52px] gap-1 px-3 pt-2 text-[11px] uppercase tracking-wide text-gray-400">
                  <span className="px-2">Descrição</span>
                  <span className="px-2">Qtd.</span>
                  <span className="px-2 text-right">Valor</span>
                  <span className="text-right">Un.</span>
                  <span className="px-2 text-right">€/un.</span>
                  <span className="text-right pr-1">Total</span>
                  <span />
                </div>
                <Sortable rows={catLines} onReorder={reorderLines}>
                {({ shown, draggingKey, rowRef, handle }) => (
                <ul className="divide-y divide-gray-50 md:divide-y-0 px-1 md:px-3 pb-2">
                  {shown.map((l) => {
                    const item = l.supplierItemId ? itemsById.get(l.supplierItemId) : undefined;
                    const cheaper = item?.compareKey ? cheapest.get(item.compareKey) : undefined;
                    const hasCheaper = !!cheaper && cheaper.id !== item?.id && (cheaper.unitPrice ?? 0) < l.unitCost;
                    const outdated = item && item.unitPrice !== null && item.unitPrice !== l.unitCost;
                    return (
                      <li
                        key={l.key}
                        ref={rowRef(l.key)}
                        className={`group flex flex-col md:grid md:grid-cols-[minmax(0,1fr)_118px_76px_56px_88px_92px_52px] gap-1 md:items-center py-2 md:py-0.5 rounded-xl transition-shadow ${
                          draggingKey === l.key ? "bg-white shadow-lg ring-2 ring-brand/40 relative z-10" : ""
                        }`}
                      >
                        <div className="min-w-0 flex items-start gap-1">
                          <DragHandle {...handle(l.key)} className="mt-1.5 -ml-1" />
                          <span className="w-7 h-7 mt-0.5 shrink-0 rounded-lg bg-gray-50 flex items-center justify-center text-sm leading-none" aria-hidden="true">
                            {itemIcon(l.description, item?.category ?? l.category)}
                          </span>
                          <div className="min-w-0 flex-1">
                          <input value={l.description} onChange={(e) => updateLine(l.key, { description: e.target.value })} className={`${cell} font-medium`} aria-label="Descrição" />
                          {(!l.supplierItemId || l.fornecedorId || hasCheaper || outdated) && (
                            <div className="flex flex-wrap gap-1 px-2 -mt-0.5 pb-1">
                              {l.supplierItemId ? (
                                l.fornecedorId && <span className="text-[10px] px-1.5 py-0.5 rounded bg-gray-100 text-gray-500">{fornecedorName(l.fornecedorId)}</span>
                              ) : (
                                <select
                                  value={l.fornecedorId ?? ""}
                                  onChange={(e) => updateLine(l.key, { fornecedorId: e.target.value || null })}
                                  className={`text-[10px] pl-1 pr-0.5 py-0.5 rounded border-0 cursor-pointer focus:outline-none focus:ring-1 focus:ring-brand max-w-[11rem] ${
                                    l.fornecedorId ? "bg-gray-100 text-gray-500" : "bg-transparent text-gray-300 hover:text-gray-500 hover:bg-gray-50"
                                  }`}
                                  aria-label="Fornecedor"
                                >
                                  <option value="">+ fornecedor</option>
                                  {sortedFornecedores.map((f) => (
                                    <option key={f.id} value={f.id}>{f.name}</option>
                                  ))}
                                </select>
                              )}
                              {outdated && (
                                <button
                                  type="button"
                                  onClick={() => updateLine(l.key, { unitCost: item!.unitPrice! })}
                                  className="text-[10px] px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 hover:bg-sky-100"
                                  title="O preço do catálogo mudou"
                                >
                                  Catálogo: {eur(item!.unitPrice!)} — atualizar
                                </button>
                              )}
                              {hasCheaper && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateLine(l.key, {
                                      supplierItemId: cheaper!.id,
                                      fornecedorId: cheaper!.fornecedorId,
                                      description: cheaper!.name,
                                      unitCost: cheaper!.unitPrice ?? 0,
                                    })
                                  }
                                  className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                                  title={`${cheaper!.name}`}
                                >
                                  Mais barato: {cheaper!.fornecedorName} {eur(cheaper!.unitPrice!)} — trocar
                                </button>
                              )}
                            </div>
                          )}
                          </div>
                        </div>
                        <div className="grid grid-cols-[84px_48px_30px_60px_1fr_28px] gap-1 items-center px-1 md:contents">
                        <div className="flex rounded-lg bg-gray-100 p-0.5 text-[11px] font-medium w-full">
                          {(["per_pax", "fixed"] as const).map((m) => (
                            <button
                              key={m}
                              type="button"
                              onClick={() => updateLine(l.key, { qtyMode: m })}
                              className={`flex-1 px-2 py-1 rounded-md whitespace-nowrap ${l.qtyMode === m ? "bg-white shadow-sm" : "text-gray-500"}`}
                            >
                              {m === "per_pax" ? "por pax" : "total"}
                            </button>
                          ))}
                        </div>
                        <NumberCell value={l.quantity} onChange={(v) => updateLine(l.key, { quantity: v })} label="Quantidade" step={l.qtyMode === "per_pax" ? 0.25 : 1} />
                        <span className="text-xs text-gray-400 text-right tabular-nums" title="Unidades">{lineUnits(l, totals.guests)}×</span>
                        <NumberCell value={l.unitCost} onChange={(v) => updateLine(l.key, { unitCost: v })} label="Custo unitário" step={0.05} warn={!(l.unitCost > 0)} />
                        <span className="text-sm font-semibold text-right tabular-nums pr-1">{eur(lineCost(l, totals.guests))}</span>
                        <div className="flex justify-end gap-0.5 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100 transition-opacity">
                          <button type="button" onClick={() => removeLine(l.key)} className="text-gray-300 hover:text-rose-600 text-sm px-1" aria-label="Remover linha">✕</button>
                        </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
                )}
                </Sortable>
                <div className="px-4 pb-3 flex gap-3 text-xs">
                  <button
                    type="button"
                    onClick={() => addLines([{ category, description: "Nova linha", supplierItemId: null, fornecedorId: null, qtyMode: "fixed", quantity: 1, unitCost: 0, vatRate: 0.23, notes: null, course: null }])}
                    className="text-gray-500 hover:text-ink font-medium"
                  >
                    + Linha
                  </button>
                  {category === "Material" && (
                    <button type="button" onClick={() => setPickerFor(category)} className="text-brand-hover hover:text-ink font-semibold">
                      + Do catálogo
                    </button>
                  )}
                </div>
              </section>
            );
          })}

          {/* ── Add more ───────────────────────────────────────────── */}
          {lines.length > 0 && (
            <section className="bg-white border border-line-soft rounded-2xl p-4 space-y-2">
              <p className="text-xs font-medium text-ink">Adicionar</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => setPickerFor("Material")} className="text-xs font-semibold bg-white text-ink rounded-full px-3 py-1.5 hover:bg-gray-50">
                  + Material do catálogo
                </button>
                {QUICK_LINES.map((q) => (
                  <button
                    key={q.description}
                    type="button"
                    onClick={() => addLines([quickToLine(q)])}
                    className="text-xs bg-bone text-ink rounded-full px-3 py-1.5 hover:bg-gray-50"
                  >
                    + {q.description}
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* ── Notes & supplier orders ─────────────────────────────── */}
          <section className="grid gap-4 md:grid-cols-2">
            <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4">
              <label className="text-xs font-medium text-gray-500" htmlFor="quote-notes">Notas internas</label>
              <textarea
                id="quote-notes"
                value={draft.notes ?? ""}
                onChange={(e) => update("notes", e.target.value || null)}
                rows={5}
                className={`${field} mt-1 resize-y`}
                placeholder="Menu, condições, o que está incluído…"
              />
            </div>
            <SupplierOrders orders={supplierOrders} eventDate={draft.eventDate} location={draft.location} />
          </section>
        </div>

        {/* ── Summary (sticky) ───────────────────────────────────────── */}
        <Summary
          draft={draft}
          lines={lines}
          totals={totals}
          onMarkup={(v) => update("markupPct", v)}
          onOverride={(v) => update("pricePerPaxOverride", v)}
          onGuests={(v) => update("guests", v)}
          clientName={clientName}
        />
      </div>

      {/* Mobile bottom bar */}
      <div className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-ink text-white pl-4 pr-20 py-3 flex items-center justify-between gap-3 shadow-2xl">
        <div className="tabular-nums min-w-0">
          <p className="text-base font-bold">{eur(totals.pricePerPax)}<span className="text-xs font-normal text-white/70"> /pax s/ IVA</span></p>
          <p className="text-xs text-white/70 truncate">Total {eur(totals.price)} · margem {pct(totals.margin)}</p>
        </div>
        <span className="text-xs text-white/70 shrink-0" role="status">{saving ? "A guardar…" : dirty ? "…" : "✓ Guardado"}</span>
      </div>

      {pickerFor && (
        <CatalogPicker
          items={items}
          guests={totals.guests}
          fornecedores={fornecedores}
          onClose={() => setPickerFor(null)}
          onAdd={(ls) => {
            addLines(ls.map((l) => ({ ...l, category: l.category === "Transporte" ? "Transporte" : pickerFor })));
          }}
        />
      )}

      {serviceDialog && (
        <ServiceDialog
          defaultName={draft.name.replace(/^Template · /, "")}
          dirty={dirty}
          onClose={() => setServiceDialog(false)}
          onCreate={(name, description) =>
            startBusy(async () => {
              const res = await createServiceFromTemplateAction(draft.id, name, description);
              if (res.error !== undefined) setMessage({ kind: "error", text: res.error });
              else {
                setServiceDialog(false);
                setDraft((d) => ({ ...d, serviceId: res.serviceId, isTemplate: true }));
                setMessage({ kind: "ok", text: "Serviço criado" });
                router.refresh();
              }
            })
          }
          busy={busy}
        />
      )}
    </div>
  );
}

function quickToLine(q: (typeof QUICK_LINES)[number]): QuoteLine {
  return { ...q, supplierItemId: null, fornecedorId: null, vatRate: 0.23, notes: null, course: null };
}

// ── Pieces ─────────────────────────────────────────────────────────────────

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="block text-xs font-medium text-gray-500 mb-1">{label}</span>
      {children}
    </label>
  );
}

function Stepper({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <div className="flex items-stretch rounded-xl border border-gray-200 overflow-hidden bg-white focus-within:border-brand">
      <button type="button" onClick={() => onChange(Math.max(0, value - 1))} className="px-3 text-gray-500 hover:bg-gray-50" aria-label="Menos">−</button>
      <input
        type="number"
        min={0}
        value={value}
        onChange={(e) => onChange(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
        className="w-full text-center text-sm font-semibold py-2 focus:outline-none tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
      />
      <button type="button" onClick={() => onChange(value + 1)} className="px-3 text-gray-500 hover:bg-gray-50" aria-label="Mais">+</button>
    </div>
  );
}

function ClientInput({ clients, value, onChange }: { clients: ClientOption[]; value: string; onChange: (id: string | null) => void }) {
  const [text, setText] = useState(value);
  return (
    <>
      <input
        list="quote-clients"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          const match = clients.find((c) => c.name.toLowerCase() === e.target.value.trim().toLowerCase());
          onChange(match?.id ?? null);
        }}
        className={field}
        placeholder="Procurar cliente…"
      />
      <datalist id="quote-clients">
        {clients.map((c) => <option key={c.id} value={c.name} />)}
      </datalist>
    </>
  );
}

/** The menu in the client's summary: one row per moment once dishes or wines are filled in. */
function menuRows(draft: Draft, lines: QuoteLine[]): [string, string][] {
  if (!draft.courses.length) return [];
  const rows = draft.courses.map((c): [string, string] => {
    const wines = lines.filter((l) => l.course === c && l.category === DRINKS_CATEGORY).map((l) => l.description.trim()).filter(Boolean);
    return [c, [draft.menuPlan.dishes[c]?.trim(), wines.join(", ")].filter(Boolean).join(" · ")];
  });
  return rows.some(([, v]) => v) ? rows.map(([c, v]) => [c, v || "—"]) : [["Menu", draft.courses.join(" · ")]];
}

function Summary({
  draft,
  lines,
  totals,
  onMarkup,
  onOverride,
  onGuests,
  clientName,
}: {
  draft: Draft;
  lines: QuoteLine[];
  totals: ReturnType<typeof quoteTotals>;
  onMarkup: (v: number) => void;
  onOverride: (v: number | null) => void;
  onGuests: (v: number) => void;
  clientName: string;
}) {
  const [copied, setCopied] = useState("");
  const marginTone = totals.margin >= 0.3 ? "bg-emerald-500" : totals.margin >= 0.15 ? "bg-amber-400" : "bg-rose-500";
  const roundTargets = [...new Set([5, 10].map((step) => Math.ceil(totals.suggestedPricePerPax / step) * step))].filter((v) => v > 0);

  async function copyForClient() {
    const rows: [string, string][] = [
      ["Evento", draft.name],
      ...menuRows(draft, lines),
      ...(clientName ? [["Cliente", clientName] as [string, string]] : []),
      ...(draft.eventDate ? [["Data", new Date(`${draft.eventDate}T12:00:00`).toLocaleDateString("pt-PT")] as [string, string]] : []),
      ...(draft.location ? [["Local", draft.location] as [string, string]] : []),
      ["Nº de convidados", String(totals.guests)],
      ["Preço por pessoa (s/ IVA)", eur(totals.pricePerPax)],
      ["Preço por pessoa (c/ IVA)", eur(totals.pricePerPaxInclVat)],
      ["Total s/ IVA", eur(totals.price)],
      [`IVA (${Math.round(draft.vatRate * 100)}%)`, eur(totals.vat)],
      ["Total c/ IVA", eur(totals.priceInclVat)],
    ];
    const td = "padding:6px 12px;border:1px solid #d9dedc;font-family:Arial,sans-serif;font-size:14px;color:#32373c;";
    const html = `<table style="border-collapse:collapse;">${rows
      .map(([k, v], i) => `<tr><td style="${td}${i === rows.length - 1 ? "font-weight:bold;" : ""}">${esc(k)}</td><td style="${td}text-align:right;${i === rows.length - 1 ? "font-weight:bold;" : ""}">${esc(v)}</td></tr>`)
      .join("")}</table>`;
    const text = rows.map(([k, v]) => `${k}\t${v}`).join("\n");
    try {
      if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
        await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([html], { type: "text/html" }), "text/plain": new Blob([text], { type: "text/plain" }) })]);
      } else await navigator.clipboard.writeText(text);
      setCopied("Copiado ✓");
    } catch {
      setCopied("Não foi possível copiar");
    }
    setTimeout(() => setCopied(""), 2500);
  }

  return (
    <aside className="lg:sticky lg:top-4 space-y-4">
      <section className="bg-ink text-white rounded-2xl shadow-lg p-5 space-y-5">
        <div>
          <p className="text-xs uppercase tracking-wide text-white/70">Preço por pessoa</p>
          <p className="text-4xl font-bold tabular-nums mt-1">{eur(totals.pricePerPax)}</p>
          <p className="text-sm text-white/70 tabular-nums">{eur(totals.pricePerPaxInclVat)} c/ IVA · {totals.guests} pax</p>
        </div>

        <div className="space-y-1.5">
          <div className="flex justify-between text-xs">
            <span className="text-white/70">Margem sobre o preço</span>
            <span className="font-semibold tabular-nums">{pct(totals.margin, 1)} · {eur(totals.profit)}</span>
          </div>
          <div className="h-2 rounded-full bg-white/20 overflow-hidden">
            <div className={`h-full ${marginTone} transition-all`} style={{ width: `${Math.max(0, Math.min(100, totals.margin * 100))}%` }} />
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label htmlFor="markup" className="text-xs text-white/70">Markup sobre o custo</label>
            <span className="text-sm font-semibold tabular-nums">{draft.markupPct}%</span>
          </div>
          <input
            id="markup"
            type="range"
            min={0}
            max={150}
            step={5}
            value={draft.markupPct}
            onChange={(e) => onMarkup(Number(e.target.value))}
            className="w-full accent-white"
            disabled={draft.pricePerPaxOverride !== null}
          />
          <p className="text-[11px] text-white/70 tabular-nums">Sugerido: {eur(totals.suggestedPricePerPax)}/pax · {eur(totals.suggestedPrice)}</p>
        </div>

        <div className="space-y-2">
          <p className="text-xs text-white/70">Preço final por pessoa (s/ IVA)</p>
          <div className="flex gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => onOverride(null)}
              className={`text-xs px-3 py-1.5 rounded-full ${draft.pricePerPaxOverride === null ? "bg-white text-ink font-semibold" : "bg-white/10 text-white border border-white/25 hover:bg-white/20"}`}
            >
              Automático
            </button>
            {roundTargets.map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => onOverride(v)}
                className={`text-xs px-3 py-1.5 rounded-full tabular-nums ${draft.pricePerPaxOverride === v ? "bg-white text-ink font-semibold" : "bg-white/10 text-white border border-white/25 hover:bg-white/20"}`}
              >
                {eur(v)}
              </button>
            ))}
            <input
              inputMode="decimal"
              placeholder="Outro"
              value={draft.pricePerPaxOverride !== null && !roundTargets.includes(draft.pricePerPaxOverride) ? String(draft.pricePerPaxOverride).replace(".", ",") : ""}
              onChange={(e) => {
                const n = Number(e.target.value.replace(",", "."));
                onOverride(e.target.value.trim() && Number.isFinite(n) && n > 0 ? n : null);
              }}
              className="w-20 text-xs px-3 py-1.5 rounded-full bg-white text-ink placeholder:text-gray-500 focus:outline-none focus:ring-2 focus:ring-white/50 tabular-nums"
            />
          </div>
        </div>

        <dl className="text-sm space-y-1.5 border-t border-white/25 pt-4 tabular-nums">
          <Row k="Custo total" v={eur(totals.cost)} sub={`${eur(totals.costPerPax)}/pax`} />
          <Row k="Preço s/ IVA" v={eur(totals.price)} />
          <Row k={`IVA ${Math.round(draft.vatRate * 100)}%`} v={eur(totals.vat)} />
          <Row k="Total c/ IVA" v={eur(totals.priceInclVat)} strong />
          <Row k="Lucro" v={eur(totals.profit)} strong tone={totals.profit < 0 ? "text-rose-300" : "text-emerald-300"} />
        </dl>

        {totals.missingPrices > 0 && (
          <p className="text-xs bg-amber-50 text-amber-800 rounded-xl px-3 py-2">{totals.missingPrices} linha(s) sem custo — o lucro pode estar sobrestimado.</p>
        )}

        <button type="button" onClick={copyForClient} className="w-full bg-white text-ink text-sm font-semibold rounded-xl py-2.5 hover:bg-gray-100">
          {copied || "Copiar resumo para email"}
        </button>
      </section>

      {totals.byCategory.length > 0 && (
        <section className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 space-y-2.5">
          <p className="text-xs font-medium text-gray-500">Onde vai o custo</p>
          {totals.byCategory.map((c) => (
            <div key={c.category} className="space-y-1">
              <div className="flex justify-between text-xs tabular-nums">
                <span>{c.category}</span>
                <span className="text-gray-500">{eur(c.cost)} · {pct(c.share)}</span>
              </div>
              <div className="h-1.5 rounded-full bg-gray-100 overflow-hidden">
                <div className="h-full bg-brand" style={{ width: `${c.share * 100}%` }} />
              </div>
            </div>
          ))}
        </section>
      )}

      <section className="bg-white border border-line-soft rounded-2xl p-4 text-xs text-ink-muted space-y-1">
        <p className="font-medium text-ink">Para {totals.guests} pessoas</p>
        <p>Muda o nº de pessoas e todas as linhas &quot;por pax&quot; recalculam (arredondadas à unidade).</p>
        <div className="flex gap-2 pt-1">
          {[20, 40, 60, 80, 100].map((n) => (
            <button key={n} type="button" onClick={() => onGuests(n)} className={`px-2.5 py-1 rounded-full ${totals.guests === n ? "bg-ink text-white font-semibold" : "bg-white border border-line-soft hover:bg-gray-50"}`}>
              {n}
            </button>
          ))}
        </div>
      </section>
    </aside>
  );
}

function Row({ k, v, sub, strong, tone }: { k: string; v: string; sub?: string; strong?: boolean; tone?: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-white/70">{k}</dt>
      <dd className={`${strong ? "font-semibold" : ""} ${tone ?? ""} text-right`}>
        {v}
        {sub && <span className="block text-[11px] text-white/70 font-normal">{sub}</span>}
      </dd>
    </div>
  );
}

function SupplierOrders({ orders, eventDate, location }: { orders: { name: string; rows: { description: string; units: number; unitCost: number }[] }[]; eventDate: string | null; location: string | null }) {
  const [copied, setCopied] = useState<string | null>(null);
  if (!orders.length) {
    return (
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4">
        <p className="text-xs font-medium text-gray-500">Pedidos aos fornecedores</p>
        <p className="text-xs text-gray-400 mt-2">Adiciona material do catálogo e aqui aparece a lista pronta a enviar à Amado ou à Mesa Posta.</p>
      </div>
    );
  }
  async function copy(o: (typeof orders)[number]) {
    const when = eventDate ? new Date(`${eventDate}T12:00:00`).toLocaleDateString("pt-PT", { day: "numeric", month: "long" }) : "[data]";
    const text = [
      "Bom dia,",
      "",
      `Gostávamos de pedir orçamento para o aluguer dos seguintes itens para o dia ${when}${location ? ` (${location})` : ""}:`,
      "",
      ...o.rows.map((r) => `- ${r.description} - ${r.units} un`),
      "",
      "Obrigado,",
      "COME Food Tours",
    ].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopied(o.name);
    } catch {
      setCopied(null);
    }
    setTimeout(() => setCopied(null), 2500);
  }
  return (
    <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 space-y-3">
      <p className="text-xs font-medium text-gray-500">Pedidos aos fornecedores</p>
      {orders.map((o) => {
        const total = o.rows.reduce((s, r) => s + r.units * r.unitCost, 0);
        return (
          <div key={o.name} className="rounded-xl bg-gray-50 px-3 py-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-semibold">{o.name}</p>
              <button type="button" onClick={() => copy(o)} className="text-xs font-medium text-brand-hover hover:text-ink">
                {copied === o.name ? "Copiado ✓" : "Copiar pedido"}
              </button>
            </div>
            <p className="text-xs text-gray-500 tabular-nums">{o.rows.length} artigos · {eur(total)} s/ IVA (sem transporte)</p>
          </div>
        );
      })}
    </div>
  );
}

function ActionsMenu({
  isTemplate,
  hasService,
  disabled,
  onDuplicate,
  onSaveAsTemplate,
  onSaveAsService,
  onDelete,
}: {
  isTemplate: boolean;
  hasService: boolean;
  disabled: boolean;
  onDuplicate: () => void;
  onSaveAsTemplate: () => void;
  onSaveAsService: () => void;
  onDelete: () => void;
}) {
  const [open, setOpen] = useState(false);
  const act = (f: () => void) => () => { setOpen(false); f(); };
  return (
    <div className="relative">
      <button type="button" disabled={disabled} onClick={() => setOpen((o) => !o)} className="text-sm font-medium text-ink bg-white border border-line-soft hover:bg-gray-50 px-3 py-2 rounded-xl disabled:opacity-50">
        {disabled ? "…" : "Mais ▾"}
      </button>
      {open && (
        <>
          <button type="button" aria-label="Fechar" className="fixed inset-0 z-10 cursor-default" onClick={() => setOpen(false)} />
          <div className="absolute left-0 sm:left-auto sm:right-0 mt-2 w-64 max-w-[calc(100vw-2rem)] bg-white text-ink rounded-2xl shadow-xl border border-gray-100 z-20 py-2 text-sm">
            {isTemplate ? (
              <button type="button" onClick={act(onDuplicate)} className="w-full text-left px-4 py-2 hover:bg-gray-50">
                <span className="font-medium">Usar template</span>
                <span className="block text-xs text-gray-400">Novo orçamento com estas linhas</span>
              </button>
            ) : (
              <>
                <button type="button" onClick={act(onDuplicate)} className="w-full text-left px-4 py-2 hover:bg-gray-50 font-medium">Duplicar orçamento</button>
                <button type="button" onClick={act(onSaveAsTemplate)} className="w-full text-left px-4 py-2 hover:bg-gray-50">
                  <span className="font-medium">Guardar como template</span>
                  <span className="block text-xs text-gray-400">Para reutilizar noutros eventos</span>
                </button>
              </>
            )}
            {isTemplate && !hasService && (
              <button type="button" onClick={act(onSaveAsService)} className="w-full text-left px-4 py-2 hover:bg-gray-50">
                <span className="font-medium">Guardar como serviço</span>
                <span className="block text-xs text-gray-400">Cria um serviço de evento repetido</span>
              </button>
            )}
            <div className="border-t border-gray-100 my-1" />
            <button type="button" onClick={act(onDelete)} className="w-full text-left px-4 py-2 hover:bg-rose-50 text-rose-600">Apagar</button>
          </div>
        </>
      )}
    </div>
  );
}

function ServiceDialog({
  defaultName,
  dirty,
  busy,
  onClose,
  onCreate,
}: {
  defaultName: string;
  dirty: boolean;
  busy: boolean;
  onClose: () => void;
  onCreate: (name: string, description: string) => void;
}) {
  const [name, setName] = useState(defaultName);
  const [description, setDescription] = useState("");
  return (
    <div className="fixed inset-0 z-40 bg-black/40 flex items-end sm:items-center justify-center p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-5 space-y-4" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="svc-title">
        <div>
          <h2 id="svc-title" className="text-base font-bold">Guardar como serviço de evento</h2>
          <p className="text-xs text-gray-500 mt-1">
            Cria um serviço do tipo Evento (aparece em Produtos &amp; Serviços e nas reservas) e liga-lhe este template. Cada novo orçamento desse serviço começa com estas linhas.
          </p>
        </div>
        {dirty && <p className="text-xs bg-amber-50 text-amber-700 rounded-xl px-3 py-2">A guardar as últimas alterações…</p>}
        <label className="block">
          <span className="block text-xs font-medium text-gray-500 mb-1">Nome do serviço</span>
          <input value={name} onChange={(e) => setName(e.target.value)} className={field} autoFocus />
        </label>
        <label className="block">
          <span className="block text-xs font-medium text-gray-500 mb-1">Descrição (opcional)</span>
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} className={field} />
        </label>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="text-sm px-4 py-2 rounded-xl hover:bg-gray-100">Cancelar</button>
          <button
            type="button"
            disabled={busy || !name.trim() || dirty}
            onClick={() => onCreate(name, description)}
            className="text-sm font-semibold bg-ink text-white px-4 py-2 rounded-xl hover:bg-port disabled:opacity-50"
          >
            {busy ? "A criar…" : "Criar serviço"}
          </button>
        </div>
      </div>
    </div>
  );
}

function esc(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
