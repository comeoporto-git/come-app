import type { Tour, TeamSlotRole } from "@/lib/notion";

/** Primary slot name plus any extra members in the same role (e.g. a second chef), joined for display. */
export function roleNames(tour: Pick<Tour, "extraTeam">, role: TeamSlotRole, primary?: string | null): string {
  const names = [primary, ...tour.extraTeam.filter((m) => m.role === role).map((m) => m.name)]
    .filter((n): n is string => !!n && n !== "—");
  return Array.from(new Set(names)).join(", ");
}

/** Roles the catalog service needs (its "equipa") that nobody fills yet on this sale. */
export function getMissingStaffRoles(tour: Tour): string[] {
  const missing: string[] = [];
  const hasExtra = (role: TeamSlotRole) => tour.extraTeam.some((m) => m.role === role);
  for (const role of tour.serviceEquipa) {
    const r = role.toLowerCase();
    if ((r.includes("guia") || r.includes("guide")) && !tour.guideId && !hasExtra("Guide")) missing.push(role);
    else if (r.includes("chef") && !tour.chefId && !hasExtra("Chef")) missing.push(role);
    else if ((r.includes("driver") || r.includes("condutor")) && !tour.driverId && !hasExtra("Driver")) missing.push(role);
    else if (r.includes("logist") && !tour.logisticsId && !hasExtra("Logistics")) missing.push(role);
    else if (r.includes("decor") && !tour.decoradorId && !hasExtra("Decorador")) missing.push(role);
  }
  return missing;
}

/**
 * Essential service details still empty, by short label (same fields shown as
 * "Em falta" on the service page). The emergency contact is only visible to
 * Admin and Super Guide, so it is checked only when the viewer may see it.
 */
export function getMissingDetails(
  tour: Pick<Tour, "startTime" | "numGuests" | "meetingPoint" | "phoneNumber" | "emergencyContact" | "names" | "dietaryRestrictions">,
  { includeEmergencyContact = false }: { includeEmergencyContact?: boolean } = {},
): string[] {
  const missing: string[] = [];
  if (!tour.startTime) missing.push("hora");
  if (!(tour.numGuests > 0)) missing.push("pax");
  if (!tour.meetingPoint?.trim()) missing.push("ponto de encontro");
  if (!tour.phoneNumber?.trim()) missing.push("contacto");
  if (includeEmergencyContact && !tour.emergencyContact?.trim()) missing.push("contacto de emergência");
  if (!tour.names?.trim()) missing.push("nomes");
  if (!tour.dietaryRestrictions?.trim()) missing.push("restrições alimentares");
  return missing;
}
