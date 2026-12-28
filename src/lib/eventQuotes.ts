// Event quotes: types and the pure calculation shared by the builder (client)
// and the list (server). All costs and prices are excl. VAT unless named "incl".

export const QUOTE_CATEGORIES = [
  "Material",
  "Equipa",
  "Comida",
  "Bebidas",
  "Espaço",
  "Decoração",
  "Transporte",
  "Outros",
] as const;
export type QuoteCategory = (typeof QUOTE_CATEGORIES)[number];

/** Category of the wines and drinks that go with a menu moment. */
export const DRINKS_CATEGORY: QuoteCategory = "Bebidas";

export const ITEM_CATEGORIES = [
  "Mobiliário",
  "Loiça",
  "Talheres",
  "Copos",
  "Têxteis",
  "Serviço",
  "Exterior",
  "Equipamento",
  "Transporte",
  "Outros",
] as const;

export const QUOTE_STATUSES = ["Rascunho", "Enviado", "Aceite", "Recusado"] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];

export type QtyMode = "per_pax" | "fixed";

export type SupplierItem = {
  id: string;
  fornecedorId: string;
  fornecedorName: string;
  name: string;
  category: string;
  compareKey: string | null;
  unit: string;
  unitPrice: number | null;
  vatRate: number;
  priceDate: string | null;
  source: string | null;
  url: string | null;
  notes: string | null;
  active: boolean;
  /** Oldest first. */
  history: { unitPrice: number; quotedOn: string; source: string | null }[];
};

export type QuoteLine = {
  id?: string;
  category: string;
  description: string;
  supplierItemId: string | null;
  fornecedorId: string | null;
  qtyMode: QtyMode;
  /** Per person when qtyMode = per_pax, total otherwise. */
  quantity: number;
  unitCost: number;
  vatRate: number;
  notes: string | null;
  /** Menu course that needs this material (Snack 1, Principal…); null = general line. */
  course: string | null;
};

/** Hand-edited steps of the service sheet, with the automatic ones they replaced (to flag menu changes). */
export type SheetSteps = { steps: string[]; auto: string[] };

/** What the menu says about each moment besides its cost lines, keyed by moment name. */
export type MenuPlan = {
  dishes: Record<string, string>;
  steps: Record<string, SheetSteps>;
};

export type QuoteHeader = {
  id: string;
  name: string;
  isTemplate: boolean;
  status: QuoteStatus;
  serviceId: string | null;
  clientId: string | null;
  saleId: string | null;
  templateId: string | null;
  eventDate: string | null;
  guests: number;
  location: string | null;
  markupPct: number;
  pricePerPaxOverride: number | null;
  vatRate: number;
  notes: string | null;
  /** Menu courses in serving order. */
  courses: string[];
  menuPlan: MenuPlan;
  createdAt: string;
  updatedAt: string;
};

export type Quote = QuoteHeader & { lines: QuoteLine[] };

export type QuoteListItem = QuoteHeader & {
  serviceName: string | null;
  clientName: string | null;
  lineCount: number;
  totals: QuoteTotals;
};

// ── Calculation ─────────────────────────────────────────────────────────────

export const round2 = (n: number) => Math.round(n * 100) / 100;

/** Units needed for a line. Per-person quantities round up to whole units (0.125 tables × 20 pax = 3). */
export function lineUnits(line: Pick<QuoteLine, "qtyMode" | "quantity">, guests: number): number {
  const q = Number(line.quantity) || 0;
  if (line.qtyMode === "fixed") return q;
  const raw = q * Math.max(0, guests);
  return Math.ceil(raw - 1e-9);
}

export function lineCost(line: QuoteLine, guests: number): number {
  return round2(lineUnits(line, guests) * (Number(line.unitCost) || 0));
}

export type QuoteTotals = {
  guests: number;
  cost: number;            // excl. VAT
  costInclVat: number;
  costPerPax: number;
  byCategory: { category: string; cost: number; share: number }[];
  /** Price before any manual per-person override. */
  suggestedPrice: number;
  suggestedPricePerPax: number;
  price: number;           // excl. VAT
  pricePerPax: number;
  vat: number;
  priceInclVat: number;
  pricePerPaxInclVat: number;
  profit: number;
  /** Profit as a share of the price (margem), 0–1. */
  margin: number;
  /** Lines with no price yet. */
  missingPrices: number;
};

export function quoteTotals(q: Pick<QuoteHeader, "guests" | "markupPct" | "pricePerPaxOverride" | "vatRate">, lines: QuoteLine[]): QuoteTotals {
  const guests = Math.max(0, Math.floor(Number(q.guests) || 0));
  const cats = new Map<string, number>();
  let cost = 0;
  let costInclVat = 0;
  let missingPrices = 0;
  for (const l of lines) {
    const c = lineCost(l, guests);
    cost += c;
    costInclVat += c * (1 + (Number(l.vatRate) || 0));
    cats.set(l.category, (cats.get(l.category) ?? 0) + c);
    if (!(Number(l.unitCost) > 0)) missingPrices += 1;
  }
  cost = round2(cost);
  costInclVat = round2(costInclVat);
  const suggestedPrice = round2(cost * (1 + (Number(q.markupPct) || 0) / 100));
  const override = q.pricePerPaxOverride != null && q.pricePerPaxOverride > 0 ? q.pricePerPaxOverride : null;
  const price = override !== null && guests > 0 ? round2(override * guests) : suggestedPrice;
  const vat = round2(price * q.vatRate);
  const profit = round2(price - cost);
  return {
    guests,
    cost,
    costInclVat,
    costPerPax: guests > 0 ? round2(cost / guests) : 0,
    byCategory: [...cats.entries()]
      .map(([category, c]) => ({ category, cost: round2(c), share: cost > 0 ? c / cost : 0 }))
      .sort((a, b) => b.cost - a.cost),
    suggestedPrice,
    suggestedPricePerPax: guests > 0 ? round2(suggestedPrice / guests) : 0,
    price,
    pricePerPax: guests > 0 ? round2(price / guests) : 0,
    vat,
    priceInclVat: round2(price + vat),
    pricePerPaxInclVat: guests > 0 ? round2((price + vat) / guests) : 0,
    profit,
    margin: price > 0 ? profit / price : 0,
    missingPrices,
  };
}

/** A new line taken from a supplier's catalogue. */
export function lineFromItem(item: SupplierItem, qtyMode: QtyMode = "per_pax", quantity = 1): QuoteLine {
  return {
    category: item.category === "Transporte" ? "Transporte" : "Material",
    description: item.name,
    supplierItemId: item.id,
    fornecedorId: item.fornecedorId,
    qtyMode: isFixedByDefault(item) ? "fixed" : qtyMode,
    quantity,
    unitCost: item.unitPrice ?? 0,
    vatRate: item.vatRate,
    notes: null,
    course: null,
  };
}

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((s): s is string => typeof s === "string").map((s) => s.trim()).filter(Boolean) : [];

/** Reads a stored or submitted plan, dropping anything malformed. With `keys`, only those entries are kept. */
export function parseMenuPlan(raw: unknown, keys?: string[]): MenuPlan {
  const plan: MenuPlan = { dishes: {}, steps: {} };
  const r = (raw && typeof raw === "object" ? raw : {}) as { dishes?: unknown; steps?: unknown };
  const keep = keys ? new Set(keys) : null;
  const entries = (v: unknown) => Object.entries(v && typeof v === "object" ? v : {}).filter(([k]) => !keep || keep.has(k));
  for (const [k, v] of entries(r.dishes)) if (typeof v === "string" && v.trim()) plan.dishes[k] = v.trim();
  for (const [k, v] of entries(r.steps)) {
    if (!v || typeof v !== "object" || !Array.isArray(v.steps)) continue;
    plan.steps[k] = { steps: strings(v.steps), auto: strings(v.auto) };
  }
  return plan;
}

export const DEFAULT_PAX_PER_BOTTLE = 6;

/** A wine served with a moment, counted in bottles: one for every few guests. */
export function wineLine(name: string, course: string): QuoteLine {
  return {
    category: DRINKS_CATEGORY,
    description: name,
    supplierItemId: null,
    fornecedorId: null,
    qtyMode: "per_pax",
    quantity: 1 / DEFAULT_PAX_PER_BOTTLE,
    unitCost: 0,
    vatRate: 0.23,
    notes: null,
    course,
  };
}

/** Material for one course: one unit per guest of a catalogue item. */
export function courseLineFromItem(item: SupplierItem, course: string): QuoteLine {
  return { ...lineFromItem(item), category: "Material", qtyMode: "per_pax", quantity: 1, course };
}

/**
 * An emoji that shows what an item is at a glance, guessed from its name.
 * Order matters: "Garfos de peixe" is a fork, "Copos vinho do Porto" a glass.
 */
const ICON_RULES: [RegExp, string][] = [
  [/\bchavenas?\b|\bpires\b|\bbules?\b/, "☕"],
  [/\bfacas?\b|\bfaqueiro/, "🔪"],
  [/\bgarfos?\b/, "🍴"],
  [/\bcolher(es)?\b|\bconchas?\b/, "🥄"],
  [/\btalher(es)?\b/, "🍴"],
  [/\bflutes?\b|champanhe|espumante/, "🥂"],
  [/\bcopos?\b.*\b(agua|sumo|tumbler|long ?drink|neutro)|\b(agua|tumbler|long ?drink)\b.*\bcopos?\b/, "🥛"],
  [/\bcopos?\b.*(whisk|gin|cocktail|digestivo|shot)|\bshots?\b/, "🥃"],
  [/\bcopos?\b|\bcalice/, "🍷"],
  [/\baquecedor|\blareira|\bbraseir|\bfogareiro|\bgas\b/, "🔥"],
  [/\bextintor/, "🧯"],
  [/\bjarros?\b|\bjarras?\b|\bdecanter|\bgarrafa|\bcaneca|\bbidao/, "🫗"],
  [/\bcafe\b|\bcha\b/, "☕"],
  [/\btigelas?\b|\btacas?\b|\bsopeir|\bbowl|\bramekin/, "🥣"],
  [/\bpratos?\b|\btravessas?\b|\bbandejas?\b|\btabuleiros?\b|\bmarcadores?\b|\bsous?.?plat/, "🍽️"],
  [/\bcadeiras?\b|\bbancos?\b|\bpuffs?\b|\bsofa|\bcoxins?\b|\balmofad/, "🪑"],
  [/\btendas?\b|\bguarda.?sol|\bchapeus?\b|\btoldo/, "⛱️"],
  [/\btoalhas?\b|\bguardanapos?\b|\bpanos?\b|\bnaperon|\bsaiotes?\b|\bcaminho de mesa/, "🧺"],
  [/\bmantas?\b/, "🧣"],
  [/\bmesas?\b|\bbalcao|\bbuffet/, "🪵"],
  [/\bdecorac/, "🎀"],
  [/\bvelas?\b|\bcastic|\blanterna/, "🕯️"],
  [/\bflor(es)?\b|\barranjos?\b|\bcentros? de mesa/, "💐"],
  [/\bluz(es)?\b|\bcandeeiro|\biluminac|\bgambiarra|\blampada/, "💡"],
  [/\bgelo\b|\bglaciar|\bcuvete|\bbalde|\bfrapp?e/, "🧊"],
  [/\bfrigorifico|\barca\b|\bcongelador|\bforno|\bplaca|\bchafing|\bequipamento/, "🔌"],
  [/\bsom\b|\bcolunas?\b|\bmicrofone|\bdj\b/, "🔊"],
  [/\btransporte|\bcarrinha|\bentrega|\bdeslocac|\bquilometro|\bpiquete/, "🚚"],
  [/\bstaff|\bempregad|\bchef\b|\bcopa\b|\bequipa\b/, "🧑‍🍳"],
  [/\bespaco\b|\baluguer do espaco/, "🏛️"],
  [/\bvinhos?\b|\bbebidas?\b/, "🍾"],
  [/\bcomida|\bfood/, "🥘"],
];

export function itemIcon(name: string, category?: string): string {
  const n = name.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
  for (const [re, icon] of ICON_RULES) if (re.test(n)) return icon;
  const c = (category ?? "").toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
  if (c.includes("copo")) return "🍷";
  if (c.includes("talher")) return "🍴";
  if (c.includes("louca") || c.includes("servico")) return "🍽️";
  if (c.includes("textei")) return "🧺";
  if (c.includes("mobili")) return "🪑";
  if (c.includes("exterior")) return "⛱️";
  if (c.includes("equipa")) return "🔌";
  return "📦";
}

export const COURSE_PRESETS = ["Snack", "Couvert", "Entrada", "Sopa", "Peixe", "Carne", "Principal", "Pré-sobremesa", "Sobremesa", "Café"];

/** Next free course name: "Snack" → "Snack 2" when "Snack" or "Snack 1" exists. */
export function nextCourseName(base: string, existing: string[]): string {
  const taken = new Set(existing.map((c) => c.toLowerCase()));
  if (!taken.has(base.toLowerCase()) && !taken.has(`${base} 1`.toLowerCase())) return base;
  let n = 2;
  while (taken.has(`${base} ${n}`.toLowerCase())) n += 1;
  return `${base} ${n}`;
}

/** Things ordered as a total (tables, transport, heaters) rather than one per guest. */
function isFixedByDefault(item: SupplierItem): boolean {
  if (["Transporte", "Exterior", "Equipamento", "Serviço"].includes(item.category)) return true;
  return /mesa|toalha|saiote|tenda/i.test(item.name);
}

/** Cheapest active item per compare_key, to flag a cheaper supplier. */
export function cheapestByCompareKey(items: SupplierItem[]): Map<string, SupplierItem> {
  const m = new Map<string, SupplierItem>();
  for (const it of items) {
    if (!it.compareKey || it.unitPrice == null || !it.active) continue;
    const cur = m.get(it.compareKey);
    if (!cur || (cur.unitPrice ?? Infinity) > it.unitPrice) m.set(it.compareKey, it);
  }
  return m;
}

/** Change since the previous quoted price, as a fraction (0.2 = +20%). */
export function lastPriceChange(item: SupplierItem): number | null {
  const h = item.history;
  if (h.length < 2) return null;
  const last = h[h.length - 1].unitPrice;
  for (let i = h.length - 2; i >= 0; i--) {
    if (h[i].unitPrice !== last) return h[i].unitPrice > 0 ? (last - h[i].unitPrice) / h[i].unitPrice : null;
  }
  return null;
}

const eurFmt = new Intl.NumberFormat("pt-PT", { style: "currency", currency: "EUR", minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const eur = (n: number) => eurFmt.format(n);
export const pct = (n: number, digits = 0) => `${(n * 100).toFixed(digits).replace(".", ",")}%`;
