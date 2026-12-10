// Client-safe shared constants. Do NOT import anything server-only here
// (e.g. from "@/lib/notion") — this file is bundled into client components.

export const CONTA_PAGAMENTO_OPTIONS = ["COME", "António", "Manel", "Bernardo"] as const;

export const PARTNERS = ["António", "Bernardo", "Manel"] as const;
export const PARTNER_SPLIT_DATE = "2025-10-01";
export const OWNERSHIP_BEFORE: Record<string, number> = { "António": 50, "Bernardo": 50, "Manel": 0 };
export const OWNERSHIP_AFTER: Record<string, number> = { "António": 40, "Bernardo": 40, "Manel": 20 };

// Payment methods for expenses paid personally by a partner — reimbursed like
// "Pelo Guia" (shows up in Transferências em Falta). `whoPaid` is stored in pago_por.
export const PARTNER_PAYMENT_METHODS = [
  { method: "Pago pelo Bernardo Providência", whoPaid: "Bernardo", name: "Bernardo Providência" },
  { method: "Pago pelo António Antunes",      whoPaid: "António",  name: "António Antunes" },
  { method: "Pago pelo Manuel Antunes",       whoPaid: "Manel",    name: "Manuel Antunes" },
] as const;

// A team member's own invoice for their work on a service, logged by themselves.
export const FEE_PAYMENT_METHODS = ["Guide Fee", "Chef Fee", "Driver Fee", "Logistics Fee", "Decorador Fee"] as const;

// Honorários and "… Fee" invoices are money COME owes the team member: they stay
// "Pending Payment" until paid and show up in Transferências em Falta.
export function isMemberFeeMethod(method: string | null | undefined): boolean {
  return method === "Honorários" || (FEE_PAYMENT_METHODS as readonly string[]).includes(method ?? "");
}

/**
 * The status to show for an expense, from what's actually attached rather than the
 * stored value, which can lag behind (e.g. an invoice attached without the status
 * moving on). Has an invoice number or file but still "Pending Receipt" → it's
 * waiting for payment; "Pending Payment" with nothing attached → still waiting for it.
 */
export function displayExpenseStatus(tx: { status: string; invoiceId?: string; invoiceImageUrl?: string }): string {
  const hasInvoice = !!(tx.invoiceId || tx.invoiceImageUrl);
  if (tx.status === "Pending Receipt" && hasInvoice) return "Pending Payment";
  if (tx.status === "Pending Payment" && !hasInvoice) return "Pending Receipt";
  return tx.status;
}

export function partnerPaymentByMethod(method: string | null | undefined) {
  return PARTNER_PAYMENT_METHODS.find((p) => p.method === method);
}

/** "Pelo Guia", "Pelo Chef", … or "Pago pelo <sócio>": someone paid it themselves and is owed a reimbursement. */
export function isPaidByMemberMethod(method: string | null | undefined): boolean {
  return !!method && (method.startsWith("Pelo ") || !!partnerPaymentByMethod(method));
}

export function partnerPaymentByWhoPaid(whoPaid: string | null | undefined) {
  return PARTNER_PAYMENT_METHODS.find((p) => p.whoPaid === whoPaid);
}

export function ownershipForDate(date: string | null | undefined): Record<string, number> {
  return date && date < PARTNER_SPLIT_DATE ? OWNERSHIP_BEFORE : OWNERSHIP_AFTER;
}

// Roles that can be required team members on a service (services.equipa).
export const SERVICE_TEAM_ROLES = ["Guia", "Chef", "Copa", "Driver", "Logistics", "Decorador"] as const;

export const WEEKDAY_LABELS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"] as const;

// Who a task can be assigned to (tasks.role / service_tasks.role): a role or
// one of the partners. Admin, Super Guide and partner tasks are hidden from
// every other role — see PRIVILEGED_TASK_ROLES / getTasksForSale.
export const TASK_PARTNER_OPTIONS = ["Bernardo", "António", "Manel"] as const;
// Which partner a logged-in user is, from their name's first word (accents and
// case ignored): "Antonio Antunes" → António, "Manuel Antunes" → Manel.
const PARTNER_FIRST_NAMES: Record<string, typeof TASK_PARTNER_OPTIONS[number]> = {
  bernardo: "Bernardo", antonio: "António", manuel: "Manel", manel: "Manel",
};
export function taskPartnerForName(name: string | null | undefined): typeof TASK_PARTNER_OPTIONS[number] | null {
  const first = (name ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase().split(/\s+/)[0];
  return PARTNER_FIRST_NAMES[first] ?? null;
}
export const TASK_ROLE_OPTIONS = ["Admin", "Guide", "Super Guide", "Chef", "Driver", "Logistics", "Decorador", ...TASK_PARTNER_OPTIONS] as const;
export const PRIVILEGED_TASK_ROLES: ReadonlyArray<string> = ["Admin", "Super Guide", ...TASK_PARTNER_OPTIONS];

// Participant registrations on event services (services.type = EVENT_SERVICE_TYPE).
export const EVENT_SERVICE_TYPE = "Evento";
export const REGISTRATION_TICKET_TYPES = ["Bilhete", "Convite"] as const;
export const REGISTRATION_PAYMENT_STATUSES = ["Feito", "Não Feito"] as const;
export const REGISTRATION_INVOICE_STATUSES = ["Feito", "Não Feito", "Não precisa"] as const;
// Price of one "Bilhete" (€). Convites are free.
export const REGISTRATION_TICKET_PRICE = 20;
// Suggestions only — the payment method field stays free text.
export const REGISTRATION_PAYMENT_METHODS = ["Website - Cartão", "MB Way - António", "MB Way - Manel", "Transferência", "Dinheiro"] as const;

// "Pelo …" payment methods → the service role whose member paid out of pocket.
export const TEAM_PAYMENT_METHOD_ROLE: Record<string, "Guide" | "Chef" | "Driver" | "Logistics" | "Decorador"> = {
  "Pelo Guia": "Guide",
  "Pelo Chef": "Chef",
  "Pelo Driver": "Driver",
  "Pelo Logistics": "Logistics",
  "Pelo Decorador": "Decorador",
};

// Team roles that are never paid honorários per service (the partners) — no
// rate is asked for or expected from them.
export const NO_HONORARIOS_ROLES: ReadonlyArray<string> = ["Admin", "Super Guide", "Accountant"];
