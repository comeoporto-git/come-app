import type { ReactNode } from "react";
import Link from "next/link";
import { MapsLink } from "@/components/MapsLink";

export const STATUS_COLORS: Record<string, string> = {
  Confirmed: "bg-green-100 text-green-700",
  Pending:   "bg-yellow-100 text-yellow-700",
  Finalised: "bg-blue-100 text-blue-700",
  Invoiced:  "bg-purple-100 text-purple-700",
  Paid:      "bg-emerald-100 text-emerald-700",
  Cancelled: "bg-red-100 text-red-700",
  Canceled:  "bg-red-100 text-red-700",
};

/**
 * Service info laid out to be read at a glance, in three fixed groups
 * (Reserva, Horário e local, Grupo) of two columns; filled notes and
 * restrictions stand out in red in their place. Essential fields
 * (estado, pax, serviço, cliente, contacto, contacto de
 * emergência, horário, ponto de encontro, nomes, restrições alimentares e de mobilidade)
 * read "Em falta" in red when empty; every other field still shows when empty,
 * as "Não indicado" in grey. Fields passed as `undefined` are not part of this
 * view at all.
 */
export function ServiceInfoView({
  status,
  serviceType,
  serviceName,
  clientName,
  clientId,
  numGuests,
  childrenText,
  transport,
  names,
  phoneNumber,
  meetingPoint,
  notes,
  dietaryRestrictions,
  mobilityRestrictions,
  emergencyContact,
  schedule,
  requestDate,
}: {
  status?: string;
  serviceType?: string;
  serviceName?: string;
  clientName?: string;
  /** Links the client to its CRM account (Admin / Super Guide). */
  clientId?: string;
  numGuests: number;
  childrenText?: string;
  transport?: string;
  names?: string;
  phoneNumber?: string;
  meetingPoint?: string;
  notes?: string;
  dietaryRestrictions?: string;
  mobilityRestrictions?: string;
  emergencyContact?: ReactNode;
  /** Start/end time; "" when the start time is missing (shown as "Em falta"). */
  schedule?: string;
  requestDate?: string | null;
}) {
  /** Notes and restrictions, when filled, stand out in red in their own place. */
  const highlight = (v: string) => <span className="text-red-700 font-semibold">{v}</span>;

  return (
    <div className="px-4 py-3 space-y-4">
      <Section title="Reserva">
        {status !== undefined && (
          <Field label="Estado">
            {status ? (
              <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${STATUS_COLORS[status] ?? "bg-gray-100 text-gray-500"}`}>{status}</span>
            ) : MISSING}
          </Field>
        )}
        <Field label="Nº de Pax">{numGuests ? String(numGuests) : MISSING}{childrenText ? <span className="block text-xs font-normal text-gray-500">{childrenText}</span> : null}</Field>
        {serviceName !== undefined && <Field label="Serviço" wide={serviceType === undefined}>{serviceName || MISSING}</Field>}
        {serviceType !== undefined && <Field label="Tipo">{serviceType || EMPTY}</Field>}
        {clientName !== undefined && (
          <Field label="Cliente">
            {clientId && clientName ? (
              <Link href={`/admin/crm/accounts/${clientId}`} className="text-brand hover:underline">{clientName}</Link>
            ) : clientName || MISSING}
          </Field>
        )}
        {requestDate !== undefined && <Field label="Data do Pedido">{requestDate || EMPTY}</Field>}
      </Section>

      <Section title="Horário e local">
        {schedule !== undefined && <Field label="Horário">{schedule || MISSING}</Field>}
        {transport !== undefined && <Field label="Transporte">{transport || EMPTY}</Field>}
        <Field label="Ponto de Encontro" wide>
          {meetingPoint ? <MapsLink location={meetingPoint} /> : MISSING}
        </Field>
      </Section>

      <Section title="Grupo">
        <Field label="Contacto">
          {phoneNumber ? <a href={`tel:${phoneNumber}`} className="text-brand hover:underline">{phoneNumber}</a> : MISSING}
        </Field>
        {emergencyContact !== undefined && <Field label="Contacto de Emergência">{emergencyContact || MISSING}</Field>}
        <Field label="Restrições Alimentares">{dietaryRestrictions?.trim() ? highlight(dietaryRestrictions) : MISSING}</Field>
        <Field label="Mobilidade">{mobilityRestrictions?.trim() ? highlight(mobilityRestrictions) : MISSING}</Field>
        {names !== undefined && <Field label="Nomes" wide>{names || MISSING}</Field>}
        {notes !== undefined && <Field label="Notas" wide>{notes.trim() ? highlight(notes) : EMPTY}</Field>}
      </Section>
    </div>
  );
}

/** A titled group of fields, in two columns. */
function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2 [&:not(:first-child)]:pt-4 [&:not(:first-child)]:border-t [&:not(:first-child)]:border-gray-100">
      <h3 className="text-[11px] font-semibold uppercase tracking-wide text-gray-400">{title}</h3>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3">{children}</dl>
    </section>
  );
}

/** An essential field with no value. */
const MISSING = <span className="text-red-600 font-semibold">Em falta</span>;
/** An optional field with no value: still shown, so every field has its place. */
const EMPTY = <span className="text-gray-400 font-normal">Não indicado</span>;

function Field({ label, wide = false, children }: { label: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={`min-w-0 ${wide ? "col-span-2" : ""}`}>
      <dt className="text-xs text-gray-500 mb-0.5">{label}</dt>
      <dd className="text-sm text-gray-800 font-medium whitespace-pre-line break-words">{children}</dd>
    </div>
  );
}
