// Invoice / comprovativo reading with Claude. Server-only: called from the
// guarded actions in src/actions/invoice.ts and from server jobs (inbox sync,
// admin backfills) that have no user session.

import Anthropic from "@anthropic-ai/sdk";
import { TASK_MODEL, responseText, structured, obj, arr, str, num } from "@/lib/claude";
import {
  buildFewShotExamples,
  buildSupplierContext,
  saveAiCorrection,
  saveSupplierMapping,
} from "@/lib/supabase";
import { revalidatePath } from "next/cache";

const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

export type InvoiceData = {
  supplier: string;
  date: string; // ISO yyyy-mm-dd
  invoiceId: string;
  /** Base amount (incidência) subject to 6% IVA */
  base6: number;
  /** Base amount (incidência) subject to 13% IVA */
  base13: number;
  /** Base amount (incidência) subject to 23% IVA */
  base23: number;
  /** Total pre-tax base = base6 + base13 + base23 */
  taxFree: number;
  iva6: number;
  iva13: number;
  iva23: number;
  /** ISO 3166 country of the issuer (e.g. "PT", "ES"). Anything but PT means the IVA is foreign. */
  country?: string;
  /** Base subject to foreign (non-Portuguese) VAT — part of taxFree. */
  baseForeign?: number;
  /** Foreign VAT amount: never Portuguese IVA, not deductible in Portugal. */
  ivaForeign?: number;
  /** Foreign VAT rate in % (e.g. 10); 0 when the invoice mixes several foreign rates. */
  ivaForeignRate?: number;
  totalCost: number;
};

const BASE_SYSTEM_PROMPT = `You are a fiscal document parser for a Portuguese company. Your ONLY job is to extract structured data from receipts and invoices and return valid JSON.

Portuguese IVA (VAT) rates are: 6% (reduced – food, books), 13% (intermediate – restaurant food), 23% (standard – most goods/services).

FOREIGN INVOICES: most documents are Portuguese, but some come from purchases abroad (e.g. Spain: IVA 4% / 10% / 21%, CIF/NIF "B12345678", "Factura", "Base imponible", "Cuota", "Impuestos incl."; France: TVA 5.5% / 10% / 20%; Italy: IVA 10% / 22%). Decide the issuer's country from its address, tax id, language and rates.
- country: ISO 3166 two-letter code of the issuer (e.g. "PT", "ES", "FR")
- If country is NOT "PT", the VAT is foreign: put ALL of it in baseForeign / ivaForeign / ivaForeignRate and set base6, base13, base23, iva6, iva13, iva23 to 0. Never force a foreign rate (e.g. Spain's 10%) into the 6/13/23 fields.
- baseForeign: base subject to foreign VAT (sum of all foreign-rate rows)
- ivaForeign: foreign VAT amount (prefer the printed "Cuota"/"IVA"/"TVA" amount; otherwise compute it)
- ivaForeignRate: the foreign rate in percent (e.g. 10). If the document has several foreign rates, use 0
- For Portuguese documents set country "PT" and baseForeign, ivaForeign, ivaForeignRate to 0

Extract these fields:
- supplier: business name — match to the KNOWN SUPPLIERS list when possible, and use LEARNED MAPPINGS to correct abbreviations or typos
- date: date of purchase in ISO format (yyyy-mm-dd)
- invoiceId: invoice/receipt number (look for "Nº Fatura", "Recibo Nº", "Documento Nº", "Fatura-Recibo N")
- base6: base amount (incidência/base tributável) subject to 6% IVA — find the row with "6%" or "6.00%" in the tax breakdown table and read the "Base", "Incid.", "Incidência" or "Valor" column
- base13: base amount subject to 13% IVA (same — read from the 13% row)
- base23: base amount subject to 23% IVA (same — read from the 23% row)
- taxFree: total pre-tax base = base6 + base13 + base23 (or "Total Incidências" if shown)
- iva6: IVA tax amount at 6% — if the tax breakdown table has a separate printed IVA-amount column for the 6% row (distinct from the base/incidência column), use that printed value; otherwise compute base6 × 0.06
- iva13: IVA tax amount at 13% — same rule: prefer the printed IVA-column value for the 13% row over computing base13 × 0.13
- iva23: IVA tax amount at 23% — same rule: prefer the printed IVA-column value for the 23% row over computing base23 × 0.23
- totalCost: grand total paid ("Total pagar", "Total liq.", "TOTAL")

Rules:
1. If a rate is not present in the document, set base and IVA for that rate to 0
2. taxFree = base6 + base13 + base23 + baseForeign
3. totalCost = taxFree + iva6 + iva13 + iva23 + ivaForeign
4. Return ONLY a JSON object with these exact keys, no markdown fences, no explanation
5. If you cannot read a value clearly, use 0 for numbers and "" for strings
6. For supplier: always prefer an exact match from the KNOWN SUPPLIERS list over raw receipt text`;

/** Accepts base64 (server callers) or a Blob (client callers — see lib/fileBlob.ts). */
async function toBase64(file: string | Blob): Promise<string> {
  return typeof file === "string" ? file : Buffer.from(await file.arrayBuffer()).toString("base64");
}

export async function analyzeInvoice(
  file: string | Blob,
  mediaType: "image/jpeg" | "image/png" | "image/webp" | "image/gif" | "application/pdf",
  fornecedorNames: string[] = []
): Promise<InvoiceData> {
  const fileBase64 = await toBase64(file);
  const [fewShot, supplierContext] = await Promise.all([
    buildFewShotExamples(),
    buildSupplierContext(fornecedorNames),
  ]);

  const systemPrompt = BASE_SYSTEM_PROMPT + supplierContext + fewShot;

  const contentBlock = mediaType === "application/pdf"
    ? { type: "document" as const, source: { type: "base64" as const, media_type: "application/pdf" as const, data: fileBase64 } }
    : { type: "image" as const, source: { type: "base64" as const, media_type: mediaType, data: fileBase64 } };

  const userMessage = {
    role: "user" as const,
    content: [
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      contentBlock as any,
      {
        type: "text" as const,
        text: "Extract the invoice data from this receipt and return only JSON.",
      },
    ],
  };

  let response = await anthropic.messages.create({
    model: TASK_MODEL.documentRead,
    max_tokens: 8000,
    output_config: { effort: "medium" },
    system: systemPrompt,
    messages: [userMessage],
  });

  // The system prompt grows with dynamic few-shot examples; if the model ran
  // out of budget mid-JSON, retry once with more room instead of parsing a
  // truncated response.
  if (response.stop_reason === "max_tokens") {
    response = await anthropic.messages.create({
      model: TASK_MODEL.documentRead,
      max_tokens: 16000,
      output_config: { effort: "medium" },
      system: systemPrompt,
      messages: [userMessage],
    });
  }

  const raw = responseText(response);

  try {
    return normalizeForeignVat(JSON.parse(extractJson(raw)) as InvoiceData);
  } catch {
    // Give the model one chance to repair its own malformed JSON before
    // surfacing a failure to the user.
    const repair = await anthropic.messages.create({
      model: TASK_MODEL.documentRead,
      max_tokens: 8000,
      output_config: { effort: "low" },
      system: "Return ONLY a corrected, valid JSON object — no markdown fences, no explanation.",
      messages: [
        userMessage,
        { role: "assistant", content: raw },
        { role: "user", content: "That was not valid JSON. Return the same data as a single valid JSON object." },
      ],
    });
    const repaired = responseText(repair);
    return normalizeForeignVat(JSON.parse(extractJson(repaired)) as InvoiceData);
  }
}

const r2 = (n: unknown) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * Keeps foreign VAT out of the Portuguese IVA buckets. A non-PT invoice can't carry
 * Portuguese IVA: if the model still put amounts in 6/13/23, they are moved to the
 * foreign bucket and the rate is derived from the amounts (e.g. Spain's 10%).
 */
export function normalizeForeignVat(d: InvoiceData): InvoiceData {
  const country = String(d.country ?? "").trim().toUpperCase().slice(0, 2);
  const out: InvoiceData = { ...d, country: country || "PT" };
  if (!country || country === "PT") {
    // A Portuguese invoice can still be keyed as foreign by hand; leave explicit foreign values alone.
    out.baseForeign = r2(d.baseForeign);
    out.ivaForeign = r2(d.ivaForeign);
    out.ivaForeignRate = r2(d.ivaForeignRate);
    return out;
  }
  const baseForeign = r2(Number(d.baseForeign || 0) + Number(d.base6 || 0) + Number(d.base13 || 0) + Number(d.base23 || 0));
  const ivaForeign = r2(Number(d.ivaForeign || 0) + Number(d.iva6 || 0) + Number(d.iva13 || 0) + Number(d.iva23 || 0));
  let rate = Number(d.ivaForeignRate) || 0;
  if (!rate && baseForeign > 0 && ivaForeign > 0) {
    // VAT rates are whole or half percentages (10%, 5.5%); anything else means
    // several rates on one invoice → 0 ("várias taxas").
    const derived = (ivaForeign / baseForeign) * 100;
    const half = Math.round(derived * 2) / 2;
    rate = Math.abs(derived - half) < 0.15 ? half : 0;
  }
  return {
    ...out,
    base6: 0, base13: 0, base23: 0, iva6: 0, iva13: 0, iva23: 0,
    baseForeign, ivaForeign, ivaForeignRate: rate,
    taxFree: r2(d.taxFree) || baseForeign,
  };
}

function extractJson(raw: string): string {
  const clean = raw.replace(/^```(?:json)?\n?/, "").replace(/\n?```$/, "").trim();
  const start = clean.indexOf("{");
  const end = clean.lastIndexOf("}");
  if (start === -1 || end === -1 || end < start) return clean;
  return clean.slice(start, end + 1);
}

const COMPROVATIVO_SYSTEM_PROMPT = `You are a Portuguese bank transfer receipt (comprovativo de transferência) parser. Your ONLY job is to extract the transfer date and return valid JSON.

Look for the date the transfer/operation was executed — labels like "Data da Operação", "Data de Execução", "Data de Registo" or "Data Valor". Prefer "Data da Operação" when more than one date is present.

Return ONLY a JSON object: {"transferDate": "yyyy-mm-dd"}. No markdown fences, no explanation. If no date can be read, return {"transferDate": ""}.`;

export type ComprovativoData = {
  /** ISO yyyy-mm-dd, or "" if not found */
  transferDate: string;
};

/** Extracts the transfer date printed on a bank transfer proof (comprovativo) file. */
export async function analyzeComprovativo(
  file: string | Blob,
  mediaType: "image/jpeg" | "image/png" | "image/webp" | "image/gif" | "application/pdf",
): Promise<ComprovativoData> {
  const fileBase64 = await toBase64(file);
  const contentBlock = mediaType === "application/pdf"
    ? { type: "document" as const, source: { type: "base64" as const, media_type: "application/pdf" as const, data: fileBase64 } }
    : { type: "image" as const, source: { type: "base64" as const, media_type: mediaType, data: fileBase64 } };

  const response = await anthropic.messages.create({
    model: TASK_MODEL.documentRead,
    max_tokens: 4000,
    output_config: { effort: "low" },
    system: COMPROVATIVO_SYSTEM_PROMPT,
    messages: [{
      role: "user",
      content: [
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        contentBlock as any,
        { type: "text", text: "Extract the transfer date from this bank transfer receipt and return only JSON." },
      ],
    }],
  });

  const raw = responseText(response);
  try {
    return JSON.parse(extractJson(raw)) as ComprovativoData;
  } catch {
    return { transferDate: "" };
  }
}

/**
 * Called when the guide corrects AI output.
 * Saves the full correction + any supplier name mapping learned.
 */
export async function submitAiCorrection(
  imageUrl: string,
  aiExtracted: InvoiceData,
  humanCorrected: InvoiceData
): Promise<void> {
  const saves: Promise<unknown>[] = [
    saveAiCorrection({
      image_url: imageUrl,
      ai_extracted: aiExtracted as unknown as Record<string, unknown>,
      human_corrected: humanCorrected as unknown as Record<string, unknown>,
    }),
  ];

  // If the guide changed the supplier name, learn the mapping
  if (
    aiExtracted.supplier &&
    humanCorrected.supplier &&
    aiExtracted.supplier.toLowerCase() !== humanCorrected.supplier.toLowerCase()
  ) {
    saves.push(saveSupplierMapping(aiExtracted.supplier, humanCorrected.supplier));
  }

  await Promise.all(saves);
  revalidatePath("/guide");
}

// ── Categorias de gasto por linha ────────────────────────────────────────────
// Uma fatura de supermercado pode juntar comida para um evento e material de
// limpeza: lê cada linha e diz a que categoria pertence. Usado para dividir a
// despesa por categoria nas análises (transactions.despesa_categorias).

export type InvoiceLineCategory = { descricao: string; valor: number; categoria: string; subcategoria?: string };

const LINE_CATEGORY_PROMPT = `You read Portuguese receipts and invoices for COME, a food-tour and private-events company in Porto, and sort every purchased line into a spending category.

Rules:
- List every purchased item line of the document with its description (short, as printed, in Portuguese) and its final amount INCLUDING IVA (what was actually paid for that line, after any line discount).
- Discounts, vouchers or "poupança" printed as separate lines: subtract them from the item they apply to; if they apply to the whole receipt, spread them proportionally. Never return negative lines.
- Bag charges ("saco"), deposits and similar small extras: put them in the category of the bulk of the purchase.
- The sum of all line amounts must equal the document's grand total.
- "categoria": use one of the existing categories given below, written exactly as listed, whenever one fits.
- Only when a line clearly fits none of them, create a new category: a short, general Portuguese noun (1–2 words, first letter capitalised), broad enough to be reused on other receipts (e.g. "Papelaria", "Farmácia", "Brinquedos"). Never create a synonym, a plural, a sub-type or a near-duplicate of an existing category, and never name a category after a single product or brand.
- Default to the supplier's own category. Only use another category for lines that clearly are something else. Typical meaning:
  Produto = food and drink ingredients (fish, meat, vegetables, bread, cheese, water, juice, coffee…);
  Vinho = wine, beer, spirits and other alcoholic drinks;
  Material = cleaning products, kitchen tools and utensils, disposables (napkins, foil, cups, plates, bags), packaging, batteries, small equipment;
  Decor = flowers, candles, table decoration, and the laundry / dry cleaning ("lavandaria", "limpeza a seco") of tablecloths, napkins and towels used at the events;
  Vestuario = clothing, aprons, uniforms;
  Gasolina = fuel, car wash, tolls;
  Transfer = transport of people or goods: delivery fees ("transporte", "portes"), taxi, Uber, transfers.
- "subcategoria": only for categories that have subcategories (listed below with their subcategories); "" for every other category. Pick the existing subcategory that fits. Typical meaning:
  Produto › Peixe e marisco = fish, seafood, shellfish; Carne = meat and poultry; Frutas e legumes = fruit, vegetables, fresh herbs, mushrooms;
    Queijos e enchidos = cheese, ham, sausages, cured meats; Padaria e pastelaria = bread, pastries, cakes, biscuits;
    Mercearia = pantry goods (olive oil, salt, sugar, flour, rice, pasta, tins, spices, coffee, tea, eggs, dairy other than cheese);
    Bebidas = non-alcoholic drinks (water, juice, soft drinks).
  Vinho › Vinho tinto / Vinho branco / Vinho rosé = still wines by colour; Espumante = sparkling wine, champagne;
    Vinho do Porto e fortificados = Port, Madeira, Moscatel and other fortified wines; Cerveja = beer, cider; Destilados e licores = spirits, liqueurs, gin, aguardente.
  Material › Limpeza = cleaning products, sponges, bin bags; Descartáveis = napkins, foil, cling film, disposable cups/plates/cutlery;
    Utensílios de cozinha = kitchen tools, pans, knives, boards; Embalagens = boxes, containers, bags for packing; Equipamento = appliances and larger equipment, batteries, extension cords;
    Papelaria e impressão = paper, pens, printing, copies.
  Decor › Flores e plantas = flowers, plants, greenery; Velas = candles, tealights, candle holders; Têxteis = tablecloths, cloth napkins, runners;
    Peças decorativas = vases, trays, ornaments, props; Iluminação = fairy lights, lanterns, lamps;
    Lavandaria = washing, ironing or dry cleaning of tablecloths, napkins, towels and other event textiles (never Material).
  Vestuario › Aventais = aprons; Fardas = uniforms, t-shirts, shirts; Acessórios = hats, badges, other accessories.
  Gasolina › Combustível = fuel; Portagens = tolls; Estacionamento = parking; Lavagem = car wash.
  Restaurante › Comida = food, couvert, starters, mains, desserts; Bebida = every drink (wine, beer, water, soft drinks, coffee, tea, spirits).
    Service charge, tips or a cover charge not tied to food or drink: spread proportionally over the Comida and Bebida lines. A set menu with drinks included and no separate prices: Comida.
- When the only existing category is the supplier's (e.g. a restaurant), use it for every line and only choose the subcategory.
  Only when a line clearly fits none, create a new subcategory with the same rules as for new categories (short, general, never a near-duplicate).
- Never create catch-all names such as "Outros", "Diversos" or "Vários", as a category or a subcategory: put the line in the category it really belongs to (e.g. a bag of ice bought at a petrol station is Produto › Bebidas, not Gasolina).
- If the document has no item lines (only a total), return one line with the supplier's category and the grand total.`;

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").trim().toLowerCase();

export async function categorizeInvoiceLines(
  file: string | Blob,
  mediaType: "image/jpeg" | "image/png" | "image/webp" | "image/gif" | "application/pdf",
  opts: { supplier: string; supplierCategory: string | null; categories: string[]; subcategories?: Record<string, string[]> },
): Promise<InvoiceLineCategory[]> {
  const data = await toBase64(file);
  const categories = opts.categories.length ? opts.categories : ["Produto", "Material"];
  const fallback = opts.supplierCategory && categories.includes(opts.supplierCategory) ? opts.supplierCategory : "Produto";
  const subs = opts.subcategories ?? {};
  const doc = mediaType === "application/pdf"
    ? { type: "document" as const, source: { type: "base64" as const, media_type: "application/pdf" as const, data } }
    : { type: "image" as const, source: { type: "base64" as const, media_type: mediaType, data } };
  const out = await structured<{ linhas: InvoiceLineCategory[] }>({
    model: TASK_MODEL.documentRead,
    system: LINE_CATEGORY_PROMPT,
    content: [
      doc,
      {
        type: "text",
        text: `Supplier: ${opts.supplier || "?"}\nSupplier's category: ${fallback}\nExisting categories: ${categories.join(", ")}\n` +
          Object.entries(subs).map(([c, list]) => `Existing subcategories of ${c}: ${list.join(", ")}\n`).join("") +
          `\nReturn every line with its category and subcategory.`,
      },
    ],
    schema: obj({ linhas: arr(obj({ descricao: str, valor: num, categoria: str, subcategoria: str })) }),
    effort: "low",
    maxTokens: 12000,
  });
  return (out.linhas ?? [])
    .map((l) => {
      const categoria = normalizeCategory(l.categoria, categories) ?? fallback;
      const subList = subs[categoria];
      const subcategoria = subList ? normalizeCategory(l.subcategoria, subList, false) ?? undefined : undefined;
      return {
        descricao: String(l.descricao ?? "").trim(),
        valor: Math.round(Math.abs(Number(l.valor) || 0) * 100) / 100,
        categoria,
        ...(subcategoria ? { subcategoria } : {}),
      };
    })
    .filter((l) => l.valor > 0);
}

/** An existing category written another way (case, accents) → the existing name;
 *  otherwise a tidy new name, or null when there is nothing usable. */
/** Names merged into another category by the team (e.g. Transporte → Transfer). */
const CATEGORY_ALIASES: Record<string, string> = { transporte: "Transfer", transportes: "Transfer", portes: "Transfer" };
/** Catch-all names are never created: the line falls back to the supplier's category / no subcategory. */
const CATCH_ALL = new Set(["outros", "outro", "diversos", "varios", "geral", "misc"]);

function normalizeCategory(raw: unknown, existing: string[], useAliases = true): string | null {
  const name = String(raw ?? "").replace(/\s+/g, " ").trim();
  if (!name) return null;
  const match = existing.find((c) => fold(c) === fold(name));
  if (match) return match;
  const alias = useAliases ? CATEGORY_ALIASES[fold(name)] : undefined;
  if (alias) return alias;
  if (CATCH_ALL.has(fold(name))) return null;
  if (name.length > 24 || !/^[\p{L} ]+$/u.test(name)) return null;
  return name.charAt(0).toUpperCase() + name.slice(1);
}
