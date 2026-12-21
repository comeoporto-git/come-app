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
 * Service info laid out to be read at a glance: notes and restrictions first,
 * in a highlighted box, then the details in two columns. Essential fields
 * (estado, pax, serviço, cliente, contacto, horário, ponto de encontro, nomes,
 * restrições alimentares e de mobilidade)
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
  const alerts: [string, string][] = [
    ["Notas", notes ?? ""],
    ["Restrições Alimentares", dietaryRestrictions ?? ""],
    ["Mobilidade", mobilityRestrictions ?? ""],
  ].filter(([, v]) => v.trim()) as [string, string][];

  return (
    <div className="px-4 py-3 space-y-3">
      {alerts.length > 0 && (
        <div className="rounded-xl bg-red-50 border border-red-100 px-3 py-2.5 space-y-1.5">
          {alerts.map(([label, value]) => (
            <p key={label} className="text-sm text-red-700 whitespace-pre-line">
              <span className="text-xs font-semibold uppercase tracking-wide mr-1.5">{label}</span>
              <span className="font-semibold">{value}</span>
            </p>
          ))}
        </div>
      )}

      <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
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
        <Field label="Contacto">
          {phoneNumber ? <a href={`tel:${phoneNumber}`} className="text-brand hover:underline">{phoneNumber}</a> : MISSING}
        </Field>
        {schedule !== undefined && <Field label="Horário">{schedule || MISSING}</Field>}
        {transport !== undefined && <Field label="Transporte">{transport || EMPTY}</Field>}
        <Field label="Ponto de Encontro" wide>
          {meetingPoint ? <MapsLink location={meetingPoint} /> : MISSING}
        </Field>
        {names !== undefined && <Field label="Nomes" wide>{names || MISSING}</Field>}
        {/* Notes always have a place too: filled ones sit in the red box above. */}
        {notes !== undefined && !notes.trim() && <Field label="Notas" wide>{EMPTY}</Field>}
        {/* Restrictions always have a place: filled ones sit in the red box above. Both are essential ("Em falta"). */}
        {!dietaryRestrictions?.trim() && <Field label="Restrições Alimentares">{MISSING}</Field>}
        {!mobilityRestrictions?.trim() && <Field label="Mobilidade">{MISSING}</Field>}
        {emergencyContact !== undefined && <Field label="Contacto de Emergência" wide>{emergencyContact || EMPTY}</Field>}
        {requestDate !== undefined && <Field label="Data do Pedido">{requestDate || EMPTY}</Field>}
      </dl>
    </div>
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
