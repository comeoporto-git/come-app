// Folha de serviço: what the team does at each moment of the menu, worked out from
// the quote's menu (dish, wines and material). Pure, shared by the builder (client)
// and the event page (server). It never carries costs or prices: the team sees it.

import { DRINKS_CATEGORY, lineUnits, type QuoteHeader, type QuoteLine } from "@/lib/eventQuotes";

/** Keys in plan.steps for the parts of the sheet that aren't a menu moment. */
export const BEFORE = "@before";
export const AFTER = "@after";

export type SheetItem = { name: string; units: number };

export type SheetSection = {
  key: string;
  title: string;
  dish: string | null;
  drinks: SheetItem[];
  material: SheetItem[];
  steps: string[];
  /** The steps the menu gives on its own. */
  auto: string[];
  /** Steps were edited by hand. */
  custom: boolean;
  /** Edited by hand, and the menu changed since. */
  outdated: boolean;
};

type Line = Pick<QuoteLine, "category" | "description" | "qtyMode" | "quantity" | "course" | "fornecedorId">;

const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").trim();

type MaterialKind = "loica" | "talher" | "copo" | "outro";

/** Order matters: "Chávenas café com pires + colheres" is crockery, "Taça de champanhe" a glass. */
export function materialKind(name: string): MaterialKind {
  const n = norm(name);
  if (/\bchavenas?\b|\bpires\b/.test(n)) return "loica";
  if (/\bfacas?\b|\bgarfos?\b|\bcolher(es)?\b|\btalher(es)?\b|\bfaqueiros?\b/.test(n)) return "talher";
  if (/\bcopos?\b|\bcalices?\b|\bflutes?\b|\btacas?\b.*\b(vinho|champanhe|espumante)\b/.test(n)) return "copo";
  if (/\bpratos?\b|\btacas?\b|\btigelas?\b|\bbowls?\b|\bramekins?\b|\btravessas?\b/.test(n)) return "loica";
  return "outro";
}

const lower = (s: string) => (/^\p{Lu}\p{Ll}/u.test(s) ? s[0].toLowerCase() + s.slice(1) : s);
const fmt = (n: number) => String(Math.round(n * 100) / 100).replace(".", ",");

function listPt(parts: string[]): string {
  if (parts.length < 2) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} e ${parts[parts.length - 1]}`;
}

/** "facas de peixe" or "2× garfos de peixe" when each guest gets more than one. */
function perGuest(l: Line): string {
  const name = lower(l.description.trim());
  return l.qtyMode === "per_pax" && l.quantity !== 1 ? `${fmt(l.quantity)}× ${name}` : name;
}

const NAMED_DRINK = /^(vinhos?|espumante|champanhe|champagne|porto|cava|cervejas?|aguas?|sumos?|cocktails?|gin|cha|cafe|licor|aguardente|moscatel|sidra|kombucha)\b/;
const drinkName = (name: string) => (NAMED_DRINK.test(norm(name)) ? name : `vinho ${name}`);
const bottles = (n: number) => `${fmt(n)} ${n === 1 ? "garrafa" : "garrafas"}`;

function items(lines: Line[], guests: number): SheetItem[] {
  return lines.filter((l) => l.description.trim()).map((l) => ({ name: l.description.trim(), units: lineUnits(l, guests) }));
}

/** "Recolher pratos e talheres", from what the previous moment put on the table. */
function clearStep(prev: Line[]): string {
  const crockery = prev.filter((l) => materialKind(l.description) === "loica");
  const cutlery = prev.some((l) => materialKind(l.description) === "talher");
  // Nothing filled in yet: the usual pair.
  if (!crockery.length && !cutlery) return "Recolher pratos e talheres";
  const plates = crockery.length ? (crockery.some((l) => /\bpratos?\b/.test(norm(l.description))) ? "pratos" : "loiça") : null;
  return `Recolher ${listPt([plates, cutlery ? "talheres" : null].filter((p): p is string => !!p))}`;
}

export function buildServiceSheet(
  quote: Pick<QuoteHeader, "courses" | "guests" | "menuPlan">,
  lines: Line[],
): SheetSection[] {
  const { courses, guests, menuPlan } = quote;
  if (!courses.length) return [];

  const section = (key: string, title: string, auto: string[], extra?: Partial<SheetSection>): SheetSection => {
    const own = menuPlan.steps[key];
    return {
      key,
      title,
      dish: null,
      drinks: [],
      material: [],
      steps: own ? own.steps : auto,
      auto,
      custom: !!own,
      outdated: !!own && own.auto.join("\n") !== auto.join("\n"),
      ...extra,
    };
  };

  const of = (course: string) => {
    const all = lines.filter((l) => l.course === course && l.description.trim());
    return {
      drinks: all.filter((l) => l.category === DRINKS_CATEGORY),
      material: all.filter((l) => l.category !== DRINKS_CATEGORY),
    };
  };

  const moments: SheetSection[] = [];
  const allDrinks = new Map<string, SheetItem>();
  /** Drinks whose glasses are on the table. */
  let poured: string[] = [];

  courses.forEach((course, i) => {
    const { drinks, material } = of(course);
    const dish = menuPlan.dishes[course]?.trim() || null;
    const steps: string[] = [];

    if (i > 0) steps.push(clearStep(of(courses[i - 1]).material));

    const isPoured = (name: string) => poured.some((p) => norm(p) === norm(name));
    const fresh = drinks.filter((d) => !isPoured(d.description));
    const again = drinks.filter((d) => isPoured(d.description));
    const finished = drinks.length ? poured.filter((p) => !drinks.some((d) => norm(d.description) === norm(p))) : [];
    if (finished.length) steps.push(`Recolher copos: ${listPt(finished)}`);

    const kind = (k: MaterialKind) => material.filter((l) => materialKind(l.description) === k).map(perGuest);
    const other = kind("outro");
    const cutlery = kind("talher");
    const glasses = kind("copo");
    if (other.length) steps.push(`Colocar ${listPt(other)}`);
    if (cutlery.length) steps.push(`Colocar talheres: ${listPt(cutlery)}`);
    const glassWord = i > 0 ? "novos copos" : "copos";
    if (glasses.length) steps.push(`Colocar ${glassWord}: ${listPt(glasses)}`);
    else if (fresh.length) steps.push(`Colocar ${glassWord}`);

    const count = (l: Line) => bottles(lineUnits(l, guests));
    for (const d of fresh) steps.push(`Servir ${drinkName(d.description.trim())} (${count(d)})`);
    for (const d of again) steps.push(`Reforçar ${drinkName(d.description.trim())} (${count(d)})`);

    const plates = kind("loica");
    steps.push(`Servir ${course}${dish ? `: ${dish}` : ""}${plates.length ? ` — em ${listPt(plates)}` : ""}`);

    if (drinks.length) poured = drinks.map((d) => d.description.trim());
    const drinkItems = items(drinks, guests);
    for (const d of drinkItems) {
      const e = allDrinks.get(norm(d.name));
      if (e) e.units += d.units;
      else allDrinks.set(norm(d.name), { ...d });
    }
    moments.push(section(course, course, steps, { dish, drinks: drinkItems, material: items(material, guests) }));
  });

  const before = [`Montar e pôr a mesa para ${guests} ${guests === 1 ? "pessoa" : "pessoas"}`];
  if (lines.some((l) => l.course && l.category !== DRINKS_CATEGORY)) before.push("Conferir o material e separá-lo por momento");
  if (allDrinks.size) before.push(`Preparar as bebidas: ${listPt([...allDrinks.values()].map((d) => `${d.name} (${bottles(d.units)})`))}`);

  const after = ["Recolher pratos, talheres e copos"];
  if (lines.some((l) => l.fornecedorId && l.category === "Material")) after.push("Contar e arrumar o material alugado para devolução");
  after.push("Limpar e arrumar o espaço");

  return [section(BEFORE, "Antes do serviço", before), ...moments, section(AFTER, "No final", after)];
}

/** Plain text for WhatsApp or email. */
export function serviceSheetText(heading: string[], sections: SheetSection[]): string {
  const blocks = sections.map((s) => {
    const title = [s.title, s.dish].filter(Boolean).join(" — ");
    return [`*${title}*`, ...s.steps.map((t, i) => `${i + 1}. ${t}`)].join("\n");
  });
  return [heading.filter(Boolean).join("\n"), ...blocks].filter(Boolean).join("\n\n");
}
