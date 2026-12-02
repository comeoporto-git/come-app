"use client";

import { useState } from "react";
import { updateTourTeamAction } from "@/actions/transactions";
import type { ExtraTeamMember, TeamMember, TeamSlotRole } from "@/lib/notion";
import { NO_HONORARIOS_ROLES } from "@/lib/constants";

const ROLE_LABELS: { role: TeamSlotRole; label: string }[] = [
  { role: "Guide",     label: "Guia" },
  { role: "Chef",      label: "Chef" },
  { role: "Driver",    label: "Driver" },
  { role: "Logistics", label: "Logistics" },
  { role: "Decorador", label: "Decorador" },
];

// An extra member row while editing. `key` keeps React rows stable when one is removed.
type ExtraRow = { key: number; teamId: string; role: TeamSlotRole };

export function TeamPicker({
  tourId,
  guideId,
  guideName,
  guidePhone,
  chefId,
  chefName,
  chefPhone,
  driverId,
  driverName,
  driverPhone,
  logisticsId,
  logisticsName,
  logisticsPhone,
  decoradorId,
  decoradorName,
  decoradorPhone,
  extraTeam,
  teamMembers,
  defaultRates,
  agreedRates = {},
}: {
  tourId: string;
  guideId: string | null;
  guideName: string;
  guidePhone?: string;
  chefId: string | null;
  chefName: string;
  chefPhone?: string;
  driverId: string | null;
  driverName: string;
  driverPhone?: string;
  logisticsId: string | null;
  logisticsName: string;
  logisticsPhone?: string;
  decoradorId: string | null;
  decoradorName: string;
  decoradorPhone?: string;
  extraTeam: ExtraTeamMember[];
  teamMembers: TeamMember[];
  /** Default pay per role from Produtos & Serviços, for the 1st, 2nd, … person in it.
   *  When given, the editor asks how much each person is paid on this service. */
  defaultRates?: Record<TeamSlotRole, (number | null)[]>;
  /** Pay already agreed on this service, keyed `${teamId}|${role}`. */
  agreedRates?: Record<string, number>;
}) {
  const showRates = !!defaultRates;
  const initialExtras = (): ExtraRow[] =>
    extraTeam.map((m, i) => ({ key: i, teamId: m.teamId, role: m.role }));

  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedGuide, setSelectedGuide]         = useState(guideId      ?? "");
  const [selectedChef, setSelectedChef]           = useState(chefId       ?? "");
  const [selectedDriver, setSelectedDriver]       = useState(driverId     ?? "");
  const [selectedLogistics, setSelectedLogistics] = useState(logisticsId  ?? "");
  const [selectedDecorador, setSelectedDecorador] = useState(decoradorId  ?? "");
  const [extras, setExtras] = useState<ExtraRow[]>(initialExtras);
  const [nextKey, setNextKey] = useState(extraTeam.length);
  const [pickingRole, setPickingRole] = useState(false);

  // Pay per slot ("p:Chef" for a primary slot, "e:3" for an extra row) as typed.
  // A slot with no entry shows the agreed value for that person, else the default.
  const initialRates = (): Record<string, string> => {
    const out: Record<string, string> = {};
    const primaryIds: Record<TeamSlotRole, string | null> = {
      Guide: guideId, Chef: chefId, Driver: driverId, Logistics: logisticsId, Decorador: decoradorId,
    };
    for (const { role } of ROLE_LABELS) {
      const id = primaryIds[role];
      if (id && agreedRates[`${id}|${role}`] != null) out[`p:${role}`] = String(agreedRates[`${id}|${role}`]);
    }
    extraTeam.forEach((m, i) => {
      if (agreedRates[`${m.teamId}|${m.role}`] != null) out[`e:${i}`] = String(agreedRates[`${m.teamId}|${m.role}`]);
    });
    return out;
  };
  const [rates, setRates] = useState<Record<string, string>>(initialRates);
  const clearRate = (slot: string) => setRates((prev) => {
    const next = { ...prev };
    delete next[slot];
    return next;
  });

  const isPaid = (teamId: string) => {
    const member = teamMembers.find((m) => m.id === teamId);
    return !!member && !member.isCompany && !NO_HONORARIOS_ROLES.includes(member.role);
  };
  async function handleSave() {
    setSaving(true);
    setError(null);
    try {
      const slotRates = showRates
        ? currentSlots().filter((s) => isPaid(s.teamId)).map((s) => {
            const raw = rateValue(s).trim().replace(",", ".");
            return { teamId: s.teamId, role: s.role, amount: raw === "" ? null : Number(raw) };
          })
        : undefined;
      if (slotRates?.some((r) => r.amount != null && (!Number.isFinite(r.amount) || r.amount < 0))) {
        setError("Valor a pagar inválido");
        setSaving(false);
        return;
      }
      const result = await updateTourTeamAction(
        tourId,
        selectedGuide      || null,
        selectedChef       || null,
        selectedDriver     || null,
        selectedLogistics  || null,
        selectedDecorador  || null,
        extras.filter((e) => e.teamId).map(({ teamId, role }) => ({ teamId, role })),
        slotRates,
      );
      if (result.error) {
        setError(result.error);
      } else {
        window.location.reload();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao guardar equipa");
    } finally {
      setSaving(false);
    }
  }

  function handleCancel() {
    setSelectedGuide(guideId          ?? "");
    setSelectedChef(chefId            ?? "");
    setSelectedDriver(driverId        ?? "");
    setSelectedLogistics(logisticsId  ?? "");
    setSelectedDecorador(decoradorId  ?? "");
    setExtras(initialExtras());
    setRates(initialRates());
    setPickingRole(false);
    setEditing(false);
  }

  function addExtra(role: TeamSlotRole) {
    setExtras((prev) => [...prev, { key: nextKey, teamId: "", role }]);
    setNextKey((k) => k + 1);
    setPickingRole(false);
  }

  function updateExtra(key: number, teamId: string) {
    setExtras((prev) => prev.map((e) => (e.key === key ? { ...e, teamId } : e)));
    clearRate(`e:${key}`);
  }

  function removeExtra(key: number) {
    setExtras((prev) => prev.filter((e) => e.key !== key));
  }

  const phoneFor = (id: string) =>
    teamMembers.find((m) => m.id === id)?.phone ?? undefined;

  // Picking someone else for a slot resets its pay to that person's agreed value or the default.
  const pickPrimary = (role: TeamSlotRole, set: (id: string) => void) => (id: string) => {
    set(id);
    clearRate(`p:${role}`);
  };
  const primaries: Record<TeamSlotRole, { value: string; onChange: (id: string) => void; name: string; phone?: string; savedId: string | null }> = {
    Guide:     { value: selectedGuide,     onChange: pickPrimary("Guide", setSelectedGuide),         name: guideName,     phone: guidePhone,     savedId: guideId },
    Chef:      { value: selectedChef,      onChange: pickPrimary("Chef", setSelectedChef),           name: chefName,      phone: chefPhone,      savedId: chefId },
    Driver:    { value: selectedDriver,    onChange: pickPrimary("Driver", setSelectedDriver),       name: driverName,    phone: driverPhone,    savedId: driverId },
    Logistics: { value: selectedLogistics, onChange: pickPrimary("Logistics", setSelectedLogistics), name: logisticsName, phone: logisticsPhone, savedId: logisticsId },
    Decorador: { value: selectedDecorador, onChange: pickPrimary("Decorador", setSelectedDecorador), name: decoradorName, phone: decoradorPhone, savedId: decoradorId },
  };

  // Everyone currently picked, with their position in the role (1st chef, 2nd chef…) —
  // the position picks the default rate, as a second chef can be paid differently.
  type Slot = { slot: string; teamId: string; role: TeamSlotRole; idx: number };
  function currentSlots(): Slot[] {
    const out: Slot[] = [];
    for (const { role } of ROLE_LABELS) {
      let idx = 0;
      if (primaries[role].value) out.push({ slot: `p:${role}`, teamId: primaries[role].value, role, idx: idx++ });
      for (const e of extras) {
        if (e.role === role && e.teamId) out.push({ slot: `e:${e.key}`, teamId: e.teamId, role, idx: idx++ });
      }
    }
    return out;
  }
  function defaultFor(s: Pick<Slot, "role" | "idx">): number | null {
    const list = defaultRates?.[s.role] ?? [];
    return list[s.idx] ?? list[0] ?? null;
  }
  function rateValue(s: Slot): string {
    if (rates[s.slot] != null) return rates[s.slot];
    const agreed = agreedRates[`${s.teamId}|${s.role}`];
    if (agreed != null) return String(agreed);
    const d = defaultFor(s);
    return d != null ? String(d) : "";
  }
  function rateInput(slot: string) {
    if (!showRates) return null;
    const s = currentSlots().find((x) => x.slot === slot);
    if (!s || !isPaid(s.teamId)) return null;
    const value = rateValue(s);
    const d = defaultFor(s);
    const isDefault = d != null && Number(value.replace(",", ".")) === d;
    return (
      <div className="flex items-center gap-2 pl-1">
        <label className="text-[11px] text-gray-500 shrink-0" htmlFor={`rate-${slot}`}>A pagar €</label>
        <input
          id={`rate-${slot}`}
          inputMode="decimal"
          value={value}
          onChange={(ev) => setRates((prev) => ({ ...prev, [slot]: ev.target.value }))}
          placeholder="sem valor"
          className="w-24 rounded-lg border border-gray-200 px-2 py-1 text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-[#667470]/30"
        />
        {d != null && (isDefault ? (
          <span className="text-[11px] text-gray-400">valor padrão</span>
        ) : (
          <button
            type="button"
            onClick={() => setRates((prev) => ({ ...prev, [slot]: String(d) }))}
            className="text-[11px] text-[#667470] font-semibold hover:underline"
          >
            Usar padrão €{d}
          </button>
        ))}
        {d == null && <span className="text-[11px] text-amber-600">sem valor padrão no produto</span>}
        {value.trim() !== "" && Number(value.replace(",", ".")) === 0 && (
          <span className="text-[11px] text-gray-500">€0 = sem honorários neste serviço</span>
        )}
      </div>
    );
  }

  /** Pay shown next to a saved person when not editing. */
  function savedRate(teamId: string | null, role: TeamSlotRole, idx: number): string | null {
    if (!showRates || !teamId || !isPaid(teamId)) return null;
    const v = agreedRates[`${teamId}|${role}`] ?? defaultFor({ role, idx });
    return v != null ? `€${v}` : null;
  }

  if (!editing) {
    return (
      <div className="space-y-3">
        {ROLE_LABELS.map(({ role, label }) => {
          const extrasForRole = extraTeam.filter((m) => m.role === role);
          const primary = primaries[role];
          const people = [
            ...(primary.name ? [{ key: "primary", name: primary.name, phone: primary.phone, teamId: primary.savedId }] : []),
            ...extrasForRole.map((m) => ({ key: m.teamId, name: m.name || "—", phone: phoneFor(m.teamId), teamId: m.teamId as string | null })),
          ];
          if (people.length === 0) return <TeamRow key={role} label={label} value="—" />;
          return (
            <div key={role}>
              {people.map((p, i) => (
                <TeamRow key={p.key} label={i === 0 ? label : undefined} value={p.name} phone={p.phone} rate={savedRate(p.teamId, role, i)} />
              ))}
            </div>
          );
        })}
        <button
          onClick={() => setEditing(true)}
          className="mt-1 text-xs text-[#667470] font-semibold hover:underline"
        >
          Editar Equipa
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {ROLE_LABELS.map(({ role, label }) => (
        <div key={role} className="space-y-2">
          <TeamSelect
            label={label}
            value={primaries[role].value}
            onChange={primaries[role].onChange}
            members={teamMembers}
          />
          {rateInput(`p:${role}`)}
          {extras.filter((e) => e.role === role).map((e) => (
            <div key={e.key} className="space-y-2">
            <div className="flex items-center gap-2">
              <div className="flex-1">
                <TeamSelect
                  value={e.teamId}
                  onChange={(id) => updateExtra(e.key, id)}
                  members={teamMembers}
                  ariaLabel={`${label} adicional`}
                />
              </div>
              <button
                type="button"
                onClick={() => removeExtra(e.key)}
                className="text-gray-400 hover:text-red-500 p-2 rounded-lg hover:bg-gray-50 flex-shrink-0"
                aria-label={`Remover ${label} adicional`}
                title="Remover"
              >
                ×
              </button>
            </div>
            {rateInput(`e:${e.key}`)}
            </div>
          ))}
        </div>
      ))}

      {pickingRole ? (
        <div className="rounded-xl border border-dashed border-gray-200 p-2">
          <p className="text-xs text-gray-500 mb-2 px-1">Que função quer adicionar?</p>
          <div className="flex flex-wrap gap-2">
            {ROLE_LABELS.map(({ role, label }) => (
              <button
                key={role}
                type="button"
                onClick={() => addExtra(role)}
                className="text-xs font-semibold px-3 py-1.5 rounded-full border border-gray-200 text-gray-700 hover:bg-gray-50"
              >
                {label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setPickingRole(false)}
              className="text-xs text-gray-400 px-2 py-1.5 hover:underline"
            >
              Cancelar
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setPickingRole(true)}
          className="w-full flex items-center justify-center gap-1 border border-dashed border-gray-300 text-[#667470] text-xs font-semibold py-2 rounded-xl hover:bg-gray-50 transition-colors"
        >
          <span className="text-base leading-none">+</span> Adicionar membro
        </button>
      )}

      {error && (
        <p className="text-xs text-red-500 font-medium px-1">{error}</p>
      )}
      <div className="flex gap-2 pt-1">
        <button
          onClick={handleSave}
          disabled={saving}
          className="flex-1 bg-[#32373c] text-white text-xs font-semibold py-2 rounded-xl disabled:opacity-50 hover:bg-[#1a2018] transition-colors"
        >
          {saving ? "A guardar…" : "Guardar"}
        </button>
        <button
          onClick={handleCancel}
          disabled={saving}
          className="flex-1 border border-gray-200 text-gray-600 text-xs font-semibold py-2 rounded-xl hover:bg-gray-50 transition-colors"
        >
          Cancelar
        </button>
      </div>
    </div>
  );
}

function PhoneIcon() {
  return (
    <svg
      className="w-4 h-4"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
    </svg>
  );
}

function TeamRow({ label, value, phone, rate }: { label?: string; value: string; phone?: string; rate?: string | null }) {
  return (
    <div className={label ? undefined : "mt-1"}>
      {label && <p className="text-xs text-gray-500 mb-1">{label}</p>}
      <div className="flex items-center gap-2">
        <p className="text-sm text-gray-800 font-medium flex-1">{value}</p>
        {rate && (
          <span className="text-xs font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full" title="Valor a pagar neste serviço">
            {rate}
          </span>
        )}
        {phone && value !== "—" && (
          <a
            href={`tel:${phone}`}
            className="text-[#667470] hover:text-[#32373c] transition-colors p-1 rounded-lg hover:bg-gray-50 flex-shrink-0"
            aria-label={`Ligar para ${value}`}
            title={phone}
          >
            <PhoneIcon />
          </a>
        )}
      </div>
    </div>
  );
}

function TeamSelect({
  label,
  value,
  onChange,
  members,
  ariaLabel,
}: {
  label?: string;
  value: string;
  onChange: (id: string) => void;
  members: TeamMember[];
  ariaLabel?: string;
}) {
  return (
    <div>
      {label && <label className="text-xs text-gray-500 mb-1 block">{label}</label>}
      <select
        aria-label={ariaLabel ?? label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-[#667470]/30 bg-white"
      >
        <option value="">— Nenhum —</option>
        {members.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name}
          </option>
        ))}
      </select>
    </div>
  );
}
